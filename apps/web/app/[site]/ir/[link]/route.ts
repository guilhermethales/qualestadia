import { after } from "next/server";
import { PostHog } from "posthog-node";
import { getCatalogReader } from "@qe/catalog";
import { isOutboundAllowed } from "@qe/domain";
import { requireGuide } from "@/lib/site";
import { buildTargetUrl, isBot, sha256 } from "@/lib/outbound";

/**
 * Saída para reserva (ADR-0022): registra o clique no servidor e redireciona (302).
 * F0: o registro vai para o log estruturado + PostHog. F1: INSERT em outbound_click (Postgres).
 */
export async function GET(req: Request, ctx: RouteContext<"/[site]/ir/[link]">) {
  const { site: siteSlug, link: linkId } = await ctx.params;
  const site = requireGuide(siteSlug);
  // Só links de hospedagens deste guia; a validade (14 dias) é avaliada agora, no momento do clique.
  const found = await getCatalogReader().findLink(site.destination, linkId);
  const noStore = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };
  // Canal desabilitado (ADR-0028), link vencido ou quebrado se comportam como link inexistente.
  if (!found || !isOutboundAllowed(found.link)) {
    return new Response("Link indisponível.", { status: 404, headers: noStore });
  }

  const url = new URL(req.url);
  const host = req.headers.get("x-forwarded-host") ?? url.host;
  const ua = req.headers.get("user-agent");
  const clickId = crypto.randomUUID();
  const event = {
    click_id: clickId,
    ts: new Date().toISOString(),
    site: site.slug,
    destination: found.destination,
    property_id: found.property.slug,
    booking_link_id: found.link.id,
    channel: found.link.channel,
    room_type: found.link.roomType ?? null,
    page_type: url.searchParams.get("p") ?? "unknown",
    position: url.searchParams.get("pos") ?? null,
    distinct_id: url.searchParams.get("d") ?? null,
    referrer_host: req.headers.get("referer") ? new URL(req.headers.get("referer")!).host : null,
    ua_hash: ua ? await sha256(ua) : null,
    is_bot: isBot(ua),
    is_demo: found.property.isDemo,
  };

  after(async () => {
    console.info(JSON.stringify({ type: "outbound_click", ...event }));
    const key = process.env.POSTHOG_API_KEY ?? process.env.NEXT_PUBLIC_POSTHOG_KEY;
    if (!key || event.is_bot) return;
    const ph = new PostHog(key, { host: process.env.NEXT_PUBLIC_POSTHOG_HOST, flushAt: 1, flushInterval: 0 });
    // O click_id é o próprio id do evento: reenvio não duplica e banco × PostHog casam clique a clique.
    ph.capture({ uuid: clickId, distinctId: event.distinct_id ?? clickId, event: "outbound_click", properties: event });
    await ph.shutdown();
  });

  return new Response(null, {
    status: 302,
    headers: { ...noStore, Location: buildTargetUrl(found.link, found.property, host) },
  });
}
