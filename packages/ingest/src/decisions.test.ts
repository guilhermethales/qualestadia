/** Decisões de junção da curadoria (`_juncoes.yaml`, ADR-0029), em banco efêmero, como `qe_worker`. */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { MergeDecision, MergeSource } from "@qe/content";
import { ensureDestination, schema, type AnyDatabase } from "@qe/db";
import { createTestDb } from "@qe/db/testing";
import { openMergeProposals, syncMergeDecisions } from "./decisions";
import { matchDestination, undoMerge, UndoMergeError } from "./merge";

let db: AnyDatabase;
let client: Awaited<ReturnType<typeof createTestDb>>["client"];
let destinationId: string;
const sources: Record<string, string> = {};
let clock = 0;
const tick = () => new Date(Date.UTC(2026, 11, 23, 12, clock++));

type Signals = NonNullable<(typeof schema.externalRef.$inferInsert)["signals"]>;

async function property(slug: string, source: MergeSource, externalId: string, signals: Signals) {
  const [p] = await db.insert(schema.property).values({ destinationId, slug, name: signals.name ?? slug, kind: "pousada" }).returning();
  await db.insert(schema.externalRef).values({ sourceId: sources[source]!, externalId, propertyId: p!.id, signals, url: `https://example.com/${externalId}` });
  return p!.id;
}

const match = () => db.transaction((tx) => matchDestination({ tx, destinationId, now: tick(), log: () => {}, bump: () => {} }));
const status = (id: string) => db.select().from(schema.property).where(eq(schema.property.id, id)).then((r) => r[0]!);
const proposals = () => db.select().from(schema.proposal).where(eq(schema.proposal.destinationId, destinationId));
const proposalOf = async (name: string) => (await proposals()).find((p) => (p.payload as { a: { name: string } }).a.name === name);

const decision = (a: [MergeSource, string], b: [MergeSource, string], d: MergeDecision["decision"]): MergeDecision => ({
  a: { source: a[0], externalId: a[1] },
  b: { source: b[0], externalId: b[1] },
  decision: d,
  ...(d === "pending" ? {} : { by: "curadoria", on: "2026-12-23" }),
});
const sync = (decisions: MergeDecision[], opts: { dryRun?: boolean } = {}) =>
  syncMergeDecisions(db, { destination: "tiradentes", sha: `sha-${clock}`, decisions, now: tick(), ...opts });

// Lados em ordem canônica (`fonte:id`): airbnb_coleta < booking_coleta.
const varandinha = decision(["airbnb_coleta", "111"], ["booking_coleta", "br/varandinha"], "merge");
const solar = decision(["airbnb_coleta", "222"], ["booking_coleta", "br/solar"], "separate");
// Par que juntaria sozinho (nome igual e pinos a 20 m), separado pela curadoria.
const recanto = decision(["airbnb_coleta", "333"], ["booking_coleta", "hotel/br/recanto"], "separate");

let ids: Record<string, string> = {};

beforeAll(async () => {
  ({ db, client } = await createTestDb());
  await ensureDestination(db, "tiradentes", "Tiradentes");
  destinationId = (await db.select().from(schema.destination))[0]!.id;
  for (const key of ["airbnb_coleta", "booking_coleta"] as const) sources[key] = (await db.insert(schema.source).values({ key, name: key }).returning())[0]!.id;
  await client.exec("SET ROLE qe_worker");
  ids = {
    varandinhaAirbnb: await property("varandinha-airbnb", "airbnb_coleta", "111", { name: "Pousada Varandinha" }),
    varandinhaBooking: await property("varandinha-ov", "booking_coleta", "br/varandinha", { name: "Pousada Varandinha" }),
    solarAirbnb: await property("solar-airbnb", "airbnb_coleta", "222", { name: "Solar da Ponte" }),
    solarBooking: await property("solar-ov", "booking_coleta", "br/solar", { name: "Solar da Ponte" }),
  };
  await match();
}, 60_000);
afterAll(async () => {
  await client.close();
});

describe("decisões de junção", () => {
  it("o robô lê as propostas abertas com os registros e a hospedagem de cada lado", async () => {
    const open = await openMergeProposals(db, "tiradentes");
    expect(open).toHaveLength(2);
    const v = open.find((p) => p.a.name === "Pousada Varandinha")!;
    expect(v).toMatchObject({ rule: "name", score: 1, distanceM: null });
    expect([v.a, v.b].map((s) => [s.source, s.externalId, s.propertyStatus, s.url])).toEqual(
      expect.arrayContaining([
        ["airbnb_coleta", "111", "draft", "https://example.com/111"],
        ["booking_coleta", "br/varandinha", "draft", "https://example.com/br/varandinha"],
      ]),
    );
    expect(await openMergeProposals(db, "nao-existe")).toEqual([]);
  });

  it("a prévia não grava nada", async () => {
    const r = await sync([varandinha, solar], { dryRun: true });
    expect(r.changes.some((c) => c.startsWith("= junção manual"))).toBe(true);
    expect(await db.select().from(schema.mergeDecision)).toHaveLength(0);
    expect((await status(ids.varandinhaBooking!)).status).toBe("draft");
  });

  it("juntar junta com a regra manual e aceita a proposta; separar recusa a proposta; pendente não faz nada", async () => {
    const r = await sync([varandinha, solar, decision(["airbnb_coleta", "999"], ["booking_coleta", "x"], "pending")]);
    expect(r.counts).toMatchObject({ decisions_added: 2, merges_manual: 1, proposals_accepted: 1, proposals_rejected: 1 });
    const merges = await db.select().from(schema.propertyMerge);
    expect(merges).toHaveLength(1);
    expect(merges[0]!.rule).toBe("manual");
    const absorbed = [ids.varandinhaAirbnb!, ids.varandinhaBooking!].find((id) => id !== merges[0]!.survivorId)!;
    expect((await status(absorbed)).status).toBe("merged");
    expect((await proposalOf("Pousada Varandinha"))!.status).toBe("accepted");
    expect((await proposalOf("Solar da Ponte"))!.status).toBe("rejected");
    expect(await openMergeProposals(db, "tiradentes")).toEqual([]);
  });

  it("o mesmo arquivo de novo não muda nada, e o par separado não volta como proposta", async () => {
    const r = await sync([varandinha, solar]);
    expect(r.changes).toEqual([]);
    await match();
    expect((await proposals()).filter((p) => p.status === "open")).toHaveLength(0);
  });

  it("separar impede a junção automática, também de registro importado depois da decisão", async () => {
    await sync([varandinha, solar, recanto]);
    const point = { lat: -21.11, lng: -44.177, precision: "exact" as const };
    const booking = await property("recanto-booking", "booking_coleta", "hotel/br/recanto", { name: "Recanto do Sino", location: point });
    const airbnb = await property("recanto-airbnb", "airbnb_coleta", "333", { name: "Recanto do Sino", location: { ...point, lat: point.lat + 0.0002 } });
    await match();
    expect((await status(booking)).status).toBe("draft");
    expect((await status(airbnb)).status).toBe("draft");
    expect(await db.select().from(schema.propertyMerge)).toHaveLength(1);
  });

  it("desfazer junção coberta por juntar é recusado; depois de tirar a decisão, desfaz", async () => {
    const [m] = await db.select().from(schema.propertyMerge).where(eq(schema.propertyMerge.rule, "manual"));
    await expect(undoMerge(db, m!.id, { now: tick() })).rejects.toThrow(UndoMergeError);
    const r = await sync([solar, recanto]);
    expect(r.changes).toEqual([expect.stringMatching(/^- decisão juntar: airbnb_coleta:111 \+ booking_coleta:br\/varandinha$/)]);
    await undoMerge(db, m!.id, { now: tick() });
    const rows = await db
      .select()
      .from(schema.property)
      .where(and(eq(schema.property.destinationId, destinationId), eq(schema.property.status, "merged")));
    expect(rows).toHaveLength(0);
  });

  it("commit que não é a última revisão sincronizada da curadoria não aplica nada", async () => {
    const r = await syncMergeDecisions(db, { destination: "tiradentes", sha: "antigo", decisions: [], now: tick(), requireCurrentRevision: true });
    expect(r).toEqual({ skipped: "stale_revision", changes: [], counts: {} });
    expect(await db.select().from(schema.mergeDecision)).toHaveLength(2);
  });

  it("trocar a decisão atualiza a linha", async () => {
    const r = await sync([{ ...solar, decision: "merge" }, recanto]);
    expect(r.counts).toMatchObject({ decisions_changed: 1, merges_manual: 1 });
    expect((await db.select().from(schema.mergeDecision)).map((d) => d.decision).sort()).toEqual(["merge", "separate"]);
  });
});
