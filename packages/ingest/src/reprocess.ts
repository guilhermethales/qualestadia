import { and, eq, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import { inWaves, lockDestination, RESOLVER_REVISION, resolveProperty, schema, type AnyDatabase } from "@qe/db";
import { canonical, kindFromLabel, sha256, type AdapterKey } from "@qe/sources";

/**
 * Reprocessamento quando as regras mudam sem que as fontes mudem (`RESOLVER_REVISION`, ADR-0032).
 * Roda sem coleta: o `sweeper.reconcile` chama em todo ambiente, inclusive no staging com
 * `QE_COLLECT=off`, e `pnpm qe resolve <destino>` faz o mesmo à mão.
 *
 * Para cada hospedagem do destino com revisão menor:
 * 1. Refaz a afirmação de tipo de cada fonte pelo rótulo guardado no bruto (`fields.kindLabel` do
 *    `raw.record` mais recente do anúncio), com as regras de hoje (`kindFromLabel`). Mudou: encerra a
 *    vigente e grava a nova, com a mesma data de observação; o rótulo genérico ("hotel" do Overture,
 *    "Hotel" do Booking) só encerra. Sem bruto, a afirmação fica como está.
 * 2. Resolve de novo e marca a revisão atual.
 */

/** Fontes de coleta com rótulo de tipo no bruto. Curadoria e proprietário não passam por aqui. */
const LABELED_SOURCES: AdapterKey[] = ["booking_coleta", "airbnb_coleta", "cadastur", "overture"];

export interface ReprocessReport {
  destination: string;
  properties: number;
  kindClaimsChanged: number;
  kindClaimsClosed: number;
  kindChanged: number;
  dryRun: boolean;
}

class DryRun extends Error {
  constructor(readonly report: ReprocessReport) {
    super("dry-run");
  }
}

/** Destinos com hospedagem resolvida por regra anterior (sem as juntadas e as fictícias). */
export async function staleDestinations(db: AnyDatabase): Promise<string[]> {
  const rows = await db
    .selectDistinct({ slug: schema.destination.slug })
    .from(schema.property)
    .innerJoin(schema.destination, eq(schema.destination.id, schema.property.destinationId))
    .where(and(lt(schema.property.resolverRevision, RESOLVER_REVISION), ne(schema.property.status, "merged"), eq(schema.property.isDemo, false)));
  return rows.map((r) => r.slug).sort();
}

export async function reprocessDestination(
  db: AnyDatabase,
  input: { destination: string; now: Date; dryRun?: boolean; log?: (line: string) => void },
): Promise<ReprocessReport> {
  const { now } = input;
  const log = input.log ?? (() => {});
  try {
    return await db.transaction(async (tx) => {
      // A mesma trava do importador, do `curation.sync` e da publicação.
      const dest = await lockDestination(tx, input.destination);
      const p = schema.property;
      const stale = await tx
        .select({ id: p.id, kind: p.kind })
        .from(p)
        .where(and(eq(p.destinationId, dest.id), lt(p.resolverRevision, RESOLVER_REVISION), ne(p.status, "merged"), eq(p.isDemo, false)));
      const report: ReprocessReport = { destination: input.destination, properties: stale.length, kindClaimsChanged: 0, kindClaimsClosed: 0, kindChanged: 0, dryRun: !!input.dryRun };
      if (!stale.length) return report;
      const ids = stale.map((s) => s.id);

      // 1. Afirmações de tipo pelo bruto.
      const c = schema.claim;
      const rr = schema.rawRecord;
      const claims = await tx
        .select({
          id: c.id,
          subjectId: c.subjectId,
          value: c.value,
          sourceId: c.sourceId,
          sourceKey: schema.source.key,
          externalRefId: c.externalRefId,
          evidenceId: c.evidenceId,
          sourceRevision: c.sourceRevision,
          observedAt: c.observedAt,
          runId: c.runId,
          label: sql<string | null>`(
            select ${rr.payload} -> 'fields' ->> 'kindLabel' from ${rr}
            where ${rr.sourceId} = ${c.sourceId} and ${rr.externalId} = ${schema.externalRef.externalId}
            order by ${rr.fetchedAt} desc limit 1)`,
        })
        .from(c)
        .innerJoin(schema.source, eq(schema.source.id, c.sourceId))
        .innerJoin(schema.externalRef, eq(schema.externalRef.id, c.externalRefId))
        .where(
          and(
            eq(c.subjectType, "property"),
            inArray(c.subjectId, ids),
            eq(c.fieldKey, "core:kind"),
            eq(c.decision, "accepted"),
            isNull(c.validTo),
            inArray(schema.source.key, LABELED_SOURCES),
          ),
        );
      const closes: string[] = [];
      const inserts: (typeof c.$inferInsert)[] = [];
      for (const cl of claims) {
        if (cl.label === null) continue;
        const next = kindFromLabel(cl.sourceKey as AdapterKey, cl.label);
        const current = (cl.value as { kind?: string }).kind;
        if (next === current) continue;
        closes.push(cl.id);
        if (!next) {
          report.kindClaimsClosed++;
          continue;
        }
        report.kindClaimsChanged++;
        const value = { kind: next };
        inserts.push({
          subjectType: "property",
          subjectId: cl.subjectId,
          fieldKey: "core:kind",
          value: JSON.parse(canonical(value)),
          valueHash: sha256(value),
          sourceId: cl.sourceId,
          externalRefId: cl.externalRefId,
          evidenceId: cl.evidenceId,
          // Mesma leitura da fonte, regra nova: a chave da revisão não pode repetir a da vigente.
          sourceRevision: `${cl.sourceRevision}#resolver-${RESOLVER_REVISION}`,
          observedAt: cl.observedAt,
          decision: "accepted",
          validFrom: now,
          runId: cl.runId,
        });
      }
      if (closes.length) await tx.update(c).set({ validTo: now }).where(inArray(c.id, closes));
      if (inserts.length) await tx.insert(c).values(inserts);

      // 2. Resolução e revisão.
      await inWaves(stale, (s) => resolveProperty(tx, s.id, { now }));
      await tx.update(p).set({ resolverRevision: RESOLVER_REVISION }).where(inArray(p.id, ids));
      const after = new Map((await tx.select({ id: p.id, kind: p.kind }).from(p).where(inArray(p.id, ids))).map((r) => [r.id, r.kind]));
      report.kindChanged = stale.filter((s) => after.get(s.id) !== s.kind).length;
      log(
        `${input.destination}: ${report.properties} hospedagem(ns) resolvidas de novo (revisão ${RESOLVER_REVISION}); ` +
          `${report.kindClaimsChanged} afirmação(ões) de tipo refeitas e ${report.kindClaimsClosed} encerradas pelo rótulo do bruto; ${report.kindChanged} mudaram de tipo`,
      );
      if (input.dryRun) throw new DryRun(report);
      return report;
    });
  } catch (e) {
    if (e instanceof DryRun) return e.report;
    throw e;
  }
}

