/** `descoberta: manual` (ADR-0046) não vale para a CLI: a importação à mão continua trazendo hospedagem nova. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { loadAttributeDefinitions } from "@qe/content";
import { syncAttributeCatalog } from "@qe/curation";
import { schema, type AnyDatabase } from "@qe/db";
import { createTestDb } from "@qe/db/testing";
import type { SourceBatch } from "@qe/sources";
import { importCommand, promoteCommand } from "./ingest";

const CITY = "sao-miguel-dos-milagres";
const conn = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock("@qe/content", async (original) => {
  const content = await original<typeof import("@qe/content")>();
  return { ...content, loadDestinationConfig: (slug: string) => ({ ...content.loadDestinationConfig(slug), manualDiscovery: true }) };
});
vi.mock("@qe/db", async (original) => ({
  ...(await original<typeof import("@qe/db")>()),
  createDb: () => ({ db: conn.db, client: { end: async () => {} } }),
}));

let db: AnyDatabase;
let client: Awaited<ReturnType<typeof createTestDb>>["client"];
let dir: string;

beforeAll(async () => {
  ({ db, client } = await createTestDb());
  conn.db = db;
  await db.transaction((tx) => syncAttributeCatalog(tx, loadAttributeDefinitions(), () => {}).then(() => undefined));
  dir = mkdtempSync(path.join(tmpdir(), "qe-import-test-"));
}, 60_000);
afterAll(async () => {
  await client.close();
  rmSync(dir, { recursive: true });
});
beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.stubEnv("DATABASE_URL", "postgres://qe_worker@banco.exemplo.test/qe");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  process.exitCode = undefined;
});

/** Lote já coletado, em arquivo (`--from`): nenhuma página é aberta. */
function lot(slugs: string[], over: Partial<SourceBatch> = {}) {
  const at = new Date().toISOString();
  const batch: SourceBatch = {
    source: "booking_coleta",
    destination: CITY,
    revision: at,
    mode: "discovery",
    collectedAt: at,
    complete: true,
    meter: { source: "booking", requests: 1, failures: 0, blocks: 0, gone: 0, failureRate: 0, parseFailures: 0, megabytes: 0, minutes: 0, errors: [] },
    records: slugs.map((s, i) => ({
      externalId: s,
      url: `https://www.booking.com/hotel/br/${s}.html`,
      fetchedAt: at,
      contentHash: s,
      fields: { name: `Pousada ${s}`, kind: "pousada", location: { lat: -9.26 - i * 0.01, lng: -35.37, precision: "exact" }, listing: { verifiedAt: at.slice(0, 10) } },
      raw: {},
    })),
    notes: [],
    ...over,
  };
  const file = path.join(dir, `${slugs.join("-")}.json`);
  writeFileSync(file, JSON.stringify(batch));
  return ["booking_coleta", CITY, "--from", file];
}
const count = async () => (await db.select({ id: schema.property.id }).from(schema.property)).length;

it("qe import traz hospedagem nova; a prévia não grava", async () => {
  const args = lot(["alfa", "beta"]);
  await importCommand([...args, "--dry-run"]);
  expect(await count()).toBe(0);
  await importCommand(args);
  expect(await count()).toBe(2);
});

it("lote retido só entra com import:promote", async () => {
  await importCommand(lot(["gama", "delta", "omega"], { complete: false }));
  expect(await count()).toBe(2);
  const [run] = await db.select({ id: schema.importRun.id }).from(schema.importRun).where(eq(schema.importRun.status, "held"));
  await promoteCommand([run!.id]);
  expect(await count()).toBe(5);
});
