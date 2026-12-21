import { createHash } from "node:crypto";
import { and, desc, eq, inArray, isNull, notInArray, or, sql } from "drizzle-orm";
import { ensureDestination, schema, type AnyDatabase } from "@qe/db";
import type { CurationRecord } from "@qe/content";
import { pickWinner, type AttributeDefinition, type Criterion, type SortSpec } from "@qe/domain";
import { pruneEnumValues, syncAttributeCatalog } from "./attributes";

/**
 * `curation.sync {sha}` (ADR-0011, ADR-0015, docs/arquitetura.md §4.1 passo 10): leva o estado da
 * curadoria de um commit para o banco, numa transação por destino.
 *
 * 1. Idempotência: um `import_run` por (curadoria, destino, SHA). O mesmo SHA de novo não faz nada.
 *    Ordem: `assertAfter` recebe a última revisão sincronizada e recusa uma revisão que não a
 *    sucede (a CLI confere no git): um commit antigo nunca volta a ser o estado vigente.
 * 2. Catálogo de atributos (`data/atributos.yaml`) e critérios das seleções (`collection_def`).
 * 3. Cada fato curado vira uma observação (`claim`) da fonte `curadoria`, revisão = SHA, decisão
 *    `accepted`, com as evidências. Observação igual à vigente (mesmo valor e as mesmas evidências:
 *    tipo, URL e data de cada uma) não gera outra: reconfirmar é citar evidência com data nova.
 *    Fato que sumiu do YAML encerra a observação vigente (`valid_to`), e o campo volta à próxima fonte.
 * 4. Resolução: para cada hospedagem afetada, a observação vigente da fonte mais forte
 *    (`pickWinner`) define nome, tipo, coordenada, resumo, quartos, atributos e links.
 *
 * Não publica: a montagem da versão publicada a partir das tabelas internas é o
 * `publish.destination` (passo 9 da §6.3). Hospedagem nova entra como rascunho.
 */
export interface CurationSyncInput {
  destination: string;
  destinationName: string;
  /** SHA do commit em `main`. */
  sha: string;
  records: CurationRecord[];
  attributes: AttributeDefinition[];
  selections: { slug: string; criteria: Criterion; sort?: SortSpec; minResults: number }[];
  now?: Date;
  /** Faz tudo e desfaz no fim: prévia do que mudaria (exige usuário que escreve). */
  dryRun?: boolean;
  /**
   * Chamada com a última revisão já sincronizada do destino, dentro da transação e com o destino
   * bloqueado; lança erro se `sha` não a sucede (ex.: não descende dela no git).
   */
  assertAfter?: (lastRevision: string) => void | Promise<void>;
}

export interface CurationSyncReport {
  /** O SHA já tinha sido sincronizado para o destino. */
  skipped: boolean;
  /** Linhas legíveis: `+` novo, `~` alterado, `-` encerrado ou removido. */
  changes: string[];
  counts: Record<string, number>;
}

type Tx = Parameters<Parameters<AnyDatabase["transaction"]>[0]>[0];
type SubjectType = "property" | "room_type";

interface Desired {
  subjectType: SubjectType;
  subjectId: string;
  fieldKey: string;
  value: Record<string, unknown>;
  evidence: string[];
  /** Tipo, URL e data de cada evidência citada, em ordem: identifica a observação junto com o valor. */
  evidenceKey: string;
  observedAt: Date;
  record: CurationRecord;
  label: string;
}

class DryRun extends Error {}

/** JSON com chaves em ordem: o mesmo valor sempre gera o mesmo hash. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object")
    return `{${Object.keys(v)
      .sort()
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  return JSON.stringify(v);
}
const hash = (v: unknown) => createHash("sha256").update(canonical(v)).digest("hex");
const day = (d: string) => new Date(`${d}T12:00:00Z`);
const evidenceKey = (list: { kind: string; url: string | null; observedAt: Date }[]) =>
  list
    .map((e) => `${e.kind}|${e.url ?? ""}|${e.observedAt.toISOString()}`)
    .sort()
    .join("\n");

export async function syncCuration(db: AnyDatabase, input: CurationSyncInput): Promise<CurationSyncReport> {
  const now = input.now ?? new Date();
  const changes: string[] = [];
  const counts: Record<string, number> = {};
  const bump = (k: string, n = 1) => (counts[k] = (counts[k] ?? 0) + n);
  const log = (line: string) => changes.push(line);

  try {
    const skipped = await db.transaction(async (tx) => {
      await ensureDestination(tx, input.destination, input.destinationName);
      const [dest] = await tx
        .select({ id: schema.destination.id })
        .from(schema.destination)
        .where(eq(schema.destination.slug, input.destination))
        .for("update");
      const destinationId = dest!.id;
      await tx.insert(schema.source).values({ key: "curadoria", name: "Curadoria" }).onConflictDoNothing();
      const [src] = await tx.select({ id: schema.source.id }).from(schema.source).where(eq(schema.source.key, "curadoria"));
      const sourceId = src!.id;

      const run = await tx
        .insert(schema.importRun)
        .values({ sourceId, destinationId, sourceRevision: input.sha, startedAt: now })
        .onConflictDoNothing()
        .returning({ id: schema.importRun.id });
      if (!run.length) return true;
      const runId = run[0]!.id;
      const [last] = await tx
        .select({ revision: schema.importRun.sourceRevision })
        .from(schema.importRun)
        .where(
          and(
            eq(schema.importRun.sourceId, sourceId),
            eq(schema.importRun.destinationId, destinationId),
            eq(schema.importRun.status, "completed"),
          ),
        )
        .orderBy(desc(schema.importRun.finishedAt))
        .limit(1);
      if (last && input.assertAfter) await input.assertAfter(last.revision);

      const attrIds = await syncAttributeCatalog(tx, input.attributes, log);
      await syncCollections(tx, destinationId, input, now, log);

      const ctx = { tx, destinationId, sourceId, runId, sha: input.sha, now, log, bump };
      const subjects = await ensureSubjects(ctx, input.records);
      const desired = buildDesired(input.records, subjects, now);
      const touched = await writeClaims(ctx, desired);
      for (const propertyId of new Set([...subjects.values()].map((s) => s.propertyId).concat(touched)))
        await resolveProperty(ctx, propertyId, attrIds, input.attributes);
      // Depois da resolução: um valor de enum só sai do catálogo quando nada mais o usa.
      await pruneEnumValues(tx, input.attributes, attrIds, log);

      await tx
        .update(schema.importRun)
        .set({ status: "completed", finishedAt: now, counts })
        .where(eq(schema.importRun.id, runId));
      if (input.dryRun) throw new DryRun();
      return false;
    });
    return { skipped, changes: skipped ? [] : changes, counts: skipped ? {} : counts };
  } catch (e) {
    if (e instanceof DryRun) return { skipped: false, changes, counts };
    throw e;
  }
}

interface Ctx {
  tx: Tx;
  destinationId: string;
  sourceId: string;
  runId: string;
  sha: string;
  now: Date;
  log: (line: string) => void;
  bump: (k: string, n?: number) => void;
}

/** Critérios das seleções do destino, para o portão por lista (§4.7). */
async function syncCollections(tx: Tx, destinationId: string, input: CurationSyncInput, now: Date, log: (l: string) => void) {
  const t = schema.collectionDef;
  const existing = new Map(
    (await tx.select().from(t).where(eq(t.destinationId, destinationId))).map((r) => [r.slug, r]),
  );
  for (const s of input.selections) {
    const cur = existing.get(s.slug);
    const row = { criteria: s.criteria, sort: s.sort ?? null, minResults: s.minResults };
    if (cur && hash([cur.criteria, cur.sort, cur.minResults]) === hash([row.criteria, row.sort, row.minResults])) continue;
    await tx
      .insert(t)
      .values({ destinationId, slug: s.slug, ...row, sourceSha: input.sha, updatedAt: now })
      .onConflictDoUpdate({ target: [t.destinationId, t.slug], set: { ...row, sourceSha: input.sha, updatedAt: now } });
    log(`${cur ? "~" : "+"} seleção ${s.slug}`);
  }
  const keep = input.selections.map((s) => s.slug);
  const gone = await tx
    .delete(t)
    .where(keep.length ? and(eq(t.destinationId, destinationId), notInArray(t.slug, keep)) : eq(t.destinationId, destinationId))
    .returning({ slug: t.slug });
  for (const g of gone) log(`- seleção ${g.slug}`);
}

/** Hospedagens e quartos citados pela curadoria: cria os que faltam (hospedagem nova = rascunho). */
async function ensureSubjects(ctx: Ctx, records: CurationRecord[]) {
  const { tx, destinationId } = ctx;
  const out = new Map<string, { propertyId: string; rooms: Map<string, string> }>();
  for (const rec of records) {
    let [p] = await tx
      .select({ id: schema.property.id })
      .from(schema.property)
      .where(and(eq(schema.property.destinationId, destinationId), eq(schema.property.slug, rec.slug)));
    if (!p) {
      [p] = await tx
        .insert(schema.property)
        .values({ destinationId, slug: rec.slug, name: rec.name, kind: rec.kind })
        .returning({ id: schema.property.id });
      ctx.log(`+ hospedagem ${rec.slug} (rascunho)`);
      ctx.bump("properties_created");
    }
    const rooms = new Map(
      (
        await tx
          .select({ id: schema.roomType.id, slug: schema.roomType.slug })
          .from(schema.roomType)
          .where(eq(schema.roomType.propertyId, p!.id))
      ).map((r) => [r.slug, r.id]),
    );
    for (const r of rec.rooms) {
      if (rooms.has(r.slug)) continue;
      const [row] = await tx
        .insert(schema.roomType)
        .values({ propertyId: p!.id, slug: r.slug, name: r.name })
        .returning({ id: schema.roomType.id });
      rooms.set(r.slug, row!.id);
      ctx.bump("rooms_created");
    }
    out.set(rec.slug, { propertyId: p!.id, rooms });
  }
  return out;
}

/** Fatos de cada arquivo como observações desejadas (valor + evidências + data). */
function buildDesired(
  records: CurationRecord[],
  subjects: Map<string, { propertyId: string; rooms: Map<string, string> }>,
  now: Date,
): Desired[] {
  const out: Desired[] = [];
  for (const rec of records) {
    const s = subjects.get(rec.slug)!;
    const observed = (ids: string[]) => {
      const dates = ids.map((id) => rec.evidence.get(id)?.observedAt).filter((d): d is string => !!d).sort();
      return dates.length ? day(dates.at(-1)!) : now;
    };
    const key = (ids: string[]) =>
      evidenceKey(ids.map((id) => rec.evidence.get(id)!).map((e) => ({ kind: e.kind, url: e.url ?? null, observedAt: day(e.observedAt) })));
    const add = (subjectType: SubjectType, subjectId: string, fieldKey: string, value: Record<string, unknown>, evidence: string[], label: string, observedAt = observed(evidence)) =>
      out.push({ subjectType, subjectId, fieldKey, value, evidence, evidenceKey: key(evidence), observedAt, record: rec, label: `${rec.slug} › ${label}` });

    add("property", s.propertyId, "core:name", { name: rec.name }, rec.identityEvidence, "nome");
    add("property", s.propertyId, "core:kind", { kind: rec.kind }, rec.identityEvidence, "tipo");
    if (rec.location) {
      const { lat, lng, precision, evidence } = rec.location;
      add("property", s.propertyId, "core:location", { lat, lng, precision }, evidence, "coordenada");
    }
    if (rec.summary) add("property", s.propertyId, "core:summary", { text: rec.summary }, [], "resumo", now);
    for (const a of rec.attributes)
      add("property", s.propertyId, `attr:${a.key}`, { state: a.state, value: a.value }, a.evidence, `atributos › ${a.key}`);
    for (const r of rec.rooms) {
      const roomId = s.rooms.get(r.slug)!;
      add("room_type", roomId, "room", { name: r.name, capacityAdults: r.capacityAdults, beds: r.beds, access: r.access }, r.evidence, `quartos › ${r.slug}`);
      for (const a of r.attributes)
        add("room_type", roomId, `attr:${a.key}`, { state: a.state, value: a.value }, a.evidence, `quartos › ${r.slug} › ${a.key}`);
    }
    for (const l of rec.links) {
      const field = `link:${l.channel}${l.room ? `:${l.room}` : ""}`;
      add("property", s.propertyId, field, { url: l.url, verifiedAt: l.verifiedAt, utm: l.utm }, [], `links › ${field.slice(5)}`, day(l.verifiedAt));
    }
  }
  return out;
}

/** Vigentes da curadoria no destino (hospedagens e quartos), por sujeito + campo. */
async function currentCurationClaims(ctx: Ctx) {
  const { tx, destinationId, sourceId } = ctx;
  const props = tx.select({ id: schema.property.id }).from(schema.property).where(eq(schema.property.destinationId, destinationId));
  const rooms = tx
    .select({ id: schema.roomType.id })
    .from(schema.roomType)
    .innerJoin(schema.property, eq(schema.property.id, schema.roomType.propertyId))
    .where(eq(schema.property.destinationId, destinationId));
  const c = schema.claim;
  const rows = await tx
    .select({ id: c.id, subjectType: c.subjectType, subjectId: c.subjectId, fieldKey: c.fieldKey, valueHash: c.valueHash, observedAt: c.observedAt })
    .from(c)
    .where(
      and(
        eq(c.sourceId, sourceId),
        isNull(c.validTo),
        or(
          and(eq(c.subjectType, "property"), inArray(c.subjectId, props)),
          and(eq(c.subjectType, "room_type"), inArray(c.subjectId, rooms)),
        ),
      ),
    );
  const ev = rows.length
    ? await tx
        .select({ claimId: schema.claimEvidence.claimId, kind: schema.evidence.kind, url: schema.evidence.url, observedAt: schema.evidence.observedAt })
        .from(schema.claimEvidence)
        .innerJoin(schema.evidence, eq(schema.evidence.id, schema.claimEvidence.evidenceId))
        .where(inArray(schema.claimEvidence.claimId, rows.map((r) => r.id)))
    : [];
  const byClaim = new Map<string, typeof ev>();
  for (const e of ev) byClaim.set(e.claimId, [...(byClaim.get(e.claimId) ?? []), e]);
  return new Map(
    rows.map((r) => [`${r.subjectType}/${r.subjectId}/${r.fieldKey}`, { ...r, evidenceKey: evidenceKey(byClaim.get(r.id) ?? []) }]),
  );
}

/** Grava as observações novas e encerra as que sumiram. Devolve as hospedagens afetadas. */
async function writeClaims(ctx: Ctx, desired: Desired[]): Promise<string[]> {
  const { tx, sourceId, runId, sha, now } = ctx;
  const current = await currentCurationClaims(ctx);
  const evidenceRows = new Map<string, string>(); // `${arquivo}/${id}` → evidence.id
  const close = (id: string) => tx.update(schema.claim).set({ validTo: now }).where(eq(schema.claim.id, id));

  for (const d of desired) {
    const key = `${d.subjectType}/${d.subjectId}/${d.fieldKey}`;
    const valueHash = hash(d.value);
    const cur = current.get(key);
    current.delete(key);
    if (cur && cur.valueHash === valueHash && cur.evidenceKey === d.evidenceKey) continue;
    if (cur) await close(cur.id);

    const evidenceIds: string[] = [];
    for (const local of new Set(d.evidence)) {
      const k = `${d.record.slug}/${local}`;
      let id = evidenceRows.get(k);
      if (!id) {
        const e = d.record.evidence.get(local)!;
        [{ id }] = (await tx
          .insert(schema.evidence)
          .values({
            kind: e.kind,
            url: e.url ?? null,
            summary: e.summary ?? null,
            storageKey: e.storageKey ?? null,
            observedAt: day(e.observedAt),
            recordedBy: e.by ?? d.record.verifiedBy,
          })
          .returning({ id: schema.evidence.id })) as [{ id: string }];
        evidenceRows.set(k, id);
      }
      evidenceIds.push(id);
    }
    const [claim] = await tx
      .insert(schema.claim)
      .values({
        subjectType: d.subjectType,
        subjectId: d.subjectId,
        fieldKey: d.fieldKey,
        value: JSON.parse(canonical(d.value)),
        valueHash,
        sourceId,
        evidenceId: evidenceIds[0] ?? null,
        sourceRevision: sha,
        observedAt: d.observedAt,
        decision: "accepted",
        validFrom: now,
        verifiedBy: d.record.verifiedBy,
        runId,
      })
      .returning({ id: schema.claim.id });
    if (evidenceIds.length)
      await tx.insert(schema.claimEvidence).values(evidenceIds.map((evidenceId) => ({ claimId: claim!.id, evidenceId })));
    ctx.log(`${cur ? "~" : "+"} ${d.label}: ${describe(d.value)}`);
    ctx.bump(cur ? "claims_changed" : "claims_added");
  }

  // O que sobrou não está mais no YAML: encerra, e o campo volta à próxima fonte.
  const touched = new Set<string>();
  for (const r of current.values()) {
    await close(r.id);
    const [where] =
      r.subjectType === "property"
        ? await tx
            .select({ propertyId: schema.property.id, label: schema.property.slug })
            .from(schema.property)
            .where(eq(schema.property.id, r.subjectId))
        : await tx
            .select({ propertyId: schema.property.id, label: sql<string>`${schema.property.slug} || ' › quartos › ' || ${schema.roomType.slug}` })
            .from(schema.roomType)
            .innerJoin(schema.property, eq(schema.property.id, schema.roomType.propertyId))
            .where(eq(schema.roomType.id, r.subjectId));
    ctx.log(`- ${where!.label} › ${r.fieldKey}`);
    ctx.bump("claims_closed");
    touched.add(where!.propertyId);
  }
  return [...touched];
}

function describe(v: Record<string, unknown>): string {
  if ("state" in v) return v.value !== undefined ? `${v.state} (${v.value})` : String(v.state);
  if ("url" in v) return String(v.url);
  if ("name" in v) return String(v.name);
  if ("kind" in v) return String(v.kind);
  if ("lat" in v) return `${v.lat}, ${v.lng} (${v.precision})`;
  return "texto";
}

/**
 * Resolve uma hospedagem a partir das observações vigentes e aceitas de todas as fontes: a fonte
 * mais forte de cada campo vence (ADR-0015). Campo sem vencedora volta a "a confirmar".
 */
async function resolveProperty(ctx: Ctx, propertyId: string, attrIds: Map<string, string>, defs: AttributeDefinition[]) {
  const { tx, now } = ctx;
  const rooms = await tx.select().from(schema.roomType).where(eq(schema.roomType.propertyId, propertyId));
  const roomIds = rooms.map((r) => r.id);
  const c = schema.claim;
  const claims = await tx
    .select({ id: c.id, subjectType: c.subjectType, subjectId: c.subjectId, fieldKey: c.fieldKey, value: c.value, observedAt: c.observedAt, sourceKey: schema.source.key })
    .from(c)
    .innerJoin(schema.source, eq(schema.source.id, c.sourceId))
    .where(
      and(
        isNull(c.validTo),
        eq(c.decision, "accepted"),
        or(
          and(eq(c.subjectType, "property"), eq(c.subjectId, propertyId)),
          roomIds.length ? and(eq(c.subjectType, "room_type"), inArray(c.subjectId, roomIds)) : undefined,
        ),
      ),
    );
  const groups = new Map<string, typeof claims>();
  for (const cl of claims) {
    const k = `${cl.subjectId}/${cl.fieldKey}`;
    groups.set(k, [...(groups.get(k) ?? []), cl]);
  }
  const winner = (subjectId: string, fieldKey: string) => pickWinner(groups.get(`${subjectId}/${fieldKey}`) ?? []);
  const val = <T>(w: { value: unknown } | null) => (w?.value ?? null) as T | null;

  // Núcleo: sem vencedora, nome e tipo ficam como estão (não há "a confirmar" para nome).
  const name = winner(propertyId, "core:name");
  const kind = winner(propertyId, "core:kind");
  const loc = winner(propertyId, "core:location");
  const summary = winner(propertyId, "core:summary");
  const l = val<{ lat: number; lng: number; precision: "entrance" | "rooftop" | "listing" | "approx" }>(loc);
  await tx
    .update(schema.property)
    .set({
      ...(name ? { name: val<{ name: string }>(name)!.name, nameClaimId: name.id } : {}),
      ...(kind ? { kind: val<{ kind: "pousada" }>(kind)!.kind } : {}),
      location: l ? { lat: l.lat, lng: l.lng } : null,
      locationPrecision: l?.precision ?? "unknown",
      locationClaimId: loc?.id ?? null,
      summary: val<{ text: string }>(summary)?.text ?? null,
      updatedAt: now,
    })
    .where(eq(schema.property.id, propertyId));

  // Quartos: sem vencedora, a categoria sai (fica guardada com removed_at).
  for (const r of rooms) {
    const w = val<{ name: string; capacityAdults?: number; beds?: string; access?: string }>(winner(r.id, "room"));
    await tx
      .update(schema.roomType)
      .set(
        w
          ? { name: w.name, capacityAdults: w.capacityAdults ?? null, beds: w.beds ?? null, access: w.access ?? null, removedAt: null, updatedAt: now }
          : { removedAt: r.removedAt ?? now, updatedAt: now },
      )
      .where(eq(schema.roomType.id, r.id));
  }

  // Atributos da hospedagem e dos quartos: uma linha por (atributo, sujeito) com vencedora.
  const defsByKey = new Map(defs.map((d) => [d.key, d]));
  const av = schema.attributeValue;
  const kept: string[] = [];
  for (const [k, list] of groups) {
    const fieldKey = list[0]!.fieldKey;
    if (!fieldKey.startsWith("attr:")) continue;
    const w = pickWinner(list);
    if (!w) continue;
    const key = fieldKey.slice(5);
    const attributeId = attrIds.get(key);
    const def = defsByKey.get(key);
    if (!attributeId || !def) throw new Error(`atributo ${key} citado numa observação vigente não está em data/atributos.yaml`);
    const v = w.value as { state: "yes" | "no" | "not_applicable"; value?: string | number };
    const subject = w.subjectType === "property" ? { propertyId } : { roomTypeId: w.subjectId };
    const row = {
      state: v.state,
      valueEnum: v.state === "yes" && def.valueType === "enum" ? String(v.value) : null,
      valueNum: v.state === "yes" && def.valueType === "number" ? String(v.value) : null,
      claimId: w.id,
      updatedAt: now,
    };
    const where = and(eq(av.attributeId, attributeId), w.subjectType === "property" ? eq(av.propertyId, propertyId) : eq(av.roomTypeId, w.subjectId));
    const [cur] = await tx.select({ id: av.id }).from(av).where(where);
    if (cur) await tx.update(av).set(row).where(eq(av.id, cur.id));
    else await tx.insert(av).values({ attributeId, ...subject, ...row });
    kept.push(`${k}`);
  }
  const existing = await tx
    .select({ id: av.id, attributeId: av.attributeId, propertyId: av.propertyId, roomTypeId: av.roomTypeId })
    .from(av)
    .where(or(eq(av.propertyId, propertyId), roomIds.length ? inArray(av.roomTypeId, roomIds) : undefined));
  const keyById = new Map([...attrIds].map(([key, id]) => [id, key]));
  for (const e of existing) {
    const subjectId = e.propertyId ?? e.roomTypeId!;
    if (!kept.includes(`${subjectId}/attr:${keyById.get(e.attributeId)}`)) {
      await tx.delete(av).where(eq(av.id, e.id));
      ctx.bump("attribute_values_removed");
    }
  }

  // Links: um por (canal, quarto). Mantém o id quando só a URL muda (analytics e /ir/ usam o id).
  const bl = schema.bookingLink;
  const links = await tx.select().from(bl).where(eq(bl.propertyId, propertyId));
  const roomBySlug = new Map(rooms.map((r) => [r.slug, r.id]));
  const linkFields = [...groups.values()].filter((g) => g[0]!.fieldKey.startsWith("link:") && g[0]!.subjectType === "property");
  const keptLinks = new Set<string>();
  for (const g of linkFields) {
    const w = pickWinner(g);
    if (!w) continue;
    const [, channel, roomSlug] = w.fieldKey.split(":") as [string, "booking", string | undefined];
    const roomTypeId = roomSlug ? (roomBySlug.get(roomSlug) ?? null) : null;
    const v = w.value as { url: string; verifiedAt: string; utm?: boolean };
    const curated = day(v.verifiedAt);
    const cur = links.find((x) => x.channel === channel && x.roomTypeId === roomTypeId);
    // Mesma URL com checagem mais recente (ex.: ota.verify marcou quebrado depois): vale a checagem
    // mais recente, não a data da curadoria (ADR-0017). URL nova: vale a verificação da curadoria.
    const newer = cur && cur.url === v.url && cur.checkedAt && cur.checkedAt >= curated;
    const row = {
      url: v.url,
      utm: v.utm ?? false,
      claimId: w.id,
      updatedAt: now,
      ...(newer
        ? {}
        : {
            status: "ok" as const,
            verifiedAt: cur?.url === v.url && cur.verifiedAt && cur.verifiedAt > curated ? cur.verifiedAt : curated,
            checkedAt: curated,
          }),
    };
    if (cur) {
      await tx.update(bl).set(row).where(eq(bl.id, cur.id));
      keptLinks.add(cur.id);
    } else {
      const [ins] = await tx
        .insert(bl)
        .values({ propertyId, channel, roomTypeId, status: "ok", verifiedAt: curated, checkedAt: curated, ...row })
        .returning({ id: bl.id });
      keptLinks.add(ins!.id);
    }
  }
  for (const x of links)
    if (!keptLinks.has(x.id) && x.claimId) {
      await tx.delete(bl).where(eq(bl.id, x.id));
      ctx.bump("links_removed");
    }
}
