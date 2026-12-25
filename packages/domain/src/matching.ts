/**
 * Casamento de registros entre fontes (ADR-0029, docs/arquitetura.md §4.5). Regras puras: quem
 * aplica é o importador (`@qe/ingest`) e o piloto de fontes (`tools/source-pilot`).
 *
 * Junção automática só com dois sinais independentes. Coordenada aproximada (Airbnb) nunca conta
 * como distância. Par sem regra automática, mas parecido, vira proposta para a curadoria.
 */

export const MATCH_LIMITS = {
  /** Similaridade de nome para junção automática. */
  NAME_AUTO: 0.85,
  /** Similaridade mínima para proposta. */
  NAME_PROPOSAL: 0.6,
  /** Distância máxima entre coordenadas exatas para junção automática (m). */
  AUTO_DISTANCE_M: 150,
  /** Distância máxima, com coordenada aproximada do Airbnb, para propor a junção (m). */
  AIRBNB_PROPOSAL_M: 500,
  /** Largura máxima de um grupo de anúncios por quarto do mesmo anfitrião (m). */
  ROOM_GROUP_MAX_M: 1000,
} as const;

/** Regra que ligou um registro externo a uma hospedagem ou juntou duas (ADR-0029). */
export type MatchRule =
  | "name_distance"
  | "domain_distance"
  | "cnpj_address"
  | "name_domain"
  | "name_phone"
  | "site_links_listing"
  | "airbnb_same_host_rooms+name"
  | "manual";

export type Point = { lat: number; lng: number };

/** O que um registro externo informa para o casamento. Campo ausente = a fonte não informou. */
export interface MatchSignals {
  /** Identidade única do registro (ex.: id do `external_ref`). */
  key: string;
  /** Chave da fonte (`booking_coleta`, `airbnb_coleta`, `cadastur`, `overture`, `site_oficial`). */
  source: string;
  /** Id na fonte (`external_id`). */
  externalId: string;
  name?: string;
  location?: Point & { precision: "exact" | "approx" };
  website?: string;
  phone?: string;
  cnpj?: string;
  address?: string;
  /** Anúncio de um quarto (Airbnb), não da hospedagem inteira. */
  roomListing?: boolean;
  /** Anfitrião do anúncio (Airbnb). */
  hostId?: string;
  /** Anúncios para os quais o registro aponta, como `fonte:id` (site oficial → Booking/Airbnb). */
  linksTo?: string[];
}

export type PairVerdict =
  | { kind: "auto"; rule: MatchRule; score: number; distanceM?: number }
  | { kind: "proposal"; rule: string; score: number; distanceM?: number };

/* ------------------------------------------------------------------ */
/* Normalização                                                         */
/* ------------------------------------------------------------------ */

/** Palavras que não identificam a hospedagem (dados em português, não código). */
const GENERIC_WORDS = new Set([
  "pousada", "hotel", "hostel", "chale", "chales", "casa", "suite", "suites", "flat", "apartamento", "apto",
  "recanto", "espaco", "de", "da", "do", "das", "dos", "e", "em", "a", "o", "tiradentes", "mg", "ltda", "me",
  "eireli", "epp", "hospedagem", "hospedaria", "inn", "residencia", "estalagem", "pensao", "the", "boutique",
  "charme", "hoteis", "pousadas",
]);

export function stripAccents(s: string): string {
  return s.normalize("NFD").replace(/\p{Diacritic}/gu, "");
}

/** Nome normalizado para casamento: sem acento, sem "pousada", sem stopwords. */
export function normalizeName(name: string): string {
  return stripAccents(name.toLowerCase())
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((t) => t && !GENERIC_WORDS.has(t))
    .join(" ")
    .trim();
}

/** Palavras que descrevem o quarto, não a hospedagem, em títulos de anúncio por quarto (dados em português). */
const ROOM_WORDS = new Set([
  "quarto", "quartos", "room", "studio", "estudio", "loft", "casal", "duplo", "dupla", "triplo", "tripla",
  "quadruplo", "quadrupla", "familia", "familiar", "standard", "superior", "luxo", "premium", "master",
  "economico", "individual", "solteiro", "privativo", "privativa", "banheiro", "exclusivo", "externo", "anexo",
  "ampla", "amplo", "cama", "camas", "pessoa", "pessoas", "valor", "referente", "ate", "com", "para", "no", "na",
  "nos", "nas", "em", "um", "uma", "seu", "sua",
]);

/**
 * Nomes de hospedagem contidos no título de um anúncio por quarto: o título é cortado nos separadores
 * ("Pousada X, Quarto 2", "Suíte 20 - Pousada X", "Pouso Y (Suíte verde)") e cada trecho perde as palavras
 * genéricas, as de quarto e os números. "Quarto 2", "Suíte Standard" e "Tiradentes - MG" não sobram.
 */
export function listingPropertyNames(title: string): string[] {
  return title
    .split(/[,()|]|\.\s|\s[-–—]|[-–—]\s/)
    .map((seg) =>
      normalizeName(seg)
        .split(" ")
        .filter((t) => t.length >= 2 && !ROOM_WORDS.has(t) && !/^q?\d+$/.test(t))
        .join(" "),
    )
    .filter(Boolean);
}

/** Palavras que abrem o nome de um negócio (dados em português). "Casa" só conta seguida de "da", "do" ou "de". */
const BUSINESS_WORD = /^(pousada|pouso|hotel|hostel|hospedaria|hospedagem|estalagem|albergue|casarao|solar|fazenda|villa|vila)$/;
/** Depois de um nome próprio, abrem a descrição: "Villa Carmela vista para a serra". */
const NAME_END = new Set(["em", "com", "para", "vista", "cafe", "perto", "proximo", "proxima", "no", "na"]);
const DESCRIPTION_WORDS = new Set([...NAME_END, "manha", "piscina", "centro", "historico", "ar", "varanda", "serra", "aconchegante", "confortavel", "completa", "completo", "incluso"]);

/**
 * Nome do negócio num título de anúncio, sem o quarto e a descrição ("Pousada X, Quarto 2" → "Pousada X"),
 * para procurar o lugar em outra fonte. `null`: só há nome genérico ("Quarto Deluxe", "Pousada com piscina").
 */
export function businessName(title: string, city: string): string | null {
  const plain = (w: string) => stripAccents(w.toLowerCase()).replace(/[^a-z0-9]/g, "");
  const cityWords = new Set(city.split(/\s+/).map(plain));
  for (const segment of title.split(/[,()|:+·]|\.\s|[-–—]/)) {
    const words = segment.trim().split(/\s+/);
    const start = words.findIndex((w, i) => BUSINESS_WORD.test(plain(w)) || (plain(w) === "casa" && /^d[aeo]s?$/.test(plain(words[i + 1] ?? ""))));
    if (start < 0) continue;
    const name = [words[start]!];
    let own = false;
    for (const w of words.slice(start + 1)) {
      const p = plain(w);
      if (/^\d/.test(p) || (own && NAME_END.has(p))) break;
      name.push(w);
      if (p.length > 1 && !GENERIC_WORDS.has(p) && !ROOM_WORDS.has(p) && !DESCRIPTION_WORDS.has(p) && !cityWords.has(p)) own = true;
    }
    if (own) return name.join(" ");
  }
  return null;
}

/** Similaridade de nomes (0–1): Dice sobre bigramas do nome normalizado. */
export function nameSimilarity(a: string, b: string): number {
  const x = normalizeName(a).replace(/ /g, "");
  const y = normalizeName(b).replace(/ /g, "");
  if (!x || !y) return 0;
  if (x === y) return 1;
  const bigrams = (s: string) => {
    const m = new Map<string, number>();
    for (let i = 0; i < s.length - 1; i++) {
      const g = s.slice(i, i + 2);
      m.set(g, (m.get(g) ?? 0) + 1);
    }
    return m;
  };
  const bx = bigrams(x);
  const by = bigrams(y);
  let shared = 0;
  for (const [g, n] of bx) shared += Math.min(n, by.get(g) ?? 0);
  return (2 * shared) / (x.length - 1 + (y.length - 1));
}

/** Distância em metros (haversine). */
export function distanceM(a: Point, b: Point): number {
  const R = 6371000;
  const rad = (g: number) => (g * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Domínio de uma URL (sem www), para casar por site. Plataformas não identificam a hospedagem. */
export function siteDomain(url: string | undefined | null): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`);
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    if (/(booking|airbnb|facebook|instagram|wa\.me|whatsapp|linktr|google|tripadvisor|bit\.ly|wix|blogspot)\./.test(host))
      return undefined;
    return host;
  } catch {
    return undefined;
  }
}

export function digitsOnly(s: string | undefined | null): string {
  return (s ?? "").replace(/\D/g, "");
}

/** Telefone para comparação: os 8 últimos dígitos (ignora DDI, DDD e o nono dígito). */
export const phoneKey = (p: string | undefined | null) => digitsOnly(p).slice(-8) || undefined;

/** Endereço normalizado (sem acento, pontuação, CEP nem palavras de logradouro), para CNPJ + endereço. */
export function normalizeAddress(address: string | undefined | null): string | undefined {
  if (!address) return undefined;
  const out = stripAccents(address.toLowerCase())
    .replace(/\d{5}-?\d{3}/g, " ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((t) => t && !["rua", "r", "avenida", "av", "travessa", "largo", "praca", "n", "no", "numero", "s", "sn", "de", "da", "do", "das", "dos", "mg", "brasil"].includes(t))
    .join(" ");
  return out || undefined;
}

/** Ponto dentro de polígono (ray casting); anéis em [lng, lat]. */
export function pointInPolygon(p: Point, rings: number[][][]): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i] as [number, number];
      const [xj, yj] = ring[j] as [number, number];
      if (yi > p.lat !== yj > p.lat && p.lng < ((xj - xi) * (p.lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

/* ------------------------------------------------------------------ */
/* Regras                                                               */
/* ------------------------------------------------------------------ */

const round = (n: number) => +n.toFixed(3);

/**
 * Veredito para um par de registros de fontes diferentes. Pares da mesma fonte não se juntam aqui
 * (dois anúncios do Booking são duas hospedagens; quartos do Airbnb seguem `airbnbRoomGroups`).
 */
export function matchPair(a: MatchSignals, b: MatchSignals): PairVerdict | null {
  if (a.source === b.source) return null;
  const L = MATCH_LIMITS;
  const sim = a.name && b.name ? nameSimilarity(a.name, b.name) : 0;
  const dist = a.location && b.location ? distanceM(a.location, b.location) : undefined;
  const bothExact = a.location?.precision === "exact" && b.location?.precision === "exact";
  const near = bothExact && dist! <= L.AUTO_DISTANCE_M;
  /** Coordenadas exatas longe uma da outra desmentem os outros sinais (rede, homônimas). */
  const farApart = bothExact && dist! > L.AUTO_DISTANCE_M;
  const domA = siteDomain(a.website);
  const sameDomain = !!domA && domA === siteDomain(b.website);
  const samePhone = !!phoneKey(a.phone) && phoneKey(a.phone) === phoneKey(b.phone);
  const addrA = normalizeAddress(a.address);
  const sameCnpjAddress = !!a.cnpj && a.cnpj === b.cnpj && !!addrA && addrA === normalizeAddress(b.address);
  const links = (x: MatchSignals, y: MatchSignals) => x.linksTo?.includes(`${y.source}:${y.externalId}`) ?? false;
  const distanceM_ = dist === undefined ? undefined : Math.round(dist);

  if (near && sim >= L.NAME_AUTO) return { kind: "auto", rule: "name_distance", score: round(sim), distanceM: distanceM_ };
  if (near && sameDomain) return { kind: "auto", rule: "domain_distance", score: round(sim), distanceM: distanceM_ };
  if (sameCnpjAddress) return { kind: "auto", rule: "cnpj_address", score: 1 };
  // Site oficial que aponta para o anúncio: o site é da hospedagem e cita o anúncio dela.
  if ((links(a, b) && a.source === "site_oficial") || (links(b, a) && b.source === "site_oficial"))
    return { kind: "auto", rule: "site_links_listing", score: 1 };
  if (!farApart && sim >= L.NAME_AUTO && sameDomain) return { kind: "auto", rule: "name_domain", score: round(sim), distanceM: distanceM_ };
  if (!farApart && sim >= L.NAME_AUTO && samePhone) return { kind: "auto", rule: "name_phone", score: round(sim), distanceM: distanceM_ };

  const hasApprox = a.location?.precision === "approx" || b.location?.precision === "approx";
  if (hasApprox && sim >= L.NAME_AUTO && dist !== undefined && dist <= L.AIRBNB_PROPOSAL_M)
    return { kind: "proposal", rule: "name_approx_distance", score: round(sim), distanceM: distanceM_ };
  if (
    sim >= L.NAME_PROPOSAL &&
    (dist === undefined || dist <= L.AUTO_DISTANCE_M * 2) &&
    (sim >= L.NAME_AUTO || sameDomain || samePhone)
  )
    return { kind: "proposal", rule: "name", score: round(sim), distanceM: distanceM_ };
  return null;
}

export interface RoomGroupResult {
  /** Pares que juntam (grupo com até ROOM_GROUP_MAX_M entre os anúncios mais distantes). */
  merges: { a: string; b: string; score: number; distanceM: number }[];
  /** Pares de grupos mais largos que o limite: não juntam, viram proposta. */
  proposals: { a: string; b: string; score: number; distanceM: number }[];
}

/**
 * Anúncios por quarto do mesmo anfitrião viram uma hospedagem quando os títulos trazem o mesmo nome
 * de hospedagem (≥ NAME_AUTO) e o grupo inteiro cabe em ROOM_GROUP_MAX_M, medido entre os dois
 * anúncios mais distantes (ADR-0029). O anfitrião sozinho não junta.
 */
export function airbnbRoomGroups(listings: MatchSignals[]): RoomGroupResult {
  const out: RoomGroupResult = { merges: [], proposals: [] };
  const byHost = new Map<string, MatchSignals[]>();
  for (const l of listings)
    if (l.roomListing && l.hostId && l.location && l.name) byHost.set(l.hostId, [...(byHost.get(l.hostId) ?? []), l]);
  for (const group of byHost.values()) {
    if (group.length < 2) continue;
    const names = group.map((n) => listingPropertyNames(n.name!));
    const parent = new Map<string, string>();
    const find = (x: string): string => {
      const p = parent.get(x) ?? x;
      if (p === x) return x;
      const r = find(p);
      parent.set(x, r);
      return r;
    };
    const edges: { a: MatchSignals; b: MatchSignals; sim: number; dist: number }[] = [];
    for (let i = 0; i < group.length; i++)
      for (let j = i + 1; j < group.length; j++) {
        const sim = Math.max(0, ...names[i]!.flatMap((x) => names[j]!.map((y) => nameSimilarity(x, y))));
        const a = group[i]!;
        const b = group[j]!;
        const dist = distanceM(a.location!, b.location!);
        if (sim >= MATCH_LIMITS.NAME_AUTO && dist <= MATCH_LIMITS.ROOM_GROUP_MAX_M) {
          edges.push({ a, b, sim, dist });
          const ra = find(a.key);
          const rb = find(b.key);
          if (ra !== rb) parent.set(ra, rb);
        }
      }
    const components = new Map<string, MatchSignals[]>();
    for (const n of group) components.set(find(n.key), [...(components.get(find(n.key)) ?? []), n]);
    for (const members of components.values()) {
      if (members.length < 2) continue;
      const keys = new Set(members.map((m) => m.key));
      const own = edges.filter((e) => keys.has(e.a.key));
      const span = Math.max(...members.flatMap((m, i) => members.slice(i + 1).map((o) => distanceM(m.location!, o.location!))));
      const target = span <= MATCH_LIMITS.ROOM_GROUP_MAX_M ? out.merges : out.proposals;
      for (const e of own) target.push({ a: e.a.key, b: e.b.key, score: round(e.sim), distanceM: Math.round(e.dist) });
    }
  }
  return out;
}
