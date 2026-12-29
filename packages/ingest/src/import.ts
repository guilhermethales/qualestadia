import { and, desc, eq, inArray, isNull, lte, ne, notLike, sql } from "drizzle-orm";
import type { AmenityMap } from "@qe/content";
import { randomUUID } from "node:crypto";
import { ensureDestination, inWaves, RESOLVER_REVISION, resolveProperty, schema, type AnyDatabase } from "@qe/db";
import { hasHouseRules, slugify, type PropertyKind } from "@qe/domain";
import { POLICIES, VERIFY_REVISION_PREFIX, allowsField, canonical, sha256, type AdapterKey, type ExternalRecord, type SourceBatch } from "@qe/sources";
import { bookingUnitOf, recordFacts, recordSignals, listingRoomSlug } from "./facts";
import { BATCH_GATE_LIMITS, batchCounts, batchGateFailures } from "./gates";
import { matchDestination } from "./merge";

/**
 * Importa um lote de uma fonte num destino (docs/arquitetura.md §4.1 passos 2–6, §4.5–§4.7), numa
 * transação, com o destino bloqueado:
 *
 * 1. `import_run` único por (fonte, destino, revisão): a mesma revisão de novo não faz nada.
 * 2. Bruto em `raw.record`, com o TTL da política da fonte (reprocessa sem buscar de novo).
 * 3. Portões do lote: incompleto, falhas demais, contagem caiu, campo esvaziado → lote `held`, nada
 *    muda nas hospedagens e um `job_event` registra o motivo.
 * 4. Cada registro: `external_ref` (sinais do casamento); hospedagem nova em rascunho para quem
 *    ainda não tem; observações (`claim`) da fonte por campo, uma por revisão. Valor que mudou encerra
 *    a anterior; campo que sumiu do registro encerra a observação daquela fonte. Registro parcial
 *    (página não lida) só acrescenta: falha da coleta nunca apaga (ADR-0017).
 *    Nota do anúncio (Booking, Airbnb) em `listing_rating`, uma por anúncio: a leitura mais recente
 *    vale; página lida sem nota apaga a anterior (ADR-0017).
 * 5. Casamento do destino (`matchDestination`): junções automáticas com desfazer e propostas.
 * 6. Resolução das hospedagens afetadas (`resolveProperty`). Não publica (passo 9 da §6.3).
 */
export interface ImportInput {
  batch: SourceBatch;
  destinationName: string;
  amenities: AmenityMap;
  now?: Date;
  /** Ignora os portões do lote (promoção de lote retido, depois de olhar o motivo). */
  force?: boolean;
  /** Faz tudo e desfaz no fim: prévia do que mudaria. */
  dryRun?: boolean;
}

export interface ImportReport {
  skipped: boolean;
  status: "promoted" | "held" | "skipped";
  runId?: string;
  gateFailures: string[];
  counts: Record<string, number>;
  changes: string[];
}

type Tx = Parameters<Parameters<AnyDatabase["transaction"]>[0]>[0];
/** Desfaz a transação da prévia levando o relatório que ela teria. */
class DryRun extends Error {
  constructor(readonly report: ImportReport) {
    super("dry run");
  }
}

const SOURCE_NAME: Record<AdapterKey, string> = {
  booking_coleta: "Booking (coleta)",
  airbnb_coleta: "Airbnb (coleta)",
};

/** Mantido aqui por compatibilidade: a regra é a de `@qe/domain`. */
export { slugify };

export async function importBatch(db: AnyDatabase, input: ImportInput): Promise<ImportReport> {
  const { batch } = input;
  const now = input.now ?? new Date();
  const changes: string[] = [];
  const counts: Record<string, number> = {};
  const bump = (k: string, n = 1) => (counts[k] = (counts[k] ?? 0) + n);
  const log = (line: string) => changes.push(line);
  const policy = POLICIES[batch.source];
  if (!policy.enabled) throw new Error(`fonte ${batch.source} desligada na política (ADR-0018)`);

  try {
    return await db.transaction(async (tx) => {
      await ensureDestination(tx, batch.destination, input.destinationName);
      const [dest] = await tx
        .select({ id: schema.destination.id })
        .from(schema.destination)
        .where(eq(schema.destination.slug, batch.destination))
        .for("update");
      const destinationId = dest!.id;
      await tx.insert(schema.source).values({ key: batch.source, name: SOURCE_NAME[batch.source] }).onConflictDoNothing();
      const [src] = await tx.select({ id: schema.source.id }).from(schema.source).where(eq(schema.source.key, batch.source));
      const sourceId = src!.id;

      // 1. Execução única por revisão. Lote retido pode ser promovido com `force`.
      let [run] = await tx
        .insert(schema.importRun)
        .values({ sourceId, destinationId, sourceRevision: batch.revision, startedAt: now })
        .onConflictDoNothing()
        .returning({ id: schema.importRun.id, status: schema.importRun.status });
      if (!run) {
        const [existing] = await tx
          .select({ id: schema.importRun.id, status: schema.importRun.status })
          .from(schema.importRun)
          .where(and(eq(schema.importRun.sourceId, sourceId), eq(schema.importRun.destinationId, destinationId), eq(schema.importRun.sourceRevision, batch.revision)));
        if (!(existing?.status === "held" && input.force))
          return { skipped: true, status: "skipped", runId: existing?.id, gateFailures: [], counts: {}, changes: [] } satisfies ImportReport;
        run = existing;
      }
      const runId = run.id;
      Object.assign(counts, batchCounts(batch));

      // 2. Bruto (TTL da política). O mesmo conteúdo visto de novo passa a pertencer a esta execução.
      const expiresAt = new Date(now.getTime() + policy.rawTtlDays * 86400000);
      for (let i = 0; i < batch.records.length; i += 200) {
        const rows = batch.records.slice(i, i + 200).map((r) => ({
          sourceId,
          runId,
          externalId: r.externalId,
          fetchedAt: new Date(r.fetchedAt),
          contentHash: r.contentHash,
          payload: r as unknown as Record<string, unknown>,
          expiresAt,
        }));
        await tx
          .insert(schema.rawRecord)
          .values(rows)
          .onConflictDoUpdate({
            target: [schema.rawRecord.sourceId, schema.rawRecord.externalId, schema.rawRecord.contentHash],
            set: { runId, fetchedAt: sql`excluded.fetched_at`, payload: sql`excluded.payload`, expiresAt },
          });
      }

      // 3. Portões do lote, contra o último lote promovido da fonte no destino. A descoberta não se
      // compara com o `ota.verify` (que só traz as páginas relidas); o `ota.verify` se compara com o
      // último lote de qualquer tipo (os dois leem a mesma página do anúncio) com amostra suficiente:
      // lote pequeno passa sem o portão de campo esvaziado e não pode virar a referência do próximo.
      const verify = batch.mode === "verify";
      const [previous] = await tx
        .select({ counts: schema.importRun.counts })
        .from(schema.importRun)
        .where(
          and(
            eq(schema.importRun.sourceId, sourceId),
            eq(schema.importRun.destinationId, destinationId),
            eq(schema.importRun.status, "promoted"),
            ne(schema.importRun.id, runId),
            verify
              ? sql`coalesce((${schema.importRun.counts}->>'seen')::int, 0) >= ${BATCH_GATE_LIMITS.minVerifySample}`
              : notLike(schema.importRun.sourceRevision, `${VERIFY_REVISION_PREFIX}%`),
          ),
        )
        .orderBy(desc(schema.importRun.finishedAt))
        .limit(1);
      const gateFailures = batchGateFailures(batch, previous?.counts ?? null);
      if (gateFailures.length && !input.force) {
        await tx
          .update(schema.importRun)
          .set({ status: "held", finishedAt: now, counts, error: gateFailures.join("; ") })
          .where(eq(schema.importRun.id, runId));
        await tx.insert(schema.jobEvent).values({
          runId,
          job: verify ? "ota.verify" : "import.discover",
          level: "warn",
          message: `lote retido: ${batch.source} em ${batch.destination}`,
          data: { gateFailures, counts },
          createdAt: now,
        });
        const held: ImportReport = { skipped: false, status: "held", runId, gateFailures, counts, changes };
        if (input.dryRun) throw new DryRun({ ...held, runId: undefined });
        return held;
      }

      // 4. Registros.
      const ctx: Ctx = { tx, destinationId, sourceId, runId, batch, now, log, bump, amenities: input.amenities, touched: new Set() };
      ctx.slugs = new Set(
        (await tx.select({ slug: schema.property.slug }).from(schema.property).where(eq(schema.property.destinationId, destinationId))).map((r) => r.slug),
      );
      const existing = new Map(
        (
          await tx
            .select()
            .from(schema.externalRef)
            .where(and(eq(schema.externalRef.sourceId, sourceId), inArray(schema.externalRef.externalId, batch.records.map((r) => r.externalId))))
        ).map((r) => [r.externalId, r]),
      );
      // Registros em paralelo (são independentes); o relatório sai na ordem do lote.
      const lines = await inWaves(batch.records, async (rec) => {
        const own: string[] = [];
        await importRecord({ ...ctx, log: (l) => own.push(l) }, rec, existing.get(rec.externalId));
        return own;
      });
      for (const l of lines.flat()) log(l);

      // 5. Casamento e 6. resolução.
      const merged = await matchDestination({ tx, destinationId, now, log, bump });
      const active = await tx
        .select({ id: schema.property.id })
        .from(schema.property)
        .where(and(inArray(schema.property.id, [...new Set([...ctx.touched, ...merged])].concat("00000000-0000-0000-0000-000000000000")), ne(schema.property.status, "merged")));
      await inWaves(active, (p) => resolveProperty(tx, p.id, { now, bump }));
      bump("properties_resolved", active.length);

      await tx
        .update(schema.importRun)
        .set({ status: "promoted", finishedAt: now, counts, error: gateFailures.length ? `promovido apesar de: ${gateFailures.join("; ")}` : null })
        .where(eq(schema.importRun.id, runId));
      const done: ImportReport = { skipped: false, status: "promoted", runId, gateFailures, counts, changes };
      if (input.dryRun) throw new DryRun({ ...done, runId: undefined });
      return done;
    });
  } catch (e) {
    if (e instanceof DryRun) return e.report;
    throw e;
  }
}

interface Ctx {
  tx: Tx;
  destinationId: string;
  sourceId: string;
  runId: string;
  batch: SourceBatch;
  now: Date;
  log: (line: string) => void;
  bump: (k: string, n?: number) => void;
  amenities: AmenityMap;
  touched: Set<string>;
  slugs?: Set<string>;
}

function uniqueSlug(ctx: Ctx, name: string): string {
  const base = slugify(name);
  let slug = base;
  for (let i = 2; ctx.slugs!.has(slug); i++) slug = `${base}-${i}`;
  ctx.slugs!.add(slug);
  return slug;
}

async function importRecord(ctx: Ctx, rec: ExternalRecord, ref: typeof schema.externalRef.$inferSelect | undefined) {
  const { tx, batch, now } = ctx;
  const er = schema.externalRef;
  // Parcial não apaga sinal que já se sabia.
  const signals = rec.partial && ref?.signals ? { ...ref.signals, ...stripUndefined(recordSignals(rec)) } : recordSignals(rec);
  const seenAt = new Date(rec.fetchedAt);
  // Só a busca por cidade conta como descoberta (cobertura da F2); o `ota.verify` relê o que já se conhece.
  const discovered = batch.mode === "discovery" ? { lastDiscoveredAt: seenAt } : {};
  if (!ref) {
    [ref] = await tx
      .insert(er)
      .values({ sourceId: ctx.sourceId, externalId: rec.externalId, url: rec.url ?? null, contentHash: rec.contentHash, firstSeenAt: seenAt, lastSeenAt: seenAt, ...discovered, signals })
      .returning();
    ctx.bump("new");
  } else {
    if (ref.contentHash !== rec.contentHash) ctx.bump("changed");
    else ctx.bump("unchanged");
    [ref] = await tx
      .update(er)
      .set({ url: rec.url ?? ref.url, contentHash: rec.contentHash, lastSeenAt: seenAt, ...discovered, signals })
      .where(eq(er.id, ref.id))
      .returning();
  }
  // Sem nome não há hospedagem a criar (anúncio só descoberto, página nunca lida).
  if (!ref!.propertyId) {
    if (!rec.fields.name) return;
    const kind: PropertyKind = rec.fields.kind ?? (batch.source === "airbnb_coleta" ? "casa" : "pousada");
    const [p] = await tx
      .insert(schema.property)
      // Nasce na revisão atual: as afirmações dela já saem das regras de hoje.
      .values({ destinationId: ctx.destinationId, slug: uniqueSlug(ctx, rec.fields.name), name: rec.fields.name, kind, resolverRevision: RESOLVER_REVISION, createdAt: now, updatedAt: now })
      .returning({ id: schema.property.id, slug: schema.property.slug });
    [ref] = await tx.update(er).set({ propertyId: p!.id }).where(eq(er.id, ref!.id)).returning();
    ctx.log(`+ hospedagem ${p!.slug} (rascunho) ← ${batch.source}:${rec.externalId}`);
    ctx.bump("properties_created");
  }
  const propertyId = ref!.propertyId!;
  // Anúncio por quarto: categoria de quarto própria na hospedagem (ADR-0029).
  let roomId = ref!.roomTypeId;
  if (rec.fields.listing?.roomListing && !roomId) {
    const slug = listingRoomSlug(rec.externalId);
    const [room] = await tx
      .insert(schema.roomType)
      .values({ propertyId, slug, name: rec.fields.listing.title || rec.fields.name || slug, updatedAt: now })
      .onConflictDoUpdate({ target: [schema.roomType.propertyId, schema.roomType.slug], set: { updatedAt: now } })
      .returning({ id: schema.roomType.id });
    roomId = room!.id;
    await tx.update(er).set({ roomTypeId: roomId }).where(eq(er.id, ref!.id));
  }
  // Unidade inteira do Booking: a categoria da unidade, com as camas de cada quarto (ADR-0039). O
  // anúncio continua sendo da hospedagem (sem `room_type_id`): link, preço e fotos não são de quarto.
  const unit = bookingUnitOf(batch.source, rec);
  if (unit && !roomId) {
    const [room] = await tx
      .insert(schema.roomType)
      .values({ propertyId, slug: unit.slug, name: unit.name, updatedAt: now })
      .onConflictDoUpdate({ target: [schema.roomType.propertyId, schema.roomType.slug], set: { updatedAt: now } })
      .returning({ id: schema.roomType.id });
    roomId = room!.id;
  }
  if (await writeClaims(ctx, rec, ref!.id, propertyId, roomId)) ctx.touched.add(propertyId);
  await writeRating(ctx, rec, ref!.id);
  await writeListingAmenities(ctx, rec, ref!.id);
}

/**
 * Nota do anúncio (ADR-0017). Só página lida (registro completo) diz algo: com nota, grava; sem nota
 * (anúncio novo, avaliações apagadas), apaga a anterior. Leitura mais antiga que a gravada (lote de
 * descoberta montado do cache depois de uma releitura) não muda nada. A publicação decide o que
 * aparece (mínimo de avaliações, validade da leitura, link no ar).
 */
async function writeRating(ctx: Ctx, rec: ExternalRecord, refId: string) {
  const { tx, batch, now } = ctx;
  if (rec.partial || !allowsField(POLICIES[batch.source], "rating")) return;
  const lr = schema.listingRating;
  const observedAt = new Date(rec.fetchedAt);
  const rating = rec.fields.rating;
  if (!rating) {
    const removed = await tx
      .delete(lr)
      .where(and(eq(lr.externalRefId, refId), lte(lr.observedAt, observedAt)))
      .returning({ id: lr.externalRefId });
    if (removed.length) ctx.bump("ratings_removed");
    return;
  }
  const row = {
    score: String(rating.score),
    scale: rating.scale,
    reviewCount: rating.reviewCount,
    subscores: rating.subscores ?? [],
    observedAt,
    runId: ctx.runId,
    updatedAt: now,
  };
  const written = await tx
    .insert(lr)
    .values({ externalRefId: refId, ...row })
    .onConflictDoUpdate({ target: lr.externalRefId, set: row, setWhere: lte(lr.observedAt, observedAt) })
    .returning({ id: lr.externalRefId });
  if (written.length) ctx.bump("ratings_written");
}

/**
 * Lista de comodidades do anúncio, nos grupos da página (ADR-0017), e regras da casa (Booking,
 * ADR-0039), para a ficha. Mesmas regras da nota: só página lida diz algo; sem comodidades nem
 * regras, apaga a anterior; leitura mais antiga que a gravada não muda nada. Os atributos saem das
 * mesmas comodidades pelo mapa, e o "não" dos pets sai das regras, em `writeClaims`.
 */
async function writeListingAmenities(ctx: Ctx, rec: ExternalRecord, refId: string) {
  const { tx, batch, now } = ctx;
  if (rec.partial || !allowsField(POLICIES[batch.source], "amenities")) return;
  const la = schema.listingAmenities;
  const observedAt = new Date(rec.fetchedAt);
  const f = rec.fields;
  const groups = (f.amenityGroups?.length ? f.amenityGroups : f.amenities?.length ? [{ items: f.amenities }] : [])
    .map((g) => ({ ...(g.name ? { name: g.name } : {}), items: g.items.filter((i) => i.trim()) }))
    .filter((g) => g.items.length);
  const houseRules = hasHouseRules(f.houseRules) ? f.houseRules! : null;
  if (!groups.length && !houseRules) {
    const removed = await tx
      .delete(la)
      .where(and(eq(la.externalRefId, refId), lte(la.observedAt, observedAt)))
      .returning({ id: la.externalRefId });
    if (removed.length) ctx.bump("amenity_lists_removed");
    return;
  }
  const row = { groups, houseRules, observedAt, runId: ctx.runId, updatedAt: now };
  const written = await tx
    .insert(la)
    .values({ externalRefId: refId, ...row })
    .onConflictDoUpdate({ target: la.externalRefId, set: row, setWhere: lte(la.observedAt, observedAt) })
    .returning({ id: la.externalRefId });
  if (written.length) ctx.bump("amenity_lists_written");
  if (written.length && houseRules) ctx.bump("house_rules_written");
}

const stripUndefined = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;

/** Grava as observações do registro. Devolve se algo mudou. */
async function writeClaims(ctx: Ctx, rec: ExternalRecord, refId: string, propertyId: string, roomId: string | null): Promise<boolean> {
  const { tx, batch, now } = ctx;
  const c = schema.claim;
  const policy = POLICIES[batch.source];
  const facts = recordFacts(batch.source, rec, ctx.amenities).filter((f) => {
    if (allowsField(policy, f.fieldKey)) return true;
    ctx.bump("claims_refused_by_policy");
    return false;
  });
  const current = await tx
    .select({ id: c.id, subjectType: c.subjectType, subjectId: c.subjectId, fieldKey: c.fieldKey, valueHash: c.valueHash })
    .from(c)
    .where(and(eq(c.sourceId, ctx.sourceId), eq(c.externalRefId, refId), isNull(c.validTo)));
  const byKey = new Map(current.map((x) => [`${x.subjectType}/${x.fieldKey}`, x]));
  let changed = false;
  // Duas fases, cada uma numa ida só: encerra as vigentes que mudam e cria a evidência; depois
  // grava as novas (a vigente precisa estar encerrada antes: uma por sujeito, campo e vínculo).
  const closes: string[] = [];
  const inserts: (typeof c.$inferInsert)[] = [];
  const evidenceId = randomUUID();

  for (const f of facts) {
    const subjectType = f.subject === "room" ? "room_type" : "property";
    const subjectId = f.subject === "room" ? roomId : propertyId;
    if (!subjectId) continue;
    const key = `${subjectType}/${f.fieldKey}`;
    const cur = byKey.get(key);
    byKey.delete(key);
    const valueHash = sha256(f.value);
    // Parcial só acrescenta o que não se sabia (a leitura é antiga ou faltou).
    if (rec.partial && cur) continue;
    // Cada revisão nova registra a observação, mesmo com valor igual (§4.5): a anterior é encerrada.
    if (cur) closes.push(cur.id);
    inserts.push({
      subjectType,
      subjectId,
      fieldKey: f.fieldKey,
      value: JSON.parse(canonical(f.value)),
      valueHash,
      sourceId: ctx.sourceId,
      externalRefId: refId,
      evidenceId,
      sourceRevision: batch.revision,
      observedAt: new Date(rec.fetchedAt),
      decision: "accepted",
      validFrom: now,
      runId: ctx.runId,
    });
    // Mesmo reobservado, o id da observação vigente mudou: a hospedagem é resolvida de novo.
    changed = true;
    if (!cur || cur.valueHash !== valueHash) ctx.bump(cur ? "claims_changed" : "claims_added");
    else ctx.bump("claims_reobserved");
  }
  // Campo que sumiu do registro: a observação daquela fonte se encerra (nunca vira "não").
  if (!rec.partial)
    for (const r of byKey.values()) {
      closes.push(r.id);
      changed = true;
      ctx.bump("claims_closed");
    }
  await Promise.all([
    closes.length ? tx.update(c).set({ validTo: now }).where(inArray(c.id, closes)) : null,
    inserts.length
      ? tx.insert(schema.evidence).values({
          id: evidenceId,
          kind: "listing",
          url: rec.url ?? null,
          observedAt: new Date(rec.fetchedAt),
          recordedBy: `${batch.source}:${batch.revision}`,
          createdAt: now,
        })
      : null,
  ]);
  if (inserts.length) await tx.insert(c).values(inserts);
  return changed;
}
