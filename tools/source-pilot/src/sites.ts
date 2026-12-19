import { Meter, politePause, readOutput, siteDomain, writeOutput, USER_AGENT } from "./common";
import type { SourceOutput, SourceRecord } from "./types";

/**
 * Site oficial (ADR-0016): no piloto, só mede o que dá para aproveitar sem IA —
 * se o site responde, se tem JSON-LD de hospedagem, quantas imagens e se aponta para Booking/Airbnb.
 * A extração por IA (quartos, comodidades) entra depois, como sugestão (ADR-0015).
 */

interface SiteProbe {
  domain: string;
  url: string;
  fromSources: string[];
  names: string[];
  ok: boolean;
  status?: number;
  finalUrl?: string;
  error?: string;
  jsonLdTypes: string[];
  hasLodgingJsonLd: boolean;
  imageCount: number;
  bookingLinks: string[];
  airbnbLinks: string[];
  hasWhatsapp: boolean;
  bytes: number;
}

const LODGING_TYPES = /^(Hotel|LodgingBusiness|BedAndBreakfast|Hostel|Motel|Resort|VacationRental|Campground)$/;

function jsonLdTypes(html: string): string[] {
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

type Probe = Omit<SiteProbe, "domain" | "fromSources" | "names">;

/** Tenta https e, se a conexão falhar (certificado vencido, sem TLS), http. */
async function probe(url: string, meter: Meter): Promise<Probe> {
  const bare = url.replace(/^https?:\/\//i, "");
  const first = await probeOnce(`https://${bare}`, meter, false);
  if (first.ok || first.status) return first;
  return probeOnce(`http://${bare}`, meter, true);
}

async function probeOnce(target: string, meter: Meter, lastTry: boolean): Promise<Probe> {
  try {
    const res = await fetch(target, {
      headers: { "User-Agent": USER_AGENT, "Accept-Language": "pt-BR" },
      redirect: "follow",
      signal: AbortSignal.timeout(20000),
    });
    const html = await res.text();
    if (!res.ok) meter.fail(`${res.status} ${target}`);
    else meter.ok(html.length);
    const types = jsonLdTypes(html);
    return {
      url: target,
      ok: res.ok,
      status: res.status,
      finalUrl: res.url,
      jsonLdTypes: types,
      hasLodgingJsonLd: types.some((t) => LODGING_TYPES.test(t)),
      imageCount: new Set([...html.matchAll(/<img[^>]+src="([^"]+)"/gi)].map((m) => m[1])).size,
      bookingLinks: [...new Set([...html.matchAll(/booking\.com\/hotel\/br\/([a-z0-9-]+)/gi)].map((m) => m[1]!.toLowerCase()))],
      airbnbLinks: [...new Set([...html.matchAll(/airbnb\.[a-z.]+\/rooms\/(\d+)/gi)].map((m) => m[1]!))],
      hasWhatsapp: /wa\.me|api\.whatsapp|whatsapp\.com\/send/i.test(html),
      bytes: html.length,
    };
  } catch (e) {
    if (lastTry) meter.fail(`${(e as Error).message} ${target}`);
    return {
      url: target, ok: false, error: (e as Error).message, jsonLdTypes: [], hasLodgingJsonLd: false,
      imageCount: 0, bookingLinks: [], airbnbLinks: [], hasWhatsapp: false, bytes: 0,
    };
  }
}

export async function collectSites(destination: string): Promise<SourceOutput> {
  const meter = new Meter("site");
  const inputs = (["cadastur", "overture"] as const).flatMap(
    (s) => readOutput<SourceOutput>(destination, `${s}.json`)?.records.filter((r) => r.inMunicipality !== false) ?? [],
  );
  if (inputs.length === 0) throw new Error("Run the cadastur and overture steps first");

  const byDomain = new Map<string, { url: string; sources: Set<string>; names: Set<string> }>();
  for (const r of inputs) {
    const d = siteDomain(r.website);
    if (!d || !r.website) continue;
    const entry = byDomain.get(d) ?? { url: r.website, sources: new Set(), names: new Set() };
    entry.sources.add(r.source);
    entry.names.add(r.name);
    byDomain.set(d, entry);
  }

  const probes: SiteProbe[] = [];
  for (const [domain, e] of byDomain) {
    const p = await probe(e.url, meter);
    probes.push({ domain, fromSources: [...e.sources], names: [...e.names], ...p });
    await politePause(500);
  }

  const records: SourceRecord[] = probes.map((p) => ({
    source: "site",
    id: p.domain,
    name: p.names[0] ?? p.domain,
    url: p.finalUrl ?? p.url,
    website: p.domain,
    extra: { ...p },
  }));

  const output: SourceOutput = {
    source: "site",
    collectedAt: new Date().toISOString(),
    meter: meter.summary(),
    records,
    notes: [`${byDomain.size} distinct domains from Cadastur and Overture (platform domains excluded).`],
  };
  writeOutput(destination, "site.json", output);
  return output;
}
