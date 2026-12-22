import { amenityAttributes, type AmenityMap } from "@qe/content";
import type { AdapterKey, ExternalRecord } from "@qe/sources";
import { recordFacts } from "./facts";

/**
 * Levantamento das comodidades de um lote (`pnpm qe amenities:survey`, ADR-0017): cada comodidade
 * distinta com a quantidade de anúncios, o grupo da página e o atributo do mapa; e a cobertura de
 * cada atributo pelas mesmas regras do importador. Serve para revisar `data/fontes/comodidades.yaml`
 * a cada destino novo e para achar título de grupo do Booking que passou como comodidade.
 */

export interface AmenitySurveyRow {
  /** Comodidade como a plataforma escreve, sem o detalhe depois de ":" ("Estacionamento gratuito na propriedade: 8 vagas"). */
  item: string;
  listings: number;
  /** Grupo da página em que a comodidade aparece mais vezes. */
  group?: string;
  /** Atributos que o mapa afirma com ela. */
  attributes: string[];
}

export interface AmenityCoverage {
  attribute: string;
  yes: number;
  no: number;
}

export interface AmenitySurvey {
  source: AdapterKey;
  /** Anúncios com a página lida (só eles têm comodidades). */
  listings: number;
  /** Anúncios da hospedagem inteira: só eles geram "não" (ADR-0017). */
  wholeListings: number;
  offered: AmenitySurveyRow[];
  notOffered: AmenitySurveyRow[];
  coverage: AmenityCoverage[];
}

/** Chave da comodidade: sem o detalhe depois de ":" e sem espaços sobrando. */
export const amenityKey = (text: string) => text.split(":")[0]!.replace(/\s+/g, " ").trim();

function tally(lists: { items: string[]; groupOf?: (item: string) => string | undefined }[], map: AmenityMap): AmenitySurveyRow[] {
  const rows = new Map<string, { listings: number; groups: Map<string, number>; attributes: Set<string> }>();
  for (const { items, groupOf } of lists) {
    const seen = new Set<string>();
    for (const text of items) {
      const key = amenityKey(text);
      if (!key) continue;
      const row = rows.get(key) ?? { listings: 0, groups: new Map(), attributes: new Set() };
      rows.set(key, row);
      for (const a of amenityAttributes(map, [text]).keys()) row.attributes.add(a);
      if (seen.has(key)) continue;
      seen.add(key);
      row.listings++;
      const g = groupOf?.(text);
      if (g) row.groups.set(g, (row.groups.get(g) ?? 0) + 1);
    }
  }
  return [...rows]
    .map(([item, r]) => {
      const group = [...r.groups].sort((a, b) => b[1] - a[1])[0]?.[0];
      return { item, listings: r.listings, ...(group ? { group } : {}), attributes: [...r.attributes].sort() };
    })
    .sort((a, b) => b.listings - a.listings || a.item.localeCompare(b.item, "pt-BR"));
}

export function surveyAmenities(source: AdapterKey, records: ExternalRecord[], map: AmenityMap): AmenitySurvey {
  const read = records.filter((r) => !r.partial && r.fields.amenities?.length);
  const whole = read.filter((r) => !r.fields.listing?.roomListing);
  const groupOf = (r: ExternalRecord) => {
    const byItem = new Map<string, string>();
    for (const g of r.fields.amenityGroups ?? []) if (g.name) for (const i of g.items) byItem.set(i, g.name);
    return (item: string) => byItem.get(item);
  };
  const coverage = new Map<string, AmenityCoverage>();
  for (const r of read)
    for (const f of recordFacts(source, r, map)) {
      if (!f.fieldKey.startsWith("attr:")) continue;
      const attribute = f.fieldKey.slice("attr:".length);
      const c = coverage.get(attribute) ?? { attribute, yes: 0, no: 0 };
      coverage.set(attribute, c);
      if (f.value.state === "yes") c.yes++;
      else if (f.value.state === "no") c.no++;
    }
  return {
    source,
    listings: read.length,
    wholeListings: whole.length,
    offered: tally(read.map((r) => ({ items: r.fields.amenities ?? [], groupOf: groupOf(r) })), map),
    notOffered: tally(read.map((r) => ({ items: r.fields.amenitiesNotOffered ?? [] })), map),
    coverage: [...coverage.values()].sort((a, b) => b.yes + b.no - (a.yes + a.no) || a.attribute.localeCompare(b.attribute)),
  };
}
