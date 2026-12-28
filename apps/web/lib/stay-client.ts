import { parseStay, stayQuery, type Stay } from "./stay";

/**
 * Estadia escolhida no navegador: vale para toda a visita (`sessionStorage`) e vai na URL da ficha
 * (`?entrada=&saida=&adultos=`), para que o link compartilhado abra com as mesmas datas. Só roda no
 * cliente: a ficha continua estática.
 */

const KEY = "qe_stay";
const URL_KEYS = { checkin: "entrada", checkout: "saida", adults: "adultos" } as const;
const listeners = new Set<() => void>();

let cache: { raw: string | null; stay: Stay | undefined } | undefined;

function fromStorage(): Stay | undefined {
  let raw: string | null = null;
  try {
    raw = window.sessionStorage.getItem(KEY);
  } catch {
    return undefined;
  }
  if (cache && cache.raw === raw) return cache.stay;
  let stay: Stay | undefined;
  try {
    stay = raw ? parseStay(JSON.parse(raw)) : undefined;
  } catch {
    stay = undefined;
  }
  cache = { raw, stay };
  return stay;
}

/** Estadia guardada e ainda válida (entrada passada vira `undefined`). */
export function readStay(): Stay | undefined {
  if (typeof window === "undefined") return undefined;
  return fromStorage();
}

/** Guarda (ou apaga, com `undefined`) e atualiza a URL da página sem recarregar. */
export function writeStay(stay: Stay | undefined) {
  try {
    if (stay) window.sessionStorage.setItem(KEY, JSON.stringify(stay));
    else window.sessionStorage.removeItem(KEY);
  } catch {
    // Navegação privada sem storage: a escolha vale só até sair da página.
  }
  cache = { raw: stay ? JSON.stringify(stay) : null, stay };
  const url = new URL(window.location.href);
  for (const k of Object.values(URL_KEYS)) url.searchParams.delete(k);
  if (stay) {
    url.searchParams.set(URL_KEYS.checkin, stay.checkin);
    url.searchParams.set(URL_KEYS.checkout, stay.checkout);
    url.searchParams.set(URL_KEYS.adults, String(stay.adults));
  }
  window.history.replaceState(window.history.state, "", url.toString());
  for (const l of listeners) l();
}

/** Link compartilhado com datas: elas passam a valer na visita. */
export function adoptStayFromUrl() {
  const p = new URLSearchParams(window.location.search);
  if (!p.has(URL_KEYS.checkin)) return;
  const stay = parseStay({ checkin: p.get(URL_KEYS.checkin), checkout: p.get(URL_KEYS.checkout), adults: p.get(URL_KEYS.adults) });
  writeStay(stay);
}

export function subscribeStay(listener: () => void) {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** Acrescenta a estadia guardada a um link `/ir/…`. */
export function withStay(u: URL): URL {
  const stay = readStay();
  for (const k of ["ci", "co", "a"]) u.searchParams.delete(k);
  if (stay) for (const [k, v] of Object.entries(stayQuery(stay))) u.searchParams.set(k, v);
  return u;
}
