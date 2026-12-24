import { createHash } from "node:crypto";
import { and, eq, inArray, lt, or, sql } from "drizzle-orm";
import { schema, type AnyDatabase } from "@qe/db";
import { businessName, distanceM, MATCH_LIMITS, nameSimilarity, type DestinationConfig, type LocationPrecision } from "@qe/domain";
import { modelName, ProviderStoppedError, type LlmClient } from "@qe/llm";
import { GoogleStoppedError, type GooglePlaceInfo, type GoogleReader, type GoogleReview, type PlaceReviews } from "./dataforseo";
import { readableReviews, reviewSentiment, summarizeReviews, type ReviewGuide } from "./summary";

/**
 * `reviews.refresh` (ADR-0033): nota, total e comentários do Google Maps das hospedagens de um destino, e o
 * resumo dos comentários escrito por IA.
 *
 * 0. Entram as que têm Booking e, das que só têm Airbnb, as pousadas e hotéis com nome próprio no anúncio.
 * 1. Busca no Maps quem ainda não foi procurada (até `limit`, na ordem do hash do id) e, a cada 90 dias,
 *    quem não estava lá. Mesmo nome e perto (`matchLimits`) entra sozinha; o resto espera a decisão de uma pessoa.
 * 2. A cada 15 dias lê a nota, o total e os 10 comentários mais novos. Só relê tudo (até 100) quando há 5
 *    ou mais comentários novos, a nota andou 0,1 ou o guia da IA mudou.
 * 3. Resume quem teve releitura completa, dentro do teto de gasto da rodada.
 *
 * Os comentários ficam só no bruto (`raw.record`), sem nome de quem escreveu, por 30 dias: se a IA falhar,
 * a próxima rodada usa o que já foi pago. Falha de leitura não apaga nada.
 */

export const REVIEWS_EVERY_DAYS = 15;
const RELOOKUP_DAYS = 90;
const LIGHT_DEPTH = 10;
export const FULL_DEPTH = 100;
const MIN_NEW_REVIEWS = 5;
const MIN_RATING_MOVE = 0.1;
const RAW_TTL_DAYS = 30;
/** Teto da IA por cidade e por rodada, em US$. */
export const MAX_LLM_USD = 1;
const LLM_CONCURRENCY = 4;
const DAY_MS = 86_400_000;
/** Folga de meio dia: a rodada diária não anda para frente a cada ciclo. */
const DUE_MS = (REVIEWS_EVERY_DAYS - 0.5) * DAY_MS;
const EXACT: LocationPrecision[] = ["entrance", "rooftop", "listing"];
const INN_KINDS = ["pousada", "hotel", "hostel"] as const;
/** O Airbnb desloca o ponto no mapa: a distância permitida é maior, e o nome precisa ser quase igual. */
const APPROX_NAME = 0.95;

export interface RefreshReviewsInput {
  config: Pick<DestinationConfig, "slug" | "name" | "municipalities" | "googleReviews">;
  /** Dispensados na prévia. */
  google?: GoogleReader;
  llm?: LlmClient;
  guide: ReviewGuide;
  maxLlmUsd?: number;
  dryRun?: boolean;
  now?: () => Date;
  log?: (line: string) => void;
}

export interface RefreshReviewsReport {
  /** Hospedagens do destino que podem entrar, e quantas já foram procuradas. */
  candidates: number;
  enrolled: number;
  /** Planejado: buscas pelo nome, leituras curtas (10 comentários) e completas. */
  planned: { lookups: number; checks: number; fullReads: number; summaries: number };
  matched: number;
  /** Esperam decisão (`pnpm qe reviews:match`). */
  pending: { slug: string; name: string; title: string; similarity: number; distanceM: number | null }[];
  notFound: number;
  /** Leituras que trouxeram a nota. */
  read: number;
  summaries: { approved: number; rejected: number; insufficient: number };
  failed: number;
  googleUsd: number;
  llmUsd: number;
  /** Motivo da parada antes do fim (saldo, chave, teto de gasto). */
  stopped?: string;
  /** Algo foi gravado: a publicação precisa rodar. */
  changed: boolean;
}

interface Candidate {
  id: string;
  slug: string;
  name: string;
  /** Nome procurado: o do negócio, sem o quarto, nos anúncios do Airbnb. */
  searchName: string;
  /** Ponto exato (Booking) ou deslocado pela plataforma (Airbnb). */
  exact: boolean;
  location: { lat: number; lng: number };
}

const matchLimits = (c: Candidate) => (c.exact ? { name: MATCH_LIMITS.NAME_AUTO, meters: MATCH_LIMITS.AUTO_DISTANCE_M } : { name: APPROX_NAME, meters: MATCH_LIMITS.AIRBNB_PROPOSAL_M });

interface PlaceRef {
  refId: string;
  placeId: string;
  property: Candidate;
  lastReadAt: Date | null;
  score: number | null;
  reviewCount: number | null;
}

type Summary = typeof schema.reviewSummary.$inferSelect;
type Tx = Parameters<Parameters<AnyDatabase["transaction"]>[0]>[0];

const SOURCE = "google_coleta" as const;

async function sourceId(db: AnyDatabase): Promise<string> {
  await db.insert(schema.source).values({ key: SOURCE, name: "Google Maps (coleta)" }).onConflictDoNothing();
  const [s] = await db.select({ id: schema.source.id }).from(schema.source).where(eq(schema.source.key, SOURCE));
  return s!.id;
}

/**
 * Publicadas com o Booking no ar e ponto exato; depois, pousadas e hotéis só do Airbnb com nome próprio.
 * Quarto de uma pousada que já está na lista não entra: seria pagar duas vezes pelo mesmo lugar.
 */
async function loadCandidates(db: AnyDatabase, destinationId: string, city: string): Promise<Candidate[]> {
  const p = schema.property;
  // "property"."id" por extenso: na lista de campos, o Drizzle escreveria só "id", que ali é o do link.
  const hasLink = (channel: "booking" | "airbnb") => sql<boolean>`EXISTS (SELECT 1 FROM booking_link bl WHERE bl.property_id = "property"."id" AND bl.channel = ${channel} AND bl.status = 'ok')`;
  const rows = await db
    .select({ id: p.id, slug: p.slug, name: p.name, kind: p.kind, location: p.location, precision: p.locationPrecision, booking: hasLink("booking") })
    .from(p)
    .where(and(eq(p.destinationId, destinationId), eq(p.status, "published"), eq(p.isDemo, false), or(hasLink("booking"), hasLink("airbnb"))))
    .orderBy(sql`md5(${p.id}::text)`);
  const out: Candidate[] = [];
  for (const r of rows) {
    if (r.booking && r.location && EXACT.includes(r.precision)) out.push({ id: r.id, slug: r.slug, name: r.name, searchName: r.name, exact: true, location: r.location });
  }
  for (const r of rows) {
    if (r.booking || !r.location || !(INN_KINDS as readonly string[]).includes(r.kind)) continue;
    const searchName = businessName(r.name, city);
    if (!searchName || out.some((c) => nameSimilarity(c.searchName, searchName) >= APPROX_NAME)) continue;
    out.push({ id: r.id, slug: r.slug, name: r.name, searchName, exact: EXACT.includes(r.precision), location: r.location });
  }
  return out;
}

/** Liga a hospedagem ao lugar do Google. `false`: o lugar já é de outra hospedagem. */
async function linkPlace(tx: Tx, source: string, propertyId: string, placeId: string, match: { method: "name_distance" | "manual"; score: number | null }, now: Date): Promise<string | false> {
  const r = schema.externalRef;
  await tx.insert(r).values({ sourceId: source, externalId: placeId, propertyId, firstSeenAt: now, matchMethod: match.method, matchScore: match.score === null ? null : String(match.score) }).onConflictDoNothing();
  const [ref] = await tx.select({ id: r.id, propertyId: r.propertyId }).from(r).where(and(eq(r.sourceId, source), eq(r.externalId, placeId)));
  if (ref!.propertyId === propertyId) return ref!.id;
  if (ref!.propertyId) return false;
  await tx.update(r).set({ propertyId, matchMethod: match.method }).where(eq(r.id, ref!.id));
  return ref!.id;
}

async function saveLookup(db: AnyDatabase, source: string, c: Candidate, info: GooglePlaceInfo | null, now: Date): Promise<{ status: "matched" | "pending" | "not_found"; similarity: number; distanceM: number | null }> {
  const g = schema.googlePlace;
  const similarity = info ? Math.round(nameSimilarity(c.searchName, info.title) * 1000) / 1000 : 0;
  const distance = info?.location ? Math.round(distanceM(c.location, info.location)) : null;
  const limits = matchLimits(c);
  return db.transaction(async (tx) => {
    let status: "matched" | "pending" | "not_found" = info ? "pending" : "not_found";
    let externalRefId: string | null = null;
    if (info && similarity >= limits.name && distance !== null && distance <= limits.meters) {
      const ref = await linkPlace(tx, source, c.id, info.placeId, { method: "name_distance", score: similarity }, now);
      if (ref) {
        status = "matched";
        externalRefId = ref;
      }
    }
    const values = {
      status,
      placeId: info?.placeId ?? null,
      title: info?.title ?? null,
      category: info?.category ?? null,
      similarity: info ? similarity : null,
      distanceM: distance,
      externalRefId,
      lookedUpAt: now,
    };
    await tx.insert(g).values({ propertyId: c.id, ...values }).onConflictDoUpdate({ target: g.propertyId, set: values });
    return { status, similarity, distanceM: distance };
  });
}

async function saveRating(db: AnyDatabase | Tx, refId: string, r: PlaceReviews, now: Date) {
  const lr = schema.listingRating;
  if (r.score !== null) {
    const values = { score: String(r.score), scale: 5 as const, reviewCount: r.reviewCount, observedAt: now };
    await db.insert(lr).values({ externalRefId: refId, ...values }).onConflictDoUpdate({ target: lr.externalRefId, set: values });
  }
  await db.update(schema.externalRef).set({ lastSeenAt: now }).where(eq(schema.externalRef.id, refId));
}

interface RawPayload {
  score: number | null;
  reviews: GoogleReview[];
}

async function saveFullRead(db: AnyDatabase, source: string, ref: PlaceRef, r: PlaceReviews, now: Date) {
  const payload: RawPayload = { score: r.score, reviews: r.reviews };
  const contentHash = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  const expiresAt = new Date(now.getTime() + RAW_TTL_DAYS * DAY_MS);
  const rr = schema.rawRecord;
  await db.transaction(async (tx) => {
    await tx
      .insert(rr)
      .values({ sourceId: source, externalId: ref.placeId, fetchedAt: now, contentHash, payload, expiresAt })
      .onConflictDoUpdate({ target: [rr.sourceId, rr.externalId, rr.contentHash], set: { fetchedAt: now, expiresAt } });
    await saveRating(tx, ref.refId, r, now);
  });
}

export async function refreshReviews(db: AnyDatabase, input: RefreshReviewsInput): Promise<RefreshReviewsReport> {
  const { config, guide } = input;
  const log = input.log ?? (() => {});
  const clock = input.now ?? (() => new Date());
  if (!config.googleReviews) throw new Error(`destination "${config.slug}" has no avaliacoes_google in destino.yaml`);
  if (!input.dryRun && (!input.google || !input.llm)) throw new Error("refreshReviews needs a Google reader and an LLM client (or dryRun)");
  const [dest] = await db.select({ id: schema.destination.id }).from(schema.destination).where(eq(schema.destination.slug, config.slug));
  if (!dest) throw new Error(`destination "${config.slug}" is not in the database`);

  const start = clock();
  const candidates = await loadCandidates(db, dest.id, config.name);
  const ids = candidates.map((c) => c.id);
  const places = ids.length ? await db.select().from(schema.googlePlace).where(inArray(schema.googlePlace.propertyId, ids)) : [];
  const known = new Map(places.map((p) => [p.propertyId, p]));
  const room = config.googleReviews.limit === undefined ? Infinity : Math.max(0, config.googleReviews.limit - known.size);
  const fresh = candidates.filter((c) => !known.has(c.id)).slice(0, room === Infinity ? undefined : room);
  const again = candidates.filter((c) => {
    const k = known.get(c.id);
    return k?.status === "not_found" && start.getTime() - k.lookedUpAt.getTime() >= RELOOKUP_DAYS * DAY_MS;
  });
  const lookups = [...fresh, ...again];

  const report: RefreshReviewsReport = {
    candidates: candidates.length,
    enrolled: known.size,
    planned: { lookups: lookups.length, checks: 0, fullReads: 0, summaries: 0 },
    matched: 0,
    pending: [],
    notFound: 0,
    read: 0,
    summaries: { approved: 0, rejected: 0, insufficient: 0 },
    failed: 0,
    googleUsd: 0,
    llmUsd: 0,
    changed: false,
  };

  const byId = new Map(candidates.map((c) => [c.id, c]));
  const loadRefs = async (): Promise<PlaceRef[]> => {
    if (!ids.length) return [];
    const r = schema.externalRef;
    const lr = schema.listingRating;
    const rows = await db
      .select({ refId: r.id, placeId: r.externalId, propertyId: r.propertyId, lastReadAt: r.lastSeenAt, score: lr.score, reviewCount: lr.reviewCount })
      .from(r)
      .innerJoin(schema.source, and(eq(schema.source.id, r.sourceId), eq(schema.source.key, SOURCE)))
      .leftJoin(lr, eq(lr.externalRefId, r.id))
      .where(inArray(r.propertyId, ids))
      .orderBy(r.id);
    return rows.map((x) => ({ refId: x.refId, placeId: x.placeId, property: byId.get(x.propertyId!)!, lastReadAt: x.lastReadAt, score: x.score === null ? null : Number(x.score), reviewCount: x.reviewCount }));
  };
  const loadSummaries = async (refs: PlaceRef[]) => {
    const rows = refs.length ? await db.select().from(schema.reviewSummary).where(inArray(schema.reviewSummary.externalRefId, refs.map((r) => r.refId))) : [];
    return new Map(rows.map((s) => [s.externalRefId, s]));
  };
  /** Bruto mais novo de cada lugar, ainda guardado. */
  const loadRaw = async (refs: PlaceRef[]) => {
    const rr = schema.rawRecord;
    const rows = refs.length
      ? await db
          .select({ placeId: rr.externalId, fetchedAt: rr.fetchedAt, payload: rr.payload })
          .from(rr)
          .innerJoin(schema.source, and(eq(schema.source.id, rr.sourceId), eq(schema.source.key, SOURCE)))
          .where(and(inArray(rr.externalId, refs.map((r) => r.placeId)), sql`${rr.expiresAt} > ${start.toISOString()}::timestamptz`))
          .orderBy(rr.fetchedAt)
      : [];
    return new Map(rows.map((r) => [r.placeId, { fetchedAt: r.fetchedAt, payload: r.payload as RawPayload }]));
  };
  const planReads = (refs: PlaceRef[], summaries: Map<string, Summary>, raw: Map<string, unknown>) => {
    const full: PlaceRef[] = [];
    const light: PlaceRef[] = [];
    for (const r of refs) {
      const s = summaries.get(r.refId);
      const due = !r.lastReadAt || start.getTime() - r.lastReadAt.getTime() >= DUE_MS;
      if (!s) {
        if (due || !raw.has(r.placeId)) full.push(r);
      } else if (due) (s.guideHash === guide.hash ? light : full).push(r);
    }
    return { full, light };
  };

  let refs = await loadRefs();
  let summaries = await loadSummaries(refs);
  let raw = await loadRaw(refs);
  if (input.dryRun) {
    const { full, light } = planReads(refs, summaries, raw);
    report.planned.checks = light.length;
    report.planned.fullReads = full.length;
    report.planned.summaries = refs.filter((r) => !summaries.has(r.refId)).length;
    return report;
  }

  const google = input.google!;
  const source = await sourceId(db);
  await db.delete(schema.rawRecord).where(and(eq(schema.rawRecord.sourceId, source), lt(schema.rawRecord.expiresAt, start)));

  try {
    if (lookups.length) {
      log(`buscando ${lookups.length} hospedagem(ns) no Google Maps`);
      const m = config.municipalities[0];
      const where = m ? `${m.name} ${m.uf}` : config.name;
      const r = await google.places(lookups.map((c) => ({ id: c.id, keyword: `${c.searchName} ${where}`, location: c.location })));
      report.googleUsd += r.costUsd;
      for (const c of lookups) {
        const info = r.found.get(c.id);
        if (info === undefined) {
          report.failed++;
          continue;
        }
        const saved = await saveLookup(db, source, c, info, clock());
        if (!known.has(c.id)) report.enrolled++;
        report.changed = true;
        if (saved.status === "matched") report.matched++;
        else if (saved.status === "not_found") report.notFound++;
        else report.pending.push({ slug: c.slug, name: c.name, title: info!.title, similarity: saved.similarity, distanceM: saved.distanceM });
      }
      refs = await loadRefs();
      summaries = await loadSummaries(refs);
      raw = await loadRaw(refs);
    }

    const { full, light } = planReads(refs, summaries, raw);
    report.planned.checks = light.length;
    if (light.length) {
      log(`conferindo a nota de ${light.length} lugar(es)`);
      const r = await google.reviews(light.map((x) => ({ id: x.refId, placeId: x.placeId, location: x.property.location, depth: LIGHT_DEPTH })));
      report.googleUsd += r.costUsd;
      for (const x of light) {
        const got = r.found.get(x.refId);
        if (!got) {
          report.failed++;
          continue;
        }
        const s = summaries.get(x.refId)!;
        const seen = new Set(s.reviewIds);
        const unseen = got.ids.filter((id) => !seen.has(id)).length;
        const moved = got.score !== null && Math.abs(got.score - Number(s.ratingAt)) >= MIN_RATING_MOVE - 1e-9;
        if (unseen >= MIN_NEW_REVIEWS || moved) {
          full.push({ ...x, reviewCount: got.reviewCount });
          continue;
        }
        await saveRating(db, x.refId, got, clock());
        report.read++;
        report.changed = true;
      }
    }

    report.planned.fullReads = full.length;
    if (full.length) {
      log(`lendo os comentários de ${full.length} lugar(es)`);
      // Lugar com menos comentários que o máximo paga só o que tem.
      const depth = (n: number | null) => (n === null ? FULL_DEPTH : Math.min(FULL_DEPTH, Math.max(10, Math.ceil(n / 10) * 10)));
      const r = await google.reviews(full.map((x) => ({ id: x.refId, placeId: x.placeId, location: x.property.location, depth: depth(x.reviewCount) })));
      report.googleUsd += r.costUsd;
      for (const x of full) {
        const got = r.found.get(x.refId);
        if (!got) {
          report.failed++;
          continue;
        }
        await saveFullRead(db, source, x, got, clock());
        report.read++;
        report.changed = true;
      }
      raw = await loadRaw(refs);
      refs = await loadRefs();
    }
  } catch (e) {
    if (!(e instanceof GoogleStoppedError)) throw e;
    report.stopped = e.message;
  }

  // Resumo de quem tem leitura completa mais nova que o último resumo (ou ainda não tem resumo).
  const todo = refs.filter((r) => {
    const own = raw.get(r.placeId);
    const s = summaries.get(r.refId);
    return own && (!s || own.fetchedAt > s.generatedAt);
  });
  report.planned.summaries = todo.length;
  const maxUsd = input.maxLlmUsd ?? MAX_LLM_USD;
  let llmStopped: string | undefined;
  const next = todo[Symbol.iterator]();
  const work = async () => {
    for (const r of next) {
      if (llmStopped) return;
      if (report.llmUsd >= maxUsd) {
        llmStopped = `teto de US$ ${maxUsd} da IA por rodada`;
        return;
      }
      const { payload } = raw.get(r.placeId)!;
      const now = clock();
      const readable = readableReviews(payload.reviews, now);
      const base = { reviewsRead: readable.length, reviewIds: payload.reviews.map((x) => x.id), ratingAt: String(payload.score ?? 0), guideHash: guide.hash, generatedAt: now };
      try {
        if (!readable.length) {
          await saveSummary(db, r.refId, { ...base, status: "insufficient", text: null, praises: [], concerns: [], sentiment: null, model: null, attempts: 0, problems: null });
          report.summaries.insufficient++;
        } else {
          const s = await summarizeReviews(input.llm!, guide, readable, now);
          report.llmUsd += s.usage.costUsd;
          const o = s.output;
          const themes = (list: { tema: string; ids: number[] }[]) => list.map((t) => ({ theme: t.tema, reviews: new Set(t.ids).size })).sort((a, b) => b.reviews - a.reviews);
          const ok = s.status === "approved";
          await saveSummary(db, r.refId, {
            ...base,
            status: s.status,
            text: o?.resumo ?? null,
            praises: ok ? themes(o!.elogios) : [],
            concerns: ok ? themes(o!.atencao) : [],
            // Os votos por tópico não dependem da redação: valem mesmo com o texto reprovado.
            sentiment: o ? reviewSentiment(o, readable.length) : null,
            model: modelName(guide.pass),
            attempts: s.attempts,
            problems: s.problems.length ? s.problems : null,
          });
          report.summaries[s.status]++;
          if (!ok) log(`! resumo reprovado de ${r.property.name}: ${s.problems.join("; ")}`);
        }
        report.changed = true;
      } catch (e) {
        if (e instanceof ProviderStoppedError) llmStopped = e.message;
        else {
          report.failed++;
          log(`! resumo de ${r.property.name}: ${(e as Error).message}`);
        }
      }
    }
  };
  await Promise.all(Array.from({ length: LLM_CONCURRENCY }, work));
  if (llmStopped) report.stopped = [report.stopped, llmStopped].filter(Boolean).join("; ");
  return report;
}

type SummaryValues = Omit<typeof schema.reviewSummary.$inferInsert, "externalRefId">;
async function saveSummary(db: AnyDatabase, refId: string, values: SummaryValues) {
  await db.insert(schema.reviewSummary).values({ externalRefId: refId, ...values }).onConflictDoUpdate({ target: schema.reviewSummary.externalRefId, set: values });
}

export interface PendingPlace {
  slug: string;
  name: string;
  title: string | null;
  category: string | null;
  similarity: number | null;
  distanceM: number | null;
  placeId: string | null;
}

/** Lugares achados que esperam a decisão de uma pessoa. */
export async function pendingPlaces(db: AnyDatabase, destination: string): Promise<PendingPlace[]> {
  const g = schema.googlePlace;
  return db
    .select({ slug: schema.property.slug, name: schema.property.name, title: g.title, category: g.category, similarity: g.similarity, distanceM: g.distanceM, placeId: g.placeId })
    .from(g)
    .innerJoin(schema.property, eq(schema.property.id, g.propertyId))
    .innerJoin(schema.destination, eq(schema.destination.id, schema.property.destinationId))
    .where(and(eq(schema.destination.slug, destination), eq(g.status, "pending")))
    .orderBy(schema.property.name);
}

/** Decide um lugar pendente: `accept` liga (a leitura vem na próxima rodada); senão fica recusado. */
export async function decidePlace(db: AnyDatabase, destination: string, slug: string, accept: boolean, now = new Date()): Promise<void> {
  const source = await sourceId(db);
  await db.transaction(async (tx) => {
    const g = schema.googlePlace;
    const [row] = await tx
      .select({ propertyId: g.propertyId, placeId: g.placeId, similarity: g.similarity })
      .from(g)
      .innerJoin(schema.property, eq(schema.property.id, g.propertyId))
      .innerJoin(schema.destination, eq(schema.destination.id, schema.property.destinationId))
      .where(and(eq(schema.destination.slug, destination), eq(schema.property.slug, slug), eq(g.status, "pending")));
    if (!row) throw new Error(`no pending Google place for "${slug}" in ${destination}`);
    if (!accept) {
      await tx.update(g).set({ status: "refused" }).where(eq(g.propertyId, row.propertyId));
      return;
    }
    const ref = await linkPlace(tx, source, row.propertyId, row.placeId!, { method: "manual", score: row.similarity }, now);
    if (!ref) throw new Error(`this Google place already belongs to another property; decide the merge first`);
    await tx.update(g).set({ status: "matched", externalRefId: ref }).where(eq(g.propertyId, row.propertyId));
  });
}
