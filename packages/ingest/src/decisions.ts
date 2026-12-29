import { and, desc, eq, inArray, ne } from "drizzle-orm";
import { inWaves, resolveProperty, schema, type AnyDatabase } from "@qe/db";
import { MERGE_SOURCES, mergeSideKey, type MergeDecision, type MergeSource, type OpenMergeProposal, type OpenMergeProposalSide } from "@qe/content";
import { matchDestination } from "./merge";

/**
 * Decisões de junção da curadoria (`_juncoes.yaml`, ADR-0011, ADR-0029): o `curation:sync` grava
 * em `merge_decision` e o casamento aplica; o robô de PR lê as propostas abertas.
 */

export interface MergeDecisionsSyncInput {
  destination: string;
  /** SHA do commit que tem o arquivo. */
  sha: string;
  /** Do arquivo; `pending` é ignorado. */
  decisions: MergeDecision[];
  now?: Date;
  /** Faz tudo e desfaz no fim: prévia do que mudaria (exige usuário que escreve). */
  dryRun?: boolean;
  /**
   * Só aplica se `sha` for a última revisão da curadoria sincronizada no destino (`import_run` da
   * fonte `curadoria`): rodar de novo um commit antigo, já sincronizado, não traz de volta as
   * decisões dele. O `curation:sync` liga; a prévia não.
   */
  requireCurrentRevision?: boolean;
}

export interface MergeDecisionsSyncReport {
  /** Nada aplicado: o destino ainda não existe no banco, ou `sha` não é a revisão vigente. */
  skipped: false | "no_destination" | "stale_revision";
  /** Linhas legíveis: `+` decisão nova, `~` alterada, `-` removida, `=` junção feita. */
  changes: string[];
  counts: Record<string, number>;
}

class DryRun extends Error {}

/**
 * Grava as decisões do arquivo (as que saíram do arquivo saem da tabela) e roda o casamento do
 * destino, que aplica as decisões e resolve as hospedagens juntadas. Tudo numa transação. Rodar de
 * novo com o mesmo arquivo não muda nada.
 */
export async function syncMergeDecisions(db: AnyDatabase, input: MergeDecisionsSyncInput): Promise<MergeDecisionsSyncReport> {
  const now = input.now ?? new Date();
  const changes: string[] = [];
  const counts: Record<string, number> = {};
  const bump = (k: string, n = 1) => (counts[k] = (counts[k] ?? 0) + n);
  const log = (line: string) => changes.push(line);
  const t = schema.mergeDecision;
  try {
    const skipped = await db.transaction(async (tx) => {
      const [dest] = await tx.select({ id: schema.destination.id }).from(schema.destination).where(eq(schema.destination.slug, input.destination)).for("update");
      if (!dest) return "no_destination" as const;
      const destinationId = dest.id;
      if (input.requireCurrentRevision) {
        const [last] = await tx
          .select({ revision: schema.importRun.sourceRevision })
          .from(schema.importRun)
          .innerJoin(schema.source, eq(schema.source.id, schema.importRun.sourceId))
          .where(and(eq(schema.source.key, "curadoria"), eq(schema.importRun.destinationId, destinationId), eq(schema.importRun.status, "completed")))
          .orderBy(desc(schema.importRun.finishedAt))
          .limit(1);
        if (last?.revision !== input.sha) return "stale_revision" as const;
      }
      const wanted = new Map(input.decisions.filter((d) => d.decision !== "pending").map((d) => [`${mergeSideKey(d.a)}|${mergeSideKey(d.b)}`, d]));
      const existing = await tx.select().from(t).where(eq(t.destinationId, destinationId));
      const word = (d: string) => (d === "merge" ? "juntar" : "separar");
      for (const row of existing) {
        const key = `${row.sourceA}:${row.externalIdA}|${row.sourceB}:${row.externalIdB}`;
        const d = wanted.get(key);
        if (!d) {
          await tx.delete(t).where(eq(t.id, row.id));
          log(`- decisão ${word(row.decision)}: ${key.replace("|", " + ")}`);
          bump("decisions_removed");
        } else if (d.decision !== row.decision || d.by !== row.decidedBy || d.on !== row.decidedOn) {
          await tx.update(t).set({ decision: d.decision as "merge" | "separate", decidedBy: d.by!, decidedOn: d.on!, sourceRevision: input.sha, updatedAt: now }).where(eq(t.id, row.id));
          log(`~ decisão ${word(d.decision)}: ${key.replace("|", " + ")}`);
          bump("decisions_changed");
        }
        wanted.delete(key);
      }
      for (const [key, d] of wanted) {
        await tx.insert(t).values({
          destinationId,
          sourceA: d.a.source,
          externalIdA: d.a.externalId,
          sourceB: d.b.source,
          externalIdB: d.b.externalId,
          decision: d.decision as "merge" | "separate",
          decidedBy: d.by!,
          decidedOn: d.on!,
          sourceRevision: input.sha,
          createdAt: now,
          updatedAt: now,
        });
        log(`+ decisão ${word(d.decision)}: ${key.replace("|", " + ")}`);
        bump("decisions_added");
      }

      const merged = await matchDestination({ tx, destinationId, now, log, bump });
      const active = merged.size
        ? await tx
            .select({ id: schema.property.id })
            .from(schema.property)
            .where(and(inArray(schema.property.id, [...merged]), ne(schema.property.status, "merged")))
        : [];
      await inWaves(active, (p) => resolveProperty(tx, p.id, { now, bump }));
      if (input.dryRun) throw new DryRun();
      return false as const;
    });
    return { skipped, changes, counts };
  } catch (e) {
    if (e instanceof DryRun) return { skipped: false, changes, counts };
    throw e;
  }
}

const decidable = (source: string) => (MERGE_SOURCES as readonly string[]).includes(source);

interface ProposalSidePayload {
  externalRefId: string;
}

/**
 * Propostas de junção abertas do destino, como o robô de PR as escreve: cada lado com o registro
 * atual (fonte, id, nome, endereço do anúncio e sinais) e a hospedagem a que pertence hoje. O par
 * cujos dois lados já estão na mesma hospedagem fica de fora (o próximo casamento o supera), e o de
 * fonte desligada também: até a limpeza (`retireSources`), a proposta dela só segura o rascunho.
 * Só lê: o `qe_readonly` basta.
 */
export async function openMergeProposals(db: AnyDatabase, destination: string): Promise<OpenMergeProposal[]> {
  const [dest] = await db.select({ id: schema.destination.id }).from(schema.destination).where(eq(schema.destination.slug, destination));
  if (!dest) return [];
  const rows = await db
    .select({ id: schema.proposal.id, payload: schema.proposal.payload })
    .from(schema.proposal)
    .where(and(eq(schema.proposal.destinationId, dest.id), eq(schema.proposal.kind, "merge"), eq(schema.proposal.status, "open")));
  const payloads = rows.map((r) => r.payload as { rule: string; score: number; distanceM: number | null; a: ProposalSidePayload; b: ProposalSidePayload });
  const refIds = [...new Set(payloads.flatMap((p) => [p.a.externalRefId, p.b.externalRefId]))];
  if (!refIds.length) return [];
  const refs = await db
    .select({
      id: schema.externalRef.id,
      externalId: schema.externalRef.externalId,
      url: schema.externalRef.url,
      signals: schema.externalRef.signals,
      source: schema.source.key,
      propertyId: schema.property.id,
      propertyStatus: schema.property.status,
      propertySlug: schema.property.slug,
    })
    .from(schema.externalRef)
    .innerJoin(schema.source, eq(schema.source.id, schema.externalRef.sourceId))
    .innerJoin(schema.property, eq(schema.property.id, schema.externalRef.propertyId))
    .where(inArray(schema.externalRef.id, refIds));
  const byId = new Map(refs.map((r) => [r.id, r]));
  const side = (r: (typeof refs)[number]): OpenMergeProposalSide => {
    const s = r.signals ?? {};
    return {
      source: r.source as MergeSource,
      externalId: r.externalId,
      ...(s.name ? { name: s.name } : {}),
      ...(r.url ? { url: r.url } : {}),
      propertyStatus: r.propertyStatus,
      propertySlug: r.propertySlug,
      ...(s.address ? { address: s.address } : {}),
      ...(s.phone ? { phone: s.phone } : {}),
      ...(s.website ? { website: s.website } : {}),
      ...(s.cnpj ? { cnpj: s.cnpj } : {}),
      ...(s.location ? { location: s.location } : {}),
    };
  };
  const out: OpenMergeProposal[] = [];
  for (const p of payloads) {
    const a = byId.get(p.a.externalRefId);
    const b = byId.get(p.b.externalRefId);
    if (!a || !b || a.propertyId === b.propertyId || !decidable(a.source) || !decidable(b.source)) continue;
    out.push({ rule: p.rule, score: Number(p.score), distanceM: p.distanceM ?? null, a: side(a), b: side(b) });
  }
  return out;
}
