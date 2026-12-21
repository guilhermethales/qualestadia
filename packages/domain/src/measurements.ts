import type { LocationPrecision, Measurement, MeasurementMode, Property, SlopeClass } from "./types";

const EXACT_PRECISIONS: ReadonlySet<LocationPrecision> = new Set<LocationPrecision>(["entrance", "rooftop", "listing"]);

/** Coordenada boa para medir rota e mostrar no mapa (ADR-0019). `approx` e `unknown` não medem (ADR-0013). */
export function hasExactLocation(property: Pick<Property, "locationPrecision">): boolean {
  return EXACT_PRECISIONS.has(property.locationPrecision);
}

const METHOD_PRIORITY: Record<Measurement["method"], number> = {
  manual: 0,
  route_osm: 1,
  straight_line: 99, // nunca vira "X min"
};

type Target = { place?: string; rule?: string };

/**
 * Resolve a medição de um alvo pela precedência (manual > rota) e SÓ DEPOIS olha o estado.
 * - A vencedora decide: `yes` vale; `not_applicable` bloqueia.
 * - Um `not_applicable` de precedência maior ou igual bloqueia: não há fallback para a rota
 *   (ex.: acesso só por barco marcado à mão não pode exibir "5 min a pé" vindo do roteador).
 * - Não existe medição "desconhecida": sem medição, não há registro (ADR-0013).
 * Linha reta nunca entra. Sem localização exata, nenhuma medição vale (ADR-0013).
 * Espelha a view `measurement_effective` (docs/arquitetura.md §3.3).
 * Invalidação por coordenada (> 25 m) fica no banco (F1): o JSON fictício não tem histórico de coordenadas.
 */
function resolveMeasurement(
  property: Property,
  target: Target,
  mode?: MeasurementMode,
): { kind: "measured"; measurement: Measurement } | { kind: "not_applicable" } | { kind: "none" } {
  if (!hasExactLocation(property)) return { kind: "none" };
  const candidates = property.measurements
    .filter(
      (m) =>
        m.method !== "straight_line" &&
        (mode === undefined || m.mode === mode) &&
        (target.rule ? m.target.rule === target.rule : m.target.place === target.place && !m.target.rule),
    )
    .sort(
      (a, b) =>
        METHOD_PRIORITY[a.method] - METHOD_PRIORITY[b.method] ||
        Number(b.state === "not_applicable") - Number(a.state === "not_applicable"),
    );
  const winner = candidates[0];
  if (!winner) return { kind: "none" };
  return winner.state === "not_applicable" ? { kind: "not_applicable" } : { kind: "measured", measurement: winner };
}

/** Medição efetiva exibível e usável em filtros; `undefined` se não medida ou se não se aplica. */
export function effectiveMeasurement(property: Property, target: Target, mode?: MeasurementMode): Measurement | undefined {
  const r = resolveMeasurement(property, target, mode);
  return r.kind === "measured" ? r.measurement : undefined;
}

/** Medição que "não se aplica" (ex.: caminhada para acesso só por barco), pela mesma precedência. */
export function isNotApplicable(property: Property, target: Target, mode: MeasurementMode): boolean {
  return resolveMeasurement(property, target, mode).kind === "not_applicable";
}

export function slopeClass(
  maxGradePct: number | undefined,
  thresholds: { flatMaxPct: number; gentleMaxPct: number },
): SlopeClass | undefined {
  if (maxGradePct === undefined) return undefined;
  if (maxGradePct <= thresholds.flatMaxPct) return "flat";
  if (maxGradePct <= thresholds.gentleMaxPct) return "gentle";
  return "steep";
}

/**
 * Velocidade da caminhada: 4,5 km/h, a mesma das páginas "Como medimos" e da ficha. A duração a pé
 * é a distância da rota dividida por ela; a duração que o roteador devolve não é usada.
 */
export const WALK_SPEED_MPS = 1.25;

/** Duração a pé, em segundos, de uma rota de `distanceM` metros. */
export function walkDurationS(distanceM: number): number {
  return Math.round(distanceM / WALK_SPEED_MPS);
}

/** A hospedagem ou o lugar se moveu mais que isso: a medição deixa de valer (ADR-0013, `measurement_effective`). */
export const MEASUREMENT_MOVE_TOLERANCE_M = 25;

/** Rota mais curta que a linha reta menos isso é erro de encaixe na rua e é descartada (ADR-0013). */
export const ABSURD_ROUTE_MARGIN_M = 30;

export const SLOPE_LABEL: Record<SlopeClass, string> = {
  flat: "plano",
  gentle: "ladeira leve",
  steep: "ladeira forte",
};

/** Minutos exibidos: arredonda para cima, mínimo 1 (0 s, hospedagem no próprio ponto, vira "1 min"). */
export function minutes(durationS: number): number {
  return Math.max(1, Math.ceil(durationS / 60));
}

/** "X min a pé · Y m · ladeira". Duração 0 é medição válida; só a ausência de duração não vira texto. */
export function formatWalk(m: Measurement | undefined): string | undefined {
  if (m?.durationS === undefined) return undefined;
  const parts = [`${minutes(m.durationS)} min a pé`];
  if (m.distanceM) parts.push(`${m.distanceM.toLocaleString("pt-BR")} m`);
  if (m.slopeClass) parts.push(SLOPE_LABEL[m.slopeClass]);
  return parts.join(" · ");
}

/** "X min de carro", ou `undefined` sem duração. Duração 0 é válida. */
export function formatDrive(m: Measurement | undefined): string | undefined {
  if (m?.durationS === undefined) return undefined;
  return `${minutes(m.durationS)} min de carro`;
}
