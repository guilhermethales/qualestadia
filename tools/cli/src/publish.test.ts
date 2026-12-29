/** Comandos `publish*` (ADR-0046): argumentos conferidos antes do banco, e retirada só com confirmação. */
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadDemoCatalog } from "@qe/content";
import { publishDemoCatalog, schema, type AnyDatabase } from "@qe/db";
import { createTestDb } from "@qe/db/testing";
import { publishCommand, publishListCommand, publishRevalidateCommand, publishUndoCommand, publishWithdrawCommand } from "./publish";

const CITY = "tiradentes";
const conn = vi.hoisted(() => ({ opened: 0, db: undefined as unknown }));
vi.mock("@qe/db", async (original) => ({
  ...(await original<typeof import("@qe/db")>()),
  createDb: () => {
    conn.opened++;
    return { db: conn.db, client: { end: async () => {} } };
  },
}));

let db: AnyDatabase;
let client: Awaited<ReturnType<typeof createTestDb>>["client"];
let out: string[];

beforeAll(async () => {
  ({ db, client } = await createTestDb());
  conn.db = db;
  await publishDemoCatalog(db, loadDemoCatalog(CITY), "Tiradentes");
}, 60_000);
afterAll(async () => {
  await client.close();
});
beforeEach(() => {
  conn.opened = 0;
  out = [];
  vi.spyOn(console, "log").mockImplementation((line: string) => void out.push(line));
  vi.stubEnv("DATABASE_URL", "postgres://qe_worker:segredo@banco.exemplo.test:5432/qe");
  vi.stubEnv("QE_ENV", "staging");
  vi.stubEnv("REVALIDATE_URL", "");
  vi.stubEnv("REVALIDATE_SECRET", "");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const live = async () => (await db.select({ id: schema.destination.currentPublicationId }).from(schema.destination).where(eq(schema.destination.slug, CITY)))[0]!.id;

describe("argumentos conferidos antes de conectar", () => {
  it.each([
    ["publish: prévia digitada errado", () => publishCommand([CITY, "--dryrun"])],
    ["publish: travessão no lugar dos hífens", () => publishCommand([CITY, "—dry-run"])],
    ["publish: um hífen só", () => publishCommand([CITY, "-dry-run"])],
    ["publish: valor na opção", () => publishCommand([CITY, "--dry-run=false"])],
    ["publish: argumento a mais", () => publishCommand([CITY, "paraty"])],
    ["publish: sem destino", () => publishCommand(["--dry-run"])],
    ["publish:undo: opção desconhecida", () => publishUndoCommand([CITY, "--dry-run"])],
    ["publish:undo: argumento a mais", () => publishUndoCommand([CITY, "1", "2"])],
    ["publish:undo: versão que não é número", () => publishUndoCommand([CITY, "v1"])],
    ["publish:withdraw: opção desconhecida", () => publishWithdrawCommand([CITY, "--dry-run"])],
    ["publish:withdraw: --confirm sem destino", () => publishWithdrawCommand([CITY, "--confirm"])],
    ["publish:withdraw: argumento a mais", () => publishWithdrawCommand([CITY, "paraty"])],
    ["publish:list: opção desconhecida", () => publishListCommand([CITY, "--all"])],
    ["publish:list: argumento a mais", () => publishListCommand([CITY, "paraty"])],
    ["publish:revalidate: argumento a mais", () => publishRevalidateCommand([CITY])],
    ["publish:revalidate: opção desconhecida", () => publishRevalidateCommand(["--dry-run"])],
  ])("%s", async (_name, run) => {
    await expect(run()).rejects.toThrow(/uso: pnpm qe publish/);
    expect(conn.opened).toBe(0);
  });

  it("as opções certas continuam valendo", async () => {
    const before = await live();
    await publishCommand([CITY, "--dry-run"]);
    expect(conn.opened).toBe(1);
    expect(out[0]).toContain("prévia, nada gravado");
    expect(await live()).toBe(before);
  });
});

describe("publish:withdraw", () => {
  it.each([
    ["sem --confirm", [CITY]],
    ["com outro destino", [CITY, "--confirm", "paraty"]],
  ])("%s: mostra ambiente, banco e quantas saem, e não grava nada", async (_name, args) => {
    const before = await live();
    const rows = await db.select({ id: schema.pubProperty.id }).from(schema.pubProperty).where(eq(schema.pubProperty.publicationId, before!));
    const pending = await db.select().from(schema.pendingRevalidation);
    await publishWithdrawCommand(args);
    expect(out[0]).toBe("ambiente staging · banco banco.exemplo.test:5432");
    expect(out[1]).toBe(`${CITY}: ${rows.length} hospedagem(ns) da versão ${before} saem do ar`);
    expect(rows.length).toBeGreaterThan(0);
    expect(out.at(-1)).toContain(`publish:withdraw ${CITY} --confirm ${CITY}`);
    expect(out.join("\n")).not.toMatch(/segredo|qe_worker/);
    expect(await live()).toBe(before);
    expect(await db.select().from(schema.pendingRevalidation)).toEqual(pending);
  });

  it("endereço de banco fora do formato não aparece na tela", async () => {
    vi.stubEnv("DATABASE_URL", "qe_worker:segredo@banco");
    await publishWithdrawCommand([CITY]);
    expect(out.join("\n")).not.toMatch(/segredo/);
  });

  it("com o destino repetido, retira", async () => {
    await publishWithdrawCommand([CITY, "--confirm", CITY]);
    expect(out[0]).toMatch(/^ambiente staging/);
    expect(await live()).toBeNull();
  });
});
