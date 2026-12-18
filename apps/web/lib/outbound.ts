import type { BookingLink, Property } from "@qe/domain";

/** Monta a URL final da saída: UTM em sites oficiais que aceitam, mensagem pronta no WhatsApp. */
export function buildTargetUrl(link: BookingLink, property: Property, siteHost: string): string {
  const url = new URL(link.url);
  if (link.channel === "whatsapp" && link.message) url.searchParams.set("text", link.message);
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
