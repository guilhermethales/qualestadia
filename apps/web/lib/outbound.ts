import { PAGE_TYPES, type BookingLink, type PageType, type Property } from "@qe/domain";
import { channelStayParams, type Stay } from "./stay";

/**
 * Monta a URL final da saída: as datas e os adultos escolhidos na ficha, no formato de busca do canal, e
 * UTM em sites oficiais que aceitam (quando o canal for habilitado).
 */
export function buildTargetUrl(link: BookingLink, property: Property, siteHost: string, stay?: Stay): string {
  const url = new URL(link.url);
  if (stay) for (const [k, v] of Object.entries(channelStayParams(link.channel, stay))) url.searchParams.set(k, v);
  if (link.utm) {
    url.searchParams.set("utm_source", siteHost);
    url.searchParams.set("utm_medium", "referral");
    url.searchParams.set("utm_campaign", "guia");
    url.searchParams.set("utm_content", property.slug);
  }
  // Afiliado (futuro): Booking recebe aid + label=<click_id> aqui (ADR-0022).
  return url.toString();
}

const BOT = /bot|crawl|spider|slurp|facebookexternalhit|preview|headless/i;
export const isBot = (ua: string | null) => !!ua && BOT.test(ua);

export async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
}

/** `?p=` do `/ir/`: tipo de página conhecido ou `unknown` (o clique vale do mesmo jeito). */
export function parsePageType(p: string | null): PageType {
  return (PAGE_TYPES as readonly string[]).includes(p ?? "") ? (p as PageType) : "unknown";
}

/** `?pos=` do `/ir/`: posição do cartão (1, 2, …). `room` (link por quarto) e lixo viram `null`. */
export function parsePosition(pos: string | null): number | null {
  if (!pos || !/^\d{1,4}$/.test(pos)) return null;
  const n = Number(pos);
  return n >= 1 ? n : null;
}

/**
 * `page_slug` (§5.5): último segmento do caminho da página de origem, só quando o `Referer` é do
 * próprio site (`/hospedagem/pousada-x` → `pousada-x`, `/selecoes/hidro` → `hidro`).
 */
export function pageSlugFromReferer(referer: string | null, siteHost: string): string | null {
  if (!referer) return null;
  let url: URL;
  try {
    url = new URL(referer);
  } catch {
    return null;
  }
  if (url.host !== siteHost) return null;
  const last = url.pathname.split("/").filter(Boolean).at(-1);
  if (!last) return null;
  try {
    return decodeURIComponent(last).slice(0, 200);
  } catch {
    return null;
  }
}

/** `?d=` do `/ir/`: distinct_id do PostHog. Vem da URL: só entra com tamanho razoável. */
export function parseDistinctId(d: string | null): string | null {
  return d && d.length <= 200 ? d : null;
}

/** `?s=` do `/ir/`: sessão do PostHog, que só aceita UUIDv7. */
export function parseSessionId(s: string | null): string | null {
  return s && /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(s) ? s : null;
}

/** Host do `Referer`, sem quebrar com cabeçalho malformado. */
export function refererHost(referer: string | null): string | null {
  if (!referer) return null;
  try {
    return new URL(referer).host;
  } catch {
    return null;
  }
}
