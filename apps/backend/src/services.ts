import { InjectQueue } from "@nestjs/bullmq";
import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from "@nestjs/common";
import { Queue, type JobsOptions, type RepeatOptions } from "bullmq";
import { and, desc, eq, notLike } from "drizzle-orm";
import { listDestinationSlugs, loadAmenityMap, loadDestinationConfig } from "@qe/content";
import { createDb, schema, type AnyDatabase } from "@qe/db";
import type { PublicationReason } from "@qe/db/schema";
import { importBatch, verifyListings, type ImportReport, type VerifiableSource, type VerifyReport } from "@qe/ingest";
import { measureDestination, orsRouter, type MeasureReport, type Router } from "@qe/measure";
import { ingestMedia, r2Store, type MediaIngestInput, type MediaStore } from "@qe/media";
import { dispatchAlerts, logNotifier, raiseAlert, telegramNotifier, type AlertInput, type DispatchReport, type Notifier } from "@qe/ops";
import { publishDestination, sendPendingRevalidations, type PublishReport, type RevalidateReport } from "@qe/publish";
import { ADAPTERS, VERIFY_REVISION_PREFIX, airbnb, booking, type CollectContext, type ListingReader, type SourceBatch } from "@qe/sources";
import { sourceCacheDir, type WorkerConfig } from "./config";
import {
  DATASETS_CRON,
  DATASET_SOURCES,
  DISCOVER_CRON,
  DISCOVER_EVERY_DAYS,
  COLLECT_JOB_OPTS,
  FOLLOW_UP_JOB_OPTS,
  JOBS,
  LEGACY_QUEUES,
  MEASURE_CRON,
  MEASURE_REFRESH_CRON,
  MEDIA_CRON,
  NOTIFY_EVERY_MS,
  NOTIFY_SCHEDULER_ID,
  PUBLISH_DAILY_CRON,
  PUBLISH_DAILY_OPTS,
  QUEUES,
  REVALIDATE_EVERY_MS,
  REVALIDATE_SCHEDULER_ID,
  SOURCE_QUEUE,
  TIMEZONE,
  VERIFIABLE_SOURCES,
  VERIFY_CRON,
  VERIFY_JOB_OPTS,
  datasetCatchUpId,
  datasetSchedulerId,
  discoverCatchUpId,
  discoverSchedulerId,
  measureJob,
  measureRefreshSchedulerId,
  measureSchedulerId,
  mediaJob,
  mediaSchedulerId,
  notifyJob,
  publishDailySchedulerId,
  publishJob,
  verifyCatchUpId,
  verifySchedulerId,
  type DatasetJobData,
  type DatasetSource,
  type DestinationJobData,
  type MeasureJobData,
  type PublishJobData,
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
 * - `listings`: leitor de anúncios do `ota.verify`.
 * - `collect`: coleta de uma fonte (descoberta ou lista completa); `latestRevision`: revisão publicada.
 * - `media`: leitores de fotos e o R2; `router`: o ORS.
 * - `notifier`: canal dos alertas (Telegram; sem ele, o log).
 */
export interface WorkerDeps {
  listings(source: VerifiableSource, destination: string, ctx: { cacheDir: string; log: Log }): Promise<ListingReader>;
  collect(source: VerifiableSource | DatasetSource, destination: string, ctx: CollectContext): Promise<SourceBatch>;
  latestRevision(source: DatasetSource): Promise<string>;
  media(config: WorkerConfig, log: Log): { store: MediaStore; readers: MediaIngestInput["readers"] };
  router(apiKey: string, log: Log): Router;
  notifier(config: WorkerConfig, log: Log): Notifier;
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
  notifier: (config, log) => (config.telegram ? telegramNotifier(config.telegram) : logNotifier(log)),
};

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
    @Inject(CONFIG) private readonly config: WorkerConfig,
    @InjectQueue(QUEUES.publish) private readonly publishQueue: Queue,
    @InjectQueue(QUEUES.measure) private readonly measureQueue: Queue,
    @InjectQueue(QUEUES.sourceBooking) private readonly mediaQueue: Queue,
  ) {}

  async afterChange(destination: string, reason: PublicationReason, { measure = true, media = true }: { measure?: boolean; media?: boolean } = {}) {
    if (measure && this.config.orsApiKey) {
      const job = measureJob(destination);
      await this.measureQueue.add(job.name, job.data, job.opts);
    }
    if (media && this.config.r2) {
      const job = mediaJob(destination);
      await this.mediaQueue.add(job.name, job.data, job.opts);
    }
    await this.publish(destination, reason);
  }

  async publish(destination: string, reason: PublicationReason) {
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
  processed: number;
  approved: number;
  uploads: number;
  megabytes: number;
}

/** `media.ingest` (ADR-0009): fotos de quem está abaixo do mínimo; foto aprovada pede publicação. */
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
    const summary = `${destination}: ${r.properties.length} hospedagens lidas (${r.waiting} esperando os 7 dias), ${approved} fotos aprovadas, ${r.megabytes} MB`;
    if (failed) this.logger.warn(`${summary}; ${failed} com falha de leitura ou envio (voltam na próxima rodada)`);
    else this.logger.log(summary);
    if (approved > 0 || retry) await this.followUps.publish(destination, "fotos");
    return { candidates: r.candidates, waiting: r.waiting, processed: r.properties.length, approved, uploads: r.uploads, megabytes: r.megabytes };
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
    if (r.written > 0 || retry) await this.followUps.publish(destination, "medicoes");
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
 * Agendamentos por destino (§4.9), sem Redis (testável). Medição e fotos só com o ORS e o R2.
 *
 * Recuperação na subida: `ota.verify` (só relê links vencendo), `ota.discover` (só coleta se a última
 * tem 6 dias ou mais), Cadastur e Overture (só baixam revisão nova), medição e fotos (só o que falta).
 * Cada uma com id de deduplicação: subir duas vezes seguidas não enfileira duas.
 */
export function schedulePlan(destinations: string[], features: { media: boolean; measure: boolean }): SchedulePlan {
  const plan: SchedulePlan = { schedulers: {}, catchUps: {} };
  for (const q of Object.values(QUEUES)) {
    plan.schedulers[q] = [];
    plan.catchUps[q] = [];
  }
  const cron = (pattern: string) => ({ pattern, tz: TIMEZONE });
  for (const destination of destinations) {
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
    plan.schedulers[QUEUES.publish]!.push({
      id: publishDailySchedulerId(destination),
      repeat: cron(PUBLISH_DAILY_CRON),
      template: { name: JOBS.publishDestination, data: { destination, reason: "rotina" } satisfies PublishJobData, opts: PUBLISH_DAILY_OPTS },
    });
  }
  plan.schedulers[QUEUES.publish]!.push({ id: REVALIDATE_SCHEDULER_ID, repeat: { every: REVALIDATE_EVERY_MS }, template: { name: JOBS.publishRevalidate, data: {} } });
  // Alertas: a cada minuto e na subida (o que ficou pendente com o worker fora).
  const notify = notifyJob();
  plan.schedulers[QUEUES.ops]!.push({ id: NOTIFY_SCHEDULER_ID, repeat: { every: NOTIFY_EVERY_MS }, template: { name: notify.name, data: notify.data, opts: { removeOnComplete: notify.opts.removeOnComplete, removeOnFail: notify.opts.removeOnFail } } });
  plan.catchUps[QUEUES.ops]!.push(notify);
  return plan;
}

/**
 * Agendamentos na subida (os do BullMQ ficam no Redis; recriá-los a cada subida cobre a perda do
 * Redis, ADR-0007), concorrência global 1 em cada fila e as rodadas de recuperação. Agendamento que
 * não está no plano (destino que saiu, job desligado) é removido.
 */
@Injectable()
export class SchedulesService implements OnApplicationBootstrap {
  private readonly logger = new Logger("schedules");
  private readonly queues: Record<string, Queue>;

  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CONFIG) private readonly config: WorkerConfig,
    @InjectQueue(QUEUES.sourceBooking) sourceBooking: Queue,
    @InjectQueue(QUEUES.sourceAirbnb) sourceAirbnb: Queue,
    @InjectQueue(QUEUES.datasets) datasets: Queue,
    @InjectQueue(QUEUES.measure) measure: Queue,
    @InjectQueue(QUEUES.publish) publish: Queue,
    @InjectQueue(QUEUES.ops) ops: Queue,
  ) {
    this.queues = {
      [QUEUES.sourceBooking]: sourceBooking,
      [QUEUES.sourceAirbnb]: sourceAirbnb,
      [QUEUES.datasets]: datasets,
      [QUEUES.measure]: measure,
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

  async onApplicationBootstrap() {
    const destinations = await this.destinations();
    const features = { media: !!this.config.r2, measure: !!this.config.orsApiKey };
    const plan = schedulePlan(destinations, features);
    for (const [name, queue] of Object.entries(this.queues)) {
      await queue.setGlobalConcurrency(1);
      const wanted = new Set<string>();
      for (const s of plan.schedulers[name] ?? []) {
        wanted.add(s.id);
        await queue.upsertJobScheduler(s.id, s.repeat, s.template);
      }
      for (const s of await queue.getJobSchedulers())
        if (!wanted.has(s.key)) {
          await queue.removeJobScheduler(s.key);
          this.logger.log(`agendamento removido: ${s.key} (${name})`);
        }
      for (const job of plan.catchUps[name] ?? []) await queue.add(job.name, job.data, job.opts);
    }
    const off = [
      !features.measure && "medição (sem ORS_API_KEY)",
      !features.media && "fotos (sem as variáveis R2_*)",
      !this.config.telegram && "alertas no Telegram (sem TELEGRAM_*; só no log)",
    ].filter(Boolean);
    this.logger.log(`agendado para ${destinations.join(", ") || "nenhum destino"}${off.length ? `; desligado: ${off.join(", ")}` : ""} (${TIMEZONE})`);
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
