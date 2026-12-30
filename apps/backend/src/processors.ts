import { OnWorkerEvent, Processor, WorkerHost } from "@nestjs/bullmq";
import { Inject, Logger } from "@nestjs/common";
import { DelayedError, type Job } from "bullmq";
import type { VerifyReport } from "@qe/ingest";
import type { WorkerConfig } from "./config";
import {
  JOBS,
  QUEUES,
  isFinalFailure,
  jobFailedAlert,
  parsePublishJob,
  type DescribeJobData,
  type DestinationJobData,
  type MeasureJobData,
  type NewsJobData,
  type SourceJobData,
} from "./queues";
import {
  AlertService,
  CONFIG,
  DescribeService,
  MeasureService,
  MediaService,
  NewsService,
  NotifyService,
  OtaDiscoverService,
  OtaVerifyService,
  PriceService,
  PublishService,
  ReviewsService,
  SweeperService,
  collectionOff,
  descriptionsOff,
} from "./services";

/**
 * Consumidores das filas. Um job por vez em cada fila (aqui e, na subida, `setGlobalConcurrency`):
 * a fila de uma fonte respeita a pausa entre páginas dela; a publicação de um destino já é
 * serializada pela trava do destino no banco.
 */

/** Nova tentativa: o job já tinha começado antes (falhou ou o worker caiu no meio). */
const isRetry = (job: Job) => job.attemptsStarted > 1;

/**
 * Job de coleta que já estava na fila quando a cidade foi desligada (`coleta: desligada`, ADR-0046):
 * termina sem ler nada. O agendamento sai na subida do worker, mas os jobs à espera ficam no Redis.
 */
const paused = (job: Job) => (collectionOff((job.data as DestinationJobData).destination) ? { status: "collection_off" as const } : null);

const unknownJob = (queue: string, job: Job) => new Error(`unknown job in queue ${queue}: ${job.name}`);

/** Resultado guardado no job (aparece no painel da fila): contagens, sem a lista de mudanças. */
function summarizeVerify(r: VerifyReport) {
  const { import: imp, ...rest } = r;
  return { ...rest, import: imp ? { status: imp.status, runId: imp.runId, gateFailures: imp.gateFailures } : null };
}

/**
 * Consumidor que avisa quando um job falha de vez (esgotou as tentativas): vira alerta no Telegram
 * (ADR-0024). As falhas que ainda vão ser tentadas de novo ficam só no log e no painel da fila.
 */
export abstract class AlertingProcessor extends WorkerHost {
  protected abstract readonly queue: string;
  private readonly failures = new Logger("job.failed");

  constructor(protected readonly alerts: AlertService) {
    super();
  }

  /** Evento do BullMQ: o retorno não é esperado por ninguém, então nenhum erro pode escapar daqui. */
  @OnWorkerEvent("failed")
  async onFailed(job: Job | undefined, error: Error | undefined) {
    if (!job) return;
    const final = isFinalFailure(job, error);
    this.failures.warn(`${this.queue} ${job.name} ${job.id}: tentativa ${job.attemptsMade}${final ? " (última)" : ""} falhou: ${error?.message ?? job.failedReason}`);
    if (!final) return;
    try {
      await this.alerts.raise(jobFailedAlert(this.queue, job, error));
    } catch (e) {
      this.failures.error(`alerta de ${job.name} ${job.id} não foi gravado: ${(e as Error).message}`);
    }
  }
}

/** Fila de uma fonte coletada: descoberta, `ota.verify`, preços e (na do Booking) fotos. */
abstract class SourceProcessor extends AlertingProcessor {
  constructor(
    private readonly verify: OtaVerifyService,
    private readonly discover: OtaDiscoverService,
    private readonly media: MediaService,
    private readonly prices: PriceService,
    alerts: AlertService,
  ) {
    super(alerts);
  }

  async process(job: Job) {
    const off = paused(job);
    if (off) return off;
    const retry = isRetry(job);
    if (job.name === JOBS.otaVerify) return summarizeVerify(await this.verify.run(job.data as SourceJobData, { retry }));
    if (job.name === JOBS.otaDiscover) return this.discover.run(job.data as SourceJobData, { retry });
    if (job.name === JOBS.mediaIngest) return this.media.run(job.data as DestinationJobData, { retry });
    if (job.name === JOBS.priceCollect) {
      const r = await this.prices.run(job.data as SourceJobData, { retry });
      return r.status === "collected" ? { ...r, searches: r.searches.length } : r;
    }
    throw unknownJob(this.queue, job);
  }
}

@Processor(QUEUES.sourceBooking, { concurrency: 1 })
export class BookingSourceProcessor extends SourceProcessor {
  protected readonly queue = QUEUES.sourceBooking;

  constructor(
    @Inject(OtaVerifyService) verify: OtaVerifyService,
    @Inject(OtaDiscoverService) discover: OtaDiscoverService,
    @Inject(MediaService) media: MediaService,
    @Inject(PriceService) prices: PriceService,
    @Inject(AlertService) alerts: AlertService,
  ) {
    super(verify, discover, media, prices, alerts);
  }
}

@Processor(QUEUES.sourceAirbnb, { concurrency: 1 })
export class AirbnbSourceProcessor extends SourceProcessor {
  protected readonly queue = QUEUES.sourceAirbnb;

  constructor(
    @Inject(OtaVerifyService) verify: OtaVerifyService,
    @Inject(OtaDiscoverService) discover: OtaDiscoverService,
    @Inject(MediaService) media: MediaService,
    @Inject(PriceService) prices: PriceService,
    @Inject(AlertService) alerts: AlertService,
  ) {
    super(verify, discover, media, prices, alerts);
  }
}

@Processor(QUEUES.measure, { concurrency: 1 })
export class MeasureProcessor extends AlertingProcessor {
  protected readonly queue = QUEUES.measure;

  constructor(
    @Inject(MeasureService) private readonly measure: MeasureService,
    @Inject(AlertService) alerts: AlertService,
  ) {
    super(alerts);
  }

  async process(job: Job) {
    if (job.name !== JOBS.measureRoute) throw unknownJob(QUEUES.measure, job);
    return paused(job) ?? this.measure.run(job.data as MeasureJobData, { retry: isRetry(job) });
  }
}

@Processor(QUEUES.describe, { concurrency: 1 })
export class DescribeProcessor extends AlertingProcessor {
  protected readonly queue = QUEUES.describe;
  private readonly logger = new Logger(JOBS.describeProperty);

  constructor(
    @Inject(DescribeService) private readonly describe: DescribeService,
    @Inject(AlertService) alerts: AlertService,
  ) {
    super(alerts);
  }

  async process(job: Job) {
    if (job.name !== JOBS.describeProperty) throw unknownJob(QUEUES.describe, job);
    const off = paused(job);
    if (off) return off;
    // Aqui, e não em quem enfileira: vale para a rodada diária, a subida, as mudanças e o que já estava na fila.
    const data = job.data as DescribeJobData;
    if (descriptionsOff(data.destination)) {
      this.logger.log(`${data.destination}: descrição por IA desligada (descricao.publicar no destino.yaml); nada a escrever`);
      return { status: "descriptions_off" as const };
    }
    return this.describe.run(data, { retry: isRetry(job) });
  }
}

@Processor(QUEUES.reviews, { concurrency: 1 })
export class ReviewsProcessor extends AlertingProcessor {
  protected readonly queue = QUEUES.reviews;

  constructor(
    @Inject(ReviewsService) private readonly reviews: ReviewsService,
    @Inject(AlertService) alerts: AlertService,
  ) {
    super(alerts);
  }

  async process(job: Job) {
    if (job.name !== JOBS.reviewsRefresh) throw unknownJob(QUEUES.reviews, job);
    return paused(job) ?? this.reviews.run(job.data as DestinationJobData, { retry: isRetry(job) });
  }
}

@Processor(QUEUES.news, { concurrency: 1 })
export class NewsProcessor extends AlertingProcessor {
  protected readonly queue = QUEUES.news;

  constructor(
    @Inject(NewsService) private readonly news: NewsService,
    @Inject(AlertService) alerts: AlertService,
  ) {
    super(alerts);
  }

  async process(job: Job) {
    if (job.name !== JOBS.newsDaily) throw unknownJob(QUEUES.news, job);
    return paused(job) ?? this.news.run(job.data as NewsJobData);
  }
}

@Processor(QUEUES.publish, { concurrency: 1 })
export class PublishProcessor extends AlertingProcessor {
  protected readonly queue = QUEUES.publish;

  constructor(
    @Inject(PublishService) private readonly publisher: PublishService,
    @Inject(CONFIG) private readonly config: WorkerConfig,
    @Inject(AlertService) alerts: AlertService,
  ) {
    super(alerts);
  }

  async process(job: Job, token?: string) {
    if (job.name === JOBS.publishRevalidate) return this.publisher.revalidate();
    if (job.name !== JOBS.publishDestination) throw unknownJob(QUEUES.publish, job);
    const r = await this.publisher.publish(parsePublishJob(job.data));
    // Publicação recente demais (outra, ou uma manual): volta para a fila no fim da janela.
    if (r.status === "too_soon") {
      await job.moveToDelayed(Date.now() + this.config.publishDelayMs, token);
      throw new DelayedError();
    }
    return { status: r.status, publicationId: r.publicationId, published: r.counts.published, drafts: r.counts.draftTotal, diff: r.counts.diff };
  }
}

/**
 * Fila `ops`: envio dos alertas e `sweeper.reconcile`. Não avisa as próprias falhas pelo Telegram (um
 * alerta de envio falho pediria outro envio, em laço): o envio agendado tenta de novo a cada minuto,
 * a rodada do sweeper que falha avisa pelo vigia externo (`/fail`), e as duas ficam no log.
 */
@Processor(QUEUES.ops, { concurrency: 1 })
export class OpsProcessor extends WorkerHost {
  constructor(
    @Inject(NotifyService) private readonly notify: NotifyService,
    @Inject(SweeperService) private readonly sweeper: SweeperService,
  ) {
    super();
  }

  async process(job: Job) {
    if (job.name === JOBS.opsNotify) return this.notify.run();
    if (job.name === JOBS.sweeperReconcile) return this.sweeper.run();
    throw unknownJob(QUEUES.ops, job);
  }
}
