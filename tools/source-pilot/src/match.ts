import { LINK_MAX_AGE_DAYS, MATCH_LIMITS, airbnbRoomGroups, distanceM, isVerificationCurrent, matchPair, nameSimilarity, type MatchSignals } from "@qe/domain";
import { readOutput, writeOutput } from "./common";
import type { SourceKey, SourceOutput, SourceRecord } from "./types";

/**
 * Casamento entre fontes e avaliação do portão (arquitetura §4.5 e §4.7, ADR-0019 e ADR-0029).
 *
 * As regras de junção são as do importador (`matchPair` e `airbnbRoomGroups` em `@qe/domain`): junção
 * automática só com dois sinais independentes; Airbnb (coordenada aproximada) casa com as outras
 * fontes só por proposta; quartos do mesmo anfitrião juntam só com o mesmo nome no título e o grupo
 * inteiro a até 1 km.
 *
 * Canal (denominador da meta da F2 e critério do portão): anúncio do Booking ou do Airbnb cuja página foi
 * lida com sucesso dentro da janela de validade dos links (LINK_MAX_AGE_DAYS). Só descoberto na busca ou
 * em rodada anterior não conta. Pino, fotos e estacionamento vêm só desses anúncios verificados.
 *
 * Localização (ADR-0019): o pino do anúncio do Booking basta (`listing`). Conflito quando outra fonte
 * com coordenada (Overture) tem o mesmo nome a mais de 150 m: a ficha fica retida e o Google Places
 * desempata. Só no Airbnb → `approx`: publica com a região, sem tempo a pé.
 */

const { NAME_AUTO, NAME_PROPOSAL, AUTO_DISTANCE_M, AIRBNB_PROPOSAL_M, ROOM_GROUP_MAX_M } = MATCH_LIMITS;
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

const ADAPTER_KEY: Record<SourceKey, string> = {
  booking: "booking_coleta",
  airbnb: "airbnb_coleta",
  cadastur: "cadastur",
  overture: "overture",
  site: "site_oficial",
};

/** Sinais do registro para as regras de `@qe/domain` (aceita também a saída de versões antigas do piloto). */
function signals(n: Node): MatchSignals {
  const extra = (n.extra ?? {}) as { slug?: string; host?: { id?: string }; bookingLinks?: string[]; airbnbLinks?: string[] };
  return {
    key: n.key,
    source: ADAPTER_KEY[n.source],
    externalId: n.source === "booking" ? (extra.slug ?? n.id) : n.id,
    name: n.name,
    location: n.location && { lat: n.location.lat, lng: n.location.lng, precision: n.location.precision === "exact" ? "exact" : "approx" },
    website: n.website,
    phone: n.phone,
    cnpj: n.cnpj,
    address: n.address,
    roomListing: n.isRoomListing,
    hostId: n.hostId ?? extra.host?.id,
    linksTo:
      n.linksTo ??
      (n.source === "site"
        ? [...(extra.bookingLinks ?? []).map((s) => `booking_coleta:${s}`), ...(extra.airbnbLinks ?? []).map((s) => `airbnb_coleta:${s}`)]
        : undefined),
  };
}

export interface Candidate {
  id: string;
  name: string;
  sources: SourceKey[];
  records: { source: SourceKey; id: string; name: string; url?: string }[];
  /** Anúncio no Booking ou no Airbnb descoberto (busca, página temática ou rodada anterior). */
  hasListing: boolean;
  /** Anúncio no Booking ou no Airbnb com página lida dentro da validade (denominador da meta da F2). */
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
  /** Data de referência para a validade das verificações. */
  asOf: string;
  rules: Record<string, number>;
  links: { a: string; b: string; rule: string; score?: number; distanceM?: number }[];
  proposals: { a: string; b: string; rule: string; score: number; distanceM?: number }[];
  /** Grupos de anúncios por quarto juntados (mesmo anfitrião + mesmo nome). */
  airbnbRoomGroups: number;
  /** Anúncios por quarto de anfitriões com vários quartos que ficaram separados (sem nome em comum ou longe demais). */
  airbnbRoomsApart: number;
  /** Grupos com nome em comum mas mais largos que ROOM_GROUP_MAX_M: não juntados, viram proposta. */
  airbnbRoomGroupsTooWide: number;
  candidates: Candidate[];
}

export function matchSources(destination: string, asOf = new Date()): MatchOutput {
  const load = (s: SourceKey) => readOutput<SourceOutput>(destination, `${s}.json`)?.records ?? [];
  const nodes: Node[] = [];
  const add = (records: SourceRecord[], keep: (r: SourceRecord) => boolean) =>
    records.filter(keep).forEach((r) => nodes.push({ ...r, key: `${r.source}:${r.id}` }));

  add(load("cadastur"), () => true); // o Cadastur já vem filtrado pelo município
  add(load("overture"), (r) => r.inMunicipality === true);
  add(load("booking"), (r) => r.inMunicipality !== false); // sem coordenada: mantém e reporta
  add(load("airbnb"), (r) => r.inMunicipality === true);
  add(load("site"), () => true);

  const uf = new UnionFind();
  const links: MatchOutput["links"] = [];
  const proposals: MatchOutput["proposals"] = [];
  const sig = new Map(nodes.map((n) => [n.key, signals(n)]));

  // 1. Quartos do mesmo anfitrião, com o mesmo nome de hospedagem e o grupo a até 1 km (ADR-0029).
  const rooms = airbnbRoomGroups(nodes.filter((n) => n.source === "airbnb").map((n) => sig.get(n.key)!));
  for (const e of rooms.merges) {
    uf.union(e.a, e.b);
    links.push({ a: e.a, b: e.b, rule: "airbnb_same_host_rooms+name", score: e.score, distanceM: e.distanceM });
  }
  for (const e of rooms.proposals) proposals.push({ a: e.a, b: e.b, rule: "airbnb_same_host_rooms+name:group_over_max", score: e.score, distanceM: e.distanceM });
  const roomsByHost = new Map<string, string[]>();
  for (const n of nodes) {
    const host = sig.get(n.key)!.hostId;
    if (n.source === "airbnb" && n.isRoomListing && host) roomsByHost.set(host, [...(roomsByHost.get(host) ?? []), n.key]);
  }
  const multiRoomKeys = [...roomsByHost.values()].filter((g) => g.length >= 2).flat();
  const roomClusters = new Map<string, number>();
  for (const k of multiRoomKeys) roomClusters.set(uf.find(k), (roomClusters.get(uf.find(k)) ?? 0) + 1);
  const airbnbRoomGroups_ = [...roomClusters.values()].filter((size) => size >= 2).length;
  const airbnbRoomsApart = [...roomClusters.values()].filter((size) => size === 1).length;
  const airbnbRoomGroupsTooWide = new Set(rooms.proposals.map((e) => uf.find(e.a))).size;

  // 2. Pares entre fontes (regras de `@qe/domain`).
  for (let i = 0; i < nodes.length; i++)
    for (let j = i + 1; j < nodes.length; j++) {
      const v = matchPair(sig.get(nodes[i]!.key)!, sig.get(nodes[j]!.key)!);
      if (!v) continue;
      const a = nodes[i]!.key;
      const b = nodes[j]!.key;
      if (v.kind === "auto") {
        uf.union(a, b);
        links.push({ a, b, rule: v.rule, score: v.score, distanceM: v.distanceM });
      } else proposals.push({ a, b, rule: v.rule, score: v.score, distanceM: v.distanceM });
    }

  // 4. Agrupa e avalia o portão.
  const overtureNodes = nodes.filter((n) => n.source === "overture" && n.location);
  const inProposal = new Set(proposals.flatMap((p) => [p.a, p.b]));
  const clusters = new Map<string, Node[]>();
  for (const n of nodes) clusters.set(uf.find(n.key), [...(clusters.get(uf.find(n.key)) ?? []), n]);

  const candidates: Candidate[] = [...clusters.values()].map((members) => {
    const by = (s: SourceKey) => members.filter((m) => m.source === s);
    const verified = (m: Node) => isVerificationCurrent(m.verifiedAt, asOf);
    const hasListing = by("booking").length > 0 || by("airbnb").length > 0;
    // Daqui em diante, só anúncios verificados: descoberto sem página lida não sustenta canal, pino nem fatos.
    const booking = by("booking").filter(verified);
    const airbnb = by("airbnb").filter(verified);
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
    const preferred = [...booking, ...by("booking"), ...overture, ...by("cadastur"), ...airbnb, ...members][0]!;
    return {
      id: preferred.key,
      name: preferred.name,
      sources: [...new Set(members.map((m) => m.source))].sort() as SourceKey[],
      records: members.map((m) => ({ source: m.source, id: m.id, name: m.name, url: m.url })),
      hasListing,
      hasChannel,
      location,
      conflictM: conflicts.length ? Math.round(Math.max(...conflicts)) : undefined,
      pendingProposal,
      gate: { passes: failures.length === 0, photos, parking, failures },
    };
  });

  const output: MatchOutput = {
    generatedAt: new Date().toISOString(),
    asOf: asOf.toISOString().slice(0, 10),
    rules: { NAME_AUTO, NAME_PROPOSAL, AUTO_DISTANCE_M, AIRBNB_PROPOSAL_M, ROOM_GROUP_MAX_M, MIN_PHOTOS, LINK_MAX_AGE_DAYS },
    links,
    proposals,
    airbnbRoomGroups: airbnbRoomGroups_,
    airbnbRoomsApart,
    airbnbRoomGroupsTooWide,
    candidates,
  };
  writeOutput(destination, "match.json", output);
  return output;
}
