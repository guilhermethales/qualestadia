"use client";

import Link from "next/link";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { analyticsCookieDeletions, isReopened, readConsent, reopenConsent, saveConsent, subscribeConsent, type Consent } from "@/lib/consent";

declare global {
  interface Window {
    dataLayer?: unknown[];
  }
}

let loaded = false;

/** Tag do Google (código fornecido por ele), uma por página. Só é chamada depois do aceite. */
function loadGoogleTag(id: string) {
  if (loaded) return;
  loaded = true;
  const dataLayer = (window.dataLayer = window.dataLayer ?? []);
  // O Google só reconhece o objeto `arguments`, não um array.
  const gtag: (...args: unknown[]) => void = function () {
    // eslint-disable-next-line prefer-rest-params
    dataLayer.push(arguments);
  };
  // O aceite é só para medir visitas: publicidade continua negada.
  gtag("consent", "default", { analytics_storage: "granted", ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied" });
  gtag("js", new Date());
  const script = document.createElement("script");
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtm.js?id=${id}`;
  document.head.prepend(script);
}

/**
 * Aviso de cookies (ADR-0035). Não vai no HTML do servidor: aparece no navegador de quem ainda não
 * escolheu. `tagId` só vem em produção; no staging o aviso aparece, mas nada é carregado.
 */
export function CookieConsent({ tagId }: { tagId?: string }) {
  // `undefined` = servidor e hidratação: ainda não se sabe a escolha.
  const consent = useSyncExternalStore<Consent | null | undefined>(subscribeConsent, readConsent, () => undefined);
  const reopened = useSyncExternalStore(subscribeConsent, isReopened, () => false);
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    if (consent === "granted" && tagId) loadGoogleTag(tagId);
    if (consent !== "denied") return;
    analyticsCookieDeletions(document.cookie, window.location.hostname).forEach((c) => {
      document.cookie = c;
    });
    // A tag já carregada (aqui ou por outra aba) não descarrega: recarregar garante que ela pare. Ela pode
    // regravar os cookies ao sair da página; a limpeza acima roda de novo depois da recarga.
    if (loaded) window.location.reload();
  }, [consent, tagId]);

  useEffect(() => {
    if (reopened) ref.current?.focus();
  }, [reopened]);

  if (consent === undefined || (consent !== null && !reopened)) return null;
  const button = "flex-1 rounded-lg border border-accent bg-paper px-4 py-2 font-medium text-accent";
  return (
    // No celular fica acima da barra de reserva da ficha.
    <section
      ref={ref}
      tabIndex={-1}
      aria-label="Aviso de cookies"
      className="fixed inset-x-3 bottom-20 z-40 rounded-xl border border-line bg-paper p-4 text-sm text-ink shadow-lg md:right-auto md:bottom-4 md:left-4 md:max-w-sm"
    >
      <p>
        Podemos usar cookies do Google Analytics e reconhecer este navegador na próxima visita, para melhorar o guia? Sem o seu
        aceite, nada é enviado ao Google e contamos a visita sem gravar nada no seu aparelho para isso.{" "}
        <Link href="/sobre#cookies" className="underline">
          Saiba mais
        </Link>
      </p>
      <div className="mt-3 flex gap-3">
        <button type="button" className={button} onClick={() => saveConsent("denied")}>
          Recusar
        </button>
        <button type="button" className={button} onClick={() => saveConsent("granted")}>
          Aceitar
        </button>
      </div>
    </section>
  );
}

export function CookiePreferencesButton() {
  return (
    <button type="button" className="underline" onClick={reopenConsent}>
      Preferências de cookies
    </button>
  );
}
