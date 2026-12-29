/** Limpeza das fontes desligadas (ADR-0045), em banco efêmero, como `qe_worker`. */
import { eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureDestination, schema, type AnyDatabase } from "@qe/db";
import { createTestDb } from "@qe/db/testing";
import { openMergeProposals, syncMergeDecisions } from "./decisions";
import { matchDestination } from "./merge";
import { heldForReview, planRetirement, releaseHeld, RetireError, retireSources, undoRetirement } from "./retire";

let db: AnyDatabase;
let client: Awaited<ReturnType<typeof createTestDb>>["client"];
let destinationId: string;
const sources = {} as Record<Key, string>;
type Key = "cadastur" | "overture" | "site_oficial" | "booking_coleta" | "airbnb_coleta" | "curadoria";
type Signals = NonNullable<(typeof schema.externalRef.$inferInsert)["signals"]>;
let clock = 0;
const tick = () => new Date(Date.UTC(2026, 11, 29, 12, clock++));
const point = (m: number, precision: "exact" | "approx" = "exact") => ({ lat: -21.11, lng: -44.177 + m / 103_850, precision });

const at = (m: number) => ({ lat: point(m).lat, lng: point(m).lng });

const ids: Record<string, string> = {};
async function property(slug: string, over: Partial<typeof schema.property.$inferInsert> = {}) {
  const [p] = await db.insert(schema.property).values({ destinationId, slug, name: slug, kind: "pousada", ...over }).returning();
  ids[slug] = p!.id;
}
async function ref(slug: string, source: Key, externalId: string, signals: Signals) {
  const [r] = await db.insert(schema.externalRef).values({ sourceId: sources[source], externalId, propertyId: ids[slug]!, signals, url: `https://example.com/${externalId}` }).returning();
  const [e] = await db.insert(schema.evidence).values({ kind: "dataset", observedAt: tick(), recordedBy: "teste" }).returning();
  const claim = (fieldKey: string, value: Record<string, unknown>) =>
    db.insert(schema.claim).values({ subjectType: "property", subjectId: ids[slug]!, fieldKey, value, sourceId: sources[source], evidenceId: e!.id, externalRefId: r!.id, decision: "accepted", sourceRevision: "teste", valueHash: "h", observedAt: tick(), validFrom: tick() });
  await claim("core:name", { name: signals.name ?? externalId });
  if (source === "booking_coleta") await claim("core:location", { ...signals.location, precision: "listing" });
}

const match = () => db.transaction((tx) => matchDestination({ tx, destinationId, now: tick(), log: () => {}, bump: () => {} }));
/** Tudo o que a limpeza pode mexer, em ordem estável (sem `updated_at`, que o desfazer também muda). */
const snapshot = async () => ({
  properties: (await db.select().from(schema.property).orderBy(schema.property.id)).map(({ updatedAt: _u, ...p }) => p),
  refs: await db.select().from(schema.externalRef).orderBy(schema.externalRef.id),
  claims: await db.select().from(schema.claim).orderBy(schema.claim.id),
  proposals: await db.select().from(schema.proposal).orderBy(schema.proposal.id),
  decisions: await db.select().from(schema.mergeDecision).orderBy(schema.mergeDecision.id),
  merges: await db.select().from(schema.propertyMerge).orderBy(schema.propertyMerge.id),
});
const status = async (slug: string) => (await db.select().from(schema.property).where(eq(schema.property.id, ids[slug]!)))[0]!.status;
const retire = () => retireSources(db, { destination: "tiradentes", now: tick() });

beforeAll(async () => {
  ({ db, client } = await createTestDb());
  await ensureDestination(db, "tiradentes", "Tiradentes");
  destinationId = (await db.select().from(schema.destination))[0]!.id;
  for (const key of ["cadastur", "overture", "site_oficial", "booking_coleta", "airbnb_coleta", "curadoria"] as const)
    sources[key] = (await db.insert(schema.source).values({ key, name: key }).returning())[0]!.id;
  await client.exec("SET ROLE qe_worker");

  // Publicada, com os registros das três fontes já juntados ao anúncio do Booking.
  await property("largo", { status: "published", publishedAt: tick(), locationPrecision: "listing", location: at(0) });
  await ref("largo", "booking_coleta", "br/largo", { name: "Pousada do Largo", location: point(0) });
  await ref("largo", "overture", "ov-largo", { name: "Pousada do Largo", location: point(10) });
  await ref("largo", "site_oficial", "largo.com.br", { website: "largo.com.br" });
  // Só Cadastur: segura o endereço sem sufixo da publicada `sobrado-2`.
  await property("sobrado");
  await ref("sobrado", "cadastur", "111", { name: "Pousada Sobrado Velho" });
  await property("sobrado-2", { status: "published", publishedAt: tick(), locationPrecision: "listing", location: at(4000) });
  await ref("sobrado-2", "booking_coleta", "br/sobrado", { name: "Pousada Sobrado Velho", location: point(4000) });
  // Rascunho do Airbnb sem ponto exato, seguro só por um ponto do Overture.
  await property("ponto");
  await ref("ponto", "overture", "ov-casa", { name: "Casa da Colina", location: point(8000) });
  await property("casa", { locationPrecision: "approx", location: at(8050) });
  await ref("casa", "airbnb_coleta", "1", { name: "Casa da Colina", location: point(8050, "approx") });
  // Rascunho do Airbnb seguro também por um anúncio do Booking: continua como está.
  await property("vale", { status: "published", publishedAt: tick(), locationPrecision: "listing", location: at(12000) });
  await ref("vale", "booking_coleta", "br/vale", { name: "Recanto do Vale", location: point(12000) });
  await ref("vale", "overture", "ov-vale", { name: "Recanto do Vale", location: point(12010) });
  await property("vale-airbnb", { locationPrecision: "approx", location: at(12050) });
  await ref("vale-airbnb", "airbnb_coleta", "2", { name: "Recanto do Vale", location: point(12050, "approx") });
  // Só Overture, mas com um fato da curadoria: não é ocultado.
  await property("curada");
  await ref("curada", "overture", "ov-curada", { name: "Hotel Curado", location: point(20000) });
  const [e] = await db.insert(schema.evidence).values({ kind: "url", observedAt: tick(), recordedBy: "teste" }).returning();
  await db.insert(schema.claim).values({ subjectType: "property", subjectId: ids.curada!, fieldKey: "core:name", value: { name: "Hotel Curado" }, sourceId: sources.curadoria, evidenceId: e!.id, decision: "accepted", sourceRevision: "teste", valueHash: "h", observedAt: tick(), validFrom: tick() });
  // Decisão já tomada pela curadoria.
  await db.insert(schema.mergeDecision).values({ destinationId, sourceA: "airbnb_coleta", externalIdA: "2", sourceB: "booking_coleta", externalIdB: "br/largo", decision: "separate", decidedBy: "curadoria", decidedOn: "2026-12-29", sourceRevision: "sha" });
  await match();
}, 60_000);
afterAll(async () => {
  await client.close();
});

describe("limpeza das fontes desligadas", () => {
  let before: Awaited<ReturnType<typeof snapshot>>;

  it("antes da limpeza, o robô só vê propostas entre Booking e Airbnb", async () => {
    const open = await openMergeProposals(db, "tiradentes");
    expect(open.map((p) => [p.a.source, p.b.source].sort())).toEqual([["airbnb_coleta", "booking_coleta"]]);
    expect((await db.select().from(schema.proposal).where(eq(schema.proposal.status, "open"))).length).toBeGreaterThan(open.length);
  });

  it("a prévia diz o que muda, só lê e recusa destino desconhecido", async () => {
    before = await snapshot();
    await client.exec("BEGIN READ ONLY");
    const plan = await planRetirement(db, "tiradentes").finally(() => client.exec("ROLLBACK"));
    expect(plan.refs).toHaveLength(6);
    expect(plan.drafts.map((d) => d.slug)).toEqual(["ponto", "sobrado"]);
    expect(plan.held).toEqual([
      { id: ids.casa, slug: "casa", name: "casa", urls: ["https://example.com/1"], pairs: [{ source: "overture", name: "Casa da Colina", slug: "ponto", status: "draft" }] },
    ]);
    expect(plan.kept).toEqual([{ slug: "curada", reason: "tem fato de curadoria" }]);
    expect(await snapshot()).toEqual(before);
    await expect(planRetirement(db, "nao-existe")).rejects.toThrow(RetireError);
  });

  it("aplica sem tocar em Booking, Airbnb, curadoria nem no que está no ar", async () => {
    const { plan, eventId } = await retire();
    expect(eventId).not.toBeNull();
    const after = await snapshot();
    const keep = new Set([sources.booking_coleta, sources.airbnb_coleta, sources.curadoria]);
    const kept = (s: typeof before) => ({ refs: s.refs.filter((r) => keep.has(r.sourceId)), claims: s.claims.filter((c) => keep.has(c.sourceId)), decisions: s.decisions, merges: s.merges });
    expect(kept(after)).toEqual(kept(before));
    expect(after.refs.filter((r) => !keep.has(r.sourceId)).every((r) => r.propertyId === null)).toBe(true);
    expect(after.claims.filter((c) => !keep.has(c.sourceId)).every((c) => c.validTo !== null)).toBe(true);
    // Nada apagado; endereços e situação das publicadas iguais.
    expect(after.properties.map((p) => [p.id, p.slug])).toEqual(before.properties.map((p) => [p.id, p.slug]));
    for (const slug of ["largo", "sobrado-2", "vale"]) expect(await status(slug)).toBe("published");
    for (const slug of ["sobrado", "ponto", "casa"]) expect(await status(slug)).toBe("hidden");
    for (const slug of ["vale-airbnb", "curada"]) expect(await status(slug)).toBe("draft");
    const pin = (s: typeof before) => s.properties.filter((p) => p.status === "published").map((p) => [p.slug, p.location, p.locationPrecision]);
    expect(pin(after)).toEqual(pin(before));
    // Só as propostas com fonte desligada saem.
    const changed = after.proposals.filter((p, i) => p.status !== before.proposals[i]!.status);
    expect(changed.map((p) => p.id).sort()).toEqual([...plan.proposals].sort());
    expect(changed.every((p) => p.status === "superseded")).toBe(true);
    expect(await heldForReview(db, "tiradentes")).toEqual([{ id: ids.casa, slug: "casa", name: "casa" }]);
  });

  it("de novo não faz nada, e o casamento não junta nem reabre nada", async () => {
    const s = await snapshot();
    expect((await retire()).eventId).toBeNull();
    await match();
    expect(await snapshot()).toEqual(s);
  });

  it("desfazer devolve exatamente o estado anterior", async () => {
    const r = await undoRetirement(db, { destination: "tiradentes", now: tick() });
    expect(r).toMatchObject({ refs: 6, properties: 3 });
    const back = await snapshot();
    expect(back.refs).toEqual(before.refs);
    expect(back.claims).toEqual(before.claims);
    expect(back.proposals).toEqual(before.proposals);
    expect(back.properties.map((p) => [p.slug, p.status])).toEqual(before.properties.map((p) => [p.slug, p.status]));
    await expect(undoRetirement(db, { destination: "tiradentes" })).rejects.toThrow(/nenhuma limpeza/);
  });

  it("libera da revisão uma a uma; endereço fora da lista é recusado", async () => {
    await retire();
    await expect(releaseHeld(db, { destination: "tiradentes", slugs: ["casa", "sobrado"] })).rejects.toThrow(/sobrado/);
    expect(await status("casa")).toBe("hidden");
    expect(await releaseHeld(db, { destination: "tiradentes", slugs: ["casa"], now: tick() })).toEqual(["casa"]);
    expect(await status("casa")).toBe("draft");
    expect(await heldForReview(db, "tiradentes")).toEqual([]);
    // A liberada não volta à revisão numa nova rodada.
    expect((await retire()).eventId).toBeNull();
  });

  it("duplicata oculta juntada à mão: quem está no ar sobrevive", async () => {
    await db.update(schema.property).set({ status: "hidden" }).where(eq(schema.property.id, ids.casa!));
    await syncMergeDecisions(db, {
      destination: "tiradentes",
      sha: "sha-2",
      decisions: [{ a: { source: "airbnb_coleta", externalId: "1" }, b: { source: "booking_coleta", externalId: "br/largo" }, decision: "merge", by: "curadoria", on: "2026-12-30" }],
      now: tick(),
    });
    expect(await status("casa")).toBe("merged");
    expect(await status("largo")).toBe("published");
    expect(await db.select().from(schema.externalRef).where(isNull(schema.externalRef.propertyId))).toHaveLength(6);
  });
});
