/** Worker sem Redis: configuração, checagem do Redis, filas, agendamentos e o encadeamento dos jobs. */
import { DelayedError, type Job, type Queue } from "bullmq";
import { eq, isNotNull, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadAmenityMap, loadAttributeDefinitions } from "@qe/content";
import { syncAttributeCatalog } from "@qe/curation";
import { RESOLVER_REVISION, schema, type AnyDatabase } from "@qe/db";
import { createTestDb } from "@qe/db/testing";
import { importBatch, type VerifyReport } from "@qe/ingest";
import { ProviderError, type Describer } from "@qe/describe";
import type { Router } from "@qe/measure";
import { GoogleStoppedError } from "@qe/reviews";
import { memoryStore } from "@qe/media";
import type { PublishReport } from "@qe/publish";
import type { AlertInput, Notifier } from "@qe/ops";
import { contentHash, type ExternalRecord, type ListingReader, type NormalizedFields, type PriceReader, type SourceBatch } from "@qe/sources";
import { DEFAULT_PUBLISH_DELAY_MS, loadWorkerConfig, type WorkerConfig } from "./config";
import { AirbnbSourceProcessor, BookingSourceProcessor, DatasetsProcessor, OpsProcessor, PublishProcessor } from "./processors";
import {
  DESCRIBE_CRON,
  DISCOVER_CRON,
  JOBS,
  LEGACY_QUEUES,
  MEASURE_REFRESH_CRON,
  NEWS_CRON,
  NOTIFY_EVERY_MS,
  NOTIFY_SCHEDULER_ID,
  PRICE_CRON,
  QUEUES,
  QUEUE_STUCK_MS,
  REVALIDATE_SCHEDULER_ID,
  TIMEZONE,
  datasetCatchUpId,
  datasetSchedulerId,
  describeJob,
  describeSchedulerId,
  discoverCatchUpId,
  discoverSchedulerId,
  measureDedupId,
  measureJob,
  measureRefreshSchedulerId,
  measureSchedulerId,
  newsCatchUpId,
  newsSchedulerId,
  mediaDedupId,
  mediaJob,
  mediaSchedulerId,
  notifyJob,
  priceCatchUpId,
  priceSchedulerId,
  reviewsSchedulerId,
  publishDailySchedulerId,
  publishDedupId,
  publishJob,
  stuckQueueAlert,
  sweeperJob,
  verifyCatchUpId,
  verifySchedulerId,
} from "./queues";
import { redisDurabilityProblems } from "./redis";
import {
  AlertService,
  DatasetImportService,
  DescribeService,
  FollowUpService,
  MeasureService,
  MediaService,
  NewsService,
  NotifyService,
  OtaDiscoverService,
  OtaVerifyService,
  PriceService,
  SchedulesService,
  SweeperService,
  schedulePlan,
  type DatabaseService,
  type PublishService,
  ReviewsService,
  type WorkerDeps,
} from "./services";

const R2 = { R2_ENDPOINT: "https://r2.test", R2_ACCESS_KEY_ID: "k", R2_SECRET_ACCESS_KEY: "s", R2_MEDIA_BUCKET: "media", R2_MEDIA_PUBLIC_URL: "https://media.test" };

describe("configuração", () => {
  const base = { DATABASE_URL: "postgres://w@db/qe", REDIS_URL: "redis://default:x@redis.railway.internal:6379", QE_SOURCE_CACHE_ROOT: "/tmp/qe" };
  it("lê o ambiente e acusa o que falta", () => {
    expect(loadWorkerConfig(base)).toMatchObject({ databaseUrl: base.DATABASE_URL, redisUrl: base.REDIS_URL, publishDelayMs: DEFAULT_PUBLISH_DELAY_MS, revalidate: undefined });
    expect(() => loadWorkerConfig({})).toThrow(/DATABASE_URL, REDIS_URL/);
    expect(() => loadWorkerConfig({ ...base, REDIS_URL: "localhost:6379" })).toThrow(/redis:\/\//);
    expect(() => loadWorkerConfig({ ...base, REVALIDATE_URL: "https://x/api/revalidate" })).toThrow(/vão juntas/);
    expect(loadWorkerConfig({ ...base, REVALIDATE_URL: "https://x/api/revalidate", REVALIDATE_SECRET: "s" }).revalidate).toEqual({ endpoint: "https://x/api/revalidate", secret: "s" });
  });

  it("ORS e R2 são opcionais; as variáveis do R2 vão todas juntas", () => {
    expect(loadWorkerConfig(base)).toMatchObject({ orsApiKey: undefined, r2: undefined });
    // Só o endereço público (publicação): o envio de fotos fica desligado.
    expect(loadWorkerConfig({ ...base, R2_MEDIA_PUBLIC_URL: "https://media.test" })).toMatchObject({ mediaBaseUrl: "https://media.test", r2: undefined });
    expect(loadWorkerConfig({ ...base, ...R2, ORS_API_KEY: "ors" })).toMatchObject({
      orsApiKey: "ors",
      r2: { endpoint: "https://r2.test", accessKeyId: "k", secretAccessKey: "s", bucket: "media", publicUrl: "https://media.test" },
    });
    expect(() => loadWorkerConfig({ ...base, R2_ENDPOINT: "https://r2.test" })).toThrow(/R2_ACCESS_KEY_ID.*R2_MEDIA_PUBLIC_URL/);
  });

  it("Telegram opcional, com as duas variáveis e o QE_ENV", () => {
    expect(loadWorkerConfig(base)).toMatchObject({ telegram: undefined, env: "development" });
    const tg = { TELEGRAM_BOT_TOKEN: "t", TELEGRAM_CHAT_ID: "-1" };
    expect(loadWorkerConfig({ ...base, ...tg, QE_ENV: "staging" })).toMatchObject({ telegram: { botToken: "t", chatId: "-1" }, env: "staging" });
    expect(() => loadWorkerConfig({ ...base, ...tg })).toThrow(/QE_ENV é obrigatório/);
    expect(() => loadWorkerConfig({ ...base, TELEGRAM_CHAT_ID: "-1", QE_ENV: "staging" })).toThrow(/worker: .*falta TELEGRAM_BOT_TOKEN/);
    expect(() => loadWorkerConfig({ ...base, QE_ENV: "prod" })).toThrow(/worker: QE_ENV inválido/);
  });

  it("vigia externo opcional, só https", () => {
    expect(loadWorkerConfig(base).healthcheckUrl).toBeUndefined();
    expect(loadWorkerConfig({ ...base, HEALTHCHECK_PING_URL: "https://hc-ping.com/abc" }).healthcheckUrl).toBe("https://hc-ping.com/abc");
    expect(() => loadWorkerConfig({ ...base, HEALTHCHECK_PING_URL: "http://hc-ping.com/abc" })).toThrow(/worker: HEALTHCHECK_PING_URL/);
  });

  it("coleta ligada por padrão; QE_COLLECT=off desliga; outro valor derruba a subida", () => {
    expect(loadWorkerConfig(base).collect).toBe(true);
    expect(loadWorkerConfig({ ...base, QE_COLLECT: "on" }).collect).toBe(true);
    expect(loadWorkerConfig({ ...base, QE_COLLECT: "off" }).collect).toBe(false);
    expect(() => loadWorkerConfig({ ...base, QE_COLLECT: "false" })).toThrow(/QE_COLLECT deve ser on ou off/);
  });
});

describe("checagem do Redis (ADR-0007)", () => {
  const fake = (values: Record<string, string>, resp3 = false) => ({
    call: async (_cmd: string, _get: string, key: string) => (resp3 ? { [key]: values[key] } : [key, values[key]]),
  });
  it("exige noeviction e AOF, nas duas versões do protocolo", async () => {
    expect(await redisDurabilityProblems(fake({ "maxmemory-policy": "noeviction", appendonly: "yes" }))).toEqual([]);
    expect(await redisDurabilityProblems(fake({ "maxmemory-policy": "noeviction", appendonly: "yes" }, true))).toEqual([]);
    const problems = await redisDurabilityProblems(fake({ "maxmemory-policy": "allkeys-lru", appendonly: "no" }));
    expect(problems).toHaveLength(2);
    expect(problems.join(" ")).toMatch(/allkeys-lru.*noeviction.*appendonly/);
  });
});

describe("filas", () => {
  it("ids sem dois-pontos (o BullMQ recusa)", () => {
    const ids = [
      verifySchedulerId("booking_coleta", "tiradentes"),
      verifyCatchUpId("airbnb_coleta", "tiradentes"),
      discoverSchedulerId("booking_coleta", "tiradentes"),
      discoverCatchUpId("airbnb_coleta", "tiradentes"),
      priceSchedulerId("airbnb_coleta", "tiradentes"),
      priceCatchUpId("airbnb_coleta", "tiradentes"),
      priceSchedulerId("booking_coleta", "tiradentes"),
      datasetSchedulerId("cadastur", "tiradentes"),
      datasetCatchUpId("overture", "tiradentes"),
      mediaSchedulerId("tiradentes"),
      measureRefreshSchedulerId("tiradentes"),
      publishDedupId("tiradentes"),
      publishDailySchedulerId("tiradentes"),
      mediaDedupId("tiradentes"),
      measureDedupId("tiradentes"),
      newsSchedulerId("tiradentes"),
      newsCatchUpId("tiradentes"),
    ];
    for (const id of ids) expect(id).not.toContain(":");
    expect(new Set(ids).size).toBe(ids.length);
    // As filas antigas não voltam a ser usadas.
    for (const q of LEGACY_QUEUES) expect(Object.values(QUEUES)).not.toContain(q);
  });

  it("publicação, medição e fotos: a primeira mudança abre a janela; as seguintes caem no mesmo job", () => {
    const j = publishJob("tiradentes", "links", 900_000);
    expect(j).toMatchObject({ name: JOBS.publishDestination, data: { destination: "tiradentes", reason: "links" } });
    expect(j.opts).toMatchObject({ delay: 900_000, deduplication: { id: "publish__tiradentes", keepLastIfActive: true } });
    expect(measureJob("tiradentes", 1000)).toMatchObject({
      name: JOBS.measureRoute,
      data: { destination: "tiradentes" },
      opts: { delay: 1000, deduplication: { id: "measure__tiradentes", keepLastIfActive: true } },
    });
    expect(mediaJob("tiradentes", 1000)).toMatchObject({
      name: JOBS.mediaIngest,
      data: { destination: "tiradentes" },
      opts: { delay: 1000, deduplication: { id: "media__tiradentes", keepLastIfActive: true } },
    });
  });
});

describe("fila parada", () => {
  const now = new Date("2026-12-22T15:00:00Z");
  const t = now.getTime();
  it("job rodando há mais de 3 h, ou pronto e esperando há mais de 3 h", () => {
    expect(stuckQueueAlert("publish", { active: [], waiting: [] }, now)).toBeNull();
    // Descoberta de 2 h, job adiado que só ficou pronto há 1 h: normal.
    expect(
      stuckQueueAlert("source-booking", { active: [{ id: "1", name: JOBS.otaDiscover, timestamp: t - 2 * 3_600_000, processedOn: t - 2 * 3_600_000 }], waiting: [{ name: JOBS.mediaIngest, timestamp: t - 5 * 3_600_000, delay: 4 * 3_600_000 }] }, now),
    ).toBeNull();
    const a = stuckQueueAlert(
      "source-booking",
      {
        active: [{ id: "7", name: JOBS.otaVerify, timestamp: t - 4 * 3_600_000, processedOn: t - 3 * 3_600_000 - 20 * 60_000 }],
        waiting: [
          { name: JOBS.mediaIngest, timestamp: t - 4 * 3_600_000 },
          { name: JOBS.otaDiscover, timestamp: t - 5 * 3_600_000 },
        ],
      },
      now,
    )!;
    expect(a).toMatchObject({ key: "queue_stuck__source-booking", level: "error", title: "Fila source-booking parada" });
    expect(a.body).toMatch(/^ota\.verify \(job 7\) rodando há 3 h 20 min, desde 22\/12, 08:40; 2 jobs esperando há mais de 3 h; o mais antigo: ota\.discover, pronto desde 22\/12, 07:00\./);
  });
});

describe("plano de agendamentos", () => {
  const ids = (plan: ReturnType<typeof schedulePlan>, queue: string) => plan.schedulers[queue]!.map((s) => s.id);

  it("por destino: descoberta, verify e preços por fonte, listas completas, publicação; medição e fotos só com ORS e R2", () => {
    const off = schedulePlan(["tiradentes"], { media: false, measure: false });
    expect(ids(off, QUEUES.sourceBooking)).toEqual([
      verifySchedulerId("booking_coleta", "tiradentes"),
      discoverSchedulerId("booking_coleta", "tiradentes"),
      priceSchedulerId("booking_coleta", "tiradentes"),
    ]);
    expect(ids(off, QUEUES.sourceAirbnb)).toEqual([
      verifySchedulerId("airbnb_coleta", "tiradentes"),
      discoverSchedulerId("airbnb_coleta", "tiradentes"),
      priceSchedulerId("airbnb_coleta", "tiradentes"),
    ]);
    expect(off.schedulers[QUEUES.sourceAirbnb]!.at(-1)).toMatchObject({ repeat: { pattern: PRICE_CRON, tz: TIMEZONE }, template: { name: JOBS.priceCollect, data: { source: "airbnb_coleta", destination: "tiradentes" } } });
    expect(off.catchUps[QUEUES.sourceAirbnb]!.map((j) => j.name)).toEqual([JOBS.otaDiscover, JOBS.otaVerify, JOBS.priceCollect]);
    expect(ids(off, QUEUES.datasets)).toEqual([datasetSchedulerId("cadastur", "tiradentes"), datasetSchedulerId("overture", "tiradentes")]);
    expect(ids(off, QUEUES.measure)).toEqual([]);
    expect(ids(off, QUEUES.publish)).toEqual([publishDailySchedulerId("tiradentes"), REVALIDATE_SCHEDULER_ID]);
    expect(off.catchUps[QUEUES.measure]).toEqual([]);
    expect(off.catchUps[QUEUES.sourceBooking]!.map((j) => j.name)).toEqual([JOBS.otaDiscover, JOBS.otaVerify, JOBS.priceCollect]);

    const on = schedulePlan(["tiradentes"], { media: true, measure: true });
    expect(ids(on, QUEUES.sourceBooking)).toContain(mediaSchedulerId("tiradentes"));
    expect(ids(on, QUEUES.sourceAirbnb)).not.toContain(mediaSchedulerId("tiradentes"));
    const refresh = on.schedulers[QUEUES.measure]!.find((s) => s.id === measureRefreshSchedulerId("tiradentes"))!;
    expect(refresh).toMatchObject({ repeat: { pattern: MEASURE_REFRESH_CRON, tz: TIMEZONE }, template: { name: JOBS.measureRoute, data: { destination: "tiradentes", refresh: true } } });
    const discover = on.schedulers[QUEUES.sourceBooking]!.find((s) => s.id === discoverSchedulerId("booking_coleta", "tiradentes"))!;
    expect(discover).toMatchObject({ repeat: { pattern: DISCOVER_CRON, tz: TIMEZONE }, template: { name: JOBS.otaDiscover, data: { source: "booking_coleta", destination: "tiradentes" } } });
    // Recuperação na subida com id de deduplicação: subir duas vezes não enfileira duas.
    const catchUps = Object.values(on.catchUps).flat();
    expect(catchUps.length).toBeGreaterThan(0);
    for (const j of catchUps) expect((j.opts?.deduplication as { id?: string } | undefined)?.id).toBeTruthy();
    expect(on.catchUps[QUEUES.measure]).toEqual([measureJob("tiradentes", 0)]);
    expect(on.catchUps[QUEUES.sourceBooking]).toContainEqual(mediaJob("tiradentes", 0));
    // Descrição por IA só com a chave do OpenRouter.
    expect(ids(on, QUEUES.describe)).toEqual([]);
    const described = schedulePlan(["tiradentes"], { media: false, measure: false, describe: true });
    expect(described.schedulers[QUEUES.describe]).toEqual([
      expect.objectContaining({ id: describeSchedulerId("tiradentes"), repeat: { pattern: DESCRIBE_CRON, tz: TIMEZONE }, template: expect.objectContaining({ name: JOBS.describeProperty, data: { destination: "tiradentes" } }) }),
    ]);
    expect(described.catchUps[QUEUES.describe]).toEqual([describeJob("tiradentes", 0)]);
  });

  it("Google Maps só nos destinos que o ligam, e nunca sem coleta", () => {
    const features = { media: false, measure: false, reviews: ["tiradentes"] };
    const plan = schedulePlan(["tiradentes", "milagres"], features);
    expect(ids(plan, QUEUES.reviews)).toEqual([reviewsSchedulerId("tiradentes")]);
    expect(plan.catchUps[QUEUES.reviews]).toHaveLength(1);
    expect(ids(schedulePlan(["tiradentes"], { media: false, measure: false }), QUEUES.reviews)).toEqual([]);
    expect(ids(schedulePlan(["tiradentes"], { ...features, collect: false }), QUEUES.reviews)).toEqual([]);
  });

  it("notícia do dia só nos destinos que a ligam, e nunca sem coleta", () => {
    const features = { media: false, measure: false, news: ["tiradentes"] };
    const plan = schedulePlan(["tiradentes", "milagres"], features);
    expect(plan.schedulers[QUEUES.news]).toEqual([
      expect.objectContaining({ id: newsSchedulerId("tiradentes"), repeat: { pattern: NEWS_CRON, tz: TIMEZONE }, template: expect.objectContaining({ name: JOBS.newsDaily, data: { destination: "tiradentes" } }) }),
    ]);
    expect(plan.catchUps[QUEUES.news]).toEqual([expect.objectContaining({ data: { destination: "tiradentes", catchUp: true } })]);
    expect(ids(schedulePlan(["tiradentes"], { ...features, collect: false }), QUEUES.news)).toEqual([]);
  });

  it("sem coleta (QE_COLLECT=off): só a publicação de conferência, a revalidação e os alertas", () => {
    const plan = schedulePlan(["tiradentes"], { media: true, measure: true, collect: false });
    for (const q of [QUEUES.sourceBooking, QUEUES.sourceAirbnb, QUEUES.datasets, QUEUES.measure]) {
      expect(ids(plan, q)).toEqual([]);
      expect(plan.catchUps[q]).toEqual([]);
    }
    expect(ids(plan, QUEUES.publish)).toEqual([publishDailySchedulerId("tiradentes"), REVALIDATE_SCHEDULER_ID]);
    expect(ids(plan, QUEUES.ops)).toEqual([NOTIFY_SCHEDULER_ID]);
    expect(plan.catchUps[QUEUES.ops]).toEqual([notifyJob()]);
  });

  it("alertas: um envio a cada minuto, fora dos destinos, e um na subida", () => {
    for (const destinations of [[], ["tiradentes", "milagres"]]) {
      const plan = schedulePlan(destinations, { media: false, measure: false });
      expect(plan.schedulers[QUEUES.ops]).toEqual([
        { id: NOTIFY_SCHEDULER_ID, repeat: { every: NOTIFY_EVERY_MS }, template: { name: JOBS.opsNotify, data: {}, opts: { removeOnComplete: { count: 200 }, removeOnFail: { count: 500 } } } },
      ]);
      expect(plan.catchUps[QUEUES.ops]).toEqual([notifyJob()]);
    }
    expect(notifyJob().opts.deduplication).toEqual({ id: "notify", keepLastIfActive: true });
  });
});

/** Fila falsa: guarda o que foi enfileirado e agendado. */
function fakeQueue(existing: string[] = []) {
  const q = {
    added: [] as { name: string; data: unknown; opts: unknown }[],
    upserts: [] as { id: string; repeat: unknown; template: unknown }[],
    removed: [] as string[],
    concurrency: 0,
    add: async (name: string, data: unknown, opts: unknown) => void q.added.push({ name, data, opts }),
    upsertJobScheduler: async (id: string, repeat: unknown, template: unknown) => void q.upserts.push({ id, repeat, template }),
    getJobSchedulers: async () => [...existing, ...q.upserts.map((u) => u.id)].map((key) => ({ key })),
    removeJobScheduler: async (id: string) => void q.removed.push(id),
    setGlobalConcurrency: async (n: number) => ((q.concurrency = n), n),
    jobs: { active: [] as unknown[], waiting: [] as unknown[] },
    getJobs: async (types: string[]) => (types[0] === "active" ? q.jobs.active : q.jobs.waiting),
  };
  return q;
}
type FakeQueue = ReturnType<typeof fakeQueue>;
const asQueue = (q: FakeQueue) => q as unknown as Queue;

const meter = (requests = 1) => ({ source: "booking", requests, failures: 0, blocks: 0, gone: 0, failureRate: 0, parseFailures: 0, megabytes: 0, minutes: 0, errors: [] });

describe("jobs do worker em banco efêmero", () => {
  let db: AnyDatabase;
  let client: Awaited<ReturnType<typeof createTestDb>>["client"];
  const database = () => ({ db }) as DatabaseService;
  const base: WorkerConfig = { databaseUrl: "", redisUrl: "", sourceCacheRoot: "/tmp/qe-worker-test", publishDelayMs: 1000, env: "development", collect: true, llmKeys: {} };
  const full: WorkerConfig = { ...base, orsApiKey: "ors", r2: { endpoint: "x", accessKeyId: "x", secretAccessKey: "x", bucket: "x", publicUrl: "https://media.test" } };

  const LARGO = { lat: -21.1105, lng: -44.177 };
  const rec = (slug: string, day: string, m = 0): ExternalRecord => {
    const fields: NormalizedFields = { name: `Pousada ${slug}`, kind: "pousada", location: { lat: LARGO.lat + m / 111_000, lng: LARGO.lng, precision: "exact" }, listing: { verifiedAt: day } };
    return { externalId: slug, url: `https://www.booking.com/hotel/br/${slug}.html`, fetchedAt: `${day}T09:00:00.000Z`, contentHash: contentHash(fields), fields, raw: {} };
  };
  const discoveryBatch = (slugs: string[], at: Date, m = 0, source: "booking_coleta" | "airbnb_coleta" = "booking_coleta"): SourceBatch => ({
    source,
    destination: "tiradentes",
    revision: at.toISOString(),
    mode: "discovery",
    collectedAt: at.toISOString(),
    complete: true,
    meter: meter(slugs.length),
    records: slugs.map((s) => rec(s, at.toISOString().slice(0, 10), m)),
    notes: [],
  });
  const reader = (answers: Record<string, ExternalRecord>): ListingReader => ({
    read: async (id) => (answers[id] ? { status: "ok", record: answers[id]! } : { status: "unavailable", reason: "?" }),
    meter: { summary: () => meter() },
    close: async () => {},
  });
  const router: Router = {
    async walk(from, to) {
      const d = Math.hypot((from.lat - to.lat) * 111_000, (from.lng - to.lng) * 103_000) * 1.3 + 50;
      return { distanceM: d, ascentM: 2, descentM: 0, coordinates: [[from.lng, from.lat, 900], [to.lng, to.lat, 902]], engineVersion: "ors test" };
    },
    calls: 0,
  };
  const deps = (over: Partial<WorkerDeps> = {}): WorkerDeps => ({
    listings: async () => reader({}),
    prices: async () => {
      throw new Error("prices not expected");
    },
    collect: async () => {
      throw new Error("collect not expected");
    },
    latestRevision: async () => {
      throw new Error("latestRevision not expected");
    },
    media: () => ({ store: memoryStore(), readers: {} }),
    router: () => router,
    describer: () => {
      throw new Error("describer not expected");
    },
    reviews: () => {
      throw new Error("reviews not expected");
    },
    news: () => {
      throw new Error("news not expected");
    },
    notifier: () => ({ channel: "fake", send: async () => {} }),
    heartbeat: async () => ({ ok: true }),
    ...over,
  });
  /** Filas falsas do encadeamento; `reset` entre os testes. */
  let queues: { publish: FakeQueue; measure: FakeQueue; booking: FakeQueue; describe: FakeQueue };
  const followUps = (config: WorkerConfig) => new FollowUpService(database(), config, asQueue(queues.publish), asQueue(queues.measure), asQueue(queues.booking), asQueue(queues.describe));
  const requested = () => ({
    publish: queues.publish.added.map((a) => (a.data as { reason: string }).reason),
    measure: queues.measure.added.length,
    media: queues.booking.added.filter((a) => a.name === JOBS.mediaIngest).length,
  });
  /** Esvazia as filas sem trocá-las (os serviços já criados guardam as mesmas). */
  const reset = () => {
    if (!queues) queues = { publish: fakeQueue(), measure: fakeQueue(), booking: fakeQueue(), describe: fakeQueue() };
    for (const q of Object.values(queues)) q.added.length = 0;
  };

  const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);

  beforeAll(async () => {
    ({ db, client } = await createTestDb());
    await db.transaction((tx) => syncAttributeCatalog(tx, loadAttributeDefinitions(), () => {}).then(() => undefined));
    await client.exec("SET ROLE qe_worker");
    // Descoberta de 10 dias atrás: o link já está na janela de releitura e a descoberta, vencida.
    const old = daysAgo(10);
    await importBatch(db, { batch: discoveryBatch(["pousada-a"], old), destinationName: "Tiradentes", amenities: loadAmenityMap(), now: old });
    const [dest] = await db.select().from(schema.destination);
    await db.insert(schema.place).values({ destinationId: dest!.id, slug: "largo-das-forras", name: "Largo das Forras", kind: "praca", location: LARGO, precision: "exact", isAnchor: true });
  }, 60_000);
  afterAll(async () => {
    await client.close();
  });

  describe("ota.verify", () => {
    it("link renovado pede medição e publicação (fotos não); sem nada a reler, não pede", async () => {
      reset();
      const today = new Date().toISOString().slice(0, 10);
      const service = new OtaVerifyService(database(), full, deps({ listings: async () => reader({ "pousada-a": rec("pousada-a", today) }) }), followUps(full));
      const r = await service.run({ source: "booking_coleta", destination: "tiradentes" });
      expect(r).toMatchObject({ planned: 1, read: { ok: 1 }, changed: true });
      const [link] = await db.select().from(schema.bookingLink).innerJoin(schema.externalRef, eq(schema.externalRef.id, schema.bookingLink.externalRefId));
      expect(link!.booking_link.verifiedAt?.toISOString().slice(0, 10)).toBe(today);
      expect(requested()).toEqual({ publish: ["links"], measure: 1, media: 0 });
      expect(queues.publish.added[0]).toMatchObject({ name: JOBS.publishDestination, data: { destination: "tiradentes" }, opts: expect.objectContaining({ delay: 1000 }) });

      const again = await service.run({ source: "booking_coleta", destination: "tiradentes" });
      expect(again).toMatchObject({ planned: 0, changed: false });
      expect(requested()).toEqual({ publish: ["links"], measure: 1, media: 0 });
    });

    it("se a fila falha depois de gravar, a nova tentativa pede a publicação", async () => {
      reset();
      const old = daysAgo(10);
      await importBatch(db, { batch: discoveryBatch(["pousada-b"], old), destinationName: "Tiradentes", amenities: loadAmenityMap(), now: old });
      const today = new Date().toISOString().slice(0, 10);
      let down = true;
      const flaky = fakeQueue();
      const add = flaky.add;
      flaky.add = async (name, data, opts) => {
        if (down) {
          down = false;
          throw new Error("Redis fora do ar");
        }
        return add(name, data, opts);
      };
      const service = new OtaVerifyService(database(), base, deps({ listings: async () => reader({ "pousada-b": rec("pousada-b", today) }) }), new FollowUpService(database(), base, asQueue(flaky), asQueue(queues.measure), asQueue(queues.booking), asQueue(queues.describe)));
      await expect(service.run({ source: "booking_coleta", destination: "tiradentes" })).rejects.toThrow(/Redis/);
      // A primeira tentativa gravou: a nova não tem mais o que reler, mas pede a publicação.
      const retry = await service.run({ source: "booking_coleta", destination: "tiradentes" }, { retry: true });
      expect(retry).toMatchObject({ planned: 0, changed: false });
      expect(flaky.added.map((a) => a.name)).toEqual([JOBS.publishDestination]);
    });
  });

  describe("ota.discover", () => {
    it("coleta só quando a última descoberta tem 6 dias ou mais; o lote promovido pede medição, fotos e publicação", async () => {
      reset();
      const collected: string[] = [];
      const now = new Date();
      const service = new OtaDiscoverService(
        database(),
        full,
        deps({
          collect: async (source, destination) => {
            collected.push(`${source}/${destination}`);
            return discoveryBatch(["pousada-a", "pousada-b", "pousada-nova"], now);
          },
        }),
        followUps(full),
      );
      expect((await service.lastDiscovery("booking_coleta", "tiradentes"))?.getTime()).toBeLessThan(daysAgo(9).getTime());
      const r = await service.run({ source: "booking_coleta", destination: "tiradentes" }, { now });
      expect(r).toMatchObject({ status: "promoted", records: 3, complete: true });
      expect(collected).toEqual(["booking_coleta/tiradentes"]);
      expect(requested()).toEqual({ publish: ["coleta"], measure: 1, media: 1 });
      // O ota.verify do teste anterior não conta como descoberta; esta sim.
      expect((await service.lastDiscovery("booking_coleta", "tiradentes"))?.getTime()).toBeGreaterThanOrEqual(now.getTime() - 1000);
      const [ref] = await db.select().from(schema.externalRef).where(eq(schema.externalRef.externalId, "pousada-nova"));
      expect(ref!.lastDiscoveredAt).not.toBeNull();

      // No dia seguinte (agendamento diário, deploy): nada a coletar, nada a pedir.
      reset();
      const tomorrow = new Date(now.getTime() + 86_400_000);
      expect(await service.run({ source: "booking_coleta", destination: "tiradentes" }, { now: tomorrow })).toMatchObject({ status: "fresh" });
      expect(collected).toHaveLength(1);
      expect(requested()).toEqual({ publish: [], measure: 0, media: 0 });
      // Nova tentativa de um job que já importou: o encadeamento pode ter se perdido, pede de novo.
      await service.run({ source: "booking_coleta", destination: "tiradentes" }, { now: tomorrow, retry: true });
      expect(requested()).toEqual({ publish: ["coleta"], measure: 1, media: 1 });

      // Seis dias depois: semanal, no mesmo dia da semana.
      reset();
      const nextWeek = new Date(now.getTime() + 6 * 86_400_000 + 60_000);
      // O lote igual ao anterior muda a revisão (instante da coleta), então é importado de novo.
      await service.run({ source: "booking_coleta", destination: "tiradentes" }, { now: nextWeek });
      expect(collected).toHaveLength(2);
    });

    it("sem ORS e R2, o lote promovido só pede a publicação", async () => {
      reset();
      const service = new OtaDiscoverService(database(), base, deps({ collect: async () => discoveryBatch(["98765"], new Date(), 3000, "airbnb_coleta") }), followUps(base));
      // Airbnb nunca descoberto neste destino: coleta na primeira vez.
      const r = await service.run({ source: "airbnb_coleta", destination: "tiradentes" });
      expect(r).toMatchObject({ status: "promoted" });
      expect(requested()).toEqual({ publish: ["coleta"], measure: 0, media: 0 });
    });
  });

  describe("import.discover (Cadastur e Overture)", () => {
    it("só baixa e importa revisão nova", async () => {
      reset();
      const collected: string[] = [];
      let revision = "2026-12-16.0";
      const batch = (): SourceBatch => ({
        source: "overture",
        destination: "tiradentes",
        revision,
        mode: "full_list",
        collectedAt: new Date().toISOString(),
        complete: true,
        meter: meter(),
        records: [{ externalId: "ov-1", fetchedAt: new Date().toISOString(), contentHash: "h1", fields: { name: "Pousada Ponto Overture", location: { ...LARGO, precision: "exact" } }, raw: {} }],
        notes: [],
      });
      const service = new DatasetImportService(
        database(),
        base,
        deps({
          latestRevision: async () => revision,
          collect: async (source) => {
            collected.push(source);
            return batch();
          },
        }),
        followUps(base),
      );
      expect(await service.run({ source: "overture", destination: "tiradentes" })).toMatchObject({ status: "promoted", revision: "2026-12-16.0", records: 1 });
      expect(await service.run({ source: "overture", destination: "tiradentes" })).toEqual({ status: "current", revision: "2026-12-16.0" });
      expect(collected).toEqual(["overture"]);
      expect(requested().publish).toEqual(["coleta"]);
      revision = "2027-01-21.0";
      expect(await service.run({ source: "overture", destination: "tiradentes" })).toMatchObject({ status: "promoted", revision: "2027-01-21.0" });
      expect(collected).toEqual(["overture", "overture"]);
    });
  });

  describe("price.collect", () => {
    const priceReader = (answer: (checkin: string) => { externalId: string; total: number }[], searched: string[] = []): PriceReader => ({
      search: async (q) => {
        searched.push(`${q.checkin}/${q.adults}`);
        return { reads: answer(q.checkin).map((r) => ({ ...r, taxesIncluded: "unknown" as const })), complete: true };
      },
      meter: { summary: () => meter() },
      close: async () => {},
    });

    it("uma coleta por dia; amostra nova pede publicação; nenhum preço lido é erro", async () => {
      reset();
      const searched: string[] = [];
      const now = new Date();
      // O anúncio do Airbnb vinculado na descoberta acima; o outro, a descoberta não conhece.
      const service = new PriceService(
        database(),
        base,
        deps({ prices: async () => priceReader(() => [{ externalId: "98765", total: 98_000 }, { externalId: "desconhecido", total: 50_000 }], searched) }),
        followUps(base),
      );
      const r = await service.run({ source: "airbnb_coleta", destination: "tiradentes" }, { now });
      expect(r).toMatchObject({ status: "collected", linked: 1, written: 3, aborted: false, empty: false });
      // Ocupação padrão do destino: 2 adultos.
      expect(searched.map((x) => x.split("/")[1])).toEqual(["2", "2", "2"]);
      expect(requested().publish).toEqual(["precos"]);
      const rows = await db.select().from(schema.priceQuote);
      expect(rows).toHaveLength(3);
      expect(rows.every((x) => x.amountMin === 98_000 && x.per === "total" && x.taxesIncluded === "unknown")).toBe(true);

      // Mesmo dia (agendamento depois da recuperação da subida): não busca de novo.
      reset();
      expect(await service.run({ source: "airbnb_coleta", destination: "tiradentes" }, { now: new Date(now.getTime() + 60_000) })).toEqual({ status: "fresh" });
      expect(searched).toHaveLength(3);
      expect(requested().publish).toEqual([]);
      await service.run({ source: "airbnb_coleta", destination: "tiradentes" }, { now: new Date(now.getTime() + 60_000), retry: true });
      expect(requested().publish).toEqual(["precos"]);

      // No dia seguinte, a busca não traz preço nenhum: erro (o job tenta de novo e vira alerta); nada apagado.
      reset();
      const blocked = new PriceService(database(), base, deps({ prices: async () => priceReader(() => []) }), followUps(base));
      await expect(blocked.run({ source: "airbnb_coleta", destination: "tiradentes" }, { now: new Date(now.getTime() + 86_400_000) })).rejects.toThrow(/no price read in 3 searches/);
      expect(requested().publish).toEqual([]);
      expect(await db.select().from(schema.priceQuote)).toHaveLength(3);
    });
  });

  describe("measure.route", () => {
    it("medição nova pede publicação; sem nada a medir, não pede", async () => {
      reset();
      const service = new MeasureService(database(), full, deps(), followUps(full));
      const r = await service.run({ destination: "tiradentes" });
      expect(r.written).toBeGreaterThan(0);
      expect(requested().publish).toEqual(["medicoes"]);
      const again = await service.run({ destination: "tiradentes" });
      expect(again.written).toBe(0);
      expect(requested().publish).toEqual(["medicoes"]);
      await expect(new MeasureService(database(), base, deps(), followUps(base)).run({ destination: "tiradentes" })).rejects.toThrow(/ORS_API_KEY/);
    });
  });

  describe("describe.property", () => {
    const keyed: WorkerConfig = { ...full, llmKeys: { openrouter: "or" } };
    const describer: Describer = {
      models: { write: "fake/w", judge: "fake/j" },
      write: async (input) => ({ draft: { texto: `A ${input.name} é uma pousada em Tiradentes.`, afirmacoes: [{ trecho: input.name, origem: "fato:nome", apoio: "" }] }, usage: { promptTokens: 1, completionTokens: 1, costUsd: 0.001 } }),
      judge: async () => ({ answers: [1, 2, 3, 4].map((n) => ({ n, sim: true, motivo: "" })), scores: [], improvement: "", usage: { promptTokens: 1, completionTokens: 1, costUsd: 0.001 } }),
    };

    it("sem a chave recusa; com a chave, mudança no destino pede a descrição, que escreve e pede publicação", async () => {
      reset();
      await expect(new DescribeService(database(), base, deps(), followUps(base), new AlertService(database(), asQueue(fakeQueue()))).run({ destination: "tiradentes" })).rejects.toThrow(/OPENROUTER_API_KEY/);
      await followUps(base).afterChange("tiradentes", "links", { media: false });
      expect(queues.describe.added).toEqual([]);
      // Sem coleta (staging), não escreve: as descrições chegam pela cópia do banco da produção.
      await followUps({ ...keyed, collect: false }).afterChange("tiradentes", "links", { media: false });
      expect(queues.describe.added).toEqual([]);
      await followUps(keyed).afterChange("tiradentes", "links", { media: false });
      expect(queues.describe.added).toEqual([expect.objectContaining({ name: JOBS.describeProperty, data: { destination: "tiradentes" } })]);

      // Um anúncio com texto e lista de comodidades: a hospedagem tem o que descrever (só a lista não basta).
      const [link] = await db.select().from(schema.bookingLink).where(eq(schema.bookingLink.status, "ok")).limit(1);
      await db.insert(schema.listingAmenities).values({ externalRefId: link!.externalRefId!, groups: [{ items: ["Jardim"] }], observedAt: new Date() }).onConflictDoNothing();
      await db.execute(sql`
        UPDATE raw.record rr SET payload = jsonb_set(rr.payload, '{raw}', coalesce(rr.payload->'raw', '{}'::jsonb) || '{"description": "Pousada com jardim."}'::jsonb),
          expires_at = now() + interval '30 days'
        FROM external_ref er WHERE er.id = ${link!.externalRefId!}::uuid AND rr.source_id = er.source_id AND rr.external_id = er.external_id`);

      // Só quem está no ar ganha descrição (ADR-0036).
      await db.update(schema.property).set({ status: "published" });
      reset();
      const service = new DescribeService(database(), keyed, deps({ describer: () => describer }), followUps(keyed), new AlertService(database(), asQueue(fakeQueue())));
      const r = await service.run({ destination: "tiradentes" });
      expect(r.approved).toBeGreaterThan(0);
      expect(requested().publish).toEqual(["descricoes"]);
      expect(await db.select().from(schema.propertyDescription)).toHaveLength(r.approved);
      // Nada mudou: não escreve nem pede publicação.
      reset();
      const again = await service.run({ destination: "tiradentes" });
      expect(again.planned).toBe(0);
      expect(requested().publish).toEqual([]);
    });

    it("reprovadas: um alerta só, com o resumo da rodada; cada reprovação fica como registro (info)", async () => {
      reset();
      const strict: Describer = { ...describer, judge: async () => ({ answers: [1, 2, 3, 4].map((n) => ({ n, sim: false, motivo: "inventou" })), scores: [], improvement: "", usage: { promptTokens: 1, completionTokens: 1, costUsd: 0.001 } }) };
      await db.delete(schema.propertyDescription);
      await db.delete(schema.opsAlert);
      const before = Math.max(0, ...(await db.select({ id: schema.jobEvent.id }).from(schema.jobEvent)).map((e) => e.id));
      const r = await new DescribeService(database(), keyed, deps({ describer: () => strict }), followUps(keyed), new AlertService(database(), asQueue(fakeQueue()))).run({ destination: "tiradentes" });
      expect(r.rejected).toBeGreaterThan(0);
      const alerts = await db.select().from(schema.opsAlert);
      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toMatchObject({ level: "warn", title: `Descrição por IA: ${r.rejected} reprovada(s) e 0 aprovada(s)` });
      expect(alerts[0]!.body).toMatch(/Ficam sem descrição: /);
      const events = (await db.select().from(schema.jobEvent)).filter((e) => e.id > before && e.job === "describe.property");
      expect(events).toHaveLength(r.rejected);
      expect(events.every((e) => e.level === "info")).toBe(true);
    });

    it("todas falham: o job falha (tenta de novo e alerta)", async () => {
      reset();
      const failing: Describer = { ...describer, write: async () => Promise.reject(new ProviderError("OpenRouter HTTP 503")) };
      const service = new DescribeService(database(), keyed, deps({ describer: () => failing }), followUps(keyed), new AlertService(database(), asQueue(fakeQueue())));
      await db.delete(schema.propertyDescription);
      await expect(service.run({ destination: "tiradentes" })).rejects.toThrow(/parou: all \d+ descriptions failed/);
    });
  });

  describe("reviews.refresh", () => {
    const withReviews: WorkerConfig = { ...base, reviews: { login: "l", password: "p", llmKeys: { openrouter: "k" } } };
    const google = { places: async () => ({ found: new Map(), costUsd: 0 }), reviews: async () => ({ found: new Map(), costUsd: 0 }) };
    const service = (config: WorkerConfig, ops: FakeQueue, reader: WorkerDeps["reviews"]) =>
      new ReviewsService(database(), config, deps({ reviews: reader }), followUps(config), new AlertService(database(), asQueue(ops)));

    it("nada mudou: não pede publicação; nova tentativa pede; sem as chaves, recusa", async () => {
      reset();
      const s = service(withReviews, fakeQueue(), () => ({ google, llm: {} as never }));
      expect(await s.run({ destination: "tiradentes" })).toMatchObject({ changed: false });
      expect(requested().publish).toEqual([]);
      await s.run({ destination: "tiradentes" }, { retry: true });
      expect(requested().publish).toEqual(["avaliacoes"]);
      await expect(service(base, fakeQueue(), () => ({ google, llm: {} as never })).run({ destination: "tiradentes" })).rejects.toThrow(/DATAFORSEO/);
    });

    it("sem saldo no Google: vira alerta", async () => {
      await db.update(schema.property).set({ status: "published" }).where(isNotNull(schema.property.location));
      const ops = fakeQueue();
      const broke = { ...google, places: async () => Promise.reject(new GoogleStoppedError("Payment Required")) };
      expect(await service(withReviews, ops, () => ({ google: broke, llm: {} as never })).run({ destination: "tiradentes" })).toMatchObject({ stopped: "Payment Required" });
      expect(ops.added).toEqual([notifyJob()]);
      // Os testes de envio contam os alertas abertos.
      await db.delete(schema.opsAlert);
    });
  });

  describe("news.daily", () => {
    // 9 de março de 2030: nenhum arquivo com data marcada.
    const now = new Date("2030-03-09T10:20:00Z");
    const keyed: WorkerConfig = { ...base, llmKeys: { openrouter: "k" } };
    const service = (config: WorkerConfig, ops: FakeQueue, over: Partial<WorkerDeps> = {}) => new NewsService(database(), config, deps(over), new AlertService(database(), asQueue(ops)));

    it("sem a chave recusa; na subida, antes do horário, não publica", async () => {
      await expect(service(base, fakeQueue()).run({ destination: "tiradentes" }, now)).rejects.toThrow(/OPENROUTER_API_KEY/);
      expect(await service(keyed, fakeQueue()).run({ destination: "tiradentes", catchUp: true }, new Date("2030-03-09T09:00:00Z"))).toEqual({ status: "too_early" });
    });

    it("sem página nova: não há notícia nem alerta", async () => {
      const ops = fakeQueue();
      const reader = { search: async () => [], read: async () => null };
      expect(await service(keyed, ops, { news: () => ({ reader, llm: {} as never }) }).run({ destination: "tiradentes" }, now)).toMatchObject({ status: "nothing" });
      expect(ops.added).toEqual([]);
    });
  });

  describe("media.ingest", () => {
    it("anúncio lido sem foto nova não pede publicação e espera os 7 dias", async () => {
      reset();
      const reads: string[] = [];
      const media: WorkerDeps["media"] = () => ({
        store: memoryStore(),
        readers: {
          booking_coleta: async () => ({
            meter: { summary: () => meter() },
            photos: async (id: string) => (reads.push(id), []),
            close: async () => {},
          }),
        },
      });
      const service = new MediaService(database(), full, deps({ media }), followUps(full));
      const first = await service.run({ destination: "tiradentes" });
      expect(first).toMatchObject({ approved: 0 });
      expect(first.processed).toBeGreaterThan(0);
      expect(requested().publish).toEqual([]);
      const n = reads.length;
      expect(await service.run({ destination: "tiradentes" })).toMatchObject({ processed: 0, waiting: first.processed });
      expect(reads).toHaveLength(n);
      // Nova tentativa: pede a publicação (a anterior pode ter gravado fotos e perdido o pedido).
      await service.run({ destination: "tiradentes" }, { retry: true });
      expect(requested().publish).toEqual(["fotos"]);
    });
  });

  describe("agendamentos na subida", () => {
    it("concorrência global 1, agendamentos do plano, recuperação; agendamento fora do plano é removido", async () => {
      const q = {
        booking: fakeQueue([verifySchedulerId("booking_coleta", "cidade-que-saiu")]),
        airbnb: fakeQueue(),
        datasets: fakeQueue(),
        measure: fakeQueue([measureSchedulerId("tiradentes")]),
        describe: fakeQueue(),
        reviews: fakeQueue(),
        news: fakeQueue(),
        publish: fakeQueue([publishDailySchedulerId("cidade-que-saiu")]),
        ops: fakeQueue(),
      };
      const service = new SchedulesService(database(), base, asQueue(q.booking), asQueue(q.airbnb), asQueue(q.datasets), asQueue(q.measure), asQueue(q.describe), asQueue(q.reviews), asQueue(q.news), asQueue(q.publish), asQueue(q.ops));
      await service.onApplicationBootstrap();
      for (const x of Object.values(q)) expect(x.concurrency).toBe(1);
      expect(q.booking.upserts.map((u) => u.id)).toEqual([
        verifySchedulerId("booking_coleta", "tiradentes"),
        discoverSchedulerId("booking_coleta", "tiradentes"),
        priceSchedulerId("booking_coleta", "tiradentes"),
      ]);
      expect(q.booking.removed).toEqual([verifySchedulerId("booking_coleta", "cidade-que-saiu")]);
      // Sem ORS: a medição agendada antes sai.
      expect(q.measure.removed).toEqual([measureSchedulerId("tiradentes")]);
      expect(q.publish.removed).toEqual([publishDailySchedulerId("cidade-que-saiu")]);
      expect(q.booking.added.map((a) => a.name)).toEqual([JOBS.otaDiscover, JOBS.otaVerify, JOBS.priceCollect]);
      expect(q.datasets.added.map((a) => (a.data as { source: string }).source)).toEqual(["cadastur", "overture"]);
      // Alertas: envio a cada minuto e, na subida, o que ficou pendente.
      expect(q.ops.upserts.map((u) => u.id)).toEqual([NOTIFY_SCHEDULER_ID]);
      expect(q.ops.added.map((a) => a.name)).toEqual([JOBS.opsNotify]);
    });

    it("sem coleta: remove os agendamentos de coleta que existiam e não enfileira recuperação de coleta", async () => {
      const q = {
        booking: fakeQueue([verifySchedulerId("booking_coleta", "tiradentes"), priceSchedulerId("booking_coleta", "tiradentes")]),
        airbnb: fakeQueue([discoverSchedulerId("airbnb_coleta", "tiradentes")]),
        datasets: fakeQueue([datasetSchedulerId("cadastur", "tiradentes")]),
        measure: fakeQueue([measureSchedulerId("tiradentes")]),
        describe: fakeQueue([describeSchedulerId("tiradentes")]),
        reviews: fakeQueue(),
        news: fakeQueue(),
        publish: fakeQueue(),
        ops: fakeQueue(),
      };
      const service = new SchedulesService(
        database(),
        { ...full, collect: false, llmKeys: { openrouter: "or" } },
        asQueue(q.booking),
        asQueue(q.airbnb),
        asQueue(q.datasets),
        asQueue(q.measure),
        asQueue(q.describe),
        asQueue(q.reviews),
        asQueue(q.news),
        asQueue(q.publish),
        asQueue(q.ops),
      );
      await service.onApplicationBootstrap();
      expect(q.booking.removed).toEqual([verifySchedulerId("booking_coleta", "tiradentes"), priceSchedulerId("booking_coleta", "tiradentes")]);
      expect(q.airbnb.removed).toEqual([discoverSchedulerId("airbnb_coleta", "tiradentes")]);
      expect(q.datasets.removed).toEqual([datasetSchedulerId("cadastur", "tiradentes")]);
      expect(q.measure.removed).toEqual([measureSchedulerId("tiradentes")]);
      // Sem coleta, nem a descrição por IA (as descrições chegam pela cópia do banco da produção).
      expect(q.describe.removed).toEqual([describeSchedulerId("tiradentes")]);
      for (const x of [q.booking, q.airbnb, q.datasets, q.measure, q.describe]) {
        expect(x.upserts).toEqual([]);
        expect(x.added).toEqual([]);
      }
      expect(q.publish.upserts.map((u) => u.id)).toEqual([publishDailySchedulerId("tiradentes"), REVALIDATE_SCHEDULER_ID]);
      expect(q.ops.upserts.map((u) => u.id)).toEqual([NOTIFY_SCHEDULER_ID]);
    });
  });

  describe("alertas", () => {
    it("o alerta é gravado e pede o envio; sem fila, fica gravado para o envio agendado", async () => {
      const ops = fakeQueue();
      await new AlertService(database(), asQueue(ops)).raise({ key: "teste__fila", level: "warn", title: "lote retido", destination: "tiradentes" });
      expect(ops.added).toEqual([notifyJob()]);
      const down = fakeQueue();
      down.add = async () => {
        throw new Error("Redis fora do ar");
      };
      await new AlertService(database(), asQueue(down)).raise({ key: "teste__sem_fila", level: "error", title: "falhou" });
      const rows = await db.select({ key: schema.opsAlert.key, destinationId: schema.opsAlert.destinationId }).from(schema.opsAlert);
      expect(rows.map((r) => r.key).sort()).toEqual(["teste__fila", "teste__sem_fila"]);
      expect(rows.find((r) => r.key === "teste__fila")!.destinationId).not.toBeNull();
    });

    it("ops.notify envia os pendentes pelo canal, com o ambiente, e não reenvia", async () => {
      const sent: string[] = [];
      const notifier: Notifier = { channel: "fake", send: async (html) => void sent.push(html) };
      const service = new NotifyService(database(), { ...base, env: "staging" }, deps({ notifier: () => notifier }));
      const r = await service.run();
      expect(r).toMatchObject({ sent: 2, messages: 1, pending: 0 });
      expect(sent[0]).toMatch(/^<b>\[staging\]<\/b> 2 alertas\n\n🔴 <b>falhou<\/b>/);
      expect(sent[0]).toContain("🟠 <b>lote retido</b>\ntiradentes");
      expect(await service.run()).toMatchObject({ due: 0, sent: 0 });
      const sweeper = { run: async () => "rodada" } as unknown as SweeperService;
      expect(await new OpsProcessor(service, sweeper).process({ name: JOBS.opsNotify } as Job)).toMatchObject({ due: 0 });
      expect(await new OpsProcessor(service, sweeper).process({ name: JOBS.sweeperReconcile } as Job)).toBe("rodada");
      await expect(new OpsProcessor(service, sweeper).process({ name: "outro" } as Job)).rejects.toThrow(/unknown job in queue ops/);
    });
  });

  describe("sweeper.reconcile", () => {
    const opsQueues = () => ({
      booking: fakeQueue(),
      airbnb: fakeQueue(),
      datasets: fakeQueue(),
      measure: fakeQueue(),
      describe: fakeQueue(),
      reviews: fakeQueue(),
      news: fakeQueue(),
      publish: fakeQueue(),
      ops: fakeQueue(),
    });
    const schedulesOf = (q: ReturnType<typeof opsQueues>, config = base) =>
      new SchedulesService(database(), config, asQueue(q.booking), asQueue(q.airbnb), asQueue(q.datasets), asQueue(q.measure), asQueue(q.describe), asQueue(q.reviews), asQueue(q.news), asQueue(q.publish), asQueue(q.ops));
    const sweeperOf = (q: ReturnType<typeof opsQueues>, over: { config?: WorkerConfig; deps?: Partial<WorkerDeps>; schedules?: SchedulesService } = {}) => {
      const config = over.config ?? base;
      return new SweeperService(database(), config, deps(over.deps), over.schedules ?? schedulesOf(q, config), followUps(config), new AlertService(database(), asQueue(q.ops)));
    };
    const destRow = async () => (await db.select().from(schema.destination).where(eq(schema.destination.slug, "tiradentes")))[0]!;

    it("o pedido de publicação é gravado antes da fila; o que se perdeu é pedido de novo", async () => {
      reset();
      const before = Date.now();
      await followUps(base).publish("tiradentes", "links");
      expect((await destRow()).publishRequestedAt!.getTime()).toBeGreaterThanOrEqual(before);
      expect(requested().publish).toEqual(["links"]);

      // Pedido de 1 h atrás que nenhuma publicação atendeu: a fila perdeu o job.
      reset();
      await db.update(schema.destination).set({ publishRequestedAt: new Date(Date.now() - 3_600_000), publishCheckedAt: null }).where(eq(schema.destination.slug, "tiradentes"));
      const q = opsQueues();
      const r = await sweeperOf(q).run();
      expect(r.republished).toEqual(["tiradentes"]);
      expect(requested().publish).toEqual(["rotina"]);
      // O novo pedido é recente: a rodada seguinte espera a publicação.
      reset();
      expect((await sweeperOf(q).run()).republished).toEqual([]);
      // Atendido pela publicação: some.
      await db.update(schema.destination).set({ publishRequestedAt: new Date(Date.now() - 3_600_000), publishCheckedAt: new Date() }).where(eq(schema.destination.slug, "tiradentes"));
      expect((await sweeperOf(q).run()).republished).toEqual([]);
    });

    it("regra nova de resolução: reprocessa sem coleta e pede a publicação, uma vez", async () => {
      const dest = await destRow();
      const [p] = await db
        .insert(schema.property)
        .values({ destinationId: dest.id, slug: "pousada-da-regra-nova", name: "Pousada da Regra Nova", kind: "hotel", resolverRevision: 0 })
        .returning();
      const q = opsQueues();
      reset();
      const r = await sweeperOf(q, { config: { ...base, collect: false } }).run();
      expect(r.reprocessed).toEqual(["tiradentes"]);
      expect(requested().publish).toEqual(["rotina"]);
      const [after] = await db.select().from(schema.property).where(eq(schema.property.id, p!.id));
      expect(after).toMatchObject({ kind: "pousada", resolverRevision: RESOLVER_REVISION });
      reset();
      expect((await sweeperOf(q).run()).reprocessed).toEqual([]);
    });

    it("alertas de estado: abre e pede o envio, resolve quando acaba; fila parada; sinal ao vigia", async () => {
      const q = opsQueues();
      const beats: { status: string; body: string }[] = [];
      const heartbeat = async (_url: string, status: "ok" | "fail", body: string) => (beats.push({ status, body }), { ok: true });
      const config = { ...base, healthcheckUrl: "https://hc-ping.com/x", env: "staging" as const };
      const sweeper = sweeperOf(q, { config, deps: { heartbeat } });
      const [event] = await db
        .insert(schema.jobEvent)
        .values({ job: "ota.verify", level: "error", message: "40 de 50 anúncios fora do ar em booking_coleta", data: { destination: "tiradentes" } })
        .returning();
      q.publish.jobs.active = [{ id: "9", name: JOBS.publishDestination, timestamp: Date.now() - QUEUE_STUCK_MS - 60_000, processedOn: Date.now() - QUEUE_STUCK_MS - 60_000 }];

      const first = await sweeper.run();
      expect(first.opened).toEqual(expect.arrayContaining([`job_error__${event!.id}`, "queue_stuck__publish"]));
      expect(q.ops.added.map((a) => a.name)).toContain(JOBS.opsNotify);
      expect(beats.at(-1)).toMatchObject({ status: "ok", body: expect.stringMatching(/^\[staging\] \d+ alerta\(s\) de estado aberto\(s\); \d+ novo\(s\)/) });

      // Na rodada seguinte, nada novo; com a fila andando e o evento apagado, os dois se resolvem.
      expect((await sweeper.run()).opened).toEqual([]);
      q.publish.jobs.active = [];
      await db.delete(schema.jobEvent).where(eq(schema.jobEvent.id, event!.id));
      const third = await sweeper.run();
      expect(third.resolved).toEqual(expect.arrayContaining([`job_error__${event!.id}`, "queue_stuck__publish"]));

      // Redis fora do ar no meio da rodada: falha, e o vigia recebe o /fail.
      q.measure.getJobs = async () => {
        throw new Error("Connection is closed.");
      };
      await expect(sweeper.run()).rejects.toThrow(/Connection is closed/);
      expect(beats.at(-1)).toEqual({ status: "fail", body: "[staging] rodada falhou: Connection is closed." });
    });

    it("agendamentos: recria o que sumiu, sem remover nada; agendamento da subida sumido vira alerta", async () => {
      const q = opsQueues();
      const schedules = schedulesOf(q);
      const sweeper = sweeperOf(q, { schedules });
      // Antes de a subida terminar neste processo, o sweeper não mexe nos agendamentos.
      expect((await sweeper.run()).recreated).toBeNull();
      await schedules.onApplicationBootstrap();
      expect(schedules.ready).toBe(true);
      expect((await sweeper.run()).recreated).toEqual({});

      // O Redis perdeu tudo; um agendamento estranho (de outro contêiner) aparece e fica.
      for (const x of Object.values(q)) {
        x.upserts.length = 0;
        x.added.length = 0;
      }
      q.booking.getJobSchedulers = async () => [...q.booking.upserts.map((u) => u.id), "de-outro-conteiner"].map((key) => ({ key }));
      const r = await sweeper.run();
      expect(r.recreated![QUEUES.ops]).toEqual([NOTIFY_SCHEDULER_ID]);
      expect(r.recreated![QUEUES.publish]).toEqual([publishDailySchedulerId("tiradentes"), REVALIDATE_SCHEDULER_ID]);
      expect(q.booking.removed).toEqual([]);
      // Recuperação só nas filas onde faltava algo (aqui, todas).
      expect(q.booking.added.map((a) => a.name)).toEqual([JOBS.otaDiscover, JOBS.otaVerify, JOBS.priceCollect]);
      const [lost] = await db.select().from(schema.opsAlert).where(eq(schema.opsAlert.key, "schedules_lost"));
      expect(lost).toMatchObject({ level: "warn", title: "Agendamentos recriados: o Redis perdeu os dados" });
    });

    it("a rodada entra na fila uma vez, pelo relógio do processo", async () => {
      const q = opsQueues();
      const sweeper = sweeperOf(q);
      await sweeper.enqueue();
      expect(q.ops.added).toEqual([sweeperJob()]);
      expect(sweeperJob().opts.deduplication).toEqual({ id: "sweeper" });
      q.ops.add = async () => {
        throw new Error("Redis fora do ar");
      };
      await expect(sweeper.enqueue()).resolves.toBeUndefined();
    });
  });
});

/** Alertas falsos: guarda o que seria gravado. */
function fakeAlerts() {
  const raised: AlertInput[] = [];
  return { raised, service: { raise: async (a: AlertInput) => void raised.push(a) } as unknown as AlertService };
}
const noAlerts = fakeAlerts().service;

describe("processadores", () => {
  const services = () => {
    const calls: { job: string; data: unknown; opts: unknown }[] = [];
    const svc = (job: string) => ({ run: async (data: unknown, opts: unknown) => (calls.push({ job, data, opts }), { import: null }) });
    return {
      calls,
      verify: svc(JOBS.otaVerify) as unknown as OtaVerifyService,
      discover: svc(JOBS.otaDiscover) as unknown as OtaDiscoverService,
      media: svc(JOBS.mediaIngest) as unknown as MediaService,
      prices: { run: async (data: unknown, opts: unknown) => (calls.push({ job: JOBS.priceCollect, data, opts }), { status: "fresh" }) } as unknown as PriceService,
      datasets: svc(JOBS.importDiscover) as unknown as DatasetImportService,
    };
  };
  const job = (name: string, attemptsStarted = 1) => ({ name, data: { destination: "tiradentes" }, attemptsStarted }) as unknown as Job;

  it("a fila da fonte despacha pelo nome do job e avisa quando é nova tentativa", async () => {
    const s = services();
    const booking = new BookingSourceProcessor(s.verify, s.discover, s.media, s.prices, noAlerts);
    await booking.process(job(JOBS.otaVerify));
    await booking.process(job(JOBS.otaDiscover, 2));
    await booking.process(job(JOBS.mediaIngest));
    const airbnb = new AirbnbSourceProcessor(s.verify, s.discover, s.media, s.prices, noAlerts);
    expect(await airbnb.process(job(JOBS.priceCollect, 2))).toEqual({ status: "fresh" });
    expect(s.calls.map((c) => [c.job, c.opts])).toEqual([
      [JOBS.otaVerify, { retry: false }],
      [JOBS.otaDiscover, { retry: true }],
      [JOBS.mediaIngest, { retry: false }],
      [JOBS.priceCollect, { retry: true }],
    ]);
    await expect(airbnb.process(job("outro"))).rejects.toThrow(/source-airbnb: outro/);
    const datasets = new DatasetsProcessor(s.datasets, noAlerts);
    await datasets.process(job(JOBS.importDiscover, 3));
    expect(s.calls.at(-1)).toMatchObject({ job: JOBS.importDiscover, opts: { retry: true } });
    await expect(datasets.process(job(JOBS.otaVerify))).rejects.toThrow(/unknown job/);
  });

  it("job que esgota as tentativas vira alerta; tentativa que ainda volta, não", async () => {
    const a = fakeAlerts();
    const p = new DatasetsProcessor(services().datasets, a.service);
    const failed = (attemptsMade: number) =>
      ({ id: "42", name: JOBS.importDiscover, data: { source: "cadastur", destination: "tiradentes" }, attemptsMade, opts: { attempts: 3 } }) as unknown as Job;
    await p.onFailed(failed(1), new Error("CKAN fora do ar"));
    await p.onFailed(failed(2), new Error("CKAN fora do ar"));
    expect(a.raised).toEqual([]);
    await p.onFailed(failed(3), new Error("CKAN fora do ar"));
    expect(a.raised).toEqual([
      {
        key: "job_failed__datasets__import.discover__cadastur__tiradentes",
        level: "error",
        title: "import.discover (cadastur) falhou depois de 3 tentativas",
        body: "CKAN fora do ar · fila datasets, job 42",
        destination: "tiradentes",
        data: { queue: "datasets", job: JOBS.importDiscover, jobId: "42", attemptsMade: 3 },
      },
    ]);
    // Erro que não admite nova tentativa avisa na hora; job sem tentativas configuradas também.
    const unrecoverable = Object.assign(new Error("lote inválido"), { name: "UnrecoverableError" });
    await p.onFailed(failed(1), unrecoverable);
    await p.onFailed({ id: "7", name: JOBS.publishRevalidate, data: {}, attemptsMade: 1, opts: {} } as unknown as Job, new Error("x"));
    expect(a.raised.map((r) => r.key)).toEqual([
      "job_failed__datasets__import.discover__cadastur__tiradentes",
      "job_failed__datasets__import.discover__cadastur__tiradentes",
      "job_failed__datasets__publish.revalidate__-__-",
    ]);
    // Banco fora do ar: o evento não derruba o worker.
    const broken = new DatasetsProcessor(services().datasets, { raise: async () => Promise.reject(new Error("banco fora")) } as unknown as AlertService);
    await expect(broken.onFailed(failed(3), new Error("x"))).resolves.toBeUndefined();
    await expect(p.onFailed(undefined, new Error("x"))).resolves.toBeUndefined();
  });

  it("verify guarda no job só as contagens do lote", async () => {
    const verify = { run: async () => ({ planned: 1, import: { status: "promoted", runId: "r", gateFailures: [], counts: {}, changes: ["muito texto"] } }) as unknown as VerifyReport } as unknown as OtaVerifyService;
    const s = services();
    const r = await new BookingSourceProcessor(verify, s.discover, s.media, s.prices, noAlerts).process(job(JOBS.otaVerify));
    expect(r).toEqual({ planned: 1, import: { status: "promoted", runId: "r", gateFailures: [] } });
  });
});

describe("processador da publicação", () => {
  const report = (status: PublishReport["status"]) =>
    ({ status, publicationId: null, counts: { published: 0, draftTotal: 0, diff: { addedTotal: 0, removedTotal: 0, changed: 0 } } }) as unknown as PublishReport;
  const job = (name: string) => {
    const moved: number[] = [];
    return { moved, job: { name, data: { destination: "tiradentes", reason: "links" }, moveToDelayed: async (ts: number) => void moved.push(ts) } as unknown as Job };
  };

  it("publicação recente demais volta para a fila no fim da janela", async () => {
    const p = new PublishProcessor({ publish: async () => report("too_soon") } as unknown as PublishService, { publishDelayMs: 60_000 } as WorkerConfig, noAlerts);
    const { job: j, moved } = job(JOBS.publishDestination);
    const before = Date.now();
    await expect(p.process(j, "token")).rejects.toBeInstanceOf(DelayedError);
    expect(moved[0]).toBeGreaterThanOrEqual(before + 60_000);
  });

  it("revalidação e job desconhecido", async () => {
    let revalidated = 0;
    const p = new PublishProcessor({ revalidate: async () => void revalidated++ } as unknown as PublishService, {} as WorkerConfig, noAlerts);
    await p.process(job(JOBS.publishRevalidate).job);
    expect(revalidated).toBe(1);
    await expect(p.process(job("outro").job)).rejects.toThrow(/unknown job/);
  });
});
