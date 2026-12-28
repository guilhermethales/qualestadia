"use client";

import posthog from "posthog-js";
import { useEffect, useRef, type AnchorHTMLAttributes, type ReactNode } from "react";
import { withStay } from "@/lib/stay-client";

/**
 * PostHog (ADR-0023). Sem cookies (persistence: memory) até existir consentimento.
 * Sem NEXT_PUBLIC_POSTHOG_KEY tudo vira no-op (dev local e CI).
 */

const KEY = process.env.NEXT_PUBLIC_POSTHOG_KEY;
const HOST = process.env.NEXT_PUBLIC_POSTHOG_HOST ?? "https://us.i.posthog.com";
let started = false;

export type PageContext = {
  site: string;
  destination?: string;
  page_type: string;
  page_slug?: string;
};

export function AnalyticsInit({ site, destination }: { site: string; destination?: string }) {
  useEffect(() => {
    if (!KEY || started) return;
    started = true;
    // Continuidade portal → guia: o portal passa o distinct_id em ?qe_did=
    const url = new URL(window.location.href);
    const did = url.searchParams.get("qe_did") ?? undefined;
    if (did) {
      url.searchParams.delete("qe_did");
      window.history.replaceState(null, "", url.toString());
    }
    posthog.init(KEY, {
      api_host: HOST,
      persistence: "memory",
      capture_pageview: "history_change",
      bootstrap: did ? { distinctID: did } : undefined,
    });
    posthog.register({ site, destination });
  }, [site, destination]);
  return null;
}

/** Evento do PostHog a partir de uma ação do visitante (no-op sem chave ou antes do init). */
export function capture(event: string, props: Record<string, unknown>) {
  if (!KEY || !started) return;
  posthog.capture(event, props);
}

/** Dispara um evento uma vez ao montar (ex.: property_viewed, collection_viewed, filter_applied). */
export function Track({ event, props }: { event: string; props: Record<string, unknown> }) {
  const sent = useRef(false);
  const key = JSON.stringify(props);
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    // aguarda o init no mesmo ciclo
    queueMicrotask(() => capture(event, JSON.parse(key)));
  }, [event, key]);
  return null;
}

/**
 * Link de saída (/ir/…): no clique, anexa as datas escolhidas na ficha (`stay-client`) e o distinct_id,
 * para casar o clique do servidor com a sessão. Também no clique do meio (nova aba).
 */
export function OutboundLink({ href, children, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; children: ReactNode }) {
  const prepare = (a: HTMLAnchorElement) => {
    const u = withStay(new URL(href, window.location.origin));
    if (KEY && started) u.searchParams.set("d", posthog.get_distinct_id());
    a.href = u.pathname + u.search;
  };
  return (
    <a
      {...rest}
      href={href}
      rel="nofollow sponsored noopener"
      onClick={(e) => prepare(e.currentTarget)}
      onAuxClick={(e) => prepare(e.currentTarget)}
    >
      {children}
    </a>
  );
}

/** CTA do portal para o guia (outro domínio): leva o distinct_id e registra portal_to_guide. */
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
