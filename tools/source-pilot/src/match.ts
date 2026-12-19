import { digitsOnly, distanceM, nameSimilarity, readOutput, siteDomain, writeOutput } from "./common";
import type { SourceKey, SourceOutput, SourceRecord } from "./types";

/**
 * Casamento entre fontes e avaliação do portão (arquitetura §4.5 e §4.7, ADR-0019 e ADR-0029).
 *
 * Junção automática só com dois sinais independentes:
 *   - nome ≥ 0,85 e distância ≤ 150 m (coordenadas exatas: Booking, Overture);
 *   - mesmo domínio e distância ≤ 150 m;
 *   - Cadastur (sem coordenada): nome ≥ 0,85 e (mesmo domínio ou mesmo telefone);
 *   - site oficial que aponta para o anúncio do Booking + mesmo domínio.
 * Airbnb tem coordenada aproximada: casa só por proposta (nome ≥ 0,85 e ≤ 500 m).
 * Anúncios por quarto do mesmo anfitrião viram uma hospedagem só.
 *
 * Localização (ADR-0019): o pino do anúncio do Booking basta (`listing`). Conflito quando outra fonte
 * com coordenada (Overture) tem o mesmo nome a mais de 150 m: a ficha fica retida e o Google Places
 * desempata. Só no Airbnb → `approx`: publica com a região, sem tempo a pé.
 */

const NAME_AUTO = 0.85;
const NAME_PROPOSAL = 0.6;
const AUTO_DISTANCE_M = 150;
const AIRBNB_PROPOSAL_M = 500;
const MIN_PHOTOS = 3;

type Node = SourceRecord & { key: string };

class UnionFind {
  private parent = new Map<string, string>();
  find(x: string): string {
    const p = this.parent.get(x) ?? x;
    if (p === x) return x;
    const root = this.find(p);
    this.parent.set(x, root);
    return root;
  }
  union(a: string, b: string) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
}

const phoneKey = (p: string | undefined) => digitsOnly(p).slice(-8) || undefined;

export interface Candidate {
  id: string;
  name: string;
  sources: SourceKey[];
  records: { source: SourceKey; id: string; name: string; url?: string }[];
  /** Hospedagem com anúncio ativo no Booking ou no Airbnb (denominador da meta da F2). */
  hasChannel: boolean;
  /** Precisão que a ficha teria: `listing` (pino do Booking), `approx` (só Airbnb), `conflict` (retida), `unknown`. */
  location: "listing" | "approx" | "conflict" | "unknown";
  /** Distância até o registro de mesmo nome mais distante, quando há conflito (m). */
  conflictM?: number;
  /** Participa de um par em proposta (junção pendente). */
  pendingProposal: boolean;
  gate: {
    passes: boolean;
    photos: number;
    parking: string;
    failures: string[];
  };
}

export interface MatchOutput {
  generatedAt: string;
  rules: Record<string, number>;
  links: { a: string; b: string; rule: string; score?: number; distanceM?: number }[];
  proposals: { a: string; b: string; rule: string; score: number; distanceM?: number }[];
  airbnbRoomGroups: number;
  candidates: Candidate[];
}

export function matchSources(destination: string): MatchOutput {
  const load = (s: SourceKey) => readOutput<SourceOutput>(destination, `${s}.json`)?.records ?? [];
  const nodes: Node[] = [];
  const add = (records: SourceRecord[], keep: (r: SourceRecord) => boolean) =>
    records.filter(keep).forEach((r) => nodes.push({ ...r, key: `${r.source}:${r.id}` }));

  add(load("cadastur"), () => true); // o Cadastur já vem filtrado pelo município
  add(load("overture"), (r) => r.inMunicipality === true);
  add(load("booking"), (r) => r.inMunicipality !== false); // sem coordenada: mantém e reporta
  add(load("airbnb"), (r) => r.inMunicipality === true);
  const sites = load("site");

  const uf = new UnionFind();
  const links: MatchOutput["links"] = [];
  const proposals: MatchOutput["proposals"] = [];
  const link = (a: Node, b: Node, rule: string, score?: number, distance?: number) => {
    uf.union(a.key, b.key);
    links.push({ a: a.key, b: b.key, rule, score, distanceM: distance && Math.round(distance) });
  };

  // 1. Anúncios por quarto do mesmo anfitrião = uma hospedagem (ADR-0029).
  const roomsByHost = new Map<string, Node[]>();
  for (const n of nodes.filter((n) => n.source === "airbnb" && n.isRoomListing)) {
    const host = (n.extra?.host as { id?: string } | undefined)?.id;
    if (host) roomsByHost.set(host, [...(roomsByHost.get(host) ?? []), n]);
  }
  let airbnbRoomGroups = 0;
  for (const group of roomsByHost.values()) {
    if (group.length < 2) continue;
    airbnbRoomGroups++;
    for (const n of group.slice(1)) link(group[0]!, n, "airbnb_same_host_rooms");
  }

  // 2. Pares entre fontes.
  const exact = (n: Node) => n.location?.precision === "exact";
  const domainOf = new Map<string, string | undefined>(nodes.map((n) => [n.key, siteDomain(n.website)]));
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i]!;
    for (let j = i + 1; j < nodes.length; j++) {
      const b = nodes[j]!;
      if (a.source === b.source) continue;
      const sim = nameSimilarity(a.name, b.name);
      const dist = a.location && b.location ? distanceM(a.location, b.location) : undefined;
      const sameDomain = !!domainOf.get(a.key) && domainOf.get(a.key) === domainOf.get(b.key);
      const samePhone = !!phoneKey(a.phone) && phoneKey(a.phone) === phoneKey(b.phone);
      const bothExact = exact(a) && exact(b) && dist !== undefined;
      const hasAirbnb = a.source === "airbnb" || b.source === "airbnb";

      if (bothExact && sim >= NAME_AUTO && dist! <= AUTO_DISTANCE_M) link(a, b, "name+distance", sim, dist);
      else if (bothExact && sameDomain && dist! <= AUTO_DISTANCE_M) link(a, b, "domain+distance", sim, dist);
      else if ((a.source === "cadastur" || b.source === "cadastur") && sim >= NAME_AUTO && (sameDomain || samePhone))
        link(a, b, sameDomain ? "cadastur:name+domain" : "cadastur:name+phone", sim);
      else if (hasAirbnb && sim >= NAME_AUTO && dist !== undefined && dist <= AIRBNB_PROPOSAL_M)
        proposals.push({ a: a.key, b: b.key, rule: "airbnb:name+approx_distance", score: +sim.toFixed(2), distanceM: Math.round(dist) });
      else if (sim >= NAME_PROPOSAL && (dist === undefined || dist <= AUTO_DISTANCE_M * 2) && (sim >= NAME_AUTO || sameDomain || samePhone))
        proposals.push({ a: a.key, b: b.key, rule: "name", score: +sim.toFixed(2), distanceM: dist && Math.round(dist) });
    }
  }

  // 3. Site oficial que aponta para o anúncio do Booking: liga o anúncio a quem tem aquele domínio.
  const bookingBySlug = new Map(nodes.filter((n) => n.source === "booking").map((n) => [String(n.extra?.slug), n]));
  for (const s of sites) {
    const slugs = (s.extra?.bookingLinks as string[] | undefined) ?? [];
    const owners = nodes.filter((n) => domainOf.get(n.key) === s.id);
    for (const slug of slugs) {
      const bk = bookingBySlug.get(slug);
      if (bk) owners.forEach((o) => link(o, bk, "site_links_booking+domain"));
    }
  }

  // 4. Agrupa e avalia o portão.
  const overtureNodes = nodes.filter((n) => n.source === "overture" && n.location);
  const inProposal = new Set(proposals.flatMap((p) => [p.a, p.b]));
  const clusters = new Map<string, Node[]>();
  for (const n of nodes) clusters.set(uf.find(n.key), [...(clusters.get(uf.find(n.key)) ?? []), n]);

  const candidates: Candidate[] = [...clusters.values()].map((members) => {
    const by = (s: SourceKey) => members.filter((m) => m.source === s);
    const booking = by("booking");
    const airbnb = by("airbnb");
    const overture = by("overture");
    const hasChannel = booking.length > 0 || airbnb.length > 0;
    const pins = booking.filter((b) => b.location);
    // Mesmo nome noutra fonte com coordenada, longe do pino (dentro ou fora do grupo).
    const conflicts = pins.flatMap((b) =>
      overtureNodes
        .filter((o) => nameSimilarity(b.name, o.name) >= NAME_AUTO)
        .map((o) => distanceM(b.location!, o.location!))
        .filter((d) => d > AUTO_DISTANCE_M),
    );
    const location: Candidate["location"] = pins.length
      ? conflicts.length
        ? "conflict"
        : "listing"
      : airbnb.length
        ? "approx"
        : "unknown";
    const pendingProposal = members.some((m) => inProposal.has(m.key));
    const photos = Math.max(0, ...[...booking, ...airbnb].map((m) => m.photoCount ?? 0));
    const parkingValues = [...booking, ...airbnb].map((m) => m.parking).filter((p) => p && p !== "unknown");
    const parking = (parkingValues[0] as string | undefined) ?? "unknown";
    const failures: string[] = [];
    if (!hasChannel) failures.push("no_channel");
    if (location === "conflict") failures.push("location_conflict");
    if (location === "unknown") failures.push("location_unknown");
    // Proposta segura só o lado sem pino do Booking (ADR-0029).
    if (pendingProposal && location !== "listing") failures.push("pending_proposal");
    if (photos < MIN_PHOTOS) failures.push("few_photos");
    if (parking === "unknown") failures.push("parking_unknown");
    const preferred = [...booking, ...overture, ...by("cadastur"), ...airbnb][0]!;
    return {
      id: preferred.key,
      name: preferred.name,
      sources: [...new Set(members.map((m) => m.source))].sort() as SourceKey[],
      records: members.map((m) => ({ source: m.source, id: m.id, name: m.name, url: m.url })),
      hasChannel,
      location,
      conflictM: conflicts.length ? Math.round(Math.max(...conflicts)) : undefined,
      pendingProposal,
      gate: { passes: failures.length === 0, photos, parking, failures },
    };
  });

  const output: MatchOutput = {
    generatedAt: new Date().toISOString(),
    rules: { NAME_AUTO, NAME_PROPOSAL, AUTO_DISTANCE_M, AIRBNB_PROPOSAL_M, MIN_PHOTOS },
    links,
    proposals,
    airbnbRoomGroups,
    candidates,
  };
  writeOutput(destination, "match.json", output);
  return output;
}
