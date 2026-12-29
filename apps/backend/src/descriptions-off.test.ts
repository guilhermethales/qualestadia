/**
 * Descrição por IA só onde o site a mostra (`descricao.publicar`, ADR-0036), em banco efêmero e com os
 * serviços de verdade: a mesma cidade, pelos mesmos caminhos, com a chave ausente, `false` e `true`.
 */
import type { Job, Queue } from "bullmq";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadAmenityMap, loadAttributeDefinitions, loadDestinationConfig, loadDestinationGeography } from "@qe/content";
import { syncCuration } from "@qe/curation";
import { schema, type AnyDatabase } from "@qe/db";
import { createTestDb } from "@qe/db/testing";
import type { Describer } from "@qe/describe";
import { importBatch } from "@qe/ingest";
import type { Router } from "@qe/measure";
import { publishDestination } from "@qe/publish";
import { contentHash, type ExternalRecord, type NormalizedFields } from "@qe/sources";
import type { WorkerConfig } from "./config";
import { DescribeProcessor } from "./processors";
import { JOBS, QUEUES } from "./queues";
import { AlertService, DescribeService, FollowUpService, MeasureService, PublishService, schedulePlan, type DatabaseService, type WorkerDeps } from "./services";

const CITY = "tiradentes";
const MEDIA = "https://media.test";

/** A chave `descricao.publicar` da cidade no teste; o resto da configuração é o do repositório. */
const flag = vi.hoisted(() => ({ description: undefined as { publish: boolean } | undefined }));
vi.mock("@qe/content", async (original) => {
  const content = await original<typeof import("@qe/content")>();
  return { ...content, loadDestinationConfig: (slug: string) => ({ ...content.loadDestinationConfig(slug), description: flag.description }) };
});

const config: WorkerConfig = { databaseUrl: "", redisUrl: "", sourceCacheRoot: "/tmp/qe-descriptions-off-test", publishDelayMs: 0, mediaBaseUrl: MEDIA, env: "development", collect: true, orsApiKey: "ors", llmKeys: { openrouter: "or" } };
const meter = { source: "booking", requests: 1, failures: 0, blocks: 0, gone: 0, failureRate: 0, parseFailures: 0, megabytes: 0, minutes: 0, errors: [] };

type Added = { name: string; data: unknown };
const fakeQueue = () => {
  const added: Added[] = [];
  return { added, queue: { add: async (name: string, data: unknown) => void added.push({ name, data }) } as unknown as Queue };
};

describe("descrição por IA só com descricao.publicar", () => {
  let db: AnyDatabase;
  let client: Awaited<ReturnType<typeof createTestDb>>["client"];
  const describeQueue = fakeQueue();
  const publishQueue = fakeQueue();
  const other = fakeQueue().queue;
  const database = () => ({ db }) as DatabaseService;
  const followUps = () => new FollowUpService(database(), config, publishQueue.queue, other, other, describeQueue.queue);
  const alerts = () => new AlertService(database(), other);

  /** IA falsa: conta quantas vezes foi montada e chamada. */
  const ai = { built: 0, calls: 0 };
  const usage = { promptTokens: 1, completionTokens: 1, costUsd: 0.001 };
  const describer: Describer = {
    models: { write: "fake/w", judge: "fake/j" },
    write: async (input) => (ai.calls++, { draft: { texto: `A ${input.name} é uma pousada em Tiradentes.`, afirmacoes: [{ trecho: input.name, origem: "fato:nome", apoio: "" }] }, usage }),
    judge: async () => (ai.calls++, { answers: [1, 2, 3, 4].map((n) => ({ n, sim: true, motivo: "" })), scores: [], improvement: "", usage }),
  };
  const router: Router = {
    walk: async (from, to) => ({ distanceM: 400, ascentM: 2, descentM: 0, coordinates: [[from.lng, from.lat, 900], [to.lng, to.lat, 902]], engineVersion: "ors test" }),
    calls: 0,
  };
  const deps = { describer: () => (ai.built++, describer), router: () => router } as unknown as WorkerDeps;

  /** Consome a fila de descrições como o worker e devolve o resultado de cada job. */
  const drain = async (attemptsStarted = 1) => {
    const processor = new DescribeProcessor(new DescribeService(database(), config, deps, followUps(), alerts()), alerts());
    const out: unknown[] = [];
    for (const j of describeQueue.added.splice(0)) out.push(await processor.process({ ...j, attemptsStarted } as unknown as Job));
    return out;
  };
  const publish = () => publishDestination(db, { destination: CITY, config: loadDestinationConfig(CITY), mediaBaseUrl: MEDIA, reason: "manual" });
  const liveDocs = async () => {
    const [d] = await db.select({ id: schema.destination.currentPublicationId }).from(schema.destination).where(eq(schema.destination.slug, CITY));
    return (await db.select().from(schema.pubProperty).where(eq(schema.pubProperty.publicationId, d!.id!))).map((r) => r.data);
  };

  /** Todos os caminhos do worker até a fila de descrições, pelo código dele. */
  const plan = () => schedulePlan([CITY], { media: true, measure: true, describe: true });
  const paths: [string, () => Promise<unknown>][] = [
    [
      "rodada diária das 6h",
      async () => {
        const [daily] = plan().schedulers[QUEUES.describe]!;
        expect(daily!.repeat.pattern).toBe("0 6 * * *");
        describeQueue.added.push(daily!.template);
      },
    ],
    ["recuperação na subida", async () => describeQueue.added.push(...(plan().catchUps[QUEUES.describe]! as Added[]))],
    ["descoberta e releitura", () => followUps().afterChange(CITY, "coleta")],
    [
      "medição nova",
      async () => {
        await db.delete(schema.measurement);
        expect((await new MeasureService(database(), config, deps, followUps()).run({ destination: CITY })).written).toBeGreaterThan(0);
      },
    ],
    [
      "publicação com hospedagem nova (como a que segue as fotos)",
      async () => {
        const [b] = await db.select().from(schema.property).where(eq(schema.property.name, "Pousada B"));
        const photos = (status: "approved" | "hidden") => db.update(schema.mediaAsset).set({ status }).where(eq(schema.mediaAsset.propertyId, b!.id));
        await photos("hidden");
        await publish();
        await photos("approved");
        const r = await new PublishService(database(), config, followUps()).publish({ destination: CITY, reason: "fotos" });
        expect(r).toMatchObject({ status: "published", counts: { diff: { addedTotal: 1 } } });
      },
    ],
  ];

  beforeAll(async () => {
    ({ db, client } = await createTestDb());
    await client.exec("SET ROLE qe_worker");
    const now = new Date();
    await syncCuration(db, {
      destination: CITY,
      destinationName: "Tiradentes",
      sha: "sha-1",
      records: [],
      attributes: loadAttributeDefinitions(),
      selections: [],
      geography: { geography: loadDestinationGeography(CITY)!, config: loadDestinationConfig(CITY) },
      now,
    });
    const record = (slug: string, name: string, lat: number): ExternalRecord => {
      const fields: NormalizedFields = { name, kind: "pousada", location: { lat, lng: -44.177, precision: "exact" }, parking: "on_site", listing: { verifiedAt: now.toISOString().slice(0, 10) } };
      return { externalId: slug, url: `https://www.booking.com/hotel/br/${slug}.html`, fetchedAt: now.toISOString(), contentHash: contentHash(fields), fields, raw: { description: "Pousada com jardim." } };
    };
    await importBatch(db, {
      batch: { source: "booking_coleta", destination: CITY, revision: now.toISOString(), mode: "discovery", collectedAt: now.toISOString(), complete: true, meter, records: [record("pousada-a", "Pousada A", -21.1105), record("pousada-b", "Pousada B", -21.1145)], notes: [] },
      destinationName: "Tiradentes",
      amenities: loadAmenityMap(),
      now,
    });
    const [s] = await db.select().from(schema.source).where(eq(schema.source.key, "booking_coleta"));
    const hashes = ["0f0f0f0f0f0f0f0f", "ff00ff00ff00ff00", "3c3c3c3cc3c3c3c3"];
    for (const p of await db.select().from(schema.property))
      await db.insert(schema.mediaAsset).values(
        hashes.map((perceptualHash, i) => ({
          propertyId: p.id,
          sourceId: s!.id,
          storageKey: `${CITY}/${p.slug}/${i}.jpg`,
          contentHash: `${p.slug}-${i}`,
          perceptualHash,
          width: 1200,
          height: 800,
          alt: `Foto ${i + 1}`,
          license: "ota_listing" as const,
          status: "approved" as const,
          position: i,
        })),
      );
    expect(await publish()).toMatchObject({ status: "published", counts: { published: 2 } });
  }, 60_000);
  afterAll(async () => {
    await client.close();
  });
  beforeEach(async () => {
    await db.delete(schema.propertyDescription);
    describeQueue.added.length = publishQueue.added.length = 0;
    ai.built = ai.calls = 0;
  });

  describe.each([
    ["sem a chave", undefined],
    ["com publicar: false", { publish: false }],
  ])("%s", (_label, description) => {
    it.each(paths)("não chama a IA: %s", async (_name, request) => {
      flag.description = description;
      await request();
      expect(describeQueue.added).toHaveLength(1);
      publishQueue.added.length = 0;
      expect(await drain()).toEqual([{ status: "descriptions_off" }]);
      expect(ai).toEqual({ built: 0, calls: 0 });
      expect(await db.select().from(schema.propertyDescription)).toEqual([]);
      // Nem publicação a mais, nem alerta: as duas hospedagens seguem no ar, sem descrição.
      expect(publishQueue.added).toEqual([]);
      expect(await db.select().from(schema.opsAlert)).toEqual([]);
      const docs = await liveDocs();
      expect(docs.map((d) => d.name).sort()).toEqual(["Pousada A", "Pousada B"]);
      expect(docs.every((d) => d.description === undefined)).toBe(true);
    });

    it("nova tentativa de um job antigo também termina sem IA", async () => {
      flag.description = description;
      await followUps().describe(CITY);
      expect(await drain(2)).toEqual([{ status: "descriptions_off" }]);
      expect(ai).toEqual({ built: 0, calls: 0 });
      expect(publishQueue.added).toEqual([]);
    });
  });

  it.each(paths)("com publicar: true, escreve e pede a publicação: %s", async (_name, request) => {
    flag.description = { publish: true };
    await request();
    publishQueue.added.length = 0;
    expect(await drain()).toEqual([expect.objectContaining({ planned: 2, approved: 2, rejected: 0, failed: 0 })]);
    expect(ai).toEqual({ built: 1, calls: 4 });
    expect(publishQueue.added).toEqual([{ name: JOBS.publishDestination, data: { destination: CITY, reason: "descricoes" } }]);
  });

  it("ligar a chave depois: a rodada da subida escreve as que faltam", async () => {
    const boot = () => describeQueue.added.push(...(plan().catchUps[QUEUES.describe]! as Added[]));
    flag.description = undefined;
    boot();
    expect(await drain()).toEqual([{ status: "descriptions_off" }]);
    flag.description = { publish: true };
    boot();
    expect(await drain()).toEqual([expect.objectContaining({ approved: 2 })]);
    await publish();
    expect((await liveDocs()).every((d) => d.description !== undefined)).toBe(true);
  });
});
