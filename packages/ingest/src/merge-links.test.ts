/** Links de reserva quando vários anúncios do mesmo canal entram numa ficha só (ADR-0029). */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { MergeDecision } from "@qe/content";
import { ensureDestination, resolveProperty, schema, type AnyDatabase } from "@qe/db";
import { createTestDb } from "@qe/db/testing";
import { syncMergeDecisions } from "./decisions";
import { undoMerge } from "./merge";

let db: AnyDatabase;
let client: Awaited<ReturnType<typeof createTestDb>>["client"];
let destinationId: string;
let sources: Record<"booking_coleta" | "airbnb_coleta", string>;
let clock = 0;
const tick = () => new Date(Date.UTC(2026, 11, 29, 12, clock++));

const OBSERVED = new Date("2026-12-19T12:00:00Z");
const NEWER = new Date("2026-12-20T12:00:00Z");
const airbnbUrl = (id: string) => `https://www.airbnb.com.br/rooms/${id}`;

/** Ficha de um anúncio só, como o importador a deixa. `room`: anúncio de um quarto. */
async function listing(source: "booking_coleta" | "airbnb_coleta", externalId: string, opts: { room?: boolean; observedAt?: Date } = {}) {
  const channel = source === "booking_coleta" ? ("booking" as const) : ("airbnb" as const);
  const url = channel === "booking" ? `https://www.booking.com/hotel/br/${externalId}.html` : airbnbUrl(externalId);
  const [p] = await db.insert(schema.property).values({ destinationId, slug: `${channel}-${externalId}`, name: externalId, kind: "chale" }).returning();
  const slug = `airbnb-${externalId}`;
  const [room] = opts.room ? await db.insert(schema.roomType).values({ propertyId: p!.id, slug, name: "Suíte" }).returning() : [];
  const [ref] = await db
    .insert(schema.externalRef)
    .values({ sourceId: sources[source], externalId, propertyId: p!.id, roomTypeId: room?.id ?? null, signals: { name: externalId }, url })
    .returning();
  await db.insert(schema.claim).values({
    subjectType: "property",
    subjectId: p!.id,
    fieldKey: room ? `link:${channel}:${slug}` : `link:${channel}`,
    value: { url, verifiedAt: "2026-12-19" },
    valueHash: externalId,
    sourceId: sources[source],
    externalRefId: ref!.id,
    sourceRevision: "r1",
    observedAt: opts.observedAt ?? OBSERVED,
    decision: "accepted",
    validFrom: OBSERVED,
  });
  await db.transaction((tx) => resolveProperty(tx, p!.id, { now: tick() }));
  return p!.id;
}

const linksOf = (propertyId: string) => db.select().from(schema.bookingLink).where(eq(schema.bookingLink.propertyId, propertyId));
const resolve = (propertyId: string) => db.transaction((tx) => resolveProperty(tx, propertyId, { now: tick() }));
const join = (airbnb: string, booking: string): MergeDecision => ({
  a: { source: "airbnb_coleta", externalId: airbnb },
  b: { source: "booking_coleta", externalId: booking },
  decision: "merge",
  by: "curadoria",
  on: "2026-12-29",
});
const sync = (destination: string, decisions: MergeDecision[]) => syncMergeDecisions(db, { destination, sha: "sha", decisions, now: tick() });

beforeAll(async () => {
  ({ db, client } = await createTestDb());
  const rows = await db.insert(schema.source).values([{ key: "booking_coleta", name: "Booking" }, { key: "airbnb_coleta", name: "Airbnb" }]).returning();
  sources = Object.fromEntries(rows.map((r) => [r.key, r.id])) as typeof sources;
  await client.exec("SET ROLE qe_worker");
}, 60_000);
afterAll(async () => {
  await client.close();
});

describe("vários anúncios do Airbnb juntados a uma ficha na mesma rodada", () => {
  // Como em Tiradentes: Chalés de São José (6 inteiros), Chalé Alto Serra (3) e Casa Bela Vista (2 inteiros e 2 quartos).
  it.each([
    { name: "6 inteiros", dest: "chales", whole: 6, rooms: 0 },
    { name: "3 inteiros", dest: "alto-serra", whole: 3, rooms: 0 },
    { name: "2 inteiros e 2 quartos", dest: "bela-vista", whole: 2, rooms: 2 },
  ])("$name: cada URL fica com o id do seu link; de novo não muda nada; desfazer devolve os links", async ({ dest, whole, rooms }) => {
    // Um destino por caso, no mesmo banco.
    await ensureDestination(db, dest, dest);
    destinationId = (await db.select().from(schema.destination).where(eq(schema.destination.slug, dest)))[0]!.id;
    const target = await listing("booking_coleta", dest);
    const wholeIds = Array.from({ length: whole }, (_, i) => `${dest}-10${i}`);
    const roomIds = Array.from({ length: rooms }, (_, i) => `${dest}-20${i}`);
    const winner = wholeIds.at(-1)!;
    const propertyOf = new Map<string, string>();
    for (const id of wholeIds) propertyOf.set(id, await listing("airbnb_coleta", id, { observedAt: id === winner ? NEWER : OBSERVED }));
    for (const id of roomIds) propertyOf.set(id, await listing("airbnb_coleta", id, { room: true }));
    const before = new Map((await db.select().from(schema.bookingLink)).map((l) => [l.url, l.id]));
    const decisions = [...wholeIds, ...roomIds].map((id) => join(id, dest));

    expect((await sync(dest, decisions)).counts.merges_manual).toBe(whole + rooms);
    // Um link por canal (ou canal e quarto): o do Booking, o do inteiro mais recente e os dos quartos.
    const after = await linksOf(target);
    expect(after.filter((l) => l.channel === "airbnb").map((l) => l.url).sort()).toEqual([winner, ...roomIds].map(airbnbUrl).sort());
    for (const l of after) expect(l.id).toBe(before.get(l.url));

    expect((await sync(dest, decisions)).changes).toEqual([]);
    await resolve(target);
    const stable = (ls: typeof after) => ls.map((l) => `${l.id} ${l.url} ${l.externalRefId}`).sort();
    expect(stable(await linksOf(target))).toEqual(stable(after));

    // Sem as decisões, desfaz todas: cada ficha volta a ter o link do seu anúncio, e só ele.
    await sync(dest, []);
    for (const m of await db.select().from(schema.propertyMerge).where(eq(schema.propertyMerge.survivorId, target))) await undoMerge(db, m.id, { now: tick() });
    for (const [id, propertyId] of propertyOf) {
      const back = await linksOf(propertyId);
      expect(back.map((l) => l.url)).toEqual([airbnbUrl(id)]);
      const [ref] = await db.select().from(schema.externalRef).where(eq(schema.externalRef.externalId, id));
      expect(back[0]!.externalRefId).toBe(ref!.id);
      if (id === winner || roomIds.includes(id)) expect(back[0]!.id).toBe(before.get(airbnbUrl(id)));
    }
    expect((await linksOf(target)).map((l) => [l.id, l.channel])).toEqual([[before.get(`https://www.booking.com/hotel/br/${dest}.html`), "booking"]]);
  });
});
