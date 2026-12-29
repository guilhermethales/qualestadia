import type { StaysBlock } from "@qe/content";
import {
  applyCriteria,
  ateLugar,
  cityStays,
  deLugar,
  filterStateToCriteria,
  filterStateToQuery,
  mainAnchor,
  type DestinationConfig,
  type Place,
  type Property,
  type Region,
} from "@qe/domain";
import { beachLabel, type BeachGuide } from "./beach";
import { kindLabel } from "./format";
import { confirmedFilters, NEAR_MIN, nearby } from "./listing";
import { walkSeconds } from "./guide-overview";

/**
 * Hospedagens sugeridas nas páginas de conteúdo e no fim da ficha. Funções puras, iguais para todos os
 * destinos. A ordem é sempre a do guia (tempo a pé ou, sem âncora, ficha mais completa): nota, preço, comissão e patrocínio não mudam nada.
 */

export const STAY_CARDS = 4;
const MIN_STAYS = 3;

export interface StayPicks {
  title: string;
  intro: string;
  items: Property[];
  anchor?: Place;
  href: string;
  linkLabel: string;
}

/**
 * Hospedagens para o assunto da página. `spec` vem do frontmatter (`hospedagens`), com os filtros do
 * destino; sem ele, ou com menos de 3 resultados, valem as mais perto da âncora principal.
 * `props` na ordem padrão do destino.
 */
export function stayPicks(published: Property[], config: DestinationConfig, places: Place[], spec?: StaysBlock): StayPicks | undefined {
  const props = cityStays(published, config);
  const anchorSlug = mainAnchor(config);
  const anchor = places.find((p) => p.slug === anchorSlug);
  const result = (all: Property[], rest: Pick<StayPicks, "title" | "intro" | "href">): StayPicks => ({
    ...rest,
    items: all.slice(0, STAY_CARDS),
    ...(anchor ? { anchor } : {}),
    linkLabel: `Ver as ${all.length} hospedagens`,
  });
  if (spec) {
    const state = { tokens: [...spec.filtros].sort(), ...(spec.ate_min ? { walkMax: spec.ate_min } : {}) };
    // Só filtra: `props` já vem na ordem do guia, que vale também aqui.
    const keep = new Set(applyCriteria(props, filterStateToCriteria(config, state), "name"));
    const matched = props.filter((p) => keep.has(p));
    if (matched.length >= MIN_STAYS) return result(matched, { title: spec.titulo, intro: spec.motivo, href: listHref(config, state, matched.length) });
  }
  const title = `Onde ficar em ${config.name}`;
  const near = anchor ? nearby(props, anchor.slug) : [];
  if (anchor && near.length >= MIN_STAYS)
    return result(near, { title, intro: `As mais perto ${deLugar(anchor)}, pelo tempo a pé medido na rua ${ateLugar(anchor)}.`, href: `/perto-de/${anchor.slug}` });
  return props.length >= MIN_STAYS ? result(props, { title, intro: "As primeiras da lista do guia.", href: "/hospedagens" }) : undefined;
}

/** A página própria do recorte (faceta ou "perto de"), se houver; senão, a lista com os mesmos filtros. */
function listHref(config: DestinationConfig, state: { tokens: string[]; walkMax?: number }, total: number): string {
  if (state.tokens.length === 0 && state.walkMax === NEAR_MIN) return `/perto-de/${mainAnchor(config)}`;
  const landing = state.tokens.length === 1 && !state.walkMax ? config.landings.find((l) => l.filter === state.tokens[0]) : undefined;
  return landing && total >= landing.minResults ? `/hospedagens/${landing.slug}` : `/hospedagens${filterStateToQuery(state)}`;
}

export interface SimilarStay {
  slug: string;
  /** O que as duas têm em comum, para o cartão dizer por que ela está ali. */
  shared: string[];
}

const nameKey = (p: Property) => p.name.trim().toLowerCase();

const MIN_SHARED = 2;
const CLOSE_WALK_S = 300;

/**
 * Parecidas com cada hospedagem: mais pontos confirmados em comum (tipo, região, estrutura e tempo a pé
 * até a âncora principal). Empate segue a ordem recebida. Dado ausente não conta como igual nem
 * diferente. Sai o destino inteiro de uma vez: cada ficha lê só a sua linha, sem reler o catálogo.
 */
export function similarIndex(all: Property[], ctx: { config: DestinationConfig; regions: Region[]; beach?: BeachGuide }): Record<string, SimilarStay[]> {
  const anchor = mainAnchor(ctx.config);
  const regions = new Map(ctx.regions.filter((r) => r.kind !== "municipio").map((r) => [r.slug, r.name]));
  const items = all.map((p) => ({
    slug: p.slug,
    name: nameKey(p),
    kind: kindLabel(p),
    region: beachLabel(p, ctx.beach) ?? (p.region ? regions.get(p.region) : undefined),
    filters: confirmedFilters(p, ctx.config),
    walk: anchor ? walkSeconds(p, anchor) : undefined,
    hasPhoto: p.media.length > 0,
  }));
  return Object.fromEntries(
    items.map((me) => {
      // O mesmo anfitrião costuma repetir o anúncio com o mesmo nome: um só basta.
      const names = new Set([me.name]);
      const found = items
        .filter((x) => x.slug !== me.slug && x.hasPhoto)
        .map((x) => ({
          name: x.name,
          slug: x.slug,
          shared: [
            ...(x.kind === me.kind ? [x.kind] : []),
            ...(me.region && x.region === me.region ? [me.region] : []),
            ...x.filters.filter((f) => me.filters.includes(f)),
            ...(me.walk !== undefined && x.walk !== undefined && Math.abs(x.walk - me.walk) <= CLOSE_WALK_S ? ["tempo a pé próximo"] : []),
          ],
        }))
        .filter((x) => x.shared.length >= MIN_SHARED)
        .sort((a, b) => b.shared.length - a.shared.length)
        .filter((x) => !names.has(x.name) && names.add(x.name))
        .slice(0, STAY_CARDS)
        .map(({ slug, shared }) => ({ slug, shared }));
      return [me.slug, found];
    }),
  );
}
