import { Processor, WorkerHost } from "@nestjs/bullmq";
import { Inject } from "@nestjs/common";
import { DelayedError, type Job } from "bullmq";
import { CONFIG, OtaVerifyService, PublishService } from "./services";
import type { WorkerConfig } from "./config";
import { JOBS, QUEUES, type PublishJobData, type VerifyJobData } from "./queues";

/**
 * Consumidores das filas. Um job por vez em cada fila: o `ota.verify` respeita a pausa entre páginas
 * da fonte; a publicação de um destino já é serializada pela trava do destino no banco.
 */

@Processor(QUEUES.verifyBooking, { concurrency: 1 })
export class BookingVerifyProcessor extends WorkerHost {
  constructor(@Inject(OtaVerifyService) private readonly verify: OtaVerifyService) {
    super();
  }

  async process(job: Job<VerifyJobData>) {
    return summarize(await this.verify.run(job.data, { retry: job.attemptsStarted > 1 }));
  }
}

@Processor(QUEUES.verifyAirbnb, { concurrency: 1 })
export class AirbnbVerifyProcessor extends WorkerHost {
  constructor(@Inject(OtaVerifyService) private readonly verify: OtaVerifyService) {
    super();
  }

  async process(job: Job<VerifyJobData>) {
    return summarize(await this.verify.run(job.data, { retry: job.attemptsStarted > 1 }));
  }
}

/** Resultado guardado no job (aparece no painel da fila): contagens, sem a lista de mudanças. */
function summarize(r: Awaited<ReturnType<OtaVerifyService["run"]>>) {
  const { import: imp, ...rest } = r;
  return { ...rest, import: imp ? { status: imp.status, runId: imp.runId, gateFailures: imp.gateFailures } : null };
}

@Processor(QUEUES.publish, { concurrency: 1 })
export class PublishProcessor extends WorkerHost {
  constructor(
    @Inject(PublishService) private readonly publisher: PublishService,
    @Inject(CONFIG) private readonly config: WorkerConfig,
  ) {
    super();
  }

  async process(job: Job, token?: string) {
    if (job.name === JOBS.publishRevalidate) return this.publisher.revalidate();
    if (job.name !== JOBS.publishDestination) throw new Error(`job desconhecido na fila ${QUEUES.publish}: ${job.name}`);
    const r = await this.publisher.publish(job.data as PublishJobData);
    // Publicação recente demais (outra, ou uma manual): volta para a fila no fim da janela.
    if (r.status === "too_soon") {
      await job.moveToDelayed(Date.now() + this.config.publishDelayMs, token);
      throw new DelayedError();
    }
    return { status: r.status, publicationId: r.publicationId, published: r.counts.published, drafts: r.counts.draftTotal, diff: r.counts.diff };
  }
}
