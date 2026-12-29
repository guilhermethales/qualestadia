import { and, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import { inWaves, lockDestination, resolveProperty, schema, type AnyDatabase } from "@qe/db";
import type { SourceKey } from "@qe/db/schema";

/**
 * Limpeza das fontes desligadas (ADR-0045): Cadastur, Overture e site oficial. Numa transação, com o
 * destino bloqueado:
 *
 * 1. Solta os registros (`external_ref.property_id` null): saem do casamento e do robô de curadoria.
 * 2. Encerra as observações vigentes (`claim.valid_to`) e resolve de novo quem tem outra fonte.
 * 3. Tira de aberto as propostas de junção com um lado nessas fontes. Decisão tomada não muda.
 * 4. Oculta (`hidden`) os rascunhos que só existiam por causa delas. A linha fica e segura o endereço:
 *    a publicação não troca o de quem hoje tem sufixo (`pousada-x-2`).
 * 5. Oculta também o rascunho sem coordenada exata que só essas propostas seguravam: sem elas, iria ao
 *    ar sem ninguém conferir se é duplicata. Volta com `releaseHeld`, uma a uma.
 *
 * Nada é apagado: os ids de tudo o que mudou ficam em `job_event` (`sources.retire`), e
 * `undoRetirement` devolve. Rodar de novo não acha nada a fazer. A prévia (`planRetirement`) só lê.
 */
export const RETIRED_SOURCES = ["cadastur", "overture", "site_oficial"] as const satisfies SourceKey[];

const JOB = "sources.retire";
const JOB_UNDO = "sources.retire.undo";
const JOB_RELEASE = "sources.retire.release";

type Tx = Parameters<Parameters<AnyDatabase["transaction"]>[0]>[0];
type Db = AnyDatabase | Tx;

export interface HeldProperty {
  id: string;
  slug: string;
  name: string;
  /** Anúncios do rascunho. */
  urls: string[];
  /** Registro das fontes desligadas que segurava, com o endereço da hospedagem a que pertence. */
  pairs: { source: string; name: string | null; slug: string; status: string }[];
}

export interface RetirePlan {
  destination: string;
  refs: { id: string; source: string; propertyId: string; roomTypeId: string | null }[];
  claims: { id: string; source: string; propertyId: string }[];
  /** Propostas de junção abertas com um lado nas fontes desligadas. */
  proposals: string[];
  /** Rascunhos que só existem por causa dessas fontes. */
  drafts: { id: string; slug: string; name: string }[];
  /** Rascunhos com anúncio que só essas propostas seguravam: ficam ocultos até a revisão. */
  held: HeldProperty[];
  /** Rascunhos só com registros dessas fontes, mas com algum outro dado: não são ocultados. */
  kept: { slug: string; reason: string }[];
}

/** O que fica em `job_event.data`: o bastante para desfazer. */
interface RetireRecord extends Record<string, unknown> {
  destination: string;
  /** Instante gravado em `claim.valid_to` e `proposal.decided_at`. */
  at: string;
  refs: [id: string, propertyId: string, roomTypeId: string | null][];
  claims: string[];
  proposals: string[];
  drafts: string[];
  held: string[];
}

export class RetireError extends Error {}

const isEmpty = (p: RetirePlan) => !p.refs.length && !p.claims.length && !p.proposals.length && !p.drafts.length && !p.held.length;

/** O que a limpeza faria agora. Só SELECT: o `qe_readonly` basta. */
export async function planRetirement(db: Db, destination: string): Promise<RetirePlan> {
  const [p, er, c, pr, src] = [schema.property, schema.externalRef, schema.claim, schema.proposal, schema.source];
  const retired: readonly string[] = RETIRED_SOURCES;
  const [dest] = await db.select({ id: schema.destination.id }).from(schema.destination).where(eq(schema.destination.slug, destination));
  if (!dest) throw new RetireError(`destino ${destination} não existe no banco`);

  const allRefs = await db
    .select({ id: er.id, source: src.key, propertyId: p.id, roomTypeId: er.roomTypeId, url: er.url })
    .from(er)
    .innerJoin(src, eq(src.id, er.sourceId))
    .innerJoin(p, eq(p.id, er.propertyId))
    .where(eq(p.destinationId, dest.id))
    .orderBy(er.id);
  const refs = allRefs.filter((r) => retired.includes(r.source));
  const refById = new Map(allRefs.map((r) => [r.id, r]));

  const claims = await db
    .select({ id: c.id, source: src.key, propertyId: p.id })
    .from(c)
    .innerJoin(src, eq(src.id, c.sourceId))
    .innerJoin(p, and(eq(c.subjectType, "property"), eq(p.id, c.subjectId)))
    .where(and(eq(p.destinationId, dest.id), inArray(src.key, [...RETIRED_SOURCES]), isNull(c.validTo)))
    .orderBy(c.id);

  const props = new Map(
    (await db.select({ id: p.id, slug: p.slug, name: p.name, status: p.status, isDemo: p.isDemo, publishedAt: p.publishedAt, precision: p.locationPrecision }).from(p).where(eq(p.destinationId, dest.id))).map((x) => [
      x.id,
      x,
    ]),
  );

  // Rascunhos cujos registros são todos das fontes desligadas.
  const sourcesOf = new Map<string, string[]>();
  for (const r of allRefs) sourcesOf.set(r.propertyId, [...(sourcesOf.get(r.propertyId) ?? []), r.source]);
  const only = [...sourcesOf].filter(([id, s]) => props.get(id)!.status === "draft" && !props.get(id)!.isDemo && s.every((k) => retired.includes(k))).map(([id]) => id);
  const other = new Map<string, string>();
  if (only.length) {
    const facts = await db
      .selectDistinct({ id: c.subjectId, source: src.key })
      .from(c)
      .innerJoin(src, eq(src.id, c.sourceId))
      .where(and(eq(c.subjectType, "property"), inArray(c.subjectId, only), isNull(c.validTo), notInArray(src.key, [...RETIRED_SOURCES])));
    for (const f of facts) other.set(f.id, `tem fato de ${f.source}`);
    const links = await db.selectDistinct({ id: schema.bookingLink.propertyId }).from(schema.bookingLink).where(inArray(schema.bookingLink.propertyId, only));
    for (const l of links) other.set(l.id, "tem link de reserva");
    for (const id of only) if (props.get(id)!.publishedAt) other.set(id, "já esteve no ar");
  }
  const brief = (id: string) => ({ id, slug: props.get(id)!.slug, name: props.get(id)!.name });
  const bySlug = (a: { slug: string }, b: { slug: string }) => a.slug.localeCompare(b.slug);
  const drafts = only.filter((id) => !other.has(id)).map(brief).sort(bySlug);

  // Propostas abertas: as das fontes desligadas saem; quem só elas seguravam fica oculto.
  type Side = { externalRefId?: string; source?: string; name?: string | null; propertyId?: string };
  const open = (await db.select({ id: pr.id, payload: pr.payload }).from(pr).where(and(eq(pr.destinationId, dest.id), eq(pr.kind, "merge"), eq(pr.status, "open"))).orderBy(pr.id)).map((x) => {
    const { a = {}, b = {} } = x.payload as { a?: Side; b?: Side };
    // A hospedagem de agora: uma junção depois da proposta pode ter mudado o registro de dono.
    const sides = [a, b].map((s) => ({ ...s, propertyId: refById.get(s.externalRefId ?? "")?.propertyId ?? s.propertyId ?? "" }));
    return { id: x.id, sides, retired: sides.some((s) => retired.includes(s.source ?? "")) };
  });
  const stillHeld = new Set(open.filter((x) => !x.retired).flatMap((x) => x.sides.map((s) => s.propertyId)));
  const draftIds = new Set(drafts.map((d) => d.id));
  const pairs = new Map<string, HeldProperty["pairs"]>();
  for (const x of open.filter((y) => y.retired))
    x.sides.forEach((s, i) => {
      const prop = props.get(s.propertyId);
      const exact = prop?.precision === "entrance" || prop?.precision === "rooftop" || prop?.precision === "listing";
      if (!prop || prop.status !== "draft" || prop.isDemo || exact || draftIds.has(prop.id) || stillHeld.has(prop.id)) return;
      const o = x.sides[1 - i]!;
      const owner = props.get(o.propertyId);
      pairs.set(prop.id, [...(pairs.get(prop.id) ?? []), { source: o.source ?? "?", name: o.name ?? null, slug: owner?.slug ?? "?", status: owner?.status ?? "?" }]);
    });
  const held = [...pairs]
    // Rascunho sem nenhum anúncio não vai ao ar: não há o que segurar.
    .filter(([id]) => (sourcesOf.get(id) ?? []).some((s) => !retired.includes(s)))
    .map(([id, ps]) => ({ ...brief(id), urls: allRefs.filter((r) => r.propertyId === id && r.url && !retired.includes(r.source)).map((r) => r.url!), pairs: ps }))
    .sort(bySlug);

  return {
    destination,
    refs: refs.map(({ id, source, propertyId, roomTypeId }) => ({ id, source, propertyId, roomTypeId })),
    claims,
    proposals: open.filter((x) => x.retired).map((x) => x.id),
    drafts,
    held,
    kept: only
      .filter((id) => other.has(id))
      .map((id) => ({ slug: props.get(id)!.slug, reason: other.get(id)! }))
      .sort(bySlug),
  };
}

/** Faz a limpeza e registra em `job_event`. `eventId` null = não havia nada a fazer. */
export async function retireSources(db: AnyDatabase, input: { destination: string; now?: Date }): Promise<{ plan: RetirePlan; eventId: number | null }> {
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    await lockDestination(tx, input.destination);
    const plan = await planRetirement(tx, input.destination);
    if (isEmpty(plan)) return { plan, eventId: null };
    const { property: p, externalRef: er, claim: c, proposal: pr } = schema;
    const drafts = plan.drafts.map((d) => d.id);
    const held = plan.held.map((h) => h.id);

    if (plan.refs.length) await tx.update(er).set({ propertyId: null, roomTypeId: null }).where(inArray(er.id, plan.refs.map((r) => r.id)));
    if (plan.claims.length) await tx.update(c).set({ validTo: now }).where(inArray(c.id, plan.claims.map((x) => x.id)));
    if (plan.proposals.length) await tx.update(pr).set({ status: "superseded", decidedAt: now }).where(inArray(pr.id, plan.proposals));
    if (drafts.length || held.length) await tx.update(p).set({ status: "hidden", updatedAt: now }).where(inArray(p.id, [...drafts, ...held]));
    // Quem perdeu observação é resolvido de novo com as fontes que restam (some o CNPJ; o resto fica).
    await inWaves([...new Set(plan.claims.map((x) => x.propertyId))], (id) => resolveProperty(tx, id, { now }));

    const data: RetireRecord = {
      destination: input.destination,
      at: now.toISOString(),
      refs: plan.refs.map((r) => [r.id, r.propertyId, r.roomTypeId]),
      claims: plan.claims.map((x) => x.id),
      proposals: plan.proposals,
      drafts,
      held,
    };
    const [event] = await tx
      .insert(schema.jobEvent)
      .values({
        job: JOB,
        level: "info",
        message: `fontes desligadas em ${input.destination}: ${plan.refs.length} registros, ${plan.claims.length} observações, ${plan.proposals.length} propostas, ${drafts.length} rascunhos ocultos, ${held.length} em revisão`,
        data,
        createdAt: now,
      })
      .returning({ id: schema.jobEvent.id });
    return { plan, eventId: event!.id };
  });
}

/** Limpezas do destino que não foram desfeitas. */
async function activeRecords(db: Db, destination: string): Promise<{ id: number; record: RetireRecord }[]> {
  const e = schema.jobEvent;
  const rows = await db
    .select({ id: e.id, job: e.job, data: e.data })
    .from(e)
    .where(and(inArray(e.job, [JOB, JOB_UNDO]), sql`${e.data}->>'destination' = ${destination}`))
    .orderBy(e.id);
  const undone = new Set(rows.filter((r) => r.job === JOB_UNDO).map((r) => (r.data as { event: number }).event));
  return rows.filter((r) => r.job === JOB && !undone.has(r.id)).map((r) => ({ id: r.id, record: r.data as RetireRecord }));
}

/**
 * Desfaz a última limpeza do destino: registros, observações, propostas e rascunhos voltam como
 * estavam. O que mudou depois fica: rascunho já liberado ou juntado não volta, e o registro de uma
 * hospedagem juntada depois vai para a sobrevivente. O `property.cnpj` só volta com o código antigo,
 * que ainda resolve o Cadastur.
 */
export async function undoRetirement(db: AnyDatabase, input: { destination: string; now?: Date }): Promise<{ eventId: number; refs: number; claims: number; proposals: number; properties: number }> {
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    await lockDestination(tx, input.destination);
    const last = (await activeRecords(tx, input.destination)).at(-1);
    if (!last) throw new RetireError(`nenhuma limpeza a desfazer em ${input.destination}`);
    const { record: r } = last;
    const { property: p, externalRef: er, claim: c, proposal: pr } = schema;
    const at = new Date(r.at);
    const none = "00000000-0000-0000-0000-000000000000";

    const owners = new Map((await tx.select({ id: p.id, into: p.mergedIntoId }).from(p).where(inArray(p.id, [none, ...r.refs.map((x) => x[1])]))).map((x) => [x.id, x.into ?? x.id]));
    let refs = 0;
    await inWaves(r.refs, async ([id, propertyId, roomTypeId]) => {
      const back = await tx.update(er).set({ propertyId: owners.get(propertyId)!, roomTypeId }).where(and(eq(er.id, id), isNull(er.propertyId))).returning({ id: er.id });
      refs += back.length;
    });
    const claims = await tx
      .update(c)
      .set({ validTo: null })
      .where(and(inArray(c.id, [none, ...r.claims]), eq(c.validTo, at)))
      .returning({ propertyId: c.subjectId });
    const proposals = await tx
      .update(pr)
      .set({ status: "open", decidedAt: null })
      .where(and(inArray(pr.id, [none, ...r.proposals]), eq(pr.status, "superseded"), eq(pr.decidedAt, at)))
      .returning({ id: pr.id });
    const properties = await tx
      .update(p)
      .set({ status: "draft", updatedAt: now })
      .where(and(inArray(p.id, [none, ...r.drafts, ...r.held]), eq(p.status, "hidden")))
      .returning({ id: p.id });
    await inWaves([...new Set(claims.map((x) => x.propertyId))], (id) => resolveProperty(tx, id, { now }));
    const counts = { refs, claims: claims.length, proposals: proposals.length, properties: properties.length };
    await tx.insert(schema.jobEvent).values({ job: JOB_UNDO, level: "info", message: `limpeza ${last.id} desfeita em ${input.destination}`, data: { destination: input.destination, event: last.id, ...counts }, createdAt: now });
    return { eventId: last.id, ...counts };
  });
}

/** Rascunhos em revisão agora: ocultos por uma limpeza e ainda não liberados nem juntados. */
export async function heldForReview(db: Db, destination: string): Promise<{ id: string; slug: string; name: string }[]> {
  const ids = (await activeRecords(db, destination)).flatMap((x) => x.record.held);
  if (!ids.length) return [];
  const p = schema.property;
  return db.select({ id: p.id, slug: p.slug, name: p.name }).from(p).where(and(inArray(p.id, ids), eq(p.status, "hidden"))).orderBy(p.slug);
}

/** Libera anúncios em revisão que não são duplicata: voltam a rascunho e passam pelo portão na próxima publicação. */
export async function releaseHeld(db: AnyDatabase, input: { destination: string; slugs: string[]; now?: Date }): Promise<string[]> {
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    await lockDestination(tx, input.destination);
    const held = new Map((await heldForReview(tx, input.destination)).map((h) => [h.slug, h.id]));
    const unknown = input.slugs.filter((s) => !held.has(s));
    if (unknown.length) throw new RetireError(`fora da lista de revisão de ${input.destination}: ${unknown.join(", ")}`);
    const slugs = [...new Set(input.slugs)];
    if (!slugs.length) return [];
    await tx.update(schema.property).set({ status: "draft", updatedAt: now }).where(inArray(schema.property.id, slugs.map((s) => held.get(s)!)));
    await tx.insert(schema.jobEvent).values({ job: JOB_RELEASE, level: "info", message: `liberados da revisão em ${input.destination}: ${slugs.join(", ")}`, data: { destination: input.destination, slugs }, createdAt: now });
    return slugs;
  });
}
