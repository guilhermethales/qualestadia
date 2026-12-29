/**
 * `descoberta: manual` (ADR-0046), em banco efêmero e com os serviços de verdade: semanas de rotina do
 * worker sem a busca por cidade. Nenhuma hospedagem nova entra, e as que já estavam seguem no ar, com
 * o link verificado e sem alerta.
 */
import type { Job, Queue } from "bullmq";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { loadAmenityMap, loadAttributeDefinitions, loadDestinationConfig, loadDestinationGeography } from "@qe/content";
import { syncCuration } from "@qe/curation";
import { schema, type AnyDatabase } from "@qe/db";
import { createTestDb } from "@qe/db/testing";
import { importBatch } from "@qe/ingest";
import { publishDestination } from "@qe/publish";
import { contentHash, type ExternalRecord, type NormalizedFields, type SourceBatch } from "@qe/sources";
import type { WorkerConfig } from "./config";
import { AirbnbSourceProcessor, BookingSourceProcessor, PublishProcessor } from "./processors";
import { JOBS, QUEUES, SOURCE_QUEUE, VERIFIABLE_SOURCES } from "./queues";
import { AlertService, FollowUpService, OtaDiscoverService, OtaVerifyService, PriceService, PublishService, SweeperService, manualDiscovery, schedulePlan, type DatabaseService, type MediaService, type SchedulesService, type WorkerDeps } from "./services";

/** A cidade do teste usa os dados de Tiradentes, que na configuração de verdade é automática. */
const CITY = "tiradentes";
const manual = vi.hoisted(() => ({ on: true }));
vi.mock("@qe/content", async (original) => {
  const content = await original<typeof import("@qe/content")>();
  return { ...content, loadDestinationConfig: (slug: string) => ({ ...content.loadDestinationConfig(slug), ...(manual.on ? { manualDiscovery: true } : {}) }) };
});

const MEDIA = "https://media.test";
const DAY = 86_400_000;
const START = new Date("2027-01-04T15:00:00Z");
const config: WorkerConfig = { databaseUrl: "", redisUrl: "", sourceCacheRoot: "/tmp/qe-manual-discovery-test", publishDelayMs: 0, mediaBaseUrl: MEDIA, env: "development", collect: true, llmKeys: {} };
const meter = () => ({ source: "booking", requests: 1, failures: 0, blocks: 0, gone: 0, failureRate: 0, parseFailures: 0, megabytes: 0, minutes: 0, errors: [] });

const FIRST_LOT = ["pousada-a", "pousada-b"];
/** Na cidade há uma a mais, que o primeiro lote não trouxe: aparece na busca por cidade e na de preços. */
const IN_THE_CITY = [...FIRST_LOT, "pousada-nova"];

function record(slug: string, at: Date): ExternalRecord {
  const fields: NormalizedFields = {
    name: `Pousada ${slug.split("-")[1]!.toUpperCase()}`,
    kind: "pousada",
    location: { lat: -21.1105 + IN_THE_CITY.indexOf(slug) * 0.002, lng: -44.177, precision: "exact" },
    parking: "on_site",
    listing: { verifiedAt: at.toISOString().slice(0, 10) },
  };
  return { externalId: slug, url: `https://www.booking.com/hotel/br/${slug}.html`, fetchedAt: at.toISOString(), contentHash: contentHash(fields), fields, raw: {} };
}
const discovery = (slugs: string[], at: Date): SourceBatch => ({
  source: "booking_coleta",
  destination: CITY,
  revision: at.toISOString(),
  mode: "discovery",
  collectedAt: at.toISOString(),
  complete: true,
  meter: meter(),
  records: slugs.map((s) => record(s, at)),
  notes: [],
});

type Added = { name: string; data: unknown };
const fakeQueue = () => {
  const added: Added[] = [];
  return { added, queue: { add: async (name: string, data: unknown) => void added.push({ name, data }), getJobs: async () => [] } as unknown as Queue };
};

describe("semanas com descoberta manual", () => {
  let db: AnyDatabase;
  let client: Awaited<ReturnType<typeof createTestDb>>["client"];
  const publishQueue = fakeQueue();
  const other = fakeQueue().queue;
  const collected: string[] = [];
  const reread: string[] = [];

  const deps = {
    collect: async (source: string) => {
      collected.push(source);
      return discovery(IN_THE_CITY, new Date());
    },
    listings: async () => ({
      read: async (id: string) => {
        reread.push(id);
        return { status: "ok" as const, record: record(id, new Date()) };
      },
      meter: { summary: meter },
      close: async () => {},
    }),
    prices: async () => ({
      search: async () => ({ reads: IN_THE_CITY.map((externalId) => ({ externalId, total: 90_000, taxesIncluded: "unknown" as const })), complete: true }),
      meter: { summary: meter },
      close: async () => {},
    }),
  } as unknown as WorkerDeps;

  const worker = () => {
    const database = { db } as DatabaseService;
    const followUps = new FollowUpService(database, config, publishQueue.queue, other, other, other);
    const alerts = new AlertService(database, other);
    const services = [
      new OtaVerifyService(database, config, deps, followUps),
      new OtaDiscoverService(database, config, deps, followUps),
      {} as MediaService,
      new PriceService(database, config, deps, followUps),
      alerts,
    ] as const;
    return {
      sources: { [QUEUES.sourceBooking]: new BookingSourceProcessor(...services), [QUEUES.sourceAirbnb]: new AirbnbSourceProcessor(...services) } as Record<string, BookingSourceProcessor | AirbnbSourceProcessor>,
      publisher: new PublishProcessor(new PublishService(database, config, followUps), config, alerts),
      sweeper: new SweeperService(database, config, deps, { ready: false, queues: { [QUEUES.ops]: other } } as unknown as SchedulesService, followUps, alerts),
    };
  };
  const job = (name: string, data: unknown, attemptsStarted = 1) => ({ name, data, attemptsStarted }) as unknown as Job;

  /** Um dia do worker: os jobs agendados das fontes, um de descoberta que sobrou na fila, a publicação e a varredura. */
  async function day() {
    const w = worker();
    const plan = schedulePlan([CITY], { media: false, measure: false, manualDiscovery: manualDiscovery(CITY) ? [CITY] : [] });
    const statuses: unknown[] = [];
    for (const source of VERIFIABLE_SOURCES) {
      const queue = SOURCE_QUEUE[source];
      const hour = (pattern?: string) => Number(pattern!.split(" ")[1]);
      const jobs = plan.schedulers[queue]!.toSorted((a, b) => hour(a.repeat.pattern) - hour(b.repeat.pattern)).map((s) => s.template);
      for (const j of jobs) await w.sources[queue]!.process(job(j.name, j.data));
      statuses.push(((await w.sources[queue]!.process(job(JOBS.otaDiscover, { source, destination: CITY }))) as { status: string }).status);
    }
    await w.publisher.process(job(JOBS.publishDestination, { destination: CITY, reason: "rotina" }));
    for (const j of publishQueue.added.splice(0)) await w.publisher.process(job(j.name, j.data));
    await w.sweeper.run();
    return statuses;
  }

  const slugs = async () => (await db.select({ slug: schema.property.slug }).from(schema.property)).map((p) => p.slug).sort();
  const live = async () => {
    const [d] = await db.select({ id: schema.destination.currentPublicationId }).from(schema.destination);
    return (await db.select({ data: schema.pubProperty.data }).from(schema.pubProperty).where(eq(schema.pubProperty.publicationId, d!.id!))).map((r) => r.data);
  };

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: START });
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
      now: START,
    });
    // O primeiro lote, à mão, e a primeira publicação.
    await importBatch(db, { batch: discovery(FIRST_LOT, START), destinationName: "Tiradentes", amenities: loadAmenityMap(), now: START });
    const [source] = await db.select().from(schema.source).where(eq(schema.source.key, "booking_coleta"));
    for (const [n, p] of (await db.select().from(schema.property)).entries())
      await db.insert(schema.mediaAsset).values(
        [0, 1, 2].map((i) => ({
          propertyId: p.id,
          sourceId: source!.id,
          storageKey: `${CITY}/${p.slug}/${i}.jpg`,
          contentHash: `foto-${n}-${i}`,
          perceptualHash: ["0f0f0f0f0f0f0f0f", "ff00ff00ff00ff00", "3c3c3c3cc3c3c3c3"][i]!,
          width: 1200,
          height: 800,
          alt: `Foto ${i + 1}`,
          license: "ota_listing" as const,
          status: "approved" as const,
          position: i,
        })),
      );
    const first = await publishDestination(db, { destination: CITY, config: loadDestinationConfig(CITY), mediaBaseUrl: MEDIA, reason: "manual" });
    expect(first).toMatchObject({ status: "published", counts: { published: 2 } });
  }, 60_000);
  afterEach(() => {
    manual.on = true;
  });
  afterAll(async () => {
    vi.useRealTimers();
    await client.close();
  });

  it("4 semanas de rotina: nada novo entra, ninguém sai do ar nem vence, e nenhum alerta abre", async () => {
    const before = await slugs();
    expect(before).toHaveLength(2);
    for (let n = 1; n <= 28; n++) {
      vi.setSystemTime(START.getTime() + n * DAY);
      expect(await day()).toEqual(["manual_only", "manual_only"]);
      const docs = await live();
      expect(docs.map((d) => d.slug).sort()).toEqual(before);
      for (const d of docs) {
        const link = d.links.find((l) => l.status === "ok");
        expect((Date.now() - Date.parse(link!.verifiedAt!)) / DAY).toBeLessThan(14);
      }
    }
    expect(collected).toEqual([]);
    expect(await slugs()).toEqual(before);
    // Releitura semanal, só das que já estavam; e preço novo todo dia.
    expect(new Set(reread)).toEqual(new Set(FIRST_LOT));
    expect(reread.length).toBeGreaterThanOrEqual(FIRST_LOT.length * 4);
    expect(await db.select().from(schema.priceQuote)).toHaveLength(28 * 3 * FIRST_LOT.length);
    // Listas pequenas do teste ficam abaixo do mínimo, com ou sem descoberta; nada além disso.
    const open = await db.select({ key: schema.opsAlert.key }).from(schema.opsAlert);
    expect(open.filter((a) => !a.key.startsWith("below_minimum"))).toEqual([]);
  }, 60_000);

  it("nova tentativa de uma descoberta que o deploy interrompeu não coleta; só refaz o pedido de publicação", async () => {
    const r = await worker().sources[QUEUES.sourceBooking]!.process(job(JOBS.otaDiscover, { source: "booking_coleta", destination: CITY }, 2));
    expect(r).toEqual({ status: "manual_only" });
    expect(collected).toEqual([]);
    expect(publishQueue.added.splice(0).map((j) => j.data)).toEqual([{ destination: CITY, reason: "coleta" }]);
  });

  it("a mesma cidade com descoberta automática busca e traz a nova", async () => {
    manual.on = false;
    const r = await worker().sources[QUEUES.sourceBooking]!.process(job(JOBS.otaDiscover, { source: "booking_coleta", destination: CITY }));
    expect(r).toMatchObject({ status: "promoted", records: 3 });
    expect(collected).toEqual(["booking_coleta"]);
    expect(await slugs()).toContain("pousada-nova");
  });
});
