import { InjectQueue } from "@nestjs/bullmq";
import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from "@nestjs/common";
import { Queue, type JobsOptions, type RepeatOptions } from "bullmq";
import { and, desc, eq, notLike } from "drizzle-orm";
import { listDestinationSlugs, loadAmenityMap, loadDescriptionGuide, loadDestinationConfig, type DescriptionGuide } from "@qe/content";
import { createDb, schema, type AnyDatabase } from "@qe/db";
import type { PublicationReason } from "@qe/db/schema";
import { collectPrices, importBatch, pricesCollectedToday, reprocessDestination, staleDestinations, verifyListings, type ImportReport, type PriceCollectReport, type VerifiableSource, type VerifyReport } from "@qe/ingest";
import { createDescriber, describeDestination, usageLine, type DescribeReport, type Describer } from "@qe/describe";
import { createLlmClient, type LlmClient, type ProviderKeys } from "@qe/llm";
import { loadNewsGuide, publishDailyNews, revalidateNews, webNewsReader, type DailyNewsReport, type NewsReader } from "@qe/news";
import { getGuideByDestination, siteOrigin } from "@qe/sites";
import { dataForSeoReader, loadReviewGuide, refreshReviews, type GoogleReader, type RefreshReviewsReport } from "@qe/reviews";
import { measureDestination, orsRouter, type MeasureReport, type Router } from "@qe/measure";
import { ingestMedia, r2Store, type MediaIngestInput, type MediaStore } from "@qe/media";
import {
  COLLECTION_CHECKS,
  alertKey,
  dispatchAlerts,
  logNotifier,
  pingHealthcheck,
  raiseAlert,
  runStateChecks,
  syncStateAlerts,
  telegramNotifier,
  type AlertInput,
  type DispatchReport,
  type Notifier,
} from "@qe/ops";
import { lostPublishRequests, publishDestination, requestPublication, sendPendingRevalidations, type PublishReport, type RevalidateReport } from "@qe/publish";
import { ADAPTERS, VERIFY_REVISION_PREFIX, airbnb, booking, type CollectContext, type ListingReader, type PriceReader, type SourceBatch } from "@qe/sources";
import { sourceCacheDir, type WorkerConfig } from "./config";
import {
  DATASETS_CRON,
  DESCRIBE_CRON,
  DATASET_SOURCES,
  DISCOVER_CRON,
  DISCOVER_EVERY_DAYS,
  COLLECT_JOB_OPTS,
  FOLLOW_UP_JOB_OPTS,
  GLOBAL_SCHEDULERS,
  JOBS,
  LEGACY_QUEUES,
  LOST_PUBLISH_GRACE_MS,
  MEASURE_CRON,
  MEASURE_REFRESH_CRON,
  MEDIA_CRON,
  NEWS_CRON,
  NEWS_HOUR,
  NOTIFY_EVERY_MS,
  NOTIFY_SCHEDULER_ID,
  PRICE_CRON,
  PRICE_SOURCES,
  PUBLISH_DAILY_CRON,
  PUBLISH_DAILY_OPTS,
  QUEUES,
  REVALIDATE_EVERY_MS,
  REVALIDATE_SCHEDULER_ID,
  REVIEWS_CRON,
  SOURCE_QUEUE,
  SWEEP_EVERY_MS,
  TIMEZONE,
  VERIFIABLE_SOURCES,
  VERIFY_CRON,
  VERIFY_JOB_OPTS,
  datasetCatchUpId,
  datasetSchedulerId,
  describeJob,
  describeSchedulerId,
  discoverCatchUpId,
  discoverSchedulerId,
  measureJob,
  measureRefreshSchedulerId,
  measureSchedulerId,
  mediaJob,
  mediaSchedulerId,
  notifyJob,
  priceCatchUpId,
  priceSchedulerId,
  publishDailySchedulerId,
  publishJob,
  newsCatchUpId,
  newsSchedulerId,
  reviewsCatchUpId,
  reviewsSchedulerId,
  stuckQueueAlert,
  sweeperJob,
  verifyCatchUpId,
  verifySchedulerId,
  type DatasetJobData,
  type DatasetSource,
  type DescribeJobData,
  type NewsJobData,
  type DestinationJobData,
  type MeasureJobData,
  type PublishJobData,
  type QueuedJob,
  type SourceJobData,
} from "./queues";
import { bullConnection } from "./redis";

/** Tokens de injeção. O tsx não emite os tipos dos parâmetros: toda injeção é explícita. */
export const CONFIG = Symbol("WorkerConfig");
export const DEPS = Symbol("WorkerDeps");

type Log = (line: string) => void;

/**
 * O que o worker usa de fora (páginas das fontes, R2, ORS). Nos testes, falsos.
 *
 * - `listings`: leitor de anúncios do `ota.verify`; `prices`: busca com datas do `price.collect`.
 * - `collect`: coleta de uma fonte (descoberta ou lista completa); `latestRevision`: revisão publicada.
 * - `media`: leitores de fotos e o R2; `router`: o ORS; `describer`: o OpenRouter ou a Maritaca (descrição por IA).
 * - `reviews`: Google Maps (DataForSEO) e a IA do resumo.
 * - `news`: busca e leitura das páginas e a IA da notícia do dia.
 * - `notifier`: canal dos alertas (Telegram; sem ele, o log).
 * - `heartbeat`: sinal de vida ao vigia externo (Healthchecks.io); nunca lança.
 */
export interface WorkerDeps {
  listings(source: VerifiableSource, destination: string, ctx: { cacheDir: string; log: Log }): Promise<ListingReader>;
  prices(source: VerifiableSource, destination: string, ctx: { cacheDir: string; log: Log }): Promise<PriceReader>;
  collect(source: VerifiableSource | DatasetSource, destination: string, ctx: CollectContext): Promise<SourceBatch>;
  latestRevision(source: DatasetSource): Promise<string>;
  media(config: WorkerConfig, log: Log): { store: MediaStore; readers: MediaIngestInput["readers"] };
  router(apiKey: string, log: Log): Router;
  describer(keys: ProviderKeys, guide: DescriptionGuide, log: Log): Describer;
  reviews(config: NonNullable<WorkerConfig["reviews"]>, log: Log): { google: GoogleReader; llm: LlmClient };
  news(config: WorkerConfig, log: Log): { reader: NewsReader; llm: LlmClient };
  notifier(config: WorkerConfig, log: Log): Notifier;
  heartbeat(url: string, status: "ok" | "fail", body: string): Promise<{ ok: boolean; error?: string }>;
}

const adapter = (source: string) => {
  const a = ADAPTERS[source as keyof typeof ADAPTERS];
  if (!a) throw new Error(`no adapter for ${source}`);
  return a;
};

export const realDeps: WorkerDeps = {
  listings(source, destination, ctx) {
    const a = adapter(source);
    if (!a.listings) throw new Error(`source ${source} does not re-read listings`);
    return a.listings(destination, ctx);
  },
  prices(source, destination, ctx) {
    const a = adapter(source);
    if (!a.prices) throw new Error(`source ${source} has no dated search`);
    return a.prices(destination, ctx);
  },
  collect: (source, destination, ctx) => adapter(source).collect(destination, ctx, undefined),
  latestRevision(source) {
    const a = adapter(source);
    if (!a.latestRevision) throw new Error(`source ${source} has no revision probe`);
    return a.latestRevision();
  },
  media(config, log) {
    if (!config.r2) throw new Error("media.ingest without R2 configuration (R2_*)");
    return { store: r2Store(config.r2), readers: { booking_coleta: () => booking.media!({ log }), airbnb_coleta: () => airbnb.media!({ log }) } };
  },
  router: (apiKey, log) => orsRouter({ apiKey, log }),
  describer: (keys, guide, log) => createDescriber({ keys, guide, log }),
  reviews: (config, log) => ({ google: dataForSeoReader({ login: config.login, password: config.password, log }), llm: createLlmClient({ keys: config.llmKeys, log }) }),
  news: (config, log) => ({ reader: webNewsReader(), llm: createLlmClient({ keys: config.llmKeys, log }) }),
  notifier: (config, log) => (config.telegram ? telegramNotifier(config.telegram) : logNotifier(log)),
  heartbeat: (url, status, body) => pingHealthcheck(url, status, body),
};

/** A descrição por IA liga com a chave de um provedor; a configuração diz qual delas cada passada usa. */
const hasDescribeKey = (config: WorkerConfig) => !!(config.llmKeys.openrouter || config.llmKeys.maritaca);

/** Banco do worker (`qe_worker`), conexão direta com prepared statements (ver `createDb`). */
@Injectable()
export class DatabaseService implements OnApplicationShutdown {
  readonly db: AnyDatabase;
  private readonly end: () => Promise<void>;

  constructor(@Inject(CONFIG) config: WorkerConfig) {
    const { db, client } = createDb(config.databaseUrl, { max: 4, prepare: true });
    this.db = db;
    this.end = () => client.end({ timeout: 5 });
  }

  async onApplicationShutdown() {
    await this.end();
  }
}

/**
 * Alertas (ADR-0024): grava no banco e pede o envio. Se o pedido se perder (Redis fora do ar), o
 * envio agendado a cada minuto leva o alerta; se a gravação falhar, o erro fica no log.
 */
@Injectable()
export class AlertService {
  private readonly logger = new Logger("alert");

  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @InjectQueue(QUEUES.ops) private readonly opsQueue: Queue,
  ) {}

  async raise(input: AlertInput): Promise<void> {
    const line = `${input.destination ? `${input.destination} ` : ""}${input.title}${input.body ? `: ${input.body}` : ""}`;
    if (input.level === "error") this.logger.error(line);
    else this.logger.warn(line);
    await raiseAlert(this.database.db, input);
    try {
      const job = notifyJob();
      await this.opsQueue.add(job.name, job.data, job.opts);
    } catch (e) {
      this.logger.warn(`pedido de envio não entrou na fila (vai no envio agendado): ${(e as Error).message}`);
    }
  }
}

/** `ops.notify`: envia os alertas pendentes pelo canal configurado. */
@Injectable()
export class NotifyService {
  private readonly logger = new Logger("ops.notify");
  private readonly notifier: Notifier;

  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CONFIG) private readonly config: WorkerConfig,
    @Inject(DEPS) deps: WorkerDeps,
  ) {
    this.notifier = deps.notifier(config, (line) => this.logger.log(line));
  }

  async run(): Promise<DispatchReport> {
    const r = await dispatchAlerts(this.database.db, { notifier: this.notifier, env: this.config.env });
    if (r.error) this.logger.warn(`${r.sent} alerta(s) enviados; ${r.pending} ficam para o próximo envio (${this.notifier.channel}): ${r.error}`);
    else if (r.sent) this.logger.log(`${r.sent} alerta(s) enviados em ${r.messages} mensagem(ns) (${this.notifier.channel})`);
    return r;
  }
}

/**
 * Encadeamento depois de uma mudança gravada no destino (§4.9, "por evento"): mede o que falta,
 * busca as fotos que faltam e publica. Cada job olha o destino inteiro e calcula o que fazer a partir
 * do banco, então pedir de novo é barato; as mudanças de uma janela caem no mesmo job. Medição e
 * fotos só entram com o ORS e o R2 configurados.
 */
@Injectable()
export class FollowUpService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CONFIG) private readonly config: WorkerConfig,
    @InjectQueue(QUEUES.publish) private readonly publishQueue: Queue,
    @InjectQueue(QUEUES.measure) private readonly measureQueue: Queue,
    @InjectQueue(QUEUES.sourceBooking) private readonly mediaQueue: Queue,
    @InjectQueue(QUEUES.describe) private readonly describeQueue: Queue,
  ) {}

  async afterChange(destination: string, reason: PublicationReason, { measure = true, media = true }: { measure?: boolean; media?: boolean } = {}) {
    if (measure && this.config.orsApiKey) {
      const job = measureJob(destination);
      await this.measureQueue.add(job.name, job.data, job.opts);
    }
    // Anúncio, fato ou medição novos mudam as entradas da descrição; o job só escreve o que mudou.
    await this.describe(destination);
    if (media && this.config.r2) {
      const job = mediaJob(destination);
      await this.mediaQueue.add(job.name, job.data, job.opts);
    }
    await this.publish(destination, reason);
  }

  /**
   * Descrições do destino (ADR-0036), só com a coleta ligada e a chave de um provedor de modelo. Com
   * `QE_COLLECT=off` (staging), as descrições chegam pela cópia do banco da produção.
   */
  async describe(destination: string) {
    if (!this.config.collect || !hasDescribeKey(this.config)) return;
    const job = describeJob(destination);
    await this.describeQueue.add(job.name, job.data, job.opts);
  }

  /**
   * O pedido fica gravado no banco antes de entrar na fila: se a fila falhar (Redis fora do ar), o
   * `sweeper.reconcile` encontra o pedido sem atendimento e pede de novo (`requestPublication`).
   */
  async publish(destination: string, reason: PublicationReason) {
    await requestPublication(this.database.db, destination);
    const job = publishJob(destination, reason, this.config.publishDelayMs);
    await this.publishQueue.add(job.name, job.data, job.opts);
  }
}

/** Resumo de um lote importado, para o log e o resultado do job (sem a lista de mudanças). */
const importSummary = (r: ImportReport) => ({ status: r.status, runId: r.runId ?? null, gateFailures: r.gateFailures, counts: r.counts });

/** `ota.verify` de uma fonte num destino; se algo mudou, mede de novo o que se moveu e publica. */
@Injectable()
export class OtaVerifyService {
  private readonly logger = new Logger("ota.verify");

  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CONFIG) private readonly config: WorkerConfig,
    @Inject(DEPS) private readonly deps: WorkerDeps,
    @Inject(FollowUpService) private readonly followUps: FollowUpService,
  ) {}

  /**
   * `retry`: o job já tinha começado antes (falhou ou o worker caiu). A tentativa anterior pode ter
   * gravado as mudanças e perdido o pedido de publicação; esta não as vê mais (os links já foram
   * relidos). Por isso pede a publicação de qualquer jeito: sem mudança, ela não cria versão.
   */
  async run({ source, destination }: SourceJobData, { retry = false }: { retry?: boolean } = {}): Promise<VerifyReport> {
    const log = (line: string) => this.logger.log(`${destination} ${line.trim()}`);
    const r = await verifyListings(this.database.db, {
      destination,
      destinationName: loadDestinationConfig(destination).name,
      source,
      amenities: loadAmenityMap(),
      openReader: () => this.deps.listings(source, destination, { cacheDir: sourceCacheDir(this.config, destination), log }),
      log,
    });
    const rd = r.read;
    const summary = `${source} em ${destination}: ${r.planned} a reler; lidos ${rd.ok}, fora do ar ${rd.gone} (${r.broken} quebrados), sem leitura ${rd.unavailable}`;
    if (r.aborted || r.goneSuspicious || r.import?.status === "held") this.logger.warn(`${summary}; interrompida=${r.aborted} suspeita=${r.goneSuspicious} lote=${r.import?.status}`);
    else this.logger.log(summary);
    // A releitura não traz anúncio novo (fotos ficam com a descoberta), mas pode mover o pino.
    if (r.changed || retry) await this.followUps.afterChange(destination, "links", { media: false });
    return r;
  }
}

export type PriceResult = { status: "fresh" } | ({ status: "collected" } & Omit<PriceCollectReport, "meter">);

/**
 * `price.collect` (ADR-0027): busca com datas em rodízio e grava as amostras de preço dos anúncios
 * vinculados; amostra nova pede publicação. Uma coleta por dia (de Brasília): o agendamento e a
 * recuperação da subida não repetem as buscas. Nenhum preço lido em nenhuma busca (bloqueio, página
 * nova) é erro: o job tenta de novo e, esgotadas as tentativas, vira alerta. As amostras anteriores
 * continuam valendo até vencer.
 */
@Injectable()
export class PriceService {
  private readonly logger = new Logger("price.collect");

  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CONFIG) private readonly config: WorkerConfig,
    @Inject(DEPS) private readonly deps: WorkerDeps,
    @Inject(FollowUpService) private readonly followUps: FollowUpService,
  ) {}

  async run({ source, destination }: SourceJobData, { retry = false, now = new Date() }: { retry?: boolean; now?: Date } = {}): Promise<PriceResult> {
    if (await pricesCollectedToday(this.database.db, source, destination, now)) {
      // Nova tentativa depois de gravar: o pedido de publicação pode ter se perdido.
      if (retry) await this.followUps.publish(destination, "precos");
      return { status: "fresh" };
    }
    const log = (line: string) => this.logger.log(`${destination} ${line.trim()}`);
    const { meter: _meter, ...r } = await collectPrices(this.database.db, {
      destination,
      source,
      occupancies: loadDestinationConfig(destination).prices.occupancies,
      openReader: () => this.deps.prices(source, destination, { cacheDir: sourceCacheDir(this.config, destination), log }),
      now,
      log,
    });
    const summary = `${source} em ${destination}: ${r.linked} anúncios vinculados, ${r.searches.length} buscas, ${r.written} amostras gravadas`;
    if (r.empty) throw new Error(`price.collect ${source} in ${destination}: no price read in ${r.searches.length} searches${r.aborted ? " (search interrupted)" : ""}; likely blocked or the search page changed`);
    if (r.aborted) this.logger.warn(`${summary}; interrompida no meio (provável bloqueio)`);
    else this.logger.log(summary);
    if (r.written > 0 || retry) await this.followUps.publish(destination, "precos");
    return { status: "collected", ...r };
  }
}

export type DiscoverResult =
  | { status: "fresh"; lastDiscoveryAt: string }
  | (ReturnType<typeof importSummary> & { records: number; complete: boolean });

/**
 * `ota.discover` (ADR-0017): busca por cidade no Booking ou no Airbnb e importa o lote. Roda quando
 * a última descoberta da fonte no destino (lote promovido ou retido) tem `DISCOVER_EVERY_DAYS` dias ou
 * mais; antes disso, o job termina sem coletar. Assim o agendamento diário e a rodada de recuperação
 * da subida não repetem a coleta (~30 a 45 min por fonte) a cada deploy.
 */
@Injectable()
export class OtaDiscoverService {
  private readonly logger = new Logger("ota.discover");

  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CONFIG) private readonly config: WorkerConfig,
    @Inject(DEPS) private readonly deps: WorkerDeps,
    @Inject(FollowUpService) private readonly followUps: FollowUpService,
  ) {}

  /** Início da última descoberta (não `ota.verify`) da fonte no destino, retida ou promovida. */
  async lastDiscovery(source: VerifiableSource, destination: string): Promise<Date | null> {
    const [row] = await this.database.db
      .select({ at: schema.importRun.startedAt })
      .from(schema.importRun)
      .innerJoin(schema.source, eq(schema.source.id, schema.importRun.sourceId))
      .innerJoin(schema.destination, eq(schema.destination.id, schema.importRun.destinationId))
      .where(and(eq(schema.source.key, source), eq(schema.destination.slug, destination), notLike(schema.importRun.sourceRevision, `${VERIFY_REVISION_PREFIX}%`)))
      .orderBy(desc(schema.importRun.startedAt))
      .limit(1);
    return row?.at ?? null;
  }

  async run({ source, destination }: SourceJobData, { retry = false, now = new Date() }: { retry?: boolean; now?: Date } = {}): Promise<DiscoverResult> {
    const last = await this.lastDiscovery(source, destination);
    if (last && now.getTime() - last.getTime() < DISCOVER_EVERY_DAYS * 86_400_000) {
      // Nova tentativa depois de importar: o pedido de medição, fotos e publicação pode ter se perdido.
      if (retry) await this.followUps.afterChange(destination, "coleta");
      return { status: "fresh", lastDiscoveryAt: last.toISOString() };
    }
    const log = (line: string) => this.logger.log(`${destination} ${line.trim()}`);
    const batch = await this.deps.collect(source, destination, { cacheDir: sourceCacheDir(this.config, destination), log });
    const r = await importBatch(this.database.db, { batch, destinationName: loadDestinationConfig(destination).name, amenities: loadAmenityMap() });
    const head = `${source} em ${destination}: ${batch.records.length} registros, lote ${r.status}`;
    if (r.status === "held") this.logger.warn(`${head}, retido por: ${r.gateFailures.join("; ")}. Depois de conferir: pnpm qe import:promote ${r.runId}`);
    else this.logger.log(`${head} · ${Object.entries(r.counts).map(([k, v]) => `${k}=${v}`).join(" ")}`);
    if (r.status === "promoted") await this.followUps.afterChange(destination, "coleta");
    return { ...importSummary(r), records: batch.records.length, complete: batch.complete };
  }
}

export type DatasetResult = { status: "current"; revision: string } | (ReturnType<typeof importSummary> & { revision: string; records: number });

/**
 * `import.discover` do Cadastur e do Overture (listas completas): confere a revisão publicada (barato)
 * e só baixa e importa revisão que o destino ainda não tem (§4.9: arquivo trimestral, release mensal).
 */
@Injectable()
export class DatasetImportService {
  private readonly logger = new Logger("import.discover");

  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CONFIG) private readonly config: WorkerConfig,
    @Inject(DEPS) private readonly deps: WorkerDeps,
    @Inject(FollowUpService) private readonly followUps: FollowUpService,
  ) {}

  async imported(source: DatasetSource, destination: string, revision: string): Promise<boolean> {
    const [row] = await this.database.db
      .select({ id: schema.importRun.id })
      .from(schema.importRun)
      .innerJoin(schema.source, eq(schema.source.id, schema.importRun.sourceId))
      .innerJoin(schema.destination, eq(schema.destination.id, schema.importRun.destinationId))
      .where(and(eq(schema.source.key, source), eq(schema.destination.slug, destination), eq(schema.importRun.sourceRevision, revision)))
      .limit(1);
    return !!row;
  }

  async run({ source, destination }: DatasetJobData, { retry = false }: { retry?: boolean } = {}): Promise<DatasetResult> {
    const revision = await this.deps.latestRevision(source);
    if (await this.imported(source, destination, revision)) {
      if (retry) await this.followUps.afterChange(destination, "coleta");
      return { status: "current", revision };
    }
    const log = (line: string) => this.logger.log(`${destination} ${line.trim()}`);
    log(`${source}: revisão nova ${revision}`);
    const batch = await this.deps.collect(source, destination, { cacheDir: sourceCacheDir(this.config, destination), log });
    const r = await importBatch(this.database.db, { batch, destinationName: loadDestinationConfig(destination).name, amenities: loadAmenityMap() });
    const head = `${source} ${batch.revision} em ${destination}: ${batch.records.length} registros, lote ${r.status}`;
    if (r.status === "held") this.logger.warn(`${head}, retido por: ${r.gateFailures.join("; ")}. Depois de conferir: pnpm qe import:promote ${r.runId}`);
    else this.logger.log(head);
    if (r.status === "promoted") await this.followUps.afterChange(destination, "coleta");
    return { ...importSummary(r), revision: batch.revision, records: batch.records.length };
  }
}

export interface MediaResult {
  candidates: number;
  waiting: number;
  /** Com o mínimo e sem o teto de fotos: atendidas nesta rodada e ainda na vez depois dela (ADR-0039). */
  topUps: number;
  topUpsLeft: number;
  processed: number;
  approved: number;
  uploads: number;
  megabytes: number;
}

/** `media.ingest` (ADR-0009, ADR-0039): fotos de quem está abaixo do mínimo e, depois, de quem ainda não tem o teto; foto aprovada pede publicação. */
@Injectable()
export class MediaService {
  private readonly logger = new Logger("media.ingest");

  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CONFIG) private readonly config: WorkerConfig,
    @Inject(DEPS) private readonly deps: WorkerDeps,
    @Inject(FollowUpService) private readonly followUps: FollowUpService,
  ) {}

  async run({ destination }: DestinationJobData, { retry = false }: { retry?: boolean } = {}): Promise<MediaResult> {
    const log = (line: string) => this.logger.log(`${destination} ${line.trim()}`);
    const r = await ingestMedia(this.database.db, {
      destination,
      minimum: loadDestinationConfig(destination).publishMinimum.photos,
      ...this.deps.media(this.config, log),
      log,
    });
    const approved = r.properties.reduce((n, p) => n + p.approved, 0);
    const failed = r.properties.filter((p) => p.failures.length).length;
    const left = r.topUp.due - r.topUp.selected;
    const summary = `${destination}: ${r.properties.length} hospedagens lidas (${r.topUp.selected} completando o teto${left ? `, ${left} para as próximas rodadas` : ""}; ${r.waiting} abaixo do mínimo esperando os 7 dias), ${approved} fotos aprovadas, ${r.megabytes} MB`;
    if (failed) this.logger.warn(`${summary}; ${failed} com falha de leitura ou envio (voltam na próxima rodada)`);
    else this.logger.log(summary);
    if (approved > 0 || retry) await this.followUps.publish(destination, "fotos");
    return { candidates: r.candidates, waiting: r.waiting, topUps: r.topUp.selected, topUpsLeft: left, processed: r.properties.length, approved, uploads: r.uploads, megabytes: r.megabytes };
  }
}

/** `measure.route` (ADR-0013): rotas que faltam (ou todas, na varredura); medição nova pede publicação. */
@Injectable()
export class MeasureService {
  private readonly logger = new Logger("measure.route");

  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CONFIG) private readonly config: WorkerConfig,
    @Inject(DEPS) private readonly deps: WorkerDeps,
    @Inject(FollowUpService) private readonly followUps: FollowUpService,
  ) {}

  async run({ destination, refresh = false }: MeasureJobData, { retry = false }: { retry?: boolean } = {}): Promise<Omit<MeasureReport, "anchors">> {
    if (!this.config.orsApiKey) throw new Error("measure.route without ORS_API_KEY");
    const log = (line: string) => this.logger.log(`${destination} ${line.trim()}`);
    const { anchors: _anchors, ...r } = await measureDestination(this.database.db, { destination, router: this.deps.router(this.config.orsApiKey, log), refresh, log });
    const p = r.planned;
    const summary = `${destination}${refresh ? " (varredura)" : ""}: ${p.new + p.moved + p.refresh} pares a medir; ${r.written} medições gravadas, ${r.unchanged} iguais, ${r.absurd} absurdas, ${r.noRoute} sem rota, ${r.failed} falhas`;
    // Cota do ORS esgotada ou chave recusada: o resto fica para o próximo disparo (diário ou por mudança).
    if (r.stopped) this.logger.warn(`${summary}; parou: ${r.stopped} (${r.remaining} pares ficam para depois)`);
    else this.logger.log(summary);
    // Tempo a pé novo entra na descrição: o job só reescreve as hospedagens cujas entradas mudaram.
    if (r.written > 0) await this.followUps.describe(destination);
    if (r.written > 0 || retry) await this.followUps.publish(destination, "medicoes");
    return r;
  }
}

/**
 * `describe.property` (ADR-0036): descrição das hospedagens por IA, só o que mudou (guia, entradas ou
 * modelos). Descrição nova pede publicação; o site só a mostra com `descricao.publicar` no destino.
 * Rodada que parou (chave recusada, crédito esgotado, todas falharam) falha o job: tenta de novo e,
 * esgotadas as tentativas, vira alerta. Descrição reprovada vira `job_event` de erro (alerta do sweeper).
 */
@Injectable()
export class DescribeService {
  private readonly logger = new Logger("describe.property");

  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CONFIG) private readonly config: WorkerConfig,
    @Inject(DEPS) private readonly deps: WorkerDeps,
    @Inject(FollowUpService) private readonly followUps: FollowUpService,
    @Inject(AlertService) private readonly alerts: AlertService,
  ) {}

  async run({ destination }: DescribeJobData, { retry = false }: { retry?: boolean } = {}): Promise<Omit<DescribeReport, "results">> {
    if (!hasDescribeKey(this.config)) throw new Error("describe.property without OPENROUTER_API_KEY or MARITACA_API_KEY");
    const log = (line: string) => this.logger.log(`${destination} ${line.trim()}`);
    const guide = loadDescriptionGuide(destination);
    const { results, ...r } = await describeDestination(this.database.db, {
      destination,
      config: loadDestinationConfig(destination),
      guide,
      // Falta a chave de um provedor que a configuração usa: o job falha e alerta.
      describer: this.deps.describer(this.config.llmKeys, guide, log),
      log,
    });
    const summary = `${destination}: ${r.planned} a escrever (${r.upToDate} em dia, ${r.drafts} em rascunho, ${r.noListingText} sem texto de anúncio, ${r.curated} com resumo); ${r.approved} aprovadas, ${r.rejected} reprovadas, ${r.failed} falhas; US$ ${r.usage.costUsd.toFixed(4)}${r.usage.costUsd > 0 ? ` (${usageLine(r.usageByPass)})` : ""}`;
    if (r.approved + r.rejected > 0 || retry) await this.followUps.publish(destination, "descricoes");
    // Um aviso por rodada com reprovadas, não um por hospedagem: na primeira rodada seriam dezenas.
    if (r.rejected > 0) await this.alerts.raise(rejectedSummary(destination, r, results, new Date()));
    if (r.stopped) throw new Error(`${summary}; parou: ${r.stopped}`);
    this.logger.log(summary);
    return r;
  }
}

/** Resumo das reprovadas de uma rodada, com os motivos mais comuns. Chave por rodada: cada uma avisa. */
export function rejectedSummary(destination: string, r: Omit<DescribeReport, "results">, results: DescribeReport["results"], now: Date): AlertInput {
  const rejected = results.filter((x) => x.status === "rejected");
  const reasons = new Map<string, number>();
  for (const x of rejected) for (const f of new Set(x.attempts.at(-1)?.reject.map((f) => f.code) ?? [])) reasons.set(f, (reasons.get(f) ?? 0) + 1);
  const top = [...reasons].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5);
  const slugs = rejected.map((x) => x.slug);
  return {
    key: alertKey("describe_rejected", destination, now.toISOString()),
    level: "warn",
    title: `Descrição por IA: ${r.rejected} reprovada(s) e ${r.approved} aprovada(s)`,
    body: [
      top.length ? `Motivos mais comuns: ${top.map(([code, n]) => `${code} (${n})`).join(", ")}.` : "",
      `Ficam sem descrição: ${slugs.slice(0, 15).join(", ")}${slugs.length > 15 ? ` e mais ${slugs.length - 15}` : ""}.`,
      `Gasto da rodada: US$ ${r.usage.costUsd.toFixed(2)}. Para ler: pnpm qe describe ${destination} --dry-run --slug <slug> --out amostra.md`,
    ]
      .filter(Boolean)
      .join(" "),
    destination,
    data: { rejected: r.rejected, approved: r.approved, slugs },
  };
}

/**
 * `reviews.refresh` (ADR-0033): notas e comentários do Google Maps e o resumo por IA. Saldo, chave ou teto
 * de gasto param a rodada e viram alerta: sozinho isso não se resolve.
 */
@Injectable()
export class ReviewsService {
  private readonly logger = new Logger("reviews.refresh");

  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CONFIG) private readonly config: WorkerConfig,
    @Inject(DEPS) private readonly deps: WorkerDeps,
    @Inject(FollowUpService) private readonly followUps: FollowUpService,
    @Inject(AlertService) private readonly alerts: AlertService,
  ) {}

  async run({ destination }: DestinationJobData, { retry = false }: { retry?: boolean } = {}): Promise<RefreshReviewsReport> {
    if (!this.config.reviews) throw new Error("reviews.refresh without DATAFORSEO_* and OPENROUTER_API_KEY");
    const log = (line: string) => this.logger.log(`${destination} ${line.trim()}`);
    const r = await refreshReviews(this.database.db, { config: loadDestinationConfig(destination), guide: loadReviewGuide(), ...this.deps.reviews(this.config.reviews, log), log });
    const s = r.summaries;
    this.logger.log(
      `${destination}: ${r.enrolled} de ${r.candidates} hospedagens no Google Maps; ${r.read} lidas, resumos ${s.approved} aprovados, ${s.rejected} reprovados, ${s.insufficient} sem comentários; ${r.failed} falhas; US$ ${(r.googleUsd + r.llmUsd).toFixed(3)}`,
    );
    if (r.changed || retry) await this.followUps.publish(destination, "avaliacoes");
    if (r.stopped)
      await this.alerts.raise({ key: alertKey("reviews_stopped", destination), level: "warn", title: "Google Maps: a rodada parou antes do fim", body: `${r.stopped}. O que já foi lido está gravado; o resto fica para amanhã.`, destination });
    if (r.pending.length)
      await this.alerts.raise({
        key: alertKey("reviews_pending", destination),
        level: "warn",
        title: `Google Maps: ${r.pending.length} hospedagem(ns) para confirmar`,
        body: `${r.pending.map((p) => `${p.name} → ${p.title}`).join("; ")}. Decida com pnpm qe reviews:match ${destination}`.slice(0, 900),
        destination,
      });
    return r;
  }
}

/**
 * `news.daily` (ADR-0038): a notícia do dia. Avisa o site em toda rodada, mesmo sem notícia nova: é o que
 * põe no ar a notícia com data marcada para hoje. Notícia escrita vira aviso no Telegram, com o link e o
 * comando que a tira do ar, porque ninguém a lê antes.
 */
@Injectable()
export class NewsService {
  private readonly logger = new Logger("news.daily");

  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CONFIG) private readonly config: WorkerConfig,
    @Inject(DEPS) private readonly deps: WorkerDeps,
    @Inject(AlertService) private readonly alerts: AlertService,
  ) {}

  async run({ destination, catchUp }: NewsJobData, now = new Date()): Promise<DailyNewsReport | { status: "too_early" }> {
    if (!this.config.llmKeys.openrouter) throw new Error("news.daily without OPENROUTER_API_KEY");
    const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: TIMEZONE, hour: "2-digit", hourCycle: "h23" }).format(now));
    if (catchUp && hour <= NEWS_HOUR) return { status: "too_early" };
    const log = (line: string) => this.logger.log(`${destination} ${line.trim()}`);
    const r = await publishDailyNews(this.database.db, { config: loadDestinationConfig(destination), guide: loadNewsGuide(), ...this.deps.news(this.config, log), now, log });
    this.logger.log(`${destination}: ${r.status}${r.story ? ` "${r.story.title}"` : ""}; ${r.found} páginas novas, ${r.read} lidas; US$ ${r.costUsd.toFixed(4)}${r.reasons.length ? `; ${r.reasons.join("; ").slice(0, 600)}` : ""}`);
    if (r.status === "published" && r.story) {
      const site = getGuideByDestination(destination);
      const origin = site && siteOrigin(site, this.config.env);
      await this.alerts.raise({
        key: alertKey("news_published", destination, r.day),
        level: "warn",
        title: `Notícia publicada: ${r.story.title}`,
        body: `${origin ?? ""}/noticias/${r.story.slug} · Para tirar do ar: pnpm qe news:withdraw ${destination} ${r.story.slug}`,
        destination,
      });
    }
    if (this.config.revalidate) await revalidateNews(destination, this.config.revalidate);
    return r;
  }
}

/** Publicação do destino e revalidação do site (as mesmas funções da CLI). */
@Injectable()
export class PublishService {
  private readonly logger = new Logger("publish");

  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CONFIG) private readonly config: WorkerConfig,
    @Inject(FollowUpService) private readonly followUps: FollowUpService,
  ) {}

  async publish({ destination, reason }: PublishJobData): Promise<PublishReport> {
    const r = await publishDestination(this.database.db, {
      destination,
      config: loadDestinationConfig(destination),
      reason,
      mediaBaseUrl: this.config.mediaBaseUrl,
      minIntervalMs: this.config.publishDelayMs,
    });
    const d = r.counts.diff;
    const head = `${destination}: ${r.status}${r.publicationId ? ` → versão ${r.publicationId}` : ""}`;
    if (r.status === "held_after_undo") this.logger.warn(`${head}: a versão no ar foi desfeita; a publicação automática espera um publish --force`);
    else this.logger.log(`${head} · publicadas ${r.counts.published}, rascunhos ${r.counts.draftTotal} · +${d.addedTotal} −${d.removedTotal} ~${d.changed}`);
    if (r.status === "published") await this.revalidate();
    // A descrição por IA só é escrita para quem está no ar (ADR-0036): hospedagem que acabou de entrar pede a sua.
    if (r.status === "published" && d.addedTotal > 0) await this.followUps.describe(destination);
    return r;
  }

  /** Envia as revalidações pendentes. Sem endereço do site configurado, ficam no banco (teto de 24 h do ISR). */
  async revalidate(): Promise<RevalidateReport | null> {
    if (!this.config.revalidate) return null;
    const r = await sendPendingRevalidations(this.database.db, this.config.revalidate);
    if (r.attempted) this.logger.log(`revalidação: ${r.confirmed.length} confirmada(s), ${r.failed.length} falha(s), ${r.waiting} aguardando`);
    for (const f of r.failed) this.logger.warn(`revalidação falhou (${f.tags.join(",")}): ${f.error}`);
    return r;
  }
}

interface JobTemplate {
  name: string;
  data: unknown;
  opts?: JobsOptions;
}

/** O que cada fila deve ter: agendamentos (recriados na subida) e jobs de recuperação. */
export interface SchedulePlan {
  schedulers: Record<string, { id: string; repeat: Omit<RepeatOptions, "key">; template: JobTemplate }[]>;
  /** Rodadas já na subida (o worker pode ter ficado fora no horário). Cada uma decide sozinha se há o que fazer. */
  catchUps: Record<string, JobTemplate[]>;
}

/**
 * Agendamentos por destino (§4.9), sem Redis (testável). Medição e fotos só com o ORS e o R2; descrição
 * por IA só com a chave de um provedor de modelo; Google Maps só nos destinos de `reviews` (os que o
 * ligam no destino.yaml, com as chaves configuradas). Sem coleta (`QE_COLLECT=off`), só a publicação de
 * conferência, a revalidação e os alertas.
 *
 * Recuperação na subida: `ota.verify` (só relê links vencendo), `ota.discover` (só coleta se a última
 * tem 6 dias ou mais), `price.collect` (só se ainda não coletou hoje), Cadastur e Overture (só baixam revisão nova), medição e fotos (só o que falta).
 * Cada uma com id de deduplicação: subir duas vezes seguidas não enfileira duas.
 */
export function schedulePlan(destinations: string[], features: { media: boolean; measure: boolean; describe?: boolean; reviews?: string[]; news?: string[]; collect?: boolean }): SchedulePlan {
  const plan: SchedulePlan = { schedulers: {}, catchUps: {} };
  for (const q of Object.values(QUEUES)) {
    plan.schedulers[q] = [];
    plan.catchUps[q] = [];
  }
  const cron = (pattern: string) => ({ pattern, tz: TIMEZONE });
  const collect = features.collect ?? true;
  for (const destination of destinations) {
    plan.schedulers[QUEUES.publish]!.push({
      id: publishDailySchedulerId(destination),
      repeat: cron(PUBLISH_DAILY_CRON),
      template: { name: JOBS.publishDestination, data: { destination, reason: "rotina" } satisfies PublishJobData, opts: PUBLISH_DAILY_OPTS },
    });
    if (!collect) continue;
    for (const source of VERIFIABLE_SOURCES) {
      const q = SOURCE_QUEUE[source];
      const data: SourceJobData = { source, destination };
      plan.schedulers[q]!.push(
        { id: verifySchedulerId(source, destination), repeat: cron(VERIFY_CRON[source]), template: { name: JOBS.otaVerify, data, opts: VERIFY_JOB_OPTS } },
        { id: discoverSchedulerId(source, destination), repeat: cron(DISCOVER_CRON), template: { name: JOBS.otaDiscover, data, opts: COLLECT_JOB_OPTS } },
      );
      plan.catchUps[q]!.push(
        { name: JOBS.otaDiscover, data, opts: { ...COLLECT_JOB_OPTS, deduplication: { id: discoverCatchUpId(source, destination) } } },
        { name: JOBS.otaVerify, data, opts: { ...VERIFY_JOB_OPTS, deduplication: { id: verifyCatchUpId(source, destination) } } },
      );
    }
    for (const source of PRICE_SOURCES) {
      const q = SOURCE_QUEUE[source];
      const data: SourceJobData = { source, destination };
      plan.schedulers[q]!.push({ id: priceSchedulerId(source, destination), repeat: cron(PRICE_CRON), template: { name: JOBS.priceCollect, data, opts: VERIFY_JOB_OPTS } });
      plan.catchUps[q]!.push({ name: JOBS.priceCollect, data, opts: { ...VERIFY_JOB_OPTS, deduplication: { id: priceCatchUpId(source, destination) } } });
    }
    for (const source of DATASET_SOURCES) {
      const data: DatasetJobData = { source, destination };
      plan.schedulers[QUEUES.datasets]!.push({ id: datasetSchedulerId(source, destination), repeat: cron(DATASETS_CRON), template: { name: JOBS.importDiscover, data, opts: COLLECT_JOB_OPTS } });
      plan.catchUps[QUEUES.datasets]!.push({ name: JOBS.importDiscover, data, opts: { ...COLLECT_JOB_OPTS, deduplication: { id: datasetCatchUpId(source, destination) } } });
    }
    if (features.media) {
      const data: DestinationJobData = { destination };
      plan.schedulers[QUEUES.sourceBooking]!.push({ id: mediaSchedulerId(destination), repeat: cron(MEDIA_CRON), template: { name: JOBS.mediaIngest, data, opts: FOLLOW_UP_JOB_OPTS } });
      plan.catchUps[QUEUES.sourceBooking]!.push(mediaJob(destination, 0));
    }
    if (features.measure) {
      plan.schedulers[QUEUES.measure]!.push(
        { id: measureSchedulerId(destination), repeat: cron(MEASURE_CRON), template: { name: JOBS.measureRoute, data: { destination } satisfies MeasureJobData, opts: FOLLOW_UP_JOB_OPTS } },
        {
          id: measureRefreshSchedulerId(destination),
          repeat: cron(MEASURE_REFRESH_CRON),
          template: { name: JOBS.measureRoute, data: { destination, refresh: true } satisfies MeasureJobData, opts: FOLLOW_UP_JOB_OPTS },
        },
      );
      plan.catchUps[QUEUES.measure]!.push(measureJob(destination, 0));
    }
    if (features.describe) {
      plan.schedulers[QUEUES.describe]!.push({
        id: describeSchedulerId(destination),
        repeat: cron(DESCRIBE_CRON),
        template: { name: JOBS.describeProperty, data: { destination } satisfies DescribeJobData, opts: FOLLOW_UP_JOB_OPTS },
      });
      plan.catchUps[QUEUES.describe]!.push(describeJob(destination, 0));
    }
    if (features.reviews?.includes(destination)) {
      const data: DestinationJobData = { destination };
      plan.schedulers[QUEUES.reviews]!.push({ id: reviewsSchedulerId(destination), repeat: cron(REVIEWS_CRON), template: { name: JOBS.reviewsRefresh, data, opts: COLLECT_JOB_OPTS } });
      plan.catchUps[QUEUES.reviews]!.push({ name: JOBS.reviewsRefresh, data, opts: { ...COLLECT_JOB_OPTS, deduplication: { id: reviewsCatchUpId(destination) } } });
    }
    if (features.news?.includes(destination)) {
      const data: NewsJobData = { destination };
      plan.schedulers[QUEUES.news]!.push({ id: newsSchedulerId(destination), repeat: cron(NEWS_CRON), template: { name: JOBS.newsDaily, data, opts: FOLLOW_UP_JOB_OPTS } });
      plan.catchUps[QUEUES.news]!.push({ name: JOBS.newsDaily, data: { ...data, catchUp: true } satisfies NewsJobData, opts: { ...FOLLOW_UP_JOB_OPTS, deduplication: { id: newsCatchUpId(destination) } } });
    }
  }
  plan.schedulers[QUEUES.publish]!.push({ id: REVALIDATE_SCHEDULER_ID, repeat: { every: REVALIDATE_EVERY_MS }, template: { name: JOBS.publishRevalidate, data: {} } });
  // Alertas: a cada minuto e na subida (o que ficou pendente com o worker fora).
  const notify = notifyJob();
  plan.schedulers[QUEUES.ops]!.push({ id: NOTIFY_SCHEDULER_ID, repeat: { every: NOTIFY_EVERY_MS }, template: { name: notify.name, data: notify.data, opts: { removeOnComplete: notify.opts.removeOnComplete, removeOnFail: notify.opts.removeOnFail } } });
  plan.catchUps[QUEUES.ops]!.push(notify);
  return plan;
}

export interface ScheduleReport {
  destinations: string[];
  /** Agendamentos que não estavam no Redis, por fila (na subida, inclui os novos do deploy). */
  missing: Record<string, string[]>;
  removed: Record<string, string[]>;
}

/**
 * Agendamentos (os do BullMQ ficam no Redis, ADR-0007), concorrência global 1 em cada fila e as
 * rodadas de recuperação.
 *
 * - Na subida: grava todos os agendamentos do plano (o template pode ter mudado no deploy), remove o
 *   que não está mais no plano (destino que saiu, job desligado) e roda a recuperação de cada fila.
 * - No `sweeper.reconcile` (a cada 15 min): só recria o que falta (Redis que perdeu os dados, destino
 *   novo no banco) e roda a recuperação da fila onde faltava algo. Não remove nada: no deploy, o
 *   contêiner antigo ainda pode rodar uma rodada com o plano anterior.
 */
@Injectable()
export class SchedulesService implements OnApplicationBootstrap {
  private readonly logger = new Logger("schedules");
  readonly queues: Record<string, Queue>;
  /** Subida terminada neste processo; antes disso, o sweeper não mexe nos agendamentos. */
  ready = false;

  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CONFIG) private readonly config: WorkerConfig,
    @InjectQueue(QUEUES.sourceBooking) sourceBooking: Queue,
    @InjectQueue(QUEUES.sourceAirbnb) sourceAirbnb: Queue,
    @InjectQueue(QUEUES.datasets) datasets: Queue,
    @InjectQueue(QUEUES.measure) measure: Queue,
    @InjectQueue(QUEUES.describe) describe: Queue,
    @InjectQueue(QUEUES.reviews) reviews: Queue,
    @InjectQueue(QUEUES.news) news: Queue,
    @InjectQueue(QUEUES.publish) publish: Queue,
    @InjectQueue(QUEUES.ops) ops: Queue,
  ) {
    this.queues = {
      [QUEUES.sourceBooking]: sourceBooking,
      [QUEUES.sourceAirbnb]: sourceAirbnb,
      [QUEUES.datasets]: datasets,
      [QUEUES.measure]: measure,
      [QUEUES.describe]: describe,
      [QUEUES.reviews]: reviews,
      [QUEUES.news]: news,
      [QUEUES.publish]: publish,
      [QUEUES.ops]: ops,
    };
  }

  /** Destinos com configuração no repositório e já criados no banco (por uma importação). */
  async destinations(): Promise<string[]> {
    const rows = await this.database.db.select({ slug: schema.destination.slug }).from(schema.destination);
    const inDb = new Set(rows.map((r) => r.slug));
    return listDestinationSlugs().filter((d) => inDb.has(d));
  }

  async apply({ boot }: { boot: boolean }): Promise<ScheduleReport> {
    const destinations = await this.destinations();
    const reviews = this.config.reviews ? destinations.filter((d) => loadDestinationConfig(d).googleReviews) : [];
    const news = this.config.llmKeys.openrouter ? destinations.filter((d) => loadDestinationConfig(d).news) : [];
    const plan = schedulePlan(destinations, { media: !!this.config.r2, measure: !!this.config.orsApiKey, describe: hasDescribeKey(this.config), reviews, news, collect: this.config.collect });
    const report: ScheduleReport = { destinations, missing: {}, removed: {} };
    for (const [name, queue] of Object.entries(this.queues)) {
      await queue.setGlobalConcurrency(1);
      const existing = new Set((await queue.getJobSchedulers()).map((s) => s.key));
      const wanted = plan.schedulers[name] ?? [];
      const missing = wanted.filter((s) => !existing.has(s.id));
      for (const s of boot ? wanted : missing) await queue.upsertJobScheduler(s.id, s.repeat, s.template);
      if (missing.length) report.missing[name] = missing.map((s) => s.id);
      if (boot) {
        const ids = new Set(wanted.map((s) => s.id));
        for (const key of existing)
          if (!ids.has(key)) {
            await queue.removeJobScheduler(key);
            (report.removed[name] ??= []).push(key);
            this.logger.log(`agendamento removido: ${key} (${name})`);
          }
      }
      if (boot || missing.length) for (const job of plan.catchUps[name] ?? []) await queue.add(job.name, job.data, job.opts);
    }
    return report;
  }

  async onApplicationBootstrap() {
    const { destinations } = await this.apply({ boot: true });
    this.ready = true;
    const off = [
      !this.config.collect && "coleta das fontes, fotos, medição, Google Maps, descrição por IA e notícias (QE_COLLECT=off)",
      this.config.collect && !this.config.orsApiKey && "medição (sem ORS_API_KEY)",
      this.config.collect && !this.config.r2 && "fotos (sem as variáveis R2_*)",
      this.config.collect && !this.config.reviews && "Google Maps (sem DATAFORSEO_* e OPENROUTER_API_KEY)",
      this.config.collect && !hasDescribeKey(this.config) && "descrição por IA (sem OPENROUTER_API_KEY nem MARITACA_API_KEY)",
      this.config.collect && !this.config.llmKeys.openrouter && "notícias do dia (sem OPENROUTER_API_KEY)",
      !this.config.telegram && "alertas no Telegram (sem TELEGRAM_*; só no log)",
      !this.config.healthcheckUrl && "vigia externo (sem HEALTHCHECK_PING_URL)",
    ].filter(Boolean);
    this.logger.log(`agendado para ${destinations.join(", ") || "nenhum destino"}${off.length ? `; desligado: ${off.join(", ")}` : ""} (${TIMEZONE})`);
  }
}

export interface SweepReport {
  /** Agendamentos recriados, por fila (`null`: a subida deste processo ainda não terminou). */
  recreated: Record<string, string[]> | null;
  /** Destinos cujo pedido de publicação se perdeu e foi feito de novo. */
  republished: string[];
  /** Destinos reprocessados por regra nova de resolução (`RESOLVER_REVISION`), com publicação pedida. */
  reprocessed: string[];
  /** Alertas de estado abertos agora, abertos nesta rodada e resolvidos nesta rodada. */
  open: number;
  opened: string[];
  resolved: string[];
}

/**
 * `sweeper.reconcile` (§4.9): confere o que nenhum job confere. Uma rodada a cada 15 min, disparada
 * por um relógio do processo (não pelo Redis) e rodada na fila `ops`:
 *
 * 1. Agendamentos: recria o que sumiu do Redis. Se sumiu um agendamento que existe desde a subida
 *    (`GLOBAL_SCHEDULERS`), o Redis perdeu os dados: vira alerta.
 * 2. Publicação: pedido gravado no banco e não atendido depois da janela (o pedido se perdeu entre o
 *    banco e a fila) é feito de novo.
 * 3. Alertas de estado (`@qe/ops`, ADR-0024): lote retido, erro registrado por um job, revalidação sem
 *    confirmação, publicação parada depois de um desfazer, listas abaixo do mínimo, links envelhecendo
 *    e fila parada. Abre o que apareceu e resolve o que acabou.
 * 4. Vigia: manda o sinal de vida ao Healthchecks.io; rodada que falhou manda `/fail`. Como o sinal sai
 *    no fim da rodada, ele prova o ciclo inteiro: relógio, Redis, consumidor e banco.
 */
@Injectable()
export class SweeperService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger("sweeper.reconcile");
  private timer?: NodeJS.Timeout;

  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CONFIG) private readonly config: WorkerConfig,
    @Inject(DEPS) private readonly deps: WorkerDeps,
    @Inject(SchedulesService) private readonly schedules: SchedulesService,
    @Inject(FollowUpService) private readonly followUps: FollowUpService,
    @Inject(AlertService) private readonly alerts: AlertService,
  ) {}

  onApplicationBootstrap() {
    void this.enqueue();
    this.timer = setInterval(() => void this.enqueue(), SWEEP_EVERY_MS);
    this.timer.unref();
  }

  onApplicationShutdown() {
    clearInterval(this.timer);
  }

  /** Pede uma rodada. Redis fora do ar: fica no log, e o vigia avisa pela falta do sinal. */
  async enqueue() {
    try {
      const job = sweeperJob();
      await this.schedules.queues[QUEUES.ops]!.add(job.name, job.data, job.opts);
    } catch (e) {
      this.logger.warn(`rodada não entrou na fila: ${(e as Error).message}`);
    }
  }

  async run(now = new Date()): Promise<SweepReport> {
    try {
      const report = await this.reconcile(now);
      const parts = [
        `${report.open} alerta(s) de estado aberto(s)`,
        report.opened.length && `${report.opened.length} novo(s)`,
        report.resolved.length && `${report.resolved.length} resolvido(s)`,
        report.republished.length && `publicação pedida de novo: ${report.republished.join(", ")}`,
        report.recreated && Object.keys(report.recreated).length && `agendamentos recriados: ${Object.values(report.recreated).flat().length}`,
      ].filter(Boolean);
      const summary = parts.join("; ");
      if (report.opened.length || report.resolved.length || report.republished.length) this.logger.log(summary);
      await this.heartbeat("ok", summary);
      return report;
    } catch (e) {
      await this.heartbeat("fail", `rodada falhou: ${(e as Error).message}`);
      throw e;
    }
  }

  private async heartbeat(status: "ok" | "fail", body: string) {
    if (!this.config.healthcheckUrl) return;
    const r = await this.deps.heartbeat(this.config.healthcheckUrl, status, `[${this.config.env}] ${body}`);
    if (!r.ok) this.logger.warn(`sinal ao vigia não foi (${status}): ${r.error}`);
  }

  private async reconcile(now: Date): Promise<SweepReport> {
    const db = this.database.db;
    // 1. Agendamentos.
    let recreated: SweepReport["recreated"] = null;
    if (this.schedules.ready) {
      recreated = (await this.schedules.apply({ boot: false })).missing;
      const lost = Object.values(recreated).flat();
      if (lost.length) this.logger.warn(`agendamentos recriados: ${lost.join(", ")}`);
      const global = lost.filter((id) => GLOBAL_SCHEDULERS.includes(id));
      if (global.length)
        await this.alerts.raise({
          key: alertKey("schedules_lost"),
          level: "warn",
          title: "Agendamentos recriados: o Redis perdeu os dados",
          body: `${lost.length} agendamento(s) recriado(s) pelo sweeper, com as rodadas de recuperação. Confira o AOF e o volume do Redis (ADR-0007).`,
          data: { recreated },
        });
    }

    // 2. Pedido de publicação perdido.
    const republished: string[] = [];
    for (const lost of await lostPublishRequests(db, { now, olderThanMs: this.config.publishDelayMs + LOST_PUBLISH_GRACE_MS })) {
      this.logger.warn(`${lost.destination}: pedido de publicação de ${lost.requestedAt.toISOString()} sem atendimento; pedindo de novo`);
      await this.followUps.publish(lost.destination, "rotina");
      republished.push(lost.destination);
    }

    // 3. Regra nova de resolução (ADR-0032): refaz pelo bruto e resolve de novo as hospedagens da
    // revisão anterior, com ou sem coleta, e pede a publicação. Depois da primeira rodada, não há o
    // que fazer até a próxima regra.
    const reprocessed: string[] = [];
    for (const destination of await staleDestinations(db)) {
      const r = await reprocessDestination(db, { destination, now, log: (l) => this.logger.log(l) });
      if (r.properties) {
        await this.followUps.publish(destination, "rotina");
        reprocessed.push(destination);
      }
    }

    // 4. Alertas de estado.
    // Sem coleta, nada relê os links: o envelhecimento deles não é alerta neste ambiente.
    const state = await runStateChecks(db, { now, skip: this.config.collect ? [] : COLLECTION_CHECKS });
    for (const f of state.failed) this.logger.error(`checagem ${f.check} falhou: ${f.error}`);
    const queues = await this.queueAlerts(now);
    const sync = await syncStateAlerts(db, { alerts: [...state.alerts, ...queues], checks: [...state.checked, "queue_stuck"], now });
    if (sync.opened.length) {
      try {
        const job = notifyJob();
        await this.schedules.queues[QUEUES.ops]!.add(job.name, job.data, job.opts);
      } catch (e) {
        this.logger.warn(`pedido de envio não entrou na fila (vai no envio agendado): ${(e as Error).message}`);
      }
    }
    if (state.failed.length) throw new Error(`checagens que falharam: ${state.failed.map((f) => `${f.check} (${f.error})`).join("; ")}`);
    return { recreated, republished, reprocessed, open: state.alerts.length + queues.length, opened: sync.opened, resolved: sync.resolved };
  }

  /** Fila parada: job rodando há mais de 3 h, ou pronto e esperando há mais de 3 h. */
  private async queueAlerts(now: Date): Promise<AlertInput[]> {
    const out: AlertInput[] = [];
    for (const [name, queue] of Object.entries(this.schedules.queues)) {
      const [active, waiting] = await Promise.all([queue.getJobs(["active"], 0, 19, true), queue.getJobs(["waiting", "prioritized"], 0, 49, true)]);
      const alert = stuckQueueAlert(name, { active: active as QueuedJob[], waiting: waiting as QueuedJob[] }, now);
      if (alert) out.push(alert);
    }
    return out;
  }
}

/**
 * Esvazia as filas de antes da fila por fonte (`ota-verify-*`): tira os agendamentos e os jobs à
 * espera, que não têm mais consumidor. O job em andamento no contêiner antigo (deploy) termina lá.
 * Pode sair depois que o staging subir com esta versão (produção ainda não existe).
 */
@Injectable()
export class LegacyQueuesCleanup implements OnApplicationBootstrap {
  private readonly logger = new Logger("schedules");

  constructor(@Inject(CONFIG) private readonly config: WorkerConfig) {}

  async onApplicationBootstrap() {
    for (const name of LEGACY_QUEUES) {
      const queue = new Queue(name, { connection: bullConnection(this.config.redisUrl), prefix: "qe" });
      try {
        const schedulers = await queue.getJobSchedulers();
        for (const s of schedulers) await queue.removeJobScheduler(s.key);
        const waiting = await queue.getJobCountByTypes("waiting", "delayed", "prioritized");
        if (!schedulers.length && !waiting) continue;
        await queue.drain(true);
        this.logger.log(`fila antiga ${name} esvaziada: ${schedulers.length} agendamento(s), ${waiting} job(s) à espera`);
      } catch (e) {
        this.logger.warn(`fila antiga ${name}: ${(e as Error).message}`);
      } finally {
        await queue.close();
      }
    }
  }
}
