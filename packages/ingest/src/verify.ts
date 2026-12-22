import { and, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import type { AmenityMap } from "@qe/content";
import { lockDestination, schema, type AnyDatabase } from "@qe/db";
import { LINK_MAX_AGE_DAYS } from "@qe/domain";
import { VERIFY_REVISION_PREFIX, type ExternalRecord, type ListingReader, type SourceBatch } from "@qe/sources";
import { importBatch, type ImportReport } from "./import";

/**
 * `ota.verify` (ADR-0017, docs/arquitetura.md §4.9): relê a página de cada anúncio vinculado a uma
 * hospedagem do destino e importa o que leu, pelo mesmo importador da descoberta.
 *
 * - **Leu** (página do mesmo anúncio): o lote (modo `verify`) grava as observações com a data de
 *   hoje. A resolução renova o `verified_at` do link e atualiza comodidades e quartos; comodidade que
 *   sumiu do anúncio volta a "a confirmar".
 * - **Saiu do ar** (404/410): o link fica `broken` e sai do site na próxima publicação. Se anúncios
 *   demais somem na mesma rodada, nada muda (é mais provável bloqueio do que saída em massa).
 * - **Não deu para ler** (erro, bloqueio, página de outro anúncio): nada muda. Sem leitura há mais de
 *   14 dias, o link sai do site sozinho (`withCurrentListingData`). Leituras seguidas sem sucesso param a
 *   rodada: a fonte está bloqueando.
 *
 * Cada link é relido quando a última checagem tem `staleAfterDays` dias ou mais. Com o job diário,
 * cada link é lido uma vez por semana e, se a leitura falhar, tenta de novo nos dias seguintes, bem
 * antes de vencer.
 */

export type VerifiableSource = "booking_coleta" | "airbnb_coleta";

export const VERIFY_DEFAULTS = {
  /** Idade (em dias) da última checagem a partir da qual o link é relido. */
  staleAfterDays: 6,
  /** Leituras seguidas sem sucesso (erro, bloqueio) que param a rodada. */
  maxConsecutiveFailures: 10,
  /** Fração máxima de anúncios fora do ar numa rodada (acima disso, nenhum vira `broken`). */
  maxGoneRate: 0.2,
  /** Até este número de anúncios fora do ar, a fração não é conferida (rodada pequena). */
  goneAlwaysTrusted: 3,
} as const;

export interface VerifyPlanItem {
  linkId: string;
  externalRefId: string;
  externalId: string;
  propertyId: string;
  status: "ok" | "broken" | "unknown";
  verifiedAt: Date | null;
  checkedAt: Date | null;
}

export interface PlanInput {
  destination: string;
  source: VerifiableSource;
  now?: Date;
  staleAfterDays?: number;
  /** Relê todos os links, mesmo os checados há pouco. */
  all?: boolean;
  limit?: number;
}

const DAY_MS = 86_400_000;

/**
 * Links a reler: de anúncios da fonte (com `external_ref`) ligados a hospedagens em rascunho ou
 * publicadas do destino, cuja última checagem (sucesso, ou `broken`) é do dia `hoje − staleAfterDays`
 * ou anterior. Os mais antigos primeiro: se a rodada parar, os mais perto de vencer já foram lidos.
 */
export async function planVerification(db: AnyDatabase, input: PlanInput): Promise<VerifyPlanItem[]> {
  const now = input.now ?? new Date();
  const staleAfterDays = input.staleAfterDays ?? VERIFY_DEFAULTS.staleAfterDays;
  if (staleAfterDays < 1 || staleAfterDays >= LINK_MAX_AGE_DAYS) throw new Error(`staleAfterDays deve ficar entre 1 e ${LINK_MAX_AGE_DAYS - 1}`);
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  // Checado no dia D (qualquer hora) e D ≤ hoje − staleAfterDays  ⇔  checado antes do início de hoje − staleAfterDays + 1.
  const cutoff = new Date(today - (staleAfterDays - 1) * DAY_MS);
  const bl = schema.bookingLink;
  const er = schema.externalRef;
  const p = schema.property;
  const lastCheck = sql<Date | null>`greatest(${bl.verifiedAt}, ${bl.checkedAt})`;
  const rows = await db
    .select({
      linkId: bl.id,
      externalRefId: er.id,
      externalId: er.externalId,
      propertyId: bl.propertyId,
      status: bl.status,
      verifiedAt: bl.verifiedAt,
      checkedAt: bl.checkedAt,
    })
    .from(bl)
    .innerJoin(er, eq(er.id, bl.externalRefId))
    .innerJoin(schema.source, and(eq(schema.source.id, er.sourceId), eq(schema.source.key, input.source)))
    .innerJoin(p, eq(p.id, bl.propertyId))
    .innerJoin(schema.destination, eq(schema.destination.id, p.destinationId))
    .where(
      and(
        eq(schema.destination.slug, input.destination),
        inArray(p.status, ["draft", "published"]),
        // Data como texto: numa expressão SQL crua, o postgres.js não converte `Date` sozinho.
        input.all ? undefined : or(isNull(lastCheck), lt(lastCheck, sql`${cutoff.toISOString()}::timestamptz`)),
      ),
    )
    .orderBy(sql`${lastCheck} asc nulls first`, er.externalId)
    .limit(input.limit ?? 100_000);
  return rows;
}

export interface VerifyInput extends PlanInput {
  destinationName: string;
  amenities: AmenityMap;
  /** Abre o leitor da fonte só se houver o que ler (o do Booking sobe um Chrome). */
  openReader: () => Promise<ListingReader>;
  maxConsecutiveFailures?: number;
  maxGoneRate?: number;
  log?: (line: string) => void;
}

export interface VerifyReport {
  source: VerifiableSource;
  destination: string;
  planned: number;
  read: { ok: number; gone: number; unavailable: number; blocked: number };
  /** A rodada parou antes do fim (leituras seguidas sem sucesso). */
  aborted: boolean;
  /** Links marcados `broken` nesta rodada. */
  broken: number;
  /** Anúncios fora do ar demais na mesma rodada: nenhum virou `broken`. */
  goneSuspicious: boolean;
  /** Lote importado com as páginas lidas (null = nenhuma página lida). */
  import: ImportReport | null;
  /** Algo mudou nas tabelas internas: a próxima publicação do destino leva ao site. */
  changed: boolean;
  errors: string[];
}

/** Mesmo instante (em ms, a precisão do JS) ou os dois nulos. Data como texto: ver `planVerification`. */
function sameInstant(column: typeof schema.bookingLink.verifiedAt | typeof schema.bookingLink.checkedAt, at: Date | null) {
  return at ? sql`date_trunc('milliseconds', ${column}) = ${at.toISOString()}::timestamptz` : isNull(column);
}

export async function verifyListings(db: AnyDatabase, input: VerifyInput): Promise<VerifyReport> {
  const startedAt = input.now ?? new Date();
  const log = input.log ?? (() => {});
  const plan = await planVerification(db, { ...input, now: startedAt });
  const report: VerifyReport = {
    source: input.source,
    destination: input.destination,
    planned: plan.length,
    read: { ok: 0, gone: 0, unavailable: 0, blocked: 0 },
    aborted: false,
    broken: 0,
    goneSuspicious: false,
    import: null,
    changed: false,
    errors: [],
  };
  if (!plan.length) return report;

  const maxConsecutive = input.maxConsecutiveFailures ?? VERIFY_DEFAULTS.maxConsecutiveFailures;
  const records: ExternalRecord[] = [];
  const gone: (VerifyPlanItem & { reason: string })[] = [];
  let consecutive = 0;
  const reader = await input.openReader();
  try {
    for (const [i, item] of plan.entries()) {
      const r = await reader.read(item.externalId);
      if (r.status === "ok") {
        records.push(r.record);
        report.read.ok++;
        consecutive = 0;
      } else if (r.status === "gone") {
        gone.push({ ...item, reason: r.reason });
        report.read.gone++;
        consecutive = 0;
      } else {
        report.read.unavailable++;
        if (r.blocked) report.read.blocked++;
        if (report.errors.length < 20) report.errors.push(`${item.externalId}: ${r.reason}`);
        if (++consecutive >= maxConsecutive) {
          report.aborted = true;
          log(`  ${input.source}: ${consecutive} leituras seguidas sem sucesso; rodada interrompida em ${i + 1}/${plan.length}`);
          break;
        }
      }
      if ((i + 1) % 25 === 0) log(`  ${input.source}: ${i + 1}/${plan.length} lidos (ok ${report.read.ok}, fora do ar ${report.read.gone}, sem leitura ${report.read.unavailable})`);
    }
  } finally {
    await reader.close();
  }
  const meter = reader.meter.summary();

  const now = input.now ?? new Date();
  if (records.length) {
    const batch: SourceBatch = {
      source: input.source,
      destination: input.destination,
      revision: `${VERIFY_REVISION_PREFIX}${startedAt.toISOString()}`,
      mode: "verify",
      collectedAt: startedAt.toISOString(),
      complete: !report.aborted,
      meter,
      records,
      notes: [`ota.verify: ${records.length}/${plan.length} anúncios relidos`],
    };
    report.import = await importBatch(db, { batch, destinationName: input.destinationName, amenities: input.amenities, now });
    if (report.import.status === "promoted") report.changed = true;
  }

  // Anúncios fora do ar: o link fica `broken` (e a checagem, de hoje). Muitos de uma vez = suspeita.
  const attempted = report.read.ok + report.read.gone + report.read.unavailable;
  const goneLimit = Math.max(VERIFY_DEFAULTS.goneAlwaysTrusted, (input.maxGoneRate ?? VERIFY_DEFAULTS.maxGoneRate) * attempted);
  await db.transaction(async (tx) => {
    const runId = report.import?.runId ?? null;
    if (gone.length > goneLimit) {
      report.goneSuspicious = true;
      await tx.insert(schema.jobEvent).values({
        runId,
        job: "ota.verify",
        level: "error",
        message: `${gone.length} de ${attempted} anúncios fora do ar em ${input.source}: nenhum link marcado como quebrado (suspeita de bloqueio)`,
        data: { source: input.source, destination: input.destination, sample: gone.slice(0, 20).map((g) => ({ externalId: g.externalId, reason: g.reason })) },
        createdAt: now,
      });
    } else if (gone.length) {
      await lockDestination(tx, input.destination);
      // Só marca o link que ainda é o do plano: se durante a rodada ele trocou de anúncio (curadoria,
      // resolução) ou foi checado de novo, o 404 lido é de outra coisa e não vale para ele.
      const bl = schema.bookingLink;
      const marked: typeof gone = [];
      for (const g of gone) {
        const [row] = await tx
          .update(bl)
          .set({ status: "broken", checkedAt: now, updatedAt: now })
          .where(and(eq(bl.id, g.linkId), eq(bl.externalRefId, g.externalRefId), sameInstant(bl.verifiedAt, g.verifiedAt), sameInstant(bl.checkedAt, g.checkedAt)))
          .returning({ id: bl.id });
        if (row) marked.push(g);
      }
      report.broken = marked.length;
      if (marked.length) report.changed = true;
      if (marked.length < gone.length)
        log(`  ${input.source}: ${gone.length - marked.length} link(s) mudaram durante a rodada; o 404 não vale para eles`);
      if (marked.length)
        await tx.insert(schema.jobEvent).values(
          marked.map((g) => ({
            runId,
            job: "ota.verify",
            level: "warn",
            subjectType: "booking_link",
            subjectId: g.linkId,
            message: `anúncio fora do ar: ${input.source}:${g.externalId}`,
            data: { reason: g.reason, propertyId: g.propertyId, previousStatus: g.status },
            createdAt: now,
          })),
        );
    }
    await tx.insert(schema.jobEvent).values({
      runId,
      job: "ota.verify",
      level: report.aborted || report.import?.status === "held" ? "warn" : "info",
      message: `ota.verify ${input.source} em ${input.destination}: ${report.read.ok} lidos, ${report.read.gone} fora do ar, ${report.read.unavailable} sem leitura de ${plan.length}${report.aborted ? " (interrompida)" : ""}`,
      data: { ...report, import: report.import ? { status: report.import.status, runId: report.import.runId, gateFailures: report.import.gateFailures } : null, meter },
      createdAt: now,
    });
  });
  return report;
}
