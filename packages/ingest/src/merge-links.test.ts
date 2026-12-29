/** Links de reserva quando vários anúncios do mesmo canal entram numa ficha só (ADR-0029). */
import { and, eq, inArray, isNull } from "drizzle-orm";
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
    // Um link por anúncio: o do Booking e o de cada casa e de cada quarto, com o id que já tinha.
    const after = await linksOf(target);
    expect(after.filter((l) => l.channel === "airbnb").map((l) => l.url).sort()).toEqual([...wholeIds, ...roomIds].map(airbnbUrl).sort());
    for (const l of after) expect(l.id).toBe(before.get(l.url));
    expect(new Set(after.map((l) => l.externalRefId)).size).toBe(whole + rooms + 1);

    expect((await sync(dest, decisions)).changes).toEqual([]);
    await resolve(target);
    const stable = (ls: typeof after) => ls.map((l) => `${l.id} ${l.url} ${l.externalRefId}`).sort();
    expect(stable(await linksOf(target))).toEqual(stable(after));

    // Uma rodada anterior deixava só o link do inteiro mais recente: os outros voltam com o id original.
    const dropped = after.filter((l) => wholeIds.slice(0, -1).some((id) => l.url === airbnbUrl(id))).map((l) => l.id);
    const drop = () => db.delete(schema.bookingLink).where(inArray(schema.bookingLink.id, dropped));
    expect(dropped).toHaveLength(whole - 1);
    await drop();
    await resolve(target);
    expect(stable(await linksOf(target))).toEqual(stable(after));
    // O mesmo quando a junção é desfeita antes de eles voltarem.
    await drop();

    // Sem as decisões, desfaz todas: cada ficha volta a ter o link do seu anúncio, e só ele.
    await sync(dest, []);
    for (const m of await db.select().from(schema.propertyMerge).where(eq(schema.propertyMerge.survivorId, target))) await undoMerge(db, m.id, { now: tick() });
    for (const [id, propertyId] of propertyOf) {
      const back = await linksOf(propertyId);
      expect(back.map((l) => l.url)).toEqual([airbnbUrl(id)]);
      const [ref] = await db.select().from(schema.externalRef).where(eq(schema.externalRef.externalId, id));
      expect(back[0]!.externalRefId).toBe(ref!.id);
      expect(back[0]!.id).toBe(before.get(airbnbUrl(id)));
    }
    expect((await linksOf(target)).map((l) => [l.id, l.channel])).toEqual([[before.get(`https://www.booking.com/hotel/br/${dest}.html`), "booking"]]);
  });
});

describe("link de anúncio que sai ou muda", () => {
  const newDestination = async (slug: string) => {
    await ensureDestination(db, slug, slug);
    destinationId = (await db.select().from(schema.destination).where(eq(schema.destination.slug, slug)))[0]!.id;
  };
  const claimOf = (url: string) => and(isNull(schema.claim.validTo), eq(schema.claim.fieldKey, "link:airbnb"), eq(schema.claim.valueHash, url));

  it("a casa que saiu perde só o link dela, e ele volta com o mesmo id", async () => {
    await newDestination("sai-e-volta");
    const target = await listing("booking_coleta", "sai-e-volta");
    for (const id of ["301", "302", "303"]) await listing("airbnb_coleta", id);
    await sync("sai-e-volta", ["301", "302", "303"].map((id) => join(id, "sai-e-volta")));
    const ids = async () => Object.fromEntries((await linksOf(target)).map((l) => [l.url, l.id]));
    const all = await ids();
    expect(Object.keys(all)).toHaveLength(4);
    await db.update(schema.claim).set({ decision: "rejected" }).where(claimOf("302"));
    await resolve(target);
    const { [airbnbUrl("302")]: gone, ...rest } = all;
    expect(await ids()).toEqual(rest);
    await db.update(schema.claim).set({ decision: "accepted" }).where(claimOf("302"));
    await resolve(target);
    expect(await ids()).toEqual({ ...rest, [airbnbUrl("302")]: gone });
  });

  it("um anúncio só: a URL nova fica no link que já existe", async () => {
    await newDestination("url-nova");
    const p = await listing("airbnb_coleta", "401");
    const [before] = await linksOf(p);
    await db.update(schema.claim).set({ value: { url: airbnbUrl("402"), verifiedAt: "2026-12-20" } }).where(claimOf("401"));
    await resolve(p);
    expect((await linksOf(p)).map((l) => [l.id, l.url])).toEqual([[before!.id, airbnbUrl("402")]]);
  });
});
