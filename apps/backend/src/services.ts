import { InjectQueue } from "@nestjs/bullmq";
import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from "@nestjs/common";
import type { Queue } from "bullmq";
import { listDestinationSlugs, loadAmenityMap, loadDestinationConfig } from "@qe/content";
import { createDb, schema, type AnyDatabase } from "@qe/db";
import { verifyListings, type VerifiableSource, type VerifyReport } from "@qe/ingest";
import { publishDestination, sendPendingRevalidations, type PublishReport, type RevalidateReport } from "@qe/publish";
import { ADAPTERS, type ListingReader } from "@qe/sources";
import { sourceCacheDir, type WorkerConfig } from "./config";
import {
  JOBS,
  PUBLISH_DAILY_CRON,
  PUBLISH_DAILY_OPTS,
  QUEUES,
  REVALIDATE_EVERY_MS,
  REVALIDATE_SCHEDULER_ID,
  TIMEZONE,
  VERIFIABLE_SOURCES,
  VERIFY_CRON,
  VERIFY_JOB_OPTS,
  VERIFY_QUEUE,
  publishDailySchedulerId,
  publishJob,
  verifyCatchUpId,
  verifySchedulerId,
  type PublishJobData,
  type VerifyJobData,
} from "./queues";

/** Tokens de injeção. O tsx não emite os tipos dos parâmetros: toda injeção é explícita. */
export const CONFIG = Symbol("WorkerConfig");
export const READERS = Symbol("ListingReaders");

/** Abre o leitor de anúncios de uma fonte (nos testes, um falso). */
export type OpenListingReader = (source: VerifiableSource, destination: string, ctx: { cacheDir: string; log: (l: string) => void }) => Promise<ListingReader>;

export const adapterReaders: OpenListingReader = (source, destination, ctx) => {
  const adapter = ADAPTERS[source];
  if (!adapter?.listings) throw new Error(`fonte ${source} não relê anúncios`);
  return adapter.listings(destination, ctx);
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

/** `ota.verify` de uma fonte num destino; se algo mudou, pede a publicação do destino. */
@Injectable()
export class OtaVerifyService {
  private readonly logger = new Logger("ota.verify");

  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CONFIG) private readonly config: WorkerConfig,
    @Inject(READERS) private readonly openReader: OpenListingReader,
    @InjectQueue(QUEUES.publish) private readonly publishQueue: Queue,
  ) {}

  /**
   * `retry`: o job já tinha começado antes (falhou ou o worker caiu). A tentativa anterior pode ter
   * gravado as mudanças e perdido o pedido de publicação; esta não as vê mais (os links já foram
   * relidos). Por isso pede a publicação de qualquer jeito: sem mudança, ela não cria versão.
   */
  async run({ source, destination }: VerifyJobData, { retry = false }: { retry?: boolean } = {}): Promise<VerifyReport> {
    const log = (line: string) => this.logger.log(`${destination} ${line.trim()}`);
    const r = await verifyListings(this.database.db, {
      destination,
      destinationName: loadDestinationConfig(destination).name,
      source,
      amenities: loadAmenityMap(),
      openReader: () => this.openReader(source, destination, { cacheDir: sourceCacheDir(this.config, destination), log }),
      log,
    });
    const rd = r.read;
    const summary = `${source} em ${destination}: ${r.planned} a reler; lidos ${rd.ok}, fora do ar ${rd.gone} (${r.broken} quebrados), sem leitura ${rd.unavailable}`;
    if (r.aborted || r.goneSuspicious || r.import?.status === "held") this.logger.warn(`${summary}; interrompida=${r.aborted} suspeita=${r.goneSuspicious} lote=${r.import?.status}`);
    else this.logger.log(summary);
    if (r.changed || retry) {
      const job = publishJob(destination, "links", this.config.publishDelayMs);
      await this.publishQueue.add(job.name, job.data, job.opts);
    }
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

/**
 * Agendamentos na subida (os do BullMQ ficam no Redis; recriá-los a cada subida cobre a perda do
 * Redis, ADR-0007): `ota.verify` diário por fonte e destino, publicação diária de conferência por
 * destino, revalidação a cada 10 min e uma rodada de recuperação já (o worker pode ter ficado fora no
 * horário). Agendamento de destino que saiu é removido.
 */
@Injectable()
export class SchedulesService implements OnApplicationBootstrap {
  private readonly logger = new Logger("schedules");

  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @InjectQueue(QUEUES.verifyBooking) private readonly verifyBooking: Queue,
    @InjectQueue(QUEUES.verifyAirbnb) private readonly verifyAirbnb: Queue,
    @InjectQueue(QUEUES.publish) private readonly publishQueue: Queue,
  ) {}

  /** Destinos com configuração no repositório e já criados no banco (por uma importação). */
  async destinations(): Promise<string[]> {
    const rows = await this.database.db.select({ slug: schema.destination.slug }).from(schema.destination);
    const inDb = new Set(rows.map((r) => r.slug));
    return listDestinationSlugs().filter((d) => inDb.has(d));
  }

  async onApplicationBootstrap() {
    const destinations = await this.destinations();
    const queues: Record<VerifiableSource, Queue> = { booking_coleta: this.verifyBooking, airbnb_coleta: this.verifyAirbnb };
    for (const source of VERIFIABLE_SOURCES) {
      const queue = queues[source];
      const wanted = new Set<string>();
      for (const destination of destinations) {
        const data: VerifyJobData = { source, destination };
        const id = verifySchedulerId(source, destination);
        wanted.add(id);
        await queue.upsertJobScheduler(id, { pattern: VERIFY_CRON[source], tz: TIMEZONE }, { name: JOBS.otaVerify, data, opts: VERIFY_JOB_OPTS });
        await queue.add(JOBS.otaVerify, data, { ...VERIFY_JOB_OPTS, deduplication: { id: verifyCatchUpId(source, destination) } });
      }
      for (const s of await queue.getJobSchedulers())
        if (!wanted.has(s.key)) {
          await queue.removeJobScheduler(s.key);
          this.logger.log(`agendamento removido: ${s.key} (${VERIFY_QUEUE[source]})`);
        }
    }
    const wantedPublish = new Set([REVALIDATE_SCHEDULER_ID]);
    for (const destination of destinations) {
      const id = publishDailySchedulerId(destination);
      wantedPublish.add(id);
      const data: PublishJobData = { destination, reason: "rotina" };
      await this.publishQueue.upsertJobScheduler(id, { pattern: PUBLISH_DAILY_CRON, tz: TIMEZONE }, { name: JOBS.publishDestination, data, opts: PUBLISH_DAILY_OPTS });
    }
    await this.publishQueue.upsertJobScheduler(REVALIDATE_SCHEDULER_ID, { every: REVALIDATE_EVERY_MS }, { name: JOBS.publishRevalidate, data: {} });
    for (const s of await this.publishQueue.getJobSchedulers())
      if (!wantedPublish.has(s.key)) {
        await this.publishQueue.removeJobScheduler(s.key);
        this.logger.log(`agendamento removido: ${s.key} (${QUEUES.publish})`);
      }
    this.logger.log(
      `ota.verify agendado para ${destinations.join(", ") || "nenhum destino"} (Booking ${VERIFY_CRON.booking_coleta}, Airbnb ${VERIFY_CRON.airbnb_coleta}, publicação de conferência ${PUBLISH_DAILY_CRON}, ${TIMEZONE})`,
    );
  }
}
