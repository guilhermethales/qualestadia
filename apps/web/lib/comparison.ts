import { ateLugar, deLugar, effectiveMeasurement, minutes, type Place, type Property } from "@qe/domain";
import { kindBars, mapPoints, median, walkSeconds, type MapPoint } from "./guide-overview";
import { hasProfileData, NEAR_MIN, profileScores } from "./listing";

/**
 * Contas das páginas de comparação. Funções puras, iguais para todos os destinos. Lado sem hospedagens
 * no guia (outra cidade) fica como `undefined`: a tabela mostra "Fora do guia", nunca zero.
 */

export interface Side {
  name: string;
  properties?: Property[];
  /** Vila de município vizinho (ADR-0003): sem tempo a pé, que não é falta de medição. */
  neighbor?: boolean;
}

export interface CompareRow {
  label: string;
  values: string[];
}

/** Nome da comparação em títulos e links: o conjunto, se houver, ou "A ou B". */
export const comparisonLabel = (names: string[], subject: string | undefined, link: "e" | "ou" = "ou"): string => subject ?? names.join(` ${link} `);

/** Título de /comparacoes: serve para dúvida de cidade, de região, de hospedagem e de passeio. */
export const comparisonsTitle = (n: number, city: string) => `Em dúvida sobre ${city}? ${n > 0 ? `${n} comparações para decidir a viagem` : "O que vale a pena, na opinião do guia"}`;

const DESCRIPTION_MAX = 160;

/** Resumo de /comparacoes: as dúvidas pelo nome, quantas couberem, alternando as da cidade com outra e as de dentro dela. */
export function comparisonsDescription(labels: string[], city: string): string {
  const duels = labels.filter((l) => l.includes(" ou "));
  const outside = duels.filter((l) => l.includes(city));
  const inside = duels.filter((l) => !l.includes(city));
  const mixed = duels.flatMap((_, i) => [outside[i], inside[i]].filter((l) => l !== undefined));
  const end = "Veja os prós de cada lado e para quem cada um serve.";
  let out = "";
  for (const l of mixed) if (`${out}${l}? ${end}`.length <= DESCRIPTION_MAX) out += `${l}? `;
  return out + end;
}

const OUTSIDE = "Fora do guia";
const NONE_CONFIRMED = "Nenhuma confirmada ainda";
const BEST = 4;

/** Linhas calculadas da tabela lado a lado. `anchors`: pontos até onde se mede a caminhada. */
export function sideBySide(sides: Side[], anchors: Place[]): CompareRow[] {
  const row = (label: string, value: (props: Property[]) => string, neighbor?: string): CompareRow => ({
    label,
    values: sides.map((s) => (!s.properties ? OUTSIDE : s.neighbor && neighbor ? neighbor : value(s.properties))),
  });
  const walks = (props: Property[], a: Place) => props.flatMap((p) => walkSeconds(p, a.slug) ?? []);
  const main = anchors[0];
  const confirmed = (key: string, value?: string) => (props: Property[]) => {
    const n = props.filter((p) => p.attributes[key]?.state === "yes" && (value === undefined || p.attributes[key]?.value === value)).length;
    return n === 0 ? NONE_CONFIRMED : `${n} de ${props.length}`;
  };
  return [
    row("Hospedagens no guia", (ps) => String(ps.length)),
    row("Tipos", (ps) => kindBars(ps).slice(0, 3).map((k) => `${k.label}: ${k.value}`).join(" · ") || "—"),
    ...anchors.map((a) =>
      row(`Caminhada ${ateLugar(a)}`, (ps) => {
        const w = walks(ps, a);
        return w.length === 0 ? "A confirmar: só têm localização aproximada" : `${minutes(median(w)!)} min no meio (de ${minutes(Math.min(...w))} a ${minutes(Math.max(...w))})`;
      }, "Longe para ir a pé: fica em outro município"),
    ),
    ...(main
      ? [
          row(`A até ${NEAR_MIN} min a pé ${deLugar(main)}`, (ps) => {
            const w = walks(ps, main);
            return w.length === 0 ? "A confirmar" : `${w.filter((s) => minutes(s) <= NEAR_MIN).length} de ${w.length} medidas`;
          }, "Não se aplica"),
          row("Caminho plano", (ps) => {
            const slopes = ps.flatMap((p) => effectiveMeasurement(p, { place: main.slug }, "walk")?.slopeClass ?? []);
            return slopes.length === 0 ? "A confirmar" : `${slopes.filter((s) => s === "flat").length} de ${slopes.length} medidas`;
          }, "Não se aplica"),
        ]
      : []),
    row("Vaga na propriedade", confirmed("estacionamento", "na_propriedade")),
    row("Piscina", confirmed("piscina")),
    row("Jardim", confirmed("jardim")),
  ];
}

export interface ProfileDuel {
  profile: string;
  criterion: string;
  scores: [number | undefined, number | undefined];
  evidence: [string, string];
  /** Lado com a nota maior; `tie` = mesma nota; ausente = falta nota de um dos lados. */
  winner?: 0 | 1 | "tie";
}

/** Notas por perfil dos dois lados, com a mesma âncora, para a caminhada valer igual para os dois. */
export function profileDuel(a: Property[], b: Property[], all: Property[], anchor: string | undefined): ProfileDuel[] {
  const right = profileScores(b, all, anchor);
  return profileScores(a, all, anchor).flatMap((l, i): ProfileDuel[] => {
    const r = right[i]!;
    if (l.score === undefined && r.score === undefined) return [];
    // Atributo que um dos lados nunca informa não decide: ausência de dado não é derrota (regra 2).
    const comparable = hasProfileData(a, l.profile) && hasProfileData(b, l.profile);
    const winner = !comparable || l.score === undefined || r.score === undefined ? undefined : l.score === r.score ? "tie" : l.score > r.score ? 0 : 1;
    return [{ profile: l.profile, criterion: l.criterion, scores: [l.score, r.score], evidence: [l.evidence, r.evidence], ...(winner === undefined ? {} : { winner }) }];
  });
}

/** Primeiras hospedagens de cada lado, sem repetir entre os lados as que atendem aos dois. */
export function bestOfEach(sides: Side[]): Property[][] {
  const shared = sharedIds(sides);
  return sides.map((s) => {
    const props = s.properties ?? [];
    const own = props.filter((p) => !shared.has(p.id));
    return (own.length >= BEST ? own : props).slice(0, BEST);
  });
}

export function sharedIds(sides: Side[]): Set<string> {
  const [a, b] = sides.map((s) => new Set((s.properties ?? []).map((p) => p.id)));
  return new Set([...(a ?? [])].filter((id) => b?.has(id)));
}

/** Pontos dos dois lados, cada hospedagem uma vez: 0 ou 1 = o lado; 2 = nos dois. */
export function groupedPoints(sides: Side[], anchor: string | undefined): MapPoint[] {
  const shared = sharedIds(sides);
  return sides.flatMap((s, i) => {
    const own = (s.properties ?? []).filter((p) => i === 0 || !shared.has(p.id));
    const inBoth = new Set(own.filter((p) => shared.has(p.id)).map((p) => p.slug));
    return mapPoints(own, anchor).map((pt) => ({ ...pt, group: inBoth.has(pt.slug) ? 2 : i }));
  });
}
