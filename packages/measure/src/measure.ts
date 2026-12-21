import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { schema, type AnyDatabase } from "@qe/db";
import { ABSURD_ROUTE_MARGIN_M, MEASUREMENT_MOVE_TOLERANCE_M, distanceM, slopeClass, walkDurationS } from "@qe/domain";
import { maxGradePct } from "./grade";
import { NoRouteError, RouterStoppedError, type LatLng, type Router, type WalkRoute } from "./ors";

/**
 * `measure.route` (ADR-0013, docs/arquitetura.md §3.8): rota a pé com elevação de cada hospedagem
 * até cada âncora do destino. Grava em `measurement` a distância, a duração (distância a 4,5 km/h),
 * a subida, a descida, a inclinação máxima e a classe de ladeira pelas faixas do destino.
 *
 * Quem entra: hospedagem em rascunho ou publicada, não fictícia, com localização exata (`entrance`,
 * `rooftop`, `listing`). Para cada âncora, o par é medido quando:
 * - não tem medição de rota;
 * - a hospedagem ou a âncora se moveu mais de 25 m desde a medição (ela já não vale na página);
 * - `refresh` (varredura mensal: o OSM muda).
 *
 * Rota mais curta que a linha reta menos 30 m é erro de encaixe na rua: não vira medição e fica em
 * `job_event`. Falha do roteador não apaga nada: a medição anterior continua valendo enquanto as
 * coordenadas não mudarem. Resultado igual ao da medição atual não grava linha nova (a publicação
 * não muda à toa).
 */

export interface MeasureInput {
  /** Slug do destino. */
  destination: string;
  /** Roteador (ORS). Dispensado na prévia. */
  router?: Router;
  /** Mede de novo todos os pares, mesmo os que ainda valem (varredura mensal). */
  refresh?: boolean;
  /** Mede no máximo n pares (as publicadas primeiro). */
  limit?: number;
  /** Só lista o que seria medido: não chama o roteador nem grava. */
  dryRun?: boolean;
  now?: () => Date;
  log?: (line: string) => void;
}

export type PairReason = "new" | "moved" | "refresh";

export interface MeasureReport {
  anchors: string[];
  /** Hospedagens com localização exata. */
  properties: number;
  /** Pares a medir, por motivo (depois do `limit`). */
  planned: Record<PairReason, number>;
  /** Rotas obtidas do roteador. */
  routed: number;
  /** Medições novas gravadas. */
  written: number;
  /** Rota igual à medição atual: nada gravado. */
  unchanged: number;
  /** Rota mais curta que a linha reta menos 30 m: descartada. */
  absurd: number;
  /** Sem rota entre os pontos. */
  noRoute: number;
  /** Erro do roteador ou da resposta. */
  failed: number;
  /** Motivo da parada antes do fim (cota, chave, roteador fora do ar). */
  stopped?: string;
  /** Pares planejados que ficaram para a próxima rodada. */
  remaining: number;
  routerCalls: number;
}

interface Pair {
  propertyId: string;
  propertyName: string;
  placeId: string;
  placeSlug: string;
  from: LatLng;
  to: LatLng;
  straightM: number;
  reason: PairReason;
}

/** Erros seguidos do roteador (não "sem rota") que param a rodada: ele está fora do ar. */
const MAX_CONSECUTIVE_FAILURES = 5;

const rowsOf = <T>(r: unknown): T[] => (Array.isArray(r) ? (r as T[]) : ((r as { rows: T[] }).rows ?? []));

/** Pares hospedagem × âncora do destino, com o estado da medição de rota atual. */
async function plan(db: AnyDatabase, destinationId: string) {
  const res = await db.execute(sql`
    SELECT p.id AS property_id, p.name AS property_name,
           ST_Y(p.location::geometry) AS p_lat, ST_X(p.location::geometry) AS p_lng,
           a.id AS place_id, a.slug AS place_slug,
           ST_Y(a.location::geometry) AS a_lat, ST_X(a.location::geometry) AS a_lng,
           ST_Distance(p.location, a.location) AS straight_m,
           m.id AS current_id,
           (ST_DWithin(m.from_location, p.location, ${MEASUREMENT_MOVE_TOLERANCE_M})
            AND ST_DWithin(m.to_location, a.location, ${MEASUREMENT_MOVE_TOLERANCE_M})) AS still_valid
    FROM property p
    JOIN place a ON a.destination_id = p.destination_id AND a.is_anchor
    LEFT JOIN measurement m ON m.property_id = p.id AND m.target_place_id = a.id AND m.rule_key IS NULL
                           AND m.mode = 'walk' AND m.method = 'route_osm' AND m.is_current
    WHERE p.destination_id = ${destinationId}
      AND p.status IN ('draft', 'published') AND NOT p.is_demo
      AND p.location IS NOT NULL AND p.location_precision IN ('entrance', 'rooftop', 'listing')
    ORDER BY (p.status = 'published') DESC, p.name, p.id, a.slug`);
  type Row = {
    property_id: string;
    property_name: string;
    p_lat: number;
    p_lng: number;
    place_id: string;
    place_slug: string;
    a_lat: number;
    a_lng: number;
    straight_m: number;
    current_id: string | null;
    still_valid: boolean | null;
  };
  return rowsOf<Row>(res).map((r) => ({
    pair: {
      propertyId: r.property_id,
      propertyName: r.property_name,
      placeId: r.place_id,
      placeSlug: r.place_slug,
      from: { lat: Number(r.p_lat), lng: Number(r.p_lng) },
      to: { lat: Number(r.a_lat), lng: Number(r.a_lng) },
      straightM: Number(r.straight_m),
    },
    state: r.current_id === null ? ("new" as const) : r.still_valid ? ("valid" as const) : ("moved" as const),
  }));
}

/** Valores que a medição grava (e que decidem se mudou). */
interface Values {
  distanceM: number;
  durationS: number;
  ascentM: number | null;
  descentM: number | null;
  maxGradePct: number | null;
  slopeClass: "flat" | "gentle" | "steep" | null;
}

function valuesOf(route: WalkRoute, bands: { flatMaxPct: number; gentleMaxPct: number }): Values {
  const grade = maxGradePct(route.coordinates);
  return {
    distanceM: Math.round(route.distanceM),
    durationS: walkDurationS(route.distanceM),
    ascentM: route.ascentM === undefined ? null : Math.round(route.ascentM),
    descentM: route.descentM === undefined ? null : Math.round(route.descentM),
    maxGradePct: grade ?? null,
    slopeClass: slopeClass(grade, bands) ?? null,
  };
}

function lineEwkt(coordinates: number[][]): string | null {
  const pts = coordinates.filter((c) => c.length >= 2).map(([lng, lat]) => `${lng} ${lat}`);
  return pts.length >= 2 ? `SRID=4326;LINESTRING(${pts.join(",")})` : null;
}

/**
 * Grava a medição do par, a menos que a atual tenha o mesmo resultado e ainda valha para as
 * coordenadas usadas. `true` = linha nova. A trava por hospedagem serializa duas rodadas no mesmo par.
 */
async function save(db: AnyDatabase, pair: Pair, values: Values, route: WalkRoute, at: Date): Promise<boolean> {
  const m = schema.measurement;
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`measurement:${pair.propertyId}`}, 0))`);
    const current = await tx
      .select()
      .from(m)
      .where(
        and(
          eq(m.propertyId, pair.propertyId),
          eq(m.targetPlaceId, pair.placeId),
          isNull(m.ruleKey),
          eq(m.mode, "walk"),
          eq(m.method, "route_osm"),
          eq(m.isCurrent, true),
        ),
      );
    const cur = current[0];
    const same =
      current.length === 1 &&
      cur !== undefined &&
      cur.toLocation !== null &&
      distanceM(cur.fromLocation, pair.from) <= MEASUREMENT_MOVE_TOLERANCE_M &&
      distanceM(cur.toLocation, pair.to) <= MEASUREMENT_MOVE_TOLERANCE_M &&
      cur.distanceM === values.distanceM &&
      cur.durationS === values.durationS &&
      cur.ascentM === values.ascentM &&
      cur.descentM === values.descentM &&
      (cur.maxGradePct === null ? null : Number(cur.maxGradePct)) === values.maxGradePct &&
      cur.slopeClass === values.slopeClass;
    if (same) return false;
    if (current.length)
      await tx
        .update(m)
        .set({ isCurrent: false })
        .where(inArray(m.id, current.map((c) => c.id)));
    await tx.insert(m).values({
      propertyId: pair.propertyId,
      targetPlaceId: pair.placeId,
      ruleKey: null,
      mode: "walk",
      method: "route_osm",
      state: "yes",
      fromLocation: pair.from,
      toLocation: pair.to,
      distanceM: values.distanceM,
      durationS: values.durationS,
      ascentM: values.ascentM,
      descentM: values.descentM,
      maxGradePct: values.maxGradePct === null ? null : String(values.maxGradePct),
      slopeClass: values.slopeClass,
      path: lineEwkt(route.coordinates),
      engineVersion: route.engineVersion,
      computedAt: at,
      isCurrent: true,
    });
    return true;
  });
}

async function event(db: AnyDatabase, pair: Pair, message: string, data: Record<string, unknown>) {
  await db.insert(schema.jobEvent).values({
    job: "measure.route",
    level: "warn",
    subjectType: "property",
    subjectId: pair.propertyId,
    message,
    data: { place: pair.placeSlug, ...data },
  });
}

export async function measureDestination(db: AnyDatabase, input: MeasureInput): Promise<MeasureReport> {
  const log = input.log ?? (() => {});
  const now = input.now ?? (() => new Date());
  if (input.limit !== undefined && !(input.limit > 0)) throw new Error("limit must be positive");
  if (!input.dryRun && !input.router) throw new Error("measureDestination needs a router (or dryRun)");

  const [dest] = await db.select().from(schema.destination).where(eq(schema.destination.slug, input.destination));
  if (!dest) throw new Error(`destination "${input.destination}" is not in the database (run curation:sync first)`);
  const bands = { flatMaxPct: dest.slopeFlatMaxPct, gentleMaxPct: dest.slopeGentleMaxPct };

  const rows = await plan(db, dest.id);
  const anchors = [...new Set(rows.map((r) => r.pair.placeSlug))].sort();
  const todo: Pair[] = [];
  for (const r of rows) {
    const reason: PairReason | undefined = r.state === "valid" ? (input.refresh ? "refresh" : undefined) : r.state;
    if (reason) todo.push({ ...r.pair, reason });
  }
  const pairs = input.limit ? todo.slice(0, input.limit) : todo;

  const report: MeasureReport = {
    anchors,
    properties: new Set(rows.map((r) => r.pair.propertyId)).size,
    planned: { new: 0, moved: 0, refresh: 0 },
    routed: 0,
    written: 0,
    unchanged: 0,
    absurd: 0,
    noRoute: 0,
    failed: 0,
    remaining: pairs.length,
    routerCalls: 0,
  };
  for (const p of pairs) report.planned[p.reason]++;
  if (input.dryRun || !pairs.length) return report;

  const router = input.router!;
  let consecutive = 0;
  for (const [i, pair] of pairs.entries()) {
    if (i > 0 && i % 25 === 0) log(`  ${i}/${pairs.length} pares (${report.written} gravados)`);
    let route: WalkRoute;
    try {
      route = await router.walk(pair.from, pair.to);
      consecutive = 0;
    } catch (e) {
      if (e instanceof RouterStoppedError) {
        report.stopped = e.message;
        break;
      }
      report.remaining--;
      const message = (e as Error).message;
      if (e instanceof NoRouteError) {
        report.noRoute++;
        await event(db, pair, "no route", { error: message });
        log(`  ! ${pair.propertyName} → ${pair.placeSlug}: sem rota (${message})`);
        continue;
      }
      report.failed++;
      await event(db, pair, "routing failed", { error: message });
      log(`  ! ${pair.propertyName} → ${pair.placeSlug}: ${message}`);
      if (++consecutive >= MAX_CONSECUTIVE_FAILURES) {
        report.stopped = `${consecutive} consecutive router failures; last: ${message}`;
        break;
      }
      continue;
    }
    report.remaining--;
    report.routed++;

    if (route.distanceM < pair.straightM - ABSURD_ROUTE_MARGIN_M) {
      report.absurd++;
      await event(db, pair, "absurd route: shorter than the straight line", {
        routeM: Math.round(route.distanceM),
        straightM: Math.round(pair.straightM),
      });
      log(`  ! ${pair.propertyName} → ${pair.placeSlug}: rota de ${Math.round(route.distanceM)} m mais curta que a linha reta (${Math.round(pair.straightM)} m); descartada`);
      continue;
    }
    if (await save(db, pair, valuesOf(route, bands), route, now())) report.written++;
    else report.unchanged++;
  }
  report.routerCalls = router.calls;
  return report;
}

export interface MeasurementCoverage {
  anchor: string;
  /** Hospedagens ativas (rascunho ou publicadas) com localização exata, e quantas têm tempo a pé até a âncora. */
  exact: number;
  exactMeasured: number;
  /** Publicadas com link do Booking verificado, e quantas têm tempo a pé até a âncora (meta da F2: ≥ 80%). */
  booking: number;
  bookingMeasured: number;
}

/** Cobertura do tempo a pé até uma âncora (a principal do destino, para a meta da F2, §6.4). */
export async function measurementCoverage(db: AnyDatabase, destination: string, anchor: string): Promise<MeasurementCoverage> {
  const res = await db.execute(sql`
    SELECT count(*) FILTER (WHERE exact)::int AS exact,
           count(*) FILTER (WHERE exact AND measured)::int AS exact_measured,
           count(*) FILTER (WHERE published AND booking)::int AS booking,
           count(*) FILTER (WHERE published AND booking AND exact AND measured)::int AS booking_measured
    FROM (
      SELECT p.status = 'published' AS published,
             (p.location IS NOT NULL AND p.location_precision IN ('entrance', 'rooftop', 'listing')) AS exact,
             EXISTS (SELECT 1 FROM booking_link bl
                     WHERE bl.property_id = p.id AND bl.channel = 'booking' AND bl.status = 'ok') AS booking,
             EXISTS (SELECT 1 FROM measurement_effective me
                     JOIN place a ON a.id = me.target_place_id
                     WHERE me.property_id = p.id AND a.destination_id = p.destination_id AND a.slug = ${anchor}
                       AND me.rule_key IS NULL AND me.mode = 'walk' AND me.state = 'yes') AS measured
      FROM property p
      JOIN destination d ON d.id = p.destination_id
      WHERE d.slug = ${destination} AND p.status IN ('draft', 'published') AND NOT p.is_demo
    ) x`);
  const r = rowsOf<{ exact: number; exact_measured: number; booking: number; booking_measured: number }>(res)[0];
  return {
    anchor,
    exact: Number(r?.exact ?? 0),
    exactMeasured: Number(r?.exact_measured ?? 0),
    booking: Number(r?.booking ?? 0),
    bookingMeasured: Number(r?.booking_measured ?? 0),
  };
}
