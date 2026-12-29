import { after } from "next/server";
import { PostHog } from "posthog-node";
import { getCatalogReader, getClickRecorder } from "@qe/catalog";
import { isOutboundAllowed, type BookingChannel, type PageType } from "@qe/domain";
import { requireGuide } from "@/lib/site";
import { buildTargetUrl, isBot, pageSlugFromReferer, parseDistinctId, parsePageType, parsePosition, parseSessionId, refererHost, sha256 } from "@/lib/outbound";
import { stayFromQuery, stayNights } from "@/lib/stay";

/**
 * Saída para reserva (ADR-0022): registra o clique no servidor e redireciona (302).
 * O registro vai para o log estruturado, para `outbound_click` (modo banco) e para o PostHog,
 * depois da resposta: falha na gravação só vai para o log, e o visitante segue para a reserva.
 */
export async function GET(req: Request, ctx: RouteContext<"/[site]/ir/[link]">) {
  const { site: siteSlug, link: linkId } = await ctx.params;
  const site = requireGuide(siteSlug);
  // Só links de hospedagens deste guia; a validade (14 dias) é avaliada agora, no momento do clique.
  const found = await getCatalogReader().findLink(site.destination, linkId);
  const noStore = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };
  // Canal desabilitado ou URL fora do domínio do canal (ADR-0028), link vencido ou quebrado se
  // comportam como link inexistente.
  if (!found || !isOutboundAllowed(found.link, found.property.isDemo)) {
    return new Response("Link indisponível.", { status: 404, headers: noStore });
  }

  const url = new URL(req.url);
  const host = req.headers.get("x-forwarded-host") ?? url.host;
  const ua = req.headers.get("user-agent");
  const referer = req.headers.get("referer");
  const clickId = crypto.randomUUID();
  const rawPosition = url.searchParams.get("pos");
  // Datas escolhidas na ficha (`ci`, `co`, `a`); inválidas ou passadas são ignoradas.
  const stay = stayFromQuery(url.searchParams);
  const event: ClickEvent = {
    click_id: clickId,
    ts: new Date().toISOString(),
    site: site.slug,
    destination: found.destination,
    property_id: found.property.id,
    booking_link_id: found.link.id,
    channel: found.link.channel,
    room_type: found.link.roomType ?? null,
    page_type: parsePageType(url.searchParams.get("p")),
    page_slug: pageSlugFromReferer(referer, host),
    // No PostHog fica o valor recebido ("room" inclusive); no banco, só a posição numérica.
    position: rawPosition,
    distinct_id: parseDistinctId(url.searchParams.get("d")),
    referrer_host: refererHost(referer),
    ua_hash: ua ? await sha256(ua) : null,
    is_bot: isBot(ua),
    is_demo: found.property.isDemo,
    has_dates: !!stay,
    nights: stay ? stayNights(stay) : null,
    adults: stay?.adults ?? null,
  };

  const sessionId = parseSessionId(url.searchParams.get("s"));

  after(async () => {
    console.info(JSON.stringify({ type: "outbound_click", ...event }));
    await Promise.all([recordInDb(event, parsePosition(rawPosition)), sendToPostHog(event, sessionId)]);
  });

  return new Response(null, {
    status: 302,
    headers: { ...noStore, Location: buildTargetUrl(found.link, found.property, host, stay) },
  });
}

/** Evento `outbound_click` (§5.5), igual no log e no PostHog. */
interface ClickEvent {
  click_id: string;
  ts: string;
  site: string;
  destination: string;
  property_id: string;
  booking_link_id: string;
  channel: BookingChannel;
  room_type: string | null;
  page_type: PageType;
  page_slug: string | null;
  position: string | null;
  distinct_id: string | null;
  referrer_host: string | null;
  ua_hash: string | null;
  is_bot: boolean;
  is_demo: boolean;
  /** Datas e adultos escolhidos na ficha (só no log e no PostHog; o banco não guarda). */
  has_dates: boolean;
  nights: number | null;
  adults: number | null;
}

/** `outbound_click` no banco (fonte dos relatórios). Sem banco (modo JSON), fica só o log. */
async function recordInDb(e: ClickEvent, position: number | null) {
  try {
    await getClickRecorder()?.record({
      clickId: e.click_id,
      destination: e.destination,
      propertyId: e.property_id,
      bookingLinkId: e.booking_link_id,
      channel: e.channel,
      pageType: e.page_type,
      pageSlug: e.page_slug,
      position,
      distinctId: e.distinct_id,
      uaHash: e.ua_hash,
      isBot: e.is_bot,
      isDemo: e.is_demo,
    });
  } catch (err) {
    console.error(JSON.stringify({ type: "outbound_click_db_error", click_id: e.click_id, error: String(err) }));
  }
}

/** Endereço do PostHog para o servidor: direto, sem o proxy que atende os navegadores (ADR-0042). */
const POSTHOG_HOST = "https://us.i.posthog.com";

async function sendToPostHog(e: ClickEvent, sessionId: string | null) {
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  // Sem o id do visitante, o link foi aberto fora da página, quase sempre por robô: fica só no banco (ADR-0043).
  if (!key || e.is_bot || !e.distinct_id) return;
  const ph = new PostHog(key, { host: POSTHOG_HOST, flushAt: 1, flushInterval: 0 });
  // O click_id é o próprio id do evento: reenvio não duplica e banco × PostHog casam clique a clique.
  // A sessão liga a saída à origem da visita; sem perfil de pessoa, como os eventos do navegador.
  ph.capture({
    uuid: e.click_id,
    distinctId: e.distinct_id,
    event: "outbound_click",
    timestamp: new Date(e.ts),
    properties: { ...e, $process_person_profile: false, ...(sessionId && { $session_id: sessionId }) },
  });
  await ph.shutdown();
}
