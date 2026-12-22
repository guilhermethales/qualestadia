import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { schema, type AnyDatabase } from "@qe/db";
import { pickPriceStays, priceSampleValidUntil, priceStayCandidates, stayToday, type Occupancy, type PriceStay } from "@qe/domain";
import { POLICIES, allowsField, type MeterSummary, type PriceReader } from "@qe/sources";
import type { VerifiableSource } from "./verify";

/**
 * `price.collect` (ADR-0027, docs/arquitetura.md §4.8): busca com datas em rodízio e grava uma
 * amostra (`price_quote`) por anúncio já vinculado a uma hospedagem do destino. Anúncio que a busca
 * traz e o destino não conhece é ignorado (a descoberta é outro job).
 *
 * - Cada rodada escolhe, por ocupação do destino, 1 estadia de fim de semana e 2 de dia de semana nos
 *   próximos 60 dias: as coletadas em menos dias primeiro (`pickPriceStays`).
 * - A amostra vale 14 dias e nunca depois do check-in. Coleta que falha não apaga nada.
 * - Antes de coletar, apaga as amostras da fonte no destino vencidas há mais de 7 dias (`price.expire`).
 * - Busca que parou no meio sem trazer nada interrompe a rodada (a fonte está bloqueando).
 */

export const PRICE_DEFAULTS = {
  /** Amostras vencidas há mais que isto são apagadas. */
  keepExpiredDays: 7,
} as const;

const DAY_MS = 86_400_000;

export interface PriceCollectInput {
  destination: string;
  source: VerifiableSource;
  /** Ocupações do destino (`destino.yaml › precos.ocupacoes`). */
  occupancies: Occupancy[];
  /** Abre o leitor só se houver anúncio vinculado. */
  openReader: () => Promise<PriceReader>;
  now?: Date;
  /** Estadias a buscar no lugar do rodízio (teste, coleta manual). */
  stays?: PriceStay[];
  /** Busca e conta, sem gravar nem apagar. */
  dryRun?: boolean;
  log?: (line: string) => void;
}

export interface PriceSearchReport extends Occupancy {
  checkin: string;
  checkout: string;
  kind: PriceStay["kind"];
  /** Anúncios com preço na busca. */
  found: number;
  /** Desses, os vinculados a hospedagens do destino. */
  matched: number;
  complete: boolean;
}

export interface PriceCollectReport {
  source: VerifiableSource;
  destination: string;
  linked: number;
  expired: number;
  searches: PriceSearchReport[];
  written: number;
  /** A rodada parou: uma busca não foi até o fim e não trouxe nada. */
  aborted: boolean;
  /** Nenhum anúncio com preço em nenhuma busca: provável bloqueio ou página nova. */
  empty: boolean;
  meter: MeterSummary | null;
}

/** Instante da última amostra da fonte no destino (para não coletar duas vezes no mesmo dia). */
export async function lastPriceCollection(db: AnyDatabase, source: VerifiableSource, destination: string): Promise<Date | null> {
  const [row] = await db
    .select({ at: sql<Date | null>`max(${schema.priceQuote.collectedAt})` })
    .from(schema.priceQuote)
    .innerJoin(schema.externalRef, eq(schema.externalRef.id, schema.priceQuote.externalRefId))
    .innerJoin(schema.source, and(eq(schema.source.id, schema.externalRef.sourceId), eq(schema.source.key, source)))
    .innerJoin(schema.property, eq(schema.property.id, schema.externalRef.propertyId))
    .innerJoin(schema.destination, and(eq(schema.destination.id, schema.property.destinationId), eq(schema.destination.slug, destination)));
  return row?.at ? new Date(row.at) : null;
}

/** Já houve coleta hoje (dia de Brasília). */
export async function pricesCollectedToday(db: AnyDatabase, source: VerifiableSource, destination: string, now = new Date()): Promise<boolean> {
  const last = await lastPriceCollection(db, source, destination);
  return !!last && stayToday(last) === stayToday(now);
}

/** Anúncios da fonte ligados a hospedagens do destino (rascunho ou publicadas), por id externo. */
async function linkedListings(db: AnyDatabase, source: VerifiableSource, destination: string) {
  const er = schema.externalRef;
  const rows = await db
    .selectDistinct({ refId: er.id, externalId: er.externalId, roomTypeId: er.roomTypeId })
    .from(er)
    .innerJoin(schema.source, and(eq(schema.source.id, er.sourceId), eq(schema.source.key, source)))
    .innerJoin(schema.bookingLink, eq(schema.bookingLink.externalRefId, er.id))
    .innerJoin(schema.property, eq(schema.property.id, schema.bookingLink.propertyId))
    .innerJoin(schema.destination, and(eq(schema.destination.id, schema.property.destinationId), eq(schema.destination.slug, destination)))
    .where(inArray(schema.property.status, ["draft", "published"]));
  return new Map(rows.map((r) => [r.externalId, r]));
}

/** Em quantos dias cada estadia já foi coletada, com amostra ainda válida, por ocupação. */
async function stayCounts(db: AnyDatabase, refIds: string[], now: Date): Promise<Map<string, Map<string, number>>> {
  const pq = schema.priceQuote;
  const rows = refIds.length
    ? await db
        .select({
          checkin: pq.checkin,
          checkout: pq.checkout,
          adults: pq.adults,
          children: pq.children,
          days: sql<number>`count(distinct (${pq.collectedAt} at time zone 'America/Sao_Paulo')::date)::int`,
        })
        .from(pq)
        .where(and(inArray(pq.externalRefId, refIds), eq(pq.kind, "quote"), sql`${pq.validUntil} > ${now.toISOString()}::timestamptz`))
        .groupBy(pq.checkin, pq.checkout, pq.adults, pq.children)
    : [];
  const out = new Map<string, Map<string, number>>();
  for (const r of rows) {
    const occ = `${r.adults}/${r.children}`;
    if (!out.has(occ)) out.set(occ, new Map());
    out.get(occ)!.set(`${r.checkin}/${r.checkout}`, Number(r.days));
  }
  return out;
}

export async function collectPrices(db: AnyDatabase, input: PriceCollectInput): Promise<PriceCollectReport> {
  const now = input.now ?? new Date();
  const log = input.log ?? (() => {});
  const { source, destination } = input;
  if (!allowsField(POLICIES[source], "price:quote")) throw new Error(`fonte ${source} sem publicar_preco na política (ADR-0018)`);
  const report: PriceCollectReport = { source, destination, linked: 0, expired: 0, searches: [], written: 0, aborted: false, empty: false, meter: null };

  const linked = await linkedListings(db, source, destination);
  report.linked = linked.size;
  const refIds = [...new Set([...linked.values()].map((l) => l.refId))];

  // `price.expire`: amostras da fonte no destino vencidas há mais de 7 dias.
  if (!input.dryRun && refIds.length) {
    const pq = schema.priceQuote;
    const removed = await db
      .delete(pq)
      .where(and(inArray(pq.externalRefId, refIds), lt(pq.validUntil, new Date(now.getTime() - PRICE_DEFAULTS.keepExpiredDays * DAY_MS))))
      .returning({ id: pq.id });
    report.expired = removed.length;
  }
  if (!linked.size) return report;

  const counts = await stayCounts(db, refIds, now);
  const candidates = priceStayCandidates(stayToday(now));
  const reader = await input.openReader();
  try {
    outer: for (const occ of input.occupancies) {
      const stays = input.stays ?? pickPriceStays(candidates, counts.get(`${occ.adults}/${occ.children}`) ?? new Map());
      for (const stay of stays) {
        const { reads, complete } = await reader.search({ checkin: stay.checkin, checkout: stay.checkout, ...occ });
        const validUntil = priceSampleValidUntil(now, stay.checkin);
        const rows: (typeof schema.priceQuote.$inferInsert)[] = [];
        const seen = new Set<string>();
        for (const r of reads) {
          const l = linked.get(r.externalId);
          if (!l || seen.has(l.refId)) continue;
          seen.add(l.refId);
          rows.push({
            externalRefId: l.refId,
            roomTypeId: l.roomTypeId,
            kind: "quote",
            checkin: stay.checkin,
            checkout: stay.checkout,
            adults: occ.adults,
            children: occ.children,
            amountMin: r.total,
            per: "total",
            currency: "BRL",
            taxesIncluded: r.taxesIncluded,
            collectedAt: now,
            validUntil,
          });
        }
        if (rows.length && !input.dryRun) {
          const inserted = await db.insert(schema.priceQuote).values(rows).onConflictDoNothing().returning({ id: schema.priceQuote.id });
          report.written += inserted.length;
        } else if (input.dryRun) report.written += rows.length;
        report.searches.push({ ...stay, ...occ, found: reads.length, matched: rows.length, complete });
        log(`  ${source} ${stay.checkin}→${stay.checkout} (${stay.kind}), ${occ.adults} adultos${occ.children ? ` e ${occ.children} crianças` : ""}: ${reads.length} com preço, ${rows.length} vinculados`);
        if (!complete && !reads.length) {
          report.aborted = true;
          log(`  ${source}: busca interrompida sem resultado; rodada parada (provável bloqueio)`);
          break outer;
        }
      }
    }
  } finally {
    await reader.close();
  }
  report.meter = reader.meter.summary();
  report.empty = report.searches.length > 0 && report.searches.every((s) => s.found === 0);

  if (!input.dryRun) {
    const level = report.empty || report.aborted ? "error" : "info";
    await db.insert(schema.jobEvent).values({
      job: "price.collect",
      level,
      message: `price.collect ${source} em ${destination}: ${report.written} amostras de ${report.searches.length} buscas${report.empty ? " (nenhum preço lido)" : ""}${report.aborted ? " (interrompida)" : ""}`,
      data: { ...report, meter: report.meter ? { requests: report.meter.requests, failures: report.meter.failures, blocks: report.meter.blocks } : null },
      createdAt: now,
    });
  }
  return report;
}

