import type { HouseRules, ListingRules, Property } from "@qe/domain";
import { SOURCE_NAME } from "./listing-facts";

/**
 * Regras da casa na ficha (ADR-0039): o texto é do guia, montado dos campos lidos do anúncio, nunca o
 * do anúncio. Campo que o anúncio não informa não aparece: ausente nunca vira "não" (regra 2).
 */

export interface HouseRuleRow {
  key: string;
  label: string;
  text: string;
}

/** "14:00" → "14h"; "08:00" → "8h"; "23:30" → "23h30". */
export function clockText(t: string): string {
  const [h, m] = t.split(":");
  return `${Number(h)}h${m && m !== "00" ? m : ""}`;
}

/** "das 14h às 18h", "a partir das 14h", "até 12h". */
function windowText(w: { from?: string; until?: string }): string | undefined {
  if (w.from && w.until) return `Das ${clockText(w.from)} às ${clockText(w.until)}`;
  if (w.from) return `A partir das ${clockText(w.from)}`;
  if (w.until) return `Até ${clockText(w.until)}`;
  return undefined;
}

const AVAILABILITY: Record<NonNullable<HouseRules["cribs"]>, string> = { available: "Há", on_request: "Mediante pedido", unavailable: "Não há" };

function childrenText(c: NonNullable<HouseRules["children"]>): string {
  const welcome = c.welcome === "all" ? "Aceita crianças de qualquer idade" : c.welcome === "older_than" ? `Aceita crianças maiores de ${c.olderThan} ${c.olderThan === 1 ? "ano" : "anos"}` : "Não aceita crianças";
  return c.welcome !== "none" && c.chargedAsAdultsFrom !== undefined ? `${welcome}; a partir de ${c.chargedAsAdultsFrom} anos, pagam como adultos` : welcome;
}

function petsText(p: NonNullable<HouseRules["pets"]>): string {
  if (p.policy === "not_allowed") return "Não aceita";
  const base = p.policy === "on_request" ? "Aceita, mediante pedido" : "Aceita";
  return p.fee === "free" ? `${base}, sem custo` : p.fee === "may_apply" ? `${base}; pode haver cobrança` : base;
}

/** Linhas da seção, na ordem da ficha: horários, crianças e camas, pets, festas, fumar, silêncio. */
export function houseRuleRows(r: HouseRules): HouseRuleRow[] {
  const rows: HouseRuleRow[] = [];
  const add = (key: string, label: string, text: string | undefined) => text && rows.push({ key, label, text });
  if (r.checkIn) add("checkin", "Entrada", windowText(r.checkIn));
  if (r.checkOut) add("checkout", "Saída", windowText(r.checkOut));
  if (r.checkInMinAge !== undefined) add("age", "Idade para fazer o check-in", r.checkInMinAge === 0 ? "Sem idade mínima" : `A partir de ${r.checkInMinAge} anos`);
  if (r.children) add("children", "Crianças", childrenText(r.children));
  if (r.cribs && r.cribs === r.extraBeds) add("beds", "Berço e cama extra", AVAILABILITY[r.cribs]);
  else {
    if (r.cribs) add("cribs", "Berço", AVAILABILITY[r.cribs]);
    if (r.extraBeds) add("extra", "Cama extra", AVAILABILITY[r.extraBeds]);
  }
  if (r.pets) add("pets", "Pets", petsText(r.pets));
  if (r.parties) add("parties", "Festas e eventos", r.parties === "allowed" ? "Permitidos" : "Não são permitidos");
  if (r.smoking) add("smoking", "Fumar", r.smoking === "allowed" ? "Permitido" : "Não é permitido");
  if (r.quietHours) add("quiet", "Horário de silêncio", windowText(r.quietHours));
  return rows;
}

export interface HouseRulesView {
  /** "Booking". */
  source: string;
  observedAt: string;
  rows: HouseRuleRow[];
}

/** As regras do anúncio publicado (o Booking primeiro); sem regra nenhuma, nada. */
export function houseRulesOf(property: Pick<Property, "listingRules">): HouseRulesView | undefined {
  const order: Record<ListingRules["channel"], number> = { booking: 0, airbnb: 1 };
  const list = [...(property.listingRules ?? [])].sort((a, b) => order[a.channel] - order[b.channel])[0];
  if (!list) return undefined;
  const rows = houseRuleRows(list);
  return rows.length ? { source: SOURCE_NAME[list.channel], observedAt: list.observedAt, rows } : undefined;
}
