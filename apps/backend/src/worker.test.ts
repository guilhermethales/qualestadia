/** Worker sem Redis: configuração, checagem do Redis, opções das filas e o encadeamento verify → publicação. */
import { DelayedError, type Job, type Queue } from "bullmq";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadAmenityMap, loadAttributeDefinitions } from "@qe/content";
import { syncAttributeCatalog } from "@qe/curation";
import { schema, type AnyDatabase } from "@qe/db";
import { createTestDb } from "@qe/db/testing";
import { importBatch, type VerifyReport } from "@qe/ingest";
import type { PublishReport } from "@qe/publish";
import { contentHash, type ExternalRecord, type ListingReader, type NormalizedFields } from "@qe/sources";
import { DEFAULT_PUBLISH_DELAY_MS, loadWorkerConfig, type WorkerConfig } from "./config";
import { BookingVerifyProcessor, PublishProcessor } from "./processors";
import { JOBS, PUBLISH_DAILY_CRON, publishDailySchedulerId, publishDedupId, publishJob, TIMEZONE, VERIFY_CRON, verifyCatchUpId, verifySchedulerId } from "./queues";
import { redisDurabilityProblems } from "./redis";
import { OtaVerifyService, SchedulesService, type DatabaseService, type PublishService } from "./services";

describe("configuração", () => {
  const base = { DATABASE_URL: "postgres://w@db/qe", REDIS_URL: "redis://default:x@redis.railway.internal:6379", QE_SOURCE_CACHE_ROOT: "/tmp/qe" };
  it("lê o ambiente e acusa o que falta", () => {
    expect(loadWorkerConfig(base)).toMatchObject({ databaseUrl: base.DATABASE_URL, redisUrl: base.REDIS_URL, publishDelayMs: DEFAULT_PUBLISH_DELAY_MS, revalidate: undefined });
    expect(() => loadWorkerConfig({})).toThrow(/DATABASE_URL, REDIS_URL/);
    expect(() => loadWorkerConfig({ ...base, REDIS_URL: "localhost:6379" })).toThrow(/redis:\/\//);
    expect(() => loadWorkerConfig({ ...base, REVALIDATE_URL: "https://x/api/revalidate" })).toThrow(/vão juntas/);
    expect(loadWorkerConfig({ ...base, REVALIDATE_URL: "https://x/api/revalidate", REVALIDATE_SECRET: "s" }).revalidate).toEqual({ endpoint: "https://x/api/revalidate", secret: "s" });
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
  it("ids sem dois-pontos (o BullMQ recusa) e agendamento diário por fonte", () => {
    for (const id of [verifySchedulerId("booking_coleta", "tiradentes"), verifyCatchUpId("airbnb_coleta", "tiradentes"), publishDedupId("tiradentes"), publishDailySchedulerId("tiradentes")])
      expect(id).not.toContain(":");
    expect(VERIFY_CRON.booking_coleta).not.toBe(VERIFY_CRON.airbnb_coleta);
  });
  it("publicação: a primeira mudança abre a janela; as seguintes caem no mesmo job", () => {
    const j = publishJob("tiradentes", "links", 900_000);
    expect(j).toMatchObject({ name: JOBS.publishDestination, data: { destination: "tiradentes", reason: "links" } });
    expect(j.opts).toMatchObject({ delay: 900_000, deduplication: { id: "publish__tiradentes", keepLastIfActive: true } });
  });
});

describe("ota.verify → publicação", () => {
  let db: AnyDatabase;
  let client: Awaited<ReturnType<typeof createTestDb>>["client"];
  const config: WorkerConfig = { databaseUrl: "", redisUrl: "", sourceCacheRoot: "/tmp/qe-worker-test", publishDelayMs: 1000 };
  const added: { name: string; data: unknown; opts: unknown }[] = [];
  const queue = { add: async (name: string, data: unknown, opts: unknown) => void added.push({ name, data, opts }) } as unknown as Queue;

  const rec = (slug: string, day: string): ExternalRecord => {
    const fields: NormalizedFields = { name: `Pousada ${slug}`, kind: "pousada", location: { lat: -21.11, lng: -44.177, precision: "exact" }, listing: { verifiedAt: day } };
    return { externalId: slug, url: `https://www.booking.com/hotel/br/${slug}.html`, fetchedAt: `${day}T09:00:00.000Z`, contentHash: contentHash(fields), fields, raw: {} };
  };
  const reader = (answers: Record<string, ExternalRecord>): ListingReader => ({
    read: async (id) => (answers[id] ? { status: "ok", record: answers[id]! } : { status: "unavailable", reason: "?" }),
    meter: { summary: () => ({ source: "booking", requests: 1, failures: 0, blocks: 0, gone: 0, failureRate: 0, parseFailures: 0, megabytes: 0, minutes: 0, errors: [] }) },
    close: async () => {},
  });

  /** Descoberta de 10 dias atrás: o link já está na janela de releitura. */
  const importOld = (slugs: string[]) => {
    const old = new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10);
    const t = new Date(Date.now() - 10 * 86_400_000).toISOString();
    return importBatch(db, {
      batch: { source: "booking_coleta", destination: "tiradentes", revision: t, mode: "discovery", collectedAt: t, complete: true, meter: reader({}).meter.summary(), records: slugs.map((s) => rec(s, old)), notes: [] },
      destinationName: "Tiradentes",
      amenities: loadAmenityMap(),
      now: new Date(t),
    });
  };

  beforeAll(async () => {
    ({ db, client } = await createTestDb());
    await db.transaction((tx) => syncAttributeCatalog(tx, loadAttributeDefinitions(), () => {}).then(() => undefined));
    await client.exec("SET ROLE qe_worker");
    await importOld(["pousada-a"]);
  }, 60_000);
  afterAll(async () => {
    await client.close();
  });

  it("link renovado pede a publicação do destino; sem nada a reler, não pede", async () => {
    const today = new Date().toISOString().slice(0, 10);
    const service = new OtaVerifyService({ db } as DatabaseService, config, async () => reader({ "pousada-a": rec("pousada-a", today) }), queue);
    const r = await service.run({ source: "booking_coleta", destination: "tiradentes" });
    expect(r).toMatchObject({ planned: 1, read: { ok: 1 }, changed: true });
    const [link] = await db.select().from(schema.bookingLink).innerJoin(schema.externalRef, eq(schema.externalRef.id, schema.bookingLink.externalRefId));
    expect(link!.booking_link.verifiedAt?.toISOString().slice(0, 10)).toBe(today);
    expect(added).toEqual([{ name: JOBS.publishDestination, data: { destination: "tiradentes", reason: "links" }, opts: expect.objectContaining({ delay: 1000 }) }]);

    const again = await service.run({ source: "booking_coleta", destination: "tiradentes" });
    expect(again).toMatchObject({ planned: 0, changed: false });
    expect(added).toHaveLength(1);
  });

  it("se a fila falha depois de gravar, a nova tentativa pede a publicação", async () => {
    await importOld(["pousada-b"]);
    const today = new Date().toISOString().slice(0, 10);
    let down = true;
    const flaky = {
      add: async (name: string, data: unknown, opts: unknown) => {
        if (down) {
          down = false;
          throw new Error("Redis fora do ar");
        }
        added.push({ name, data, opts });
      },
    } as unknown as Queue;
    const service = new OtaVerifyService({ db } as DatabaseService, config, async () => reader({ "pousada-b": rec("pousada-b", today) }), flaky);
    const n = added.length;
    await expect(service.run({ source: "booking_coleta", destination: "tiradentes" })).rejects.toThrow(/Redis/);
    // A primeira tentativa gravou: a nova não tem mais o que reler, mas pede a publicação.
    const retry = await service.run({ source: "booking_coleta", destination: "tiradentes" }, { retry: true });
    expect(retry).toMatchObject({ planned: 0, changed: false });
    expect(added.slice(n)).toEqual([{ name: JOBS.publishDestination, data: { destination: "tiradentes", reason: "links" }, opts: expect.objectContaining({ delay: 1000 }) }]);
  });

  it("o processador avisa o serviço quando o job é nova tentativa", async () => {
    const calls: unknown[] = [];
    const verify = { run: async (_d: unknown, o: unknown) => (calls.push(o), { import: null } as unknown as VerifyReport) } as unknown as OtaVerifyService;
    const p = new BookingVerifyProcessor(verify);
    const data = { source: "booking_coleta", destination: "tiradentes" };
    await p.process({ data, attemptsStarted: 1 } as unknown as Job);
    await p.process({ data, attemptsStarted: 2 } as unknown as Job);
    expect(calls).toEqual([{ retry: false }, { retry: true }]);
  });

  it("agendamentos: publicação de conferência diária por destino; a de destino que saiu é removida", async () => {
    const fakeQueue = (existing: string[] = []) => {
      const q = {
        upserts: [] as { id: string; repeat: unknown; template: unknown }[],
        removed: [] as string[],
        upsertJobScheduler: async (id: string, repeat: unknown, template: unknown) => void q.upserts.push({ id, repeat, template }),
        add: async () => {},
        getJobSchedulers: async () => [...existing, ...q.upserts.map((u) => u.id)].map((key) => ({ key })),
        removeJobScheduler: async (id: string) => void q.removed.push(id),
      };
      return q;
    };
    const publish = fakeQueue([publishDailySchedulerId("cidade-que-saiu")]);
    const service = new SchedulesService({ db } as DatabaseService, fakeQueue() as unknown as Queue, fakeQueue() as unknown as Queue, publish as unknown as Queue);
    await service.onApplicationBootstrap();
    expect(publish.upserts.find((u) => u.id === publishDailySchedulerId("tiradentes"))).toMatchObject({
      repeat: { pattern: PUBLISH_DAILY_CRON, tz: TIMEZONE },
      template: { name: JOBS.publishDestination, data: { destination: "tiradentes", reason: "rotina" } },
    });
    expect(publish.removed).toEqual([publishDailySchedulerId("cidade-que-saiu")]);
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
    const p = new PublishProcessor({ publish: async () => report("too_soon") } as unknown as PublishService, { publishDelayMs: 60_000 } as WorkerConfig);
    const { job: j, moved } = job(JOBS.publishDestination);
    const before = Date.now();
    await expect(p.process(j, "token")).rejects.toBeInstanceOf(DelayedError);
    expect(moved[0]).toBeGreaterThanOrEqual(before + 60_000);
  });

  it("revalidação e job desconhecido", async () => {
    let revalidated = 0;
    const p = new PublishProcessor({ revalidate: async () => void revalidated++ } as unknown as PublishService, {} as WorkerConfig);
    await p.process(job(JOBS.publishRevalidate).job);
    expect(revalidated).toBe(1);
    await expect(p.process(job("outro").job)).rejects.toThrow(/desconhecido/);
  });
});
