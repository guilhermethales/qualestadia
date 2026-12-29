import { isPartialListing, priceRanges, stayToday, type ListingRating, type PriceBand, type PriceRange, type Property } from "@qe/domain";
import { formatBRL, formatDay, plural } from "./format";

/**
 * Notas dos anúncios (ADR-0017) e preço (ADR-0027) prontos para exibir, na ficha e no cartão das
 * listas. Funções puras; `formatScore` também roda no navegador (cartão das listas).
 */

export const SOURCE_NAME: Record<ListingRating["channel"], string> = { booking: "Booking", airbnb: "Airbnb" };

const CHANNEL_ORDER = { booking: 0, airbnb: 1 } as const;

/** Nota como a plataforma mostra: Booking com uma casa ("9,4"), Airbnb com até duas ("4,86"). */
export function formatScore(r: Pick<ListingRating, "score" | "scale">): string {
  return r.score.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: r.scale === 5 ? 2 : 1 });
}

/** De que parte da hospedagem é o anúncio: "Casa 1" ou "quarto Suíte verde"; sem nada, da hospedagem toda. */
function partOf(property: Property, linkId: string, sampleRoom?: string): string | undefined {
  const link = property.links.find((l) => l.id === linkId);
  if (link?.unit) return link.unit;
  const room = link?.roomType ?? sampleRoom;
  return room && `quarto ${property.rooms.find((r) => r.slug === room)?.name ?? room}`;
}

/** Notas na ordem dos canais (Booking, depois Airbnb), com o quarto ou a casa quando o anúncio é só dela. */
export function ratingsOf(property: Property, { generalOnly = false } = {}) {
  return (property.ratings ?? [])
    .map((r) => ({ rating: r, link: property.links.find((l) => l.id === r.linkId) }))
    .filter((x) => !generalOnly || !x.link || !isPartialListing(x.link))
    .sort(
      (a, b) =>
        CHANNEL_ORDER[a.rating.channel] - CHANNEL_ORDER[b.rating.channel] ||
        (a.link?.unit ?? "").localeCompare(b.link?.unit ?? "", "pt-BR", { numeric: true }) ||
        (a.link?.roomType ?? "").localeCompare(b.link?.roomType ?? ""),
    )
    .map(({ rating }) => {
      const part = partOf(property, rating.linkId);
      return { rating, label: part ? `${SOURCE_NAME[rating.channel]}: ${part}` : SOURCE_NAME[rating.channel] };
    });
}

export interface CardRatings {
  items: { key: string; label: string; score: string; scale: number; reviews: string }[];
  /** Dia da leitura mais recente entre as exibidas (AAAA-MM-DD), para a data no topo da lista. */
  readDay: string;
}

/** Notas do cartão: só os anúncios da hospedagem inteira, lado a lado. */
export function cardRatings(property: Property): CardRatings | undefined {
  const rs = ratingsOf(property, { generalOnly: true });
  if (!rs.length) return undefined;
  return {
    items: rs.map(({ rating, label }) => ({
      key: rating.linkId,
      label,
      score: formatScore(rating),
      scale: rating.scale,
      reviews: plural(rating.reviewCount, "avaliação", "avaliações"),
    })),
    readDay: rs.map((r) => r.rating.observedAt.slice(0, 10)).sort().at(-1)!,
  };
}

export const occupancyLabel = (r: Pick<PriceRange, "adults" | "children">) =>
  `${plural(r.adults, "adulto", "adultos")}${r.children ? ` e ${plural(r.children, "criança", "crianças")}` : ""}`;

export const bandText = (b: PriceBand) => (b.min === b.max ? formatBRL(b.min) : `${formatBRL(b.min)} a ${formatBRL(b.max)}`);

export const TAXES_TEXT: Record<PriceRange["taxesIncluded"], string> = { yes: "Taxas incluídas", no: "Taxas não incluídas", unknown: "Taxas a confirmar" };

/** Dia da coleta em Brasília (dd/mm). */
export const collectedDay = (iso: string) => formatDay(stayToday(new Date(iso)));

/** Nível de preço (1 a 4, quartis do fim de semana) em palavras: posição entre as hospedagens da cidade na mesma fonte. */
export const LEVEL_TEXT: Record<number, string> = {
  1: "Entre as mais baratas",
  2: "Abaixo da média",
  3: "Acima da média",
  4: "Entre as mais caras",
};

/** O nível é contra os anúncios da cidade; hospedagem de região vizinha não fica "em" ela. */
export function levelText(level: number, city: string, neighbor: boolean): string {
  return `${LEVEL_TEXT[level]} ${neighbor ? "na comparação com" : "em"} ${city}`;
}

export function levelOf(property: Property, r: PriceRange) {
  return property.priceLevels?.find((l) => l.linkId === r.linkId && l.adults === r.adults && l.children === r.children)?.level;
}

/**
 * As faixas das casas com anúncio próprio ficam à parte quando a hospedagem tem um anúncio dela toda, mesmo
 * que ele esteja sem faixa: são muitas, e o preço de uma casa não é o da hospedagem.
 */
export function splitUnitRanges(property: Property) {
  const ranges = rangesOf(property);
  const units = property.links.some((l) => l.status === "ok" && !isPartialListing(l)) ? ranges.filter((x) => x.unit) : [];
  return { main: ranges.filter((x) => !units.includes(x)), units };
}

/** Faixas na ordem dos canais (Booking, depois Airbnb); `generalOnly`: sem os anúncios de um quarto ou de uma casa. */
export function rangesOf(property: Property, { generalOnly = false } = {}) {
  const unitOf = (r: PriceRange) => property.links.find((l) => l.id === r.linkId)?.unit;
  return priceRanges(property)
    .map((r) => ({ range: r, unit: unitOf(r), part: partOf(property, r.linkId, r.roomType) }))
    .filter((x) => !generalOnly || !x.part)
    .sort((a, b) => CHANNEL_ORDER[a.range.channel] - CHANNEL_ORDER[b.range.channel] || (a.unit ?? "").localeCompare(b.unit ?? "", "pt-BR", { numeric: true }));
}

export interface CardPrice {
  /** Menor preço por noite de fim de semana ("R$ 480"). */
  from: string;
  source: string;
  /** Ocupação e dia da última coleta (AAAA-MM-DD): vão uma vez só, no topo da lista. */
  occupancy: string;
  collectedDay: string;
}

/**
 * Preço do cartão: o menor preço de fim de semana do primeiro anúncio da hospedagem inteira com faixa
 * de fim de semana, com a fonte. A comparação (nível) fica só na ficha.
 */
export function cardPrice(property: Property): CardPrice | undefined {
  const r = rangesOf(property, { generalOnly: true }).find(({ range }) => range.weekend)?.range;
  if (!r) return undefined;
  return {
    from: formatBRL(r.weekend!.min),
    source: SOURCE_NAME[r.channel],
    occupancy: occupancyLabel(r),
    collectedDay: stayToday(new Date(r.collected.to)),
  };
}

const dayMonth = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}`;

/**
 * Fonte, ocupação e data das notas e dos preços, uma vez só para a lista (cada cartão mostra só a
 * plataforma). Data: a leitura ou coleta mais recente entre as hospedagens da lista.
 */
export function sourcesNote(properties: Property[]): string | undefined {
  const rated = properties.flatMap((p) => cardRatings(p) ?? []);
  const priced = properties.flatMap((p) => cardPrice(p) ?? []);
  if (!rated.length && !priced.length) return undefined;
  const latest = (days: string[]) => dayMonth(days.sort().at(-1)!);
  const parts: string[] = [];
  if (rated.length) parts.push(`Notas do Booking e do Airbnb lidas até ${latest(rated.map((r) => r.readDay))}.`);
  if (priced.length) {
    const occupancies = [...new Set(priced.map((c) => c.occupancy))].join(" ou ");
    parts.push(`Preço: o menor por noite no fim de semana (sexta a domingo), para ${occupancies}, coletado até ${latest(priced.map((c) => c.collectedDay))}.`);
  }
  return parts.join(" ");
}
