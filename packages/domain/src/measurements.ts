import type { Measurement, MeasurementMode, Property, SlopeClass } from "./types";

const METHOD_PRIORITY: Record<Measurement["method"], number> = {
  manual: 0,
  route_osm: 1,
  straight_line: 99, // nunca vira "X min"
};

/**
 * Medição efetiva: manual > rota; linha reta nunca é exibida como tempo.
 * Espelha a view `measurement_effective` (docs/arquitetura.md §3.3).
 */
export function effectiveMeasurement(
  property: Property,
  target: { place?: string; rule?: string },
  mode?: MeasurementMode,
): Measurement | undefined {
  return property.measurements
    .filter(
      (m) =>
        m.state === "yes" &&
        m.method !== "straight_line" &&
        (mode === undefined || m.mode === mode) &&
        (target.rule ? m.target.rule === target.rule : m.target.place === target.place && !m.target.rule),
    )
    .sort((a, b) => METHOD_PRIORITY[a.method] - METHOD_PRIORITY[b.method])[0];
}

/** Medição marcada como "não se aplica" (ex.: caminhada para acesso só por barco). */
export function isNotApplicable(
  property: Property,
  target: { place?: string; rule?: string },
  mode: MeasurementMode,
): boolean {
  return property.measurements.some(
    (m) =>
      m.mode === mode &&
      m.state === "not_applicable" &&
      (target.rule ? m.target.rule === target.rule : m.target.place === target.place),
  );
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

export const SLOPE_LABEL: Record<SlopeClass, string> = {
  flat: "plano",
  gentle: "ladeira leve",
  steep: "ladeira forte",
};

/** Minutos exibidos: arredonda para cima, mínimo 1. */
export function minutes(durationS: number): number {
  return Math.max(1, Math.ceil(durationS / 60));
}

export function formatWalk(m: Measurement | undefined): string | undefined {
  if (!m?.durationS) return undefined;
  const parts = [`${minutes(m.durationS)} min a pé`];
  if (m.distanceM) parts.push(`${m.distanceM.toLocaleString("pt-BR")} m`);
  if (m.slopeClass) parts.push(SLOPE_LABEL[m.slopeClass]);
  return parts.join(" · ");
}
