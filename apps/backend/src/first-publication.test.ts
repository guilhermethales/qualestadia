/**
 * A primeira publicação é manual (ADR-0046), em banco efêmero e com os serviços de verdade: cidade com
 * hospedagens prontas e sem versão no ar não publica por nenhum caminho automático; com versão no ar,
 * os mesmos caminhos publicam.
 */
import type { Job, Queue } from "bullmq";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadAmenityMap, loadAttributeDefinitions, loadDestinationConfig, loadDestinationGeography } from "@qe/content";
import { syncCuration } from "@qe/curation";
import { schema, type AnyDatabase } from "@qe/db";
import { createTestDb } from "@qe/db/testing";
import { importBatch } from "@qe/ingest";
import { memoryStore } from "@qe/media";
import { publishDestination, withdrawPublication } from "@qe/publish";
import { contentHash, type ExternalRecord, type NormalizedFields } from "@qe/sources";
import type { WorkerConfig } from "./config";
import { PublishProcessor } from "./processors";
import { JOBS, QUEUES } from "./queues";
import { AlertService, FollowUpService, MediaService, PriceService, PublishService, SchedulesService, SweeperService, schedulePlan, type DatabaseService, type WorkerDeps } from "./services";

const CITY = "tiradentes";
const MEDIA = "https://media.test";
const config: WorkerConfig = { databaseUrl: "", redisUrl: "", sourceCacheRoot: "/tmp/qe-first-publication-test", publishDelayMs: 0, mediaBaseUrl: MEDIA, env: "development", collect: true, llmKeys: {} };
const meter = () => ({ source: "booking", requests: 1, failures: 0, blocks: 0, gone: 0, failureRate: 0, parseFailures: 0, megabytes: 0, minutes: 0, errors: [] });

type Added = { name: string; data: unknown };
const fakeQueue = () => {
  const added: Added[] = [];
  return {
    added,
    queue: {
      add: async (name: string, data: unknown) => void added.push({ name, data }),
      getJobs: async () => [],
    } as unknown as Queue,
  };
};

describe("primeira publicação só manual", () => {
  let db: AnyDatabase;
  let client: Awaited<ReturnType<typeof createTestDb>>["client"];
  let day = 0;
  const publishQueue = fakeQueue();
  const other = fakeQueue().queue;
  const database = () => ({ db }) as DatabaseService;
  const followUps = () => new FollowUpService(database(), config, publishQueue.queue, other, other, other);
  const alerts = () => new AlertService(database(), other);

  const live = async () => (await db.select({ id: schema.destination.currentPublicationId }).from(schema.destination).where(eq(schema.destination.slug, CITY)))[0]!.id;
  const versions = async () => (await db.select({ id: schema.publication.id }).from(schema.publication)).length;

  /** Consome a fila de publicação como o worker e devolve o resultado de cada job. */
  const drain = async () => {
    const processor = new PublishProcessor(new PublishService(database(), config, followUps()), config, alerts());
    const out: string[] = [];
    for (const j of publishQueue.added.splice(0)) out.push(((await processor.process(j as unknown as Job)) as { status: string }).status);
    return out;
  };

  const prices: WorkerDeps["prices"] = async () => ({
    search: async () => ({ reads: [{ externalId: "pousada-a", total: 90_000, taxesIncluded: "unknown" as const }], complete: true }),
    meter: { summary: meter },
    close: async () => {},
  });
  const media: WorkerDeps["media"] = () => ({ store: memoryStore(), readers: { booking_coleta: async () => ({ photos: async () => [], meter: { summary: meter }, close: async () => {} }) } });
  const deps = { prices, media } as unknown as WorkerDeps;

  /** Os caminhos automáticos. Cada um põe o pedido na fila de publicação pelo código do worker. */
  const paths: [string, () => Promise<unknown>][] = [
    [
      "rotina diária das 6h30",
      async () => {
        const daily = schedulePlan([CITY], { media: true, measure: true }).schedulers[QUEUES.publish]!.find((s) => s.template.name === JOBS.publishDestination)!;
        expect(daily.repeat.pattern).toBe("30 6 * * *");
        publishQueue.added.push(daily.template);
      },
    ],
    [
      "varredura de 15 minutos (pedido sem atendimento)",
      async () => {
        await db.update(schema.destination).set({ publishRequestedAt: new Date(Date.now() - 7_200_000), publishCheckedAt: null });
        const schedules = { ready: false, queues: { [QUEUES.ops]: other } } as unknown as SchedulesService;
        const sweeper = new SweeperService(database(), config, deps, schedules, followUps(), alerts());
        expect((await sweeper.run()).republished).toEqual([CITY]);
      },
    ],
    [
      "preços",
      async () => {
        // Um dia novo por rodada: a coleta de preços é uma por dia.
        const r = await new PriceService(database(), config, deps, followUps()).run({ source: "booking_coleta", destination: CITY }, { now: new Date(Date.now() + day++ * 86_400_000) });
        expect(r).toMatchObject({ status: "collected", written: 3 });
      },
    ],
    // Nova tentativa: o MediaService pede a publicação mesmo sem foto nova nesta rodada.
    ["fotos", () => new MediaService(database(), config, deps, followUps()).run({ destination: CITY }, { retry: true })],
    ["descoberta e releitura", () => followUps().afterChange(CITY, "coleta")],
  ];

  beforeAll(async () => {
    ({ db, client } = await createTestDb());
    await client.exec("SET ROLE qe_worker");
    await syncCuration(db, {
      destination: CITY,
      destinationName: "Tiradentes",
      sha: "sha-1",
      records: [],
      attributes: loadAttributeDefinitions(),
      selections: [],
      geography: { geography: loadDestinationGeography(CITY)!, config: loadDestinationConfig(CITY) },
      now: new Date(),
    });
    const now = new Date();
    const fields: NormalizedFields = {
      name: "Pousada A",
      kind: "pousada",
      location: { lat: -21.1105, lng: -44.177, precision: "exact" },
      parking: "on_site",
      listing: { verifiedAt: now.toISOString().slice(0, 10) },
    };
    const record: ExternalRecord = { externalId: "pousada-a", url: "https://www.booking.com/hotel/br/pousada-a.html", fetchedAt: now.toISOString(), contentHash: contentHash(fields), fields, raw: {} };
    await importBatch(db, {
      batch: { source: "booking_coleta", destination: CITY, revision: now.toISOString(), mode: "discovery", collectedAt: now.toISOString(), complete: true, meter: meter(), records: [record], notes: [] },
      destinationName: "Tiradentes",
      amenities: loadAmenityMap(),
      now,
    });
    const [p] = await db.select().from(schema.property);
    const [s] = await db.select().from(schema.source).where(eq(schema.source.key, "booking_coleta"));
    await db.insert(schema.mediaAsset).values(
      [0, 1, 2].map((i) => ({
        propertyId: p!.id,
        sourceId: s!.id,
        storageKey: `${CITY}/pousada-a/${i}.jpg`,
        contentHash: `foto-${i}`,
        perceptualHash: ["0f0f0f0f0f0f0f0f", "ff00ff00ff00ff00", "3c3c3c3cc3c3c3c3"][i]!,
        width: 1200,
        height: 800,
        alt: `Foto ${i + 1}`,
        license: "ota_listing" as const,
        status: "approved" as const,
        position: i,
      })),
    );
  }, 60_000);
  afterAll(async () => {
    await client.close();
  });

  const manual = (over: { dryRun?: boolean } = {}) => publishDestination(db, { destination: CITY, config: loadDestinationConfig(CITY), mediaBaseUrl: MEDIA, reason: "manual", ...over });

  it("a cidade está pronta: só falta a decisão", async () => {
    expect(await manual({ dryRun: true })).toMatchObject({ status: "published", counts: { published: 1 } });
    expect(await live()).toBeNull();
  });

  it.each(paths)("sem versão no ar, não publica: %s", async (_name, request) => {
    await request();
    expect(await drain()).toEqual(["awaiting_first"]);
    expect(await live()).toBeNull();
    expect(await versions()).toBe(0);
  });

  it.each([undefined, null, "", "manual", "demo", "outro"])("job da fila com motivo %j: não publica e não tenta de novo", async (reason) => {
    publishQueue.added.push({ name: JOBS.publishDestination, data: { destination: CITY, reason } });
    await expect(drain()).rejects.toMatchObject({ name: "UnrecoverableError", message: expect.stringContaining("invalid reason") });
    expect(await live()).toBeNull();
    expect(await versions()).toBe(0);
  });

  it("o pedido fica atendido: a varredura seguinte não insiste", async () => {
    const [d] = await db.select().from(schema.destination);
    expect(d!.publishCheckedAt!.getTime()).toBeGreaterThanOrEqual(d!.publishRequestedAt!.getTime());
  });

  it("a manual publica", async () => {
    expect((await manual()).status).toBe("published");
    expect(await live()).not.toBeNull();
  });

  it.each(paths)("com versão no ar, publica como antes: %s", async (name, request) => {
    const before = await live();
    // Mudança visível, para haver o que publicar.
    await db.update(schema.mediaAsset).set({ alt: sql`${`${name} `} || ${schema.mediaAsset.position}::text` });
    await request();
    expect(await drain()).toEqual(["published"]);
    expect(await live()).not.toBe(before);
  });

  it.each(paths)("retirada do ar, não volta sozinha: %s", async (_name, request) => {
    if ((await live()) !== null) await withdrawPublication(db, CITY);
    const kept = await versions();
    await request();
    expect(await drain()).toEqual(["awaiting_first"]);
    expect(await live()).toBeNull();
    expect(await versions()).toBe(kept);
  });
});
