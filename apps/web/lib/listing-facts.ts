import { priceRanges, stayToday, type ListingRating, type PriceBand, type PriceRange, type Property } from "@qe/domain";
import { formatBRL, formatDate, formatDay, plural } from "./format";

/**
 * Notas dos anúncios (ADR-0017) e preço (ADR-0027) prontos para exibir, na ficha e no cartão das
 * listas. Funções puras: o cartão das listas é um componente de cliente e recebe só texto.
 */

export const SOURCE_NAME: Record<ListingRating["channel"], string> = { booking: "Booking", airbnb: "Airbnb" };

const CHANNEL_ORDER = { booking: 0, airbnb: 1 } as const;

/** Nota como a plataforma mostra: Booking com uma casa ("9,4"), Airbnb com até duas ("4,86"). */
export function formatScore(r: Pick<ListingRating, "score" | "scale">): string {
  return r.score.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: r.scale === 5 ? 2 : 1 });
}

const roomName = (property: Property, room: string) => property.rooms.find((r) => r.slug === room)?.name ?? room;

/** Notas na ordem dos canais (Booking, depois Airbnb), com o quarto quando o anúncio é de um quarto. */
export function ratingsOf(property: Property, { generalOnly = false } = {}) {
  return (property.ratings ?? [])
    .map((r) => ({ rating: r, room: property.links.find((l) => l.id === r.linkId)?.roomType }))
    .filter((x) => !generalOnly || !x.room)
    .sort((a, b) => CHANNEL_ORDER[a.rating.channel] - CHANNEL_ORDER[b.rating.channel] || (a.room ?? "").localeCompare(b.room ?? ""))
    .map(({ rating, room }) => ({
      rating,
      label: room ? `${SOURCE_NAME[rating.channel]}: quarto ${roomName(property, room)}` : SOURCE_NAME[rating.channel],
    }));
}

export interface CardRatings {
  items: { key: string; label: string; score: string; scale: number; reviews: string }[];
  /** Leitura mais antiga entre as exibidas (dd/mm/aaaa): todas foram lidas nesse dia ou depois. */
  readOn: string;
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
    readOn: formatDate(rs.map((r) => r.rating.observedAt).sort()[0]!),
  };
}

export const occupancyLabel = (r: Pick<PriceRange, "adults" | "children">) =>
  `${plural(r.adults, "adulto", "adultos")}${r.children ? ` e ${plural(r.children, "criança", "crianças")}` : ""}`;

export const bandText = (b: PriceBand) => (b.min === b.max ? formatBRL(b.min) : `${formatBRL(b.min)} a ${formatBRL(b.max)}`);

export const TAXES_TEXT: Record<PriceRange["taxesIncluded"], string> = { yes: "Taxas incluídas", no: "Taxas não incluídas", unknown: "Taxas a confirmar" };

/** Dia da coleta em Brasília (dd/mm). */
export const collectedDay = (iso: string) => formatDay(stayToday(new Date(iso)));

export const levelSigns = (level: number) => "$".repeat(level);

export function levelOf(property: Property, r: PriceRange) {
  return property.priceLevels?.find((l) => l.linkId === r.linkId && l.adults === r.adults && l.children === r.children)?.level;
}

/** Faixas na ordem dos canais (Booking, depois Airbnb); `generalOnly`: sem os anúncios por quarto. */
export function rangesOf(property: Property, { generalOnly = false } = {}) {
  const roomOf = (r: PriceRange) => property.links.find((l) => l.id === r.linkId)?.roomType ?? r.roomType;
  return priceRanges(property)
    .filter((r) => !generalOnly || !roomOf(r))
    .sort((a, b) => CHANNEL_ORDER[a.channel] - CHANNEL_ORDER[b.channel])
    .map((r) => {
      const room = roomOf(r);
      return { range: r, room, roomName: room ? roomName(property, room) : undefined };
    });
}

export interface CardPrice {
  /** 1 a 4, comparado com o destino na mesma fonte. */
  level?: number;
  /** Menor preço por noite de fim de semana ("R$ 480"). */
  from: string;
  source: string;
  occupancy: string;
  /** Última coleta (dd/mm). */
  collectedUntil: string;
}

/**
 * Preço do cartão: o nível e o menor preço de fim de semana do primeiro anúncio da hospedagem
 * inteira com faixa de fim de semana, com a fonte, a ocupação e a data da coleta.
 */
export function cardPrice(property: Property): CardPrice | undefined {
  const r = rangesOf(property, { generalOnly: true }).find(({ range }) => range.weekend)?.range;
  if (!r) return undefined;
  const level = levelOf(property, r);
  return {
    ...(level ? { level } : {}),
    from: formatBRL(r.weekend!.min),
    source: SOURCE_NAME[r.channel],
    occupancy: occupancyLabel(r),
    collectedUntil: collectedDay(r.collected.to),
  };
}
