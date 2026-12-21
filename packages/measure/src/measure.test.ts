/** measure.route em banco efêmero (PGlite), como `qe_worker`, com um roteador simulado. */
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureDestination, schema, type AnyDatabase } from "@qe/db";
import { createTestDb } from "@qe/db/testing";
import { distanceM, walkDurationS } from "@qe/domain";
import { measureDestination, measurementCoverage } from "./measure";
import { NoRouteError, RouterStoppedError, type LatLng, type Router, type WalkRoute } from "./ors";

let db: AnyDatabase;
let client: Awaited<ReturnType<typeof createTestDb>>["client"];
let destinationId: string;

const M_PER_DEG = (6371000 * Math.PI) / 180;
const LARGO = { lat: -21.1104, lng: -44.1769 };
const MATRIZ = { lat: -21.109, lng: -44.1745 };

/**
 * Rota simulada: em linha reta, `factor` vezes mais longa que ela no total informado, subindo
 * `gradePct` do início ao fim (a inclinação máxima é a própria rampa).
 */
function fakeRoute(from: LatLng, to: LatLng, factor = 1.3, gradePct = 8): WalkRoute {
  const straight = distanceM(from, to);
  const rise = (straight * gradePct) / 100;
  const mid = { lat: (from.lat + to.lat) / 2, lng: (from.lng + to.lng) / 2 };
  return {
    distanceM: straight * factor,
    ascentM: rise,
    descentM: 0,
    coordinates: [
      [from.lng, from.lat, 900],
      [mid.lng, mid.lat, 900 + rise / 2],
      [to.lng, to.lat, 900 + rise],
    ],
    engineVersion: "ors test",
  };
}

type Behavior = (from: LatLng, to: LatLng, call: number) => WalkRoute;
function fakeRouter(behavior: Behavior = (f, t) => fakeRoute(f, t)) {
  const seen: { from: LatLng; to: LatLng }[] = [];
  const router: Router = {
    async walk(from, to) {
      seen.push({ from, to });
      return behavior(from, to, seen.length);
    },
    get calls() {
      return seen.length;
    },
  };
  return { router, seen };
}

const ids: Record<string, string> = {};
const locations: Record<string, LatLng> = {};

async function addProperty(
  name: string,
  loc: LatLng | null,
  opts: { status?: "draft" | "published" | "hidden" | "closed" | "merged"; precision?: "entrance" | "rooftop" | "listing" | "approx" | "unknown"; isDemo?: boolean } = {},
) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const [p] = await db
    .insert(schema.property)
    .values({
      destinationId,
      slug,
      name,
      kind: "pousada",
      location: loc,
      locationPrecision: opts.precision ?? "entrance",
      status: opts.status ?? "published",
      isDemo: opts.isDemo ?? false,
      mergedIntoId: opts.status === "merged" ? ids["Pousada Beija-Flor"] : null,
      closedAt: opts.status === "closed" ? new Date() : null,
    })
    .returning();
  ids[name] = p!.id;
  if (loc) locations[name] = loc;
  return p!;
}

async function moveProperty(name: string, northM: number) {
  const cur = locations[name]!;
  const next = { lat: cur.lat + northM / M_PER_DEG, lng: cur.lng };
  await db.update(schema.property).set({ location: next }).where(eq(schema.property.id, ids[name]!));
  locations[name] = next;
}

const rowsOf = <T>(r: unknown): T[] => (Array.isArray(r) ? (r as T[]) : ((r as { rows: T[] }).rows ?? []));

async function effective(name: string) {
  const res = await db.execute(sql`
    SELECT pl.slug AS place, me.distance_m, me.duration_s, me.ascent_m, me.max_grade_pct, me.slope_class,
           ST_Y(me.from_location::geometry) AS from_lat
    FROM measurement_effective me JOIN place pl ON pl.id = me.target_place_id
    WHERE me.property_id = ${ids[name]!} ORDER BY pl.slug`);
  return rowsOf<{ place: string; distance_m: number; duration_s: number; ascent_m: number; max_grade_pct: string; slope_class: string; from_lat: number }>(res);
}

const rowCount = async (name: string, current?: boolean) => {
  const m = schema.measurement;
  const rows = await db
    .select({ id: m.id })
    .from(m)
    .where(and(eq(m.propertyId, ids[name]!), current === undefined ? undefined : eq(m.isCurrent, current)));
  return rows.length;
};

const events = () => db.select().from(schema.jobEvent).where(eq(schema.jobEvent.job, "measure.route"));

beforeAll(async () => {
  ({ db, client } = await createTestDb());
  await ensureDestination(db, "tiradentes", "Tiradentes");
  destinationId = (await db.select().from(schema.destination))[0]!.id;
  await db.insert(schema.place).values([
    { destinationId, slug: "largo-das-forras", name: "Largo das Forras", kind: "praca", location: LARGO, precision: "exact", isAnchor: true },
    { destinationId, slug: "matriz-de-santo-antonio", name: "Matriz", kind: "igreja", location: MATRIZ, precision: "exact", isAnchor: true },
    { destinationId, slug: "chafariz", name: "Chafariz", kind: "chafariz", location: { lat: -21.108, lng: -44.175 }, precision: "exact", isAnchor: false },
  ]);
  // Medem: publicada e rascunho com localização exata.
  await addProperty("Pousada Beija-Flor", { lat: -21.112, lng: -44.178 }, { status: "published", precision: "entrance" });
  await addProperty("Pousada Aurora", { lat: -21.113, lng: -44.176 }, { status: "draft", precision: "listing" });
  // Não medem: aproximada, sem coordenada, fictícia, juntada, oculta, encerrada.
  await addProperty("Casa Aproximada", { lat: -21.111, lng: -44.177 }, { precision: "approx" });
  await addProperty("Sem Coordenada", null, { precision: "unknown" });
  await addProperty("Demo", { lat: -21.111, lng: -44.177 }, { isDemo: true });
  await addProperty("Juntada", { lat: -21.111, lng: -44.177 }, { status: "merged" });
  await addProperty("Oculta", { lat: -21.111, lng: -44.177 }, { status: "hidden" });
  await addProperty("Encerrada", { lat: -21.111, lng: -44.177 }, { status: "closed" });
  await client.exec("SET ROLE qe_worker");
  // Criar o banco com as migrações passa de 10 s na CI, com as outras suítes rodando juntas.
}, 120_000);

afterAll(async () => {
  await client?.close();
});

describe("measureDestination", () => {
  it("prévia: lista os pares sem chamar o roteador nem gravar", async () => {
    const r = await measureDestination(db, { destination: "tiradentes", dryRun: true });
    expect(r.anchors).toEqual(["largo-das-forras", "matriz-de-santo-antonio"]);
    expect(r.properties).toBe(2);
    expect(r.planned).toEqual({ new: 4, moved: 0, refresh: 0 });
    expect(r.remaining).toBe(4);
    expect(await rowCount("Pousada Beija-Flor")).toBe(0);
  });

  it("com limite, mede primeiro as publicadas", async () => {
    const { router, seen } = fakeRouter();
    const r = await measureDestination(db, { destination: "tiradentes", router, limit: 1 });
    expect(r).toMatchObject({ written: 1, remaining: 0, routerCalls: 1 });
    expect(seen[0]!.from).toEqual(locations["Pousada Beija-Flor"]);
  });

  it("mede cada hospedagem com localização exata até cada âncora: distância, duração a 4,5 km/h, subida e ladeira", async () => {
    const { router, seen } = fakeRouter();
    const r = await measureDestination(db, { destination: "tiradentes", router, now: () => new Date("2026-12-21T12:00:00Z") });
    expect(r).toMatchObject({ planned: { new: 3, moved: 0, refresh: 0 }, written: 3, unchanged: 0, remaining: 0 });
    expect(seen.every((s) => s.to.lat === LARGO.lat || s.to.lat === MATRIZ.lat)).toBe(true);

    const straight = distanceM(locations["Pousada Aurora"]!, LARGO);
    const [largo] = await effective("Pousada Aurora");
    const dist = Math.round(straight * 1.3);
    expect(largo).toMatchObject({ place: "largo-das-forras", distance_m: dist, duration_s: walkDurationS(straight * 1.3), slope_class: "gentle" });
    expect(Number(largo!.max_grade_pct)).toBe(8);
    expect(largo!.ascent_m).toBe(Math.round((straight * 8) / 100));
    expect(await effective("Pousada Beija-Flor")).toHaveLength(2);
    for (const name of ["Casa Aproximada", "Demo", "Juntada", "Oculta", "Encerrada"]) expect(await rowCount(name)).toBe(0);

    const [row] = await db.select().from(schema.measurement).where(eq(schema.measurement.propertyId, ids["Pousada Aurora"]!)).limit(1);
    expect(row).toMatchObject({ mode: "walk", method: "route_osm", state: "yes", engineVersion: "ors test", isCurrent: true, ruleKey: null });
    expect(row!.path).not.toBeNull();
    expect(row!.computedAt.toISOString()).toBe("2026-12-21T12:00:00.000Z");
  });

  it("de novo sem mudança: nada a medir", async () => {
    const { router } = fakeRouter();
    const r = await measureDestination(db, { destination: "tiradentes", router });
    expect(r.planned).toEqual({ new: 0, moved: 0, refresh: 0 });
    expect(router.calls).toBe(0);
  });

  it("hospedagem que se move até 25 m continua medida; mais que isso, mede de novo e a medição antiga sai", async () => {
    await moveProperty("Pousada Beija-Flor", 10);
    expect((await measureDestination(db, { destination: "tiradentes", dryRun: true })).planned.moved).toBe(0);

    await moveProperty("Pousada Beija-Flor", 100);
    expect(await effective("Pousada Beija-Flor")).toHaveLength(0); // "a confirmar" até medir de novo
    const { router } = fakeRouter();
    const r = await measureDestination(db, { destination: "tiradentes", router });
    expect(r).toMatchObject({ planned: { new: 0, moved: 2, refresh: 0 }, written: 2 });
    const now = await effective("Pousada Beija-Flor");
    expect(now).toHaveLength(2);
    expect(now[0]!.from_lat).toBeCloseTo(locations["Pousada Beija-Flor"]!.lat, 6);
    expect(await rowCount("Pousada Beija-Flor", true)).toBe(2);
    expect(await rowCount("Pousada Beija-Flor", false)).toBe(2);
  });

  it("varredura com o mesmo resultado não grava (a publicação não muda à toa); com resultado novo, grava", async () => {
    const same = await measureDestination(db, { destination: "tiradentes", router: fakeRouter().router, refresh: true });
    expect(same).toMatchObject({ planned: { new: 0, moved: 0, refresh: 4 }, written: 0, unchanged: 4 });
    expect(await rowCount("Pousada Aurora")).toBe(2);

    const steeper = fakeRouter((f, t) => fakeRoute(f, t, 1.3, 14));
    const changed = await measureDestination(db, { destination: "tiradentes", router: steeper.router, refresh: true });
    expect(changed).toMatchObject({ written: 4, unchanged: 0 });
    expect((await effective("Pousada Aurora")).map((m) => m.slope_class)).toEqual(["steep", "steep"]);
    expect(await rowCount("Pousada Aurora", true)).toBe(2);
  });

  it("rota mais curta que a linha reta menos 30 m e par sem rota: nada gravado, motivo em job_event", async () => {
    await addProperty("Pousada Colina", { lat: -21.115, lng: -44.18 }, { status: "published", precision: "rooftop" });
    const { router } = fakeRouter((f, t) => {
      if (t.lat === MATRIZ.lat) throw new NoRouteError("Could not find routable point within a radius of 350.0 meters");
      return { ...fakeRoute(f, t), distanceM: distanceM(f, t) - 50 };
    });
    const r = await measureDestination(db, { destination: "tiradentes", router });
    expect(r).toMatchObject({ planned: { new: 2 }, routed: 1, absurd: 1, noRoute: 1, written: 0, remaining: 0 });
    expect(await rowCount("Pousada Colina")).toBe(0);
    const ev = await events();
    expect(ev.map((e) => e.message).sort()).toEqual(["absurd route: shorter than the straight line", "no route"]);
    expect(ev.every((e) => e.subjectId === ids["Pousada Colina"] && e.level === "warn")).toBe(true);
  });

  it("roteador fora do ar: para depois de 5 falhas seguidas e as medições anteriores continuam valendo", async () => {
    const { router } = fakeRouter(() => {
      throw new Error("ORS HTTP 503: Service Unavailable");
    });
    const r = await measureDestination(db, { destination: "tiradentes", router, refresh: true });
    expect(r.failed).toBe(5);
    expect(r.stopped).toContain("5 consecutive router failures");
    expect(r.remaining).toBe(1);
    expect(await effective("Pousada Beija-Flor")).toHaveLength(2);
    expect(await effective("Pousada Aurora")).toHaveLength(2);
  });

  it("cota esgotada: para na hora e deixa o resto para a próxima rodada", async () => {
    const { router } = fakeRouter((f, t, call) => {
      if (call === 2) throw new RouterStoppedError("ORS quota exhausted");
      return fakeRoute(f, t);
    });
    const r = await measureDestination(db, { destination: "tiradentes", router });
    expect(r).toMatchObject({ written: 1, stopped: "ORS quota exhausted", remaining: 1, routerCalls: 2 });
    expect(await effective("Pousada Colina")).toHaveLength(1);
  });

  it("cobertura até a âncora principal: as com localização exata e as publicadas com Booking", async () => {
    await db.insert(schema.bookingLink).values([
      { propertyId: ids["Pousada Beija-Flor"]!, channel: "booking", url: "https://www.booking.com/hotel/br/beija-flor.html", status: "ok", verifiedAt: new Date() },
      { propertyId: ids["Casa Aproximada"]!, channel: "booking", url: "https://www.booking.com/hotel/br/aprox.html", status: "ok", verifiedAt: new Date() },
      { propertyId: ids["Pousada Aurora"]!, channel: "booking", url: "https://www.booking.com/hotel/br/aurora.html", status: "ok", verifiedAt: new Date() },
    ]);
    const c = await measurementCoverage(db, "tiradentes", "largo-das-forras");
    // Exatas: Beija-Flor, Aurora, Colina (todas com o Largo). Publicadas com Booking: Beija-Flor e Casa Aproximada (rascunho não conta).
    expect(c).toEqual({ anchor: "largo-das-forras", exact: 3, exactMeasured: 3, booking: 2, bookingMeasured: 1 });
  });
});
