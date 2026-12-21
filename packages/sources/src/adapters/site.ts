import { siteDomain } from "@qe/domain";
import { contentHash } from "../common";
import type { ExternalRecord, NormalizedFields, SourceAdapter } from "../contract";
import { Meter, USER_AGENT, politePause } from "../http";
import { POLICIES } from "../policies";

/**
 * Site oficial (ADR-0016). Sem IA nesta etapa: confere se o site responde, se tem JSON-LD de
 * hospedagem e para quais anúncios do Booking e do Airbnb ele aponta. O link do site para o
 * anúncio é sinal inequívoco para o casamento (ADR-0017). A extração de quartos e comodidades por
 * IA entra no `enrich.official_site`, só como sugestão (ADR-0015).
 */

export interface SiteProbe {
  url: string;
  ok: boolean;
  status?: number;
  finalUrl?: string;
  error?: string;
  /** O site não existe mais (sem DNS, endereço inválido): não adianta tentar por http. */
  gone?: boolean;
  jsonLdTypes: string[];
  hasLodgingJsonLd: boolean;
  imageCount: number;
  bookingLinks: string[];
  airbnbLinks: string[];
  hasWhatsapp: boolean;
  bytes: number;
}

/** Sites a conferir: um por domínio, com os nomes de quem o cita (Cadastur, Overture). */
export interface SiteInput {
  websites: { url: string; names: string[] }[];
}

const LODGING_TYPES = /^(Hotel|LodgingBusiness|BedAndBreakfast|Hostel|Motel|Resort|VacationRental|Campground)$/;

export function jsonLdTypes(html: string): string[] {
  const types: string[] = [];
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const walk = (o: unknown): void => {
        if (Array.isArray(o)) o.forEach(walk);
        else if (o && typeof o === "object") {
          const t = (o as Record<string, unknown>)["@type"];
          if (typeof t === "string") types.push(t);
          else if (Array.isArray(t)) types.push(...t.map(String));
          Object.values(o).forEach(walk);
        }
      };
      walk(JSON.parse(m[1]!));
    } catch {
      /* JSON-LD inválido: ignora */
    }
  }
  return [...new Set(types)];
}

/** O que a página do site diz: JSON-LD, imagens e links para anúncios. */
export function readSite(html: string) {
  const types = jsonLdTypes(html);
  return {
    jsonLdTypes: types,
    hasLodgingJsonLd: types.some((t) => LODGING_TYPES.test(t)),
    imageCount: new Set([...html.matchAll(/<img[^>]+src="([^"]+)"/gi)].map((m) => m[1])).size,
    bookingLinks: [...new Set([...html.matchAll(/booking\.com\/hotel\/br\/([a-z0-9-]+)/gi)].map((m) => m[1]!.toLowerCase()))],
    airbnbLinks: [...new Set([...html.matchAll(/airbnb\.[a-z.]+\/rooms\/(\d+)/gi)].map((m) => m[1]!))],
    hasWhatsapp: /wa\.me|api\.whatsapp|whatsapp\.com\/send/i.test(html),
    bytes: html.length,
  };
}

/** Tenta https e, se a conexão falhar (certificado vencido, sem TLS), http. */
async function probe(url: string, meter: Meter): Promise<SiteProbe> {
  const bare = url.replace(/^https?:\/\//i, "");
  const first = await probeOnce(`https://${bare}`, meter, false);
  if (first.ok || first.status || first.gone) return first;
  return probeOnce(`http://${bare}`, meter, true);
}

/**
 * Site que não existe mais (domínio sem DNS, 404/410, endereço inválido no cadastro) é resultado
 * sobre o site, não falha da coleta: não conta no portão de taxa de erro. Timeout, bloqueio e erro
 * do servidor contam.
 */
export function siteGone(p: { status?: number; errorCode?: string; error?: string }): boolean {
  if (p.status === 404 || p.status === 410) return true;
  if (p.errorCode === "ENOTFOUND") return true;
  return /cannot be constructed from a URL|Invalid URL/i.test(p.error ?? "");
}

async function probeOnce(target: string, meter: Meter, lastTry: boolean): Promise<SiteProbe> {
  try {
    const res = await fetch(target, {
      headers: { "User-Agent": USER_AGENT, "Accept-Language": "pt-BR" },
      redirect: "follow",
      signal: AbortSignal.timeout(20000),
    });
    const html = await res.text();
    if (res.ok) meter.ok(html.length);
    else if (siteGone({ status: res.status })) meter.targetGone(`${res.status} ${target}`);
    else meter.fail(`${res.status} ${target}`);
    return { url: target, ok: res.ok, status: res.status, finalUrl: res.url, ...readSite(html) };
  } catch (e) {
    const err = e as Error & { cause?: { code?: string } };
    const failure = { errorCode: err.cause?.code, error: err.message };
    // Domínio sem DNS não muda com http: não tenta de novo.
    const gone = siteGone(failure);
    if (lastTry || gone) {
      const reason = `${err.cause?.code ?? err.message} ${target}`;
      if (gone) meter.targetGone(reason);
      else meter.fail(reason);
    }
    return {
      url: target, ok: false, error: err.cause?.code ?? err.message, gone, jsonLdTypes: [], hasLodgingJsonLd: false,
      imageCount: 0, bookingLinks: [], airbnbLinks: [], hasWhatsapp: false, bytes: 0,
    };
  }
}

export function siteRecord(domain: string, names: string[], p: SiteProbe, fetchedAt: string): ExternalRecord {
  // Sem nome: os nomes vêm de quem cita o site (Cadastur, Overture) e casariam de novo com eles.
  const fields: NormalizedFields = {
    website: domain,
    linksTo: [...p.bookingLinks.map((s) => `booking_coleta:${s}`), ...p.airbnbLinks.map((id) => `airbnb_coleta:${id}`)],
  };
  return { externalId: domain, url: p.finalUrl ?? p.url, fetchedAt, contentHash: contentHash(fields), fields, partial: !p.ok, raw: { names, ...p } };
}

export const site: SourceAdapter<SiteInput> = {
  key: "site_oficial",
  policy: POLICIES.site_oficial,
  mode: "discovery",
  async collect(destination, _ctx, input) {
    const meter = new Meter("site");
    const byDomain = new Map<string, { url: string; names: Set<string> }>();
    for (const w of input.websites) {
      const d = siteDomain(w.url);
      if (!d) continue;
      const entry = byDomain.get(d) ?? { url: w.url, names: new Set<string>() };
      w.names.forEach((n) => entry.names.add(n));
      byDomain.set(d, entry);
    }
    const collectedAt = new Date().toISOString();
    const records: ExternalRecord[] = [];
    for (const [domain, e] of byDomain) {
      records.push(siteRecord(domain, [...e.names], await probe(e.url, meter), new Date().toISOString()));
      await politePause(500);
    }
    return {
      source: "site_oficial",
      destination,
      revision: collectedAt,
      mode: "discovery",
      collectedAt,
      complete: true,
      meter: meter.summary(),
      records,
      notes: [`${byDomain.size} distinct domains (platform domains excluded).`],
    };
  },
};
