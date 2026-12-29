import { BEACH_STRIP_M, beachFilter, deLugar, nearestBeach, type DestinationConfig, type Place, type Property, type Region } from "@qe/domain";

/**
 * Guia "praia primeiro" (ADR-0047): em destino sem ponto de referência a pé, o que situa a hospedagem é a
 * praia mais próxima dela, que é a região publicada. Funções puras.
 *
 * O texto nunca diz que a hospedagem fica na praia: "Praia mais próxima: Patacho" não promete pé na areia
 * nem acesso direto. Distância é em linha reta, e nunca vira minutos (regra 3).
 */

export interface BeachRegion {
  /** "Patacho": rótulo do filtro, usado em títulos de cartão e tabelas. */
  name: string;
  /** "Praia mais próxima: Patacho" ou "Perto da vila de Porto de Pedras". */
  text: string;
  /** O mesmo a mais de 1.500 m, antes da distância: "Vila mais próxima: Porto de Pedras"; nas praias, igual a `text`. */
  farText: string;
  /** "perto da Praia do Patacho": completa "Pousadas e casas …" e "hospedagens …". */
  phrase: string;
}

export interface BeachGuide {
  /** Por slug da região publicada. */
  regions: Record<string, BeachRegion>;
  /** Praias na ordem da costa, com a região de cada uma: a linha que `nearestBeach` recebe. */
  line: (Pick<Place, "name" | "kind" | "lat" | "lng"> & { region: string; secondPoint?: { lat: number; lng: number } })[];
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
export const upperFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** `line`: a de `beachLine` (`@qe/content`). `undefined` = o destino tem âncora a pé: nada muda nele. */
export function beachGuide(config: DestinationConfig, line: (Place & BeachGuide["line"][number])[]): BeachGuide | undefined {
  const filter = beachFilter(config);
  if (!filter || line.length === 0) return undefined;
  return {
    regions: Object.fromEntries(
      line.map((p) => {
        const option = filter.options?.find((o) => o.value === p.region);
        const name = option?.label ?? p.name;
        const text = option?.text ?? `Praia mais próxima: ${name}`;
        return [p.region, { name, text, farText: option?.farText ?? text, phrase: option?.text ? lowerFirst(option.text) : `perto ${deLugar(p)}` }];
      }),
    ),
    line: line.map(({ name, kind, lat, lng, region, secondPoint }) => ({ name, kind, lat, lng, region, ...(secondPoint ? { secondPoint } : {}) })),
  };
}

/** Regiões de norte a sul: a publicação as guarda por tipo e nome (`comparePublishedRegions`). */
export function coastOrder<T extends { slug: string }>(regions: T[], beach: BeachGuide): T[] {
  const order = new Map(beach.line.map((p, i) => [p.region, i]));
  const at = (r: T) => order.get(r.slug) ?? order.size;
  return [...regions].sort((a, b) => at(a) - at(b));
}

/** "a cerca de 2 km", de 0,5 em 0,5 km; `undefined` até 1.500 m da linha das praias. */
export function beachDistance(p: Pick<Property, "lat" | "lng">, beach: BeachGuide): string | undefined {
  const m = nearestBeach(p, beach.line)?.distanceM;
  if (m === undefined || m <= BEACH_STRIP_M) return undefined;
  return `a cerca de ${(Math.round(m / 500) / 2).toLocaleString("pt-BR")} km`;
}

/** "Praia mais próxima: Patacho", sem a distância; na vila, perto e longe são frases diferentes. */
export function beachLabel(p: Pick<Property, "region" | "lat" | "lng">, beach: BeachGuide | undefined): string | undefined {
  const region = beach?.regions[p.region];
  return region && (beachDistance(p, beach) ? region.farText : region.text);
}

/** Nome da região da hospedagem em trilha e rótulo: "Perto da Praia do Patacho"; longe da vila, "Vila mais próxima: …". */
export function beachCrumb(p: Pick<Property, "region" | "lat" | "lng">, beach: BeachGuide | undefined): string | undefined {
  const region = beach?.regions[p.region];
  return region && (region.farText !== region.text && beachDistance(p, beach) ? region.farText : upperFirst(region.phrase));
}

/** "Praia mais próxima: Patacho", com a distância para quem está a mais de 1.500 m da linha das praias. */
export function beachText(p: Pick<Property, "region" | "lat" | "lng">, beach: BeachGuide | undefined): string | undefined {
  const label = beachLabel(p, beach);
  return beach && label && [label, beachDistance(p, beach)].filter(Boolean).join(", ");
}

/** O mesmo para uma célula de tabela, em que a coluna já diz "Praia mais próxima". */
export function beachCell(p: Pick<Property, "region" | "lat" | "lng">, beach: BeachGuide): string | undefined {
  const region = beach.regions[p.region];
  return region && [region.name, beachDistance(p, beach)].filter(Boolean).join(", ");
}

/** Onde fica, ao lado do tipo da hospedagem: a praia mais próxima ou, em destino com âncora, a região. */
export function whereText(p: Pick<Property, "region" | "lat" | "lng">, ctx: { regions: Region[]; beach?: BeachGuide }): string | undefined {
  return beachText(p, ctx.beach) ?? ctx.regions.find((r) => r.slug === p.region)?.name;
}
