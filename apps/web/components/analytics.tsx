"use client";

import posthog from "posthog-js";
import { useEffect, useRef, type AnchorHTMLAttributes, type ReactNode } from "react";
import { readConsent, subscribeConsent } from "@/lib/consent";
import { createPageEnricher } from "@/lib/page-context";
import { withStay } from "@/lib/stay-client";

/**
 * PostHog (ADR-0023, ADR-0042). Conta a visita sem gravar nada no navegador (persistence: memory); com o
 * aceite do aviso de cookies, guarda o id no localStorage e reconhece a pessoa entre visitas.
 * Só envia os eventos do §5.5: sem captura automática de cliques, gravação de sessão nem pesquisas.
 * Sem NEXT_PUBLIC_POSTHOG_KEY tudo vira no-op (dev local, CI e staging).
 */

const KEY = process.env.NEXT_PUBLIC_POSTHOG_KEY;
/** Na produção, o proxy do PostHog num subdomínio nosso; o painel continua em `ui_host`. */
const HOST = process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com";
/** Chave no localStorage: `ph_qe`. Fixa, para saber se o navegador já tem um id guardado. */
const STORE = "qe";
let started = false;

function hasStoredId(): boolean {
  try {
    return window.localStorage.getItem(`ph_${STORE}`) !== null;
  } catch {
    return false;
  }
}

/** O SDK deixa o id da janela no sessionStorage ao voltar para a memória: sem aceite, nada pode ficar. */
function clearStored() {
  try {
    for (const store of [window.localStorage, window.sessionStorage])
      for (const key of Object.keys(store)) if (key.startsWith(`ph_${STORE}`)) store.removeItem(key);
  } catch {
    // Armazenamento bloqueado: não há o que apagar.
  }
}

/** Tira o `qe_did` da URL e o devolve: o portal passa o distinct_id para a jornada seguir no guia. */
function takePortalId(): string | undefined {
  const url = new URL(window.location.href);
  const did = url.searchParams.get("qe_did");
  if (did === null) return undefined;
  url.searchParams.delete("qe_did");
  window.history.replaceState(window.history.state, "", url.toString());
  return did.slice(0, 200) || undefined;
}

function start(site: string, destination?: string) {
  const portalId = takePortalId();
  let remembered = readConsent() === "granted";
  if (!remembered) clearStored();
  // Quem já é reconhecido neste guia mantém o id guardado.
  const did = remembered && hasStoredId() ? undefined : portalId;
  const enrich = createPageEnricher(window.location.origin, document.referrer);
  const context = { site, ...(destination && { destination }) };

  posthog.init(KEY!, {
    api_host: HOST,
    ui_host: "https://us.posthog.com",
    defaults: "2026-08-30",
    person_profiles: "identified_only",
    persistence: remembered ? "localStorage" : "memory",
    persistence_name: STORE,
    autocapture: false,
    capture_dead_clicks: false,
    capture_exceptions: false,
    capture_heatmaps: false,
    capture_performance: false,
    disable_session_recording: true,
    disable_surveys: true,
    advanced_disable_flags: true,
    bootstrap: did ? { distinctID: did } : undefined,
    before_send: (e) => e && { ...e, properties: enrich(e.event, window.location.pathname, e.properties) },
  });
  posthog.register(context);

  // Escolha no aviso, nesta aba ou em outra. Aceite: o id da visita passa a ficar guardado. Retirada: some
  // do navegador, e a visita segue com um id novo.
  subscribeConsent(() => {
    const granted = readConsent() === "granted";
    if (granted === remembered) return;
    remembered = granted;
    posthog.set_config({ persistence: granted ? "localStorage" : "memory" });
    if (granted) return;
    posthog.reset();
    clearStored();
    posthog.register(context);
  });
}

export function AnalyticsInit({ site, destination }: { site: string; destination?: string }) {
  useEffect(() => {
    if (!KEY || started) return;
    started = true;
    start(site, destination);
  }, [site, destination]);
  return null;
}

/** Evento do PostHog a partir de uma ação do visitante (no-op sem chave ou antes do init). */
export function capture(event: string, props: Record<string, unknown>) {
  if (!KEY || !started) return;
  posthog.capture(event, props);
}

/**
 * Dispara um evento ao montar e a cada mudança das propriedades: em `/hospedagens?f=…`, trocar de filtro
 * mantém o componente montado (ex.: property_viewed, collection_viewed, filter_applied).
 */
export function Track({ event, props }: { event: string; props: Record<string, unknown> }) {
  const sent = useRef<string | null>(null);
  const key = JSON.stringify([event, props]);
  useEffect(() => {
    if (sent.current === key) return;
    sent.current = key;
    // aguarda o init no mesmo ciclo
    queueMicrotask(() => capture(...(JSON.parse(key) as [string, Record<string, unknown>])));
  }, [key]);
  return null;
}

/**
 * Link de saída (/ir/…): anexa as datas escolhidas na ficha (`stay-client`), o distinct_id e a sessão, para
 * casar o clique do servidor com a visita. Sem o id, a saída não conta (ADR-0043): por isso ele entra já ao
 * apertar o link, o que cobre o clique do meio, o menu “abrir em nova aba” e o toque longo. O `onClick`
 * cobre o teclado.
 */
export function OutboundLink({ href, children, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; children: ReactNode }) {
  const prepare = (a: HTMLAnchorElement) => {
    const u = withStay(new URL(href, window.location.origin));
    if (KEY && started) {
      u.searchParams.set("d", posthog.get_distinct_id());
      u.searchParams.set("s", posthog.get_session_id());
    }
    a.href = u.pathname + u.search;
  };
  return (
    <a
      {...rest}
      href={href}
      rel="nofollow sponsored noopener"
      onClick={(e) => prepare(e.currentTarget)}
      onPointerDown={(e) => prepare(e.currentTarget)}
    >
      {children}
    </a>
  );
}

/** Link do portal para o guia (outro domínio): leva o distinct_id e registra portal_to_guide. */
export function PortalToGuideLink({
  href,
  destination,
  position,
  children,
  className,
}: {
  href: string;
  destination: string;
  position: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <a
      href={href}
      className={className}
      onClick={(e) => {
        capture("portal_to_guide", { destination, cta_position: position });
        if (!KEY || !started) return;
        const u = new URL(href, window.location.href);
        u.searchParams.set("qe_did", posthog.get_distinct_id());
        e.currentTarget.href = u.toString();
      }}
    >
      {children}
    </a>
  );
}
