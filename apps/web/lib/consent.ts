/**
 * Consentimento de medição: cookies do Google (ADR-0035) e id guardado do PostHog (ADR-0042). A escolha fica no localStorage de cada domínio;
 * com o armazenamento bloqueado, vale só até a página recarregar.
 */
export type Consent = "granted" | "denied";

const KEY = "qe_consent";
const listeners = new Set<() => void>();
let fallback: Consent | null = null;
let reopened = false;

export function parseConsent(raw: string | null): Consent | null {
  return raw === "granted" || raw === "denied" ? raw : null;
}

export function readConsent(): Consent | null {
  try {
    return parseConsent(window.localStorage.getItem(KEY)) ?? fallback;
  } catch {
    return fallback;
  }
}

export function saveConsent(value: Consent) {
  fallback = value;
  reopened = false;
  try {
    window.localStorage.setItem(KEY, value);
  } catch {
    // Armazenamento bloqueado: fica só em memória.
  }
  listeners.forEach((l) => l());
}

export const isReopened = () => reopened;

export function reopenConsent() {
  reopened = true;
  listeners.forEach((l) => l());
}

export function subscribeConsent(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener); // escolha feita em outra aba
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

/** Valores para `document.cookie` que apagam os cookies do Google Analytics no host e nos domínios acima dele. */
export function analyticsCookieDeletions(cookies: string, hostname: string): string[] {
  const names = cookies
    .split(";")
    .map((c) => c.split("=")[0]!.trim())
    .filter((n) => n === "_ga" || n.startsWith("_ga_"));
  const parts = hostname.split(".");
  const domains = parts.slice(0, -1).map((_, i) => `; domain=.${parts.slice(i).join(".")}`);
  return names.flatMap((n) => ["", ...domains].map((d) => `${n}=; path=/; max-age=0${d}`));
}
