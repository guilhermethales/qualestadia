import { and, asc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { MAX_PHOTOS_PER_PROPERTY } from "@qe/domain";
import { schema, tryLockPropertyMedia, type AnyDatabase } from "@qe/db";
import { FetchError, Meter, POLICIES, fetchChecked, type MediaReader, type MeterSummary, type PhotoRef } from "@qe/sources";
import { MAX_BYTES, NEAR_DUPLICATE_BITS, hammingDistance, inspectImage } from "./image";
import { storageKeyFor, type MediaStore } from "./store";

/**
 * `media.ingest` (ADR-0009, ADR-0039, docs/arquitetura.md §5): para cada hospedagem com menos fotos
 * aprovadas que o teto (`MAX_PHOTOS_PER_PROPERTY`), lê a página de cada anúncio vinculado (Booking
 * antes do Airbnb, pela precedência de mídia), baixa as fotos novas, confere, deduplica, envia ao R2
 * e grava o `media_asset` com a origem (fonte e URL) e o crédito. Foto que passa é aprovada sem
 * revisão manual. Foto repetida, pequena ou grande demais fica oculta com o motivo e a origem, para
 * não ser baixada de novo.
 *
 * Primeiro as que estão abaixo do mínimo de publicação (sem elas, a ficha não vai ao ar); depois, até
 * `topUpLimit` por rodada, as que já têm o mínimo e ainda não têm o teto (as que pararam no teto antigo,
 * de 15, completam aos poucos).
 *
 * Falha de leitura ou de download não muda nada: a hospedagem volta na próxima rodada. Hospedagem
 * cujo anúncio foi lido e que continua sem o teto (o anúncio tem poucas fotos) só volta depois da
 * espera (`property.media_checked_at`): 7 dias abaixo do mínimo, 30 com o mínimo. O worker dispara a
 * rodada a cada mudança no destino, e ela não relê os mesmos anúncios toda vez.
 */

/** Dias até reler os anúncios de quem continua abaixo do mínimo de fotos (§4.9: semanal). */
export const MEDIA_RECHECK_DAYS = 7;

/** Dias até reler, para completar as fotos, quem já tem o mínimo e ainda não tem o teto (ADR-0039). */
export const MEDIA_TOP_UP_RECHECK_DAYS = 30;

/** Hospedagens com o mínimo e sem o teto atendidas por rodada, depois das que estão abaixo do mínimo. */
export const MEDIA_TOP_UP_PER_RUN = 100;

export type MediaSourceKey = "booking_coleta" | "airbnb_coleta";
const SOURCES: MediaSourceKey[] = ["booking_coleta", "airbnb_coleta"];

/** Máximo de fotos aprovadas por hospedagem, somando as fontes (o portão pede 3). Regra em `@qe/domain`. */
export { MAX_PHOTOS_PER_PROPERTY };

const CREDIT: Record<MediaSourceKey, string> = {
  booking_coleta: "Foto: Booking.com",
  airbnb_coleta: "Foto: Airbnb",
};

export interface MediaIngestInput {
  /** Slug do destino. */
  destination: string;
  /** Mínimo de fotos do portão de publicação (`publicacao_minima.fotos`). */
  minimum: number;
  /** Abre o leitor de fotos de cada fonte (só quando a fonte for usada). */
  readers: Partial<Record<MediaSourceKey, () => Promise<MediaReader>>>;
  store: MediaStore;
  /** Baixa um arquivo (padrão: fetch com limite de tempo). */
  download?: (url: string) => Promise<Uint8Array>;
  /** Processa no máximo n hospedagens (as que têm Booking e Airbnb primeiro, depois só Booking). */
  limit?: number;
  /** Dias até reler quem já teve anúncio lido e continua abaixo do mínimo (padrão 7; 0 = todos). */
  recheckAfterDays?: number;
  /** Dias até reler quem já tem o mínimo e ainda não tem o teto (padrão 30; 0 = todos). */
  topUpRecheckAfterDays?: number;
  /** Quantas das que já têm o mínimo entram por rodada (padrão `MEDIA_TOP_UP_PER_RUN`). */
  topUpLimit?: number;
  now?: () => Date;
  /** Lê e baixa, mas não envia nem grava. */
  dryRun?: boolean;
  /** Hospedagens processadas ao mesmo tempo (§5: 4). As páginas de uma fonte são lidas uma por vez. */
  concurrency?: number;
  log?: (line: string) => void;
}

export interface PropertyMediaResult {
  propertyId: string;
  name: string;
  before: number;
  approved: number;
  hidden: Record<string, number>;
  failures: string[];
  after: number;
  /** Não processada: outra rodada está com ela ou acabou de ler os anúncios dela, foi juntada ou fechada, ou já chegou ao teto. */
  skipped?: "locked" | "inactive" | "done";
}

export interface MediaIngestReport {
  /** Abaixo do mínimo e na vez (nunca lidas, ou lidas há `recheckAfterDays` ou mais). */
  candidates: number;
  /** Abaixo do mínimo, mas lidas há menos de `recheckAfterDays`: esperam. */
  waiting: number;
  /** Com o mínimo e sem o teto: na vez (`due`), atendidas nesta rodada (`selected`) e esperando os 30 dias. */
  topUp: { due: number; selected: number; waiting: number };
  properties: PropertyMediaResult[];
  uploads: number;
  megabytes: number;
  meters: MeterSummary[];
}

interface Existing {
  originUrl: string | null;
  contentHash: string | null;
  perceptualHash: string | null;
  status: "pending" | "approved" | "hidden";
  position: number | null;
}

/** Texto alternativo: legenda da fonte; senão o cômodo; senão "Foto n de <hospedagem>". */
export function altFor(photo: PhotoRef, propertyName: string, ordinal: number): string {
  if (photo.caption) return photo.caption;
  if (photo.area) return `${photo.area} em ${propertyName}`;
  return `Foto ${ordinal} de ${propertyName}`;
}

/** Arquivo maior que o teto: a foto fica oculta, sem baixar o resto. */
export class TooLargeError extends Error {}

/** Lê o corpo contando os bytes e para assim que passa do teto (sem carregar o arquivo inteiro). */
export async function readLimited(res: Response, max = MAX_BYTES): Promise<Uint8Array> {
  const declared = Number(res.headers.get("content-length"));
  if (declared > max) {
    await res.body?.cancel().catch(() => {});
    throw new TooLargeError(`${declared} bytes declared`);
  }
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      throw new TooLargeError(`more than ${max} bytes`);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

async function defaultDownload(meter: Meter, url: string): Promise<Uint8Array> {
  // JPEG primeiro: o CDN do Airbnb responde AVIF a quem aceita AVIF, e o original guardado deve abrir em qualquer lugar.
  const res = await fetchChecked(url, meter, { headers: { Accept: "image/jpeg,image/png;q=0.9,image/webp;q=0.8,*/*;q=0.5" } }, { timeoutMs: 60_000 });
  let bytes: Uint8Array;
  try {
    bytes = await readLimited(res);
  } catch (e) {
    if (e instanceof TooLargeError) {
      meter.ok(0);
      throw e;
    }
    meter.fail(`body: ${(e as Error).message} ${url}`);
    throw new FetchError((e as Error).message, { cause: e });
  }
  meter.ok(bytes.byteLength);
  return bytes;
}

/** Fila por fonte: uma página por vez (o Booking usa um navegador só; as pausas ficam no leitor). */
function serialized(open: () => Promise<MediaReader>) {
  let reader: Promise<MediaReader> | undefined;
  let tail: Promise<unknown> = Promise.resolve();
  return {
    photos(externalId: string): Promise<PhotoRef[]> {
      reader ??= open();
      const next = tail.then(async () => (await reader!).photos(externalId));
      tail = next.catch(() => undefined);
      return next;
    },
    async close() {
      if (!reader) return undefined;
      const r = await reader;
      await tail;
      await r.close();
      return r.meter.summary();
    },
  };
}

async function pool<T>(items: readonly T[], width: number, fn: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(width, items.length) }, async () => {
      while (next < items.length) await fn(items[next++]!);
    }),
  );
}

export async function ingestMedia(db: AnyDatabase, input: MediaIngestInput): Promise<MediaIngestReport> {
  const log = input.log ?? (() => {});
  const downloads = new Meter("media-download");
  const download = input.download ?? ((url: string) => defaultDownload(downloads, url));

  // Fonte só entra se a política permite publicar mídia (ADR-0018).
  const allowed = SOURCES.filter((k) => POLICIES[k].enabled && POLICIES[k].uses.includes("publicar_midia") && input.readers[k]);
  const sourceRows = await db.select({ id: schema.source.id, key: schema.source.key }).from(schema.source).where(inArray(schema.source.key, allowed));
  const sourceId = new Map(sourceRows.map((r) => [r.key as MediaSourceKey, r.id]));
  const usable = allowed.filter((k) => sourceId.has(k));
  if (!usable.length) return { candidates: 0, waiting: 0, topUp: { due: 0, selected: 0, waiting: 0 }, properties: [], uploads: 0, megabytes: 0, meters: [] };
  const now = input.now ?? (() => new Date());
  const recheckMs = (input.recheckAfterDays ?? MEDIA_RECHECK_DAYS) * 86_400_000;
  const topUpRecheckMs = (input.topUpRecheckAfterDays ?? MEDIA_TOP_UP_RECHECK_DAYS) * 86_400_000;

  // Hospedagens do destino com anúncio vinculado, e quantas fotos aprovadas já têm.
  const linked = await db
    .select({
      id: schema.property.id,
      name: schema.property.name,
      checkedAt: schema.property.mediaCheckedAt,
      booking: sql<number>`count(*) filter (where ${schema.source.key} = 'booking_coleta')`.mapWith(Number),
      airbnb: sql<number>`count(*) filter (where ${schema.source.key} = 'airbnb_coleta')`.mapWith(Number),
      approved: sql<number>`(select count(*) from ${schema.mediaAsset} m where m.property_id = ${schema.property.id} and m.status = 'approved')`.mapWith(Number),
    })
    .from(schema.property)
    .innerJoin(schema.destination, eq(schema.destination.id, schema.property.destinationId))
    .innerJoin(schema.externalRef, eq(schema.externalRef.propertyId, schema.property.id))
    .innerJoin(schema.source, eq(schema.source.id, schema.externalRef.sourceId))
    .where(and(eq(schema.destination.slug, input.destination), notInArray(schema.property.status, ["merged", "closed"]), inArray(schema.source.key, usable)))
    .groupBy(schema.property.id, schema.property.name);

  // Com Booking e Airbnb primeiro; depois só Booking (página da hospedagem); por último só Airbnb.
  const rank = (p: { booking: number; airbnb: number }) => (p.booking > 0 ? 2 : 0) + (p.airbnb > 0 ? 1 : 0);
  const byPriority = (a: (typeof linked)[number], b: (typeof linked)[number]) => rank(b) - rank(a) || a.approved - b.approved || a.name.localeCompare(b.name, "pt-BR");
  const isDue = (p: (typeof linked)[number], waitMs: number) => !p.checkedAt || now().getTime() - p.checkedAt.getTime() >= waitMs;
  const below = linked.filter((p) => p.approved < input.minimum);
  const due = below.filter((p) => isDue(p, recheckMs)).sort(byPriority);
  // Já publicáveis, sem o teto: depois das que estão abaixo do mínimo, e só algumas por rodada.
  const topping = linked.filter((p) => p.approved >= input.minimum && p.approved < MAX_PHOTOS_PER_PROPERTY);
  const topUpDue = topping.filter((p) => isDue(p, topUpRecheckMs)).sort(byPriority);
  const topUp = topUpDue.slice(0, input.topUpLimit ?? MEDIA_TOP_UP_PER_RUN);
  const queue = [...due, ...topUp];
  const batch = input.limit !== undefined ? queue.slice(0, input.limit) : queue;
  log(
    `${below.length} properties below ${input.minimum} approved photos, ${due.length} due; ${topping.length} below ${MAX_PHOTOS_PER_PROPERTY}, ${topUpDue.length} due, ${topUp.length} this run; processing ${batch.length}.`,
  );

  const readers = new Map(usable.map((k) => [k, serialized(input.readers[k]!)]));
  const results: PropertyMediaResult[] = [];
  let uploads = 0;
  let uploadedBytes = 0;

  /**
   * Uma hospedagem numa transação, com a trava das fotos dela: outra rodada (ou uma junção) espera
   * ou pula. O estado é lido de novo depois de travar, então a contagem, as posições e o teto de
   * fotos não disputam com outra execução.
   */
  const processProperty = async (p: (typeof batch)[number]) => {
    const result: PropertyMediaResult = { propertyId: p.id, name: p.name, before: p.approved, approved: 0, hidden: {}, failures: [], after: p.approved };
    try {
      await db.transaction(async (tx) => {
        if (!(await tryLockPropertyMedia(tx, p.id))) {
          result.skipped = "locked";
          return;
        }
        const [current] = await tx.select({ status: schema.property.status, checkedAt: schema.property.mediaCheckedAt }).from(schema.property).where(eq(schema.property.id, p.id));
        if (!current || current.status === "merged" || current.status === "closed") {
          result.skipped = "inactive";
          return;
        }
        const refs = await tx
          .select({ id: schema.externalRef.id, externalId: schema.externalRef.externalId, roomTypeId: schema.externalRef.roomTypeId, source: schema.source.key })
          .from(schema.externalRef)
          .innerJoin(schema.source, eq(schema.source.id, schema.externalRef.sourceId))
          .where(and(eq(schema.externalRef.propertyId, p.id), inArray(schema.source.key, usable)))
          // Booking antes do Airbnb (precedência de mídia); anúncio da hospedagem inteira antes do de quarto.
          .orderBy(sql`${schema.source.key} = 'airbnb_coleta'`, sql`${schema.externalRef.roomTypeId} is not null`, asc(schema.externalRef.externalId));
        const existing: Existing[] = await tx
          .select({
            originUrl: schema.mediaAsset.originUrl,
            contentHash: schema.mediaAsset.contentHash,
            perceptualHash: schema.mediaAsset.perceptualHash,
            status: schema.mediaAsset.status,
            position: schema.mediaAsset.position,
          })
          .from(schema.mediaAsset)
          .where(eq(schema.mediaAsset.propertyId, p.id));

        const approvedRows = existing.filter((e) => e.status === "approved");
        let approved = approvedRows.length;
        result.before = result.after = approved;
        // Outra rodada leu os anúncios desta enquanto esta esperava, ou ela já chegou ao teto.
        if (approved >= MAX_PHOTOS_PER_PROPERTY || (current.checkedAt?.getTime() ?? null) !== (p.checkedAt?.getTime() ?? null)) {
          result.skipped = "done";
          return;
        }
        const origins = new Set(existing.map((e) => e.originUrl).filter(Boolean));
        const hashes = new Set(approvedRows.map((e) => e.contentHash).filter(Boolean));
        const looks = approvedRows.filter((e) => e.perceptualHash).map((e) => e.perceptualHash!);
        let position = Math.max(-1, ...existing.map((e) => e.position ?? -1));

        type Ref = (typeof refs)[number];
        const base = (ref: Ref, photo: PhotoRef) => ({
          propertyId: p.id,
          roomTypeId: ref.roomTypeId,
          sourceId: sourceId.get(ref.source as MediaSourceKey)!,
          externalRefId: ref.id,
          originUrl: photo.url,
          license: "ota_listing" as const,
          credit: CREDIT[ref.source as MediaSourceKey],
        });
        const hide = async (ref: Ref, photo: PhotoRef, reason: string, extra: { contentHash?: string; perceptualHash?: string; width?: number; height?: number } = {}) => {
          result.hidden[reason] = (result.hidden[reason] ?? 0) + 1;
          origins.add(photo.url);
          if (!input.dryRun) await tx.insert(schema.mediaAsset).values({ ...base(ref, photo), ...extra, status: "hidden", statusReason: reason });
        };

        let read = false;
        for (const ref of refs) {
          if (approved >= MAX_PHOTOS_PER_PROPERTY) break;
          let photos: PhotoRef[];
          try {
            photos = await readers.get(ref.source as MediaSourceKey)!.photos(ref.externalId);
            read = true;
          } catch (e) {
            result.failures.push(`${ref.source} ${ref.externalId}: ${(e as Error).message}`);
            continue;
          }
          for (const photo of photos) {
            if (approved >= MAX_PHOTOS_PER_PROPERTY) break;
            if (origins.has(photo.url)) continue;
            let bytes: Uint8Array;
            try {
              bytes = await download(photo.downloadUrl ?? photo.url);
            } catch (e) {
              if (e instanceof TooLargeError) await hide(ref, photo, "too_large");
              // Falha de transporte: não registra nada; a foto é tentada de novo na próxima rodada.
              else result.failures.push(`download ${photo.url}: ${(e as Error).message}`);
              continue;
            }
            const check = await inspectImage(bytes);
            if (!check.ok) {
              // Pequena ou grande demais é da foto: fica oculta. Arquivo que não é imagem (página de
              // bloqueio), corrompido ou em formato que não lemos é da leitura: tenta na próxima rodada.
              if (check.reason === "too_small" || check.reason === "too_large") await hide(ref, photo, check.reason);
              else result.failures.push(`${check.reason} ${photo.url}${check.detail ? ` (${check.detail})` : ""}`);
              continue;
            }
            const info = check.info;
            const dims = { perceptualHash: info.perceptualHash, width: info.width, height: info.height };
            // Mesmo arquivo (sha256) ou mesma foto recomprimida (dHash): fica oculta, com os hashes.
            if (hashes.has(info.contentHash) || looks.some((h) => hammingDistance(h, info.perceptualHash) <= NEAR_DUPLICATE_BITS)) {
              await hide(ref, photo, "duplicate", { contentHash: info.contentHash, ...dims });
              continue;
            }
            const key = storageKeyFor(info.contentHash, info.ext);
            if (!input.dryRun) {
              try {
                await input.store.put(key, bytes, info.mime);
              } catch (e) {
                result.failures.push(`upload ${key}: ${(e as Error).message}`);
                continue;
              }
              uploads++;
              uploadedBytes += bytes.byteLength;
              await tx.insert(schema.mediaAsset).values({
                ...base(ref, photo),
                ...dims,
                storageKey: key,
                contentHash: info.contentHash,
                alt: altFor(photo, p.name, approved + 1),
                status: "approved",
                position: ++position,
              });
            }
            origins.add(photo.url);
            hashes.add(info.contentHash);
            looks.push(info.perceptualHash);
            approved++;
            result.approved++;
          }
        }
        result.after = approved;
        // Anúncio lido: a próxima tentativa espera `recheckAfterDays`. Nenhum lido (bloqueio, rede):
        // volta na próxima rodada.
        if (read && !input.dryRun) await tx.update(schema.property).set({ mediaCheckedAt: now() }).where(eq(schema.property.id, p.id));
      });
    } catch (e) {
      // Erro de banco desfaz a hospedagem inteira (as fotos enviadas ficam no R2 sem referência,
      // com a mesma chave da próxima tentativa). As outras hospedagens seguem.
      result.failures.push(`property: ${(e as Error).message}`);
      result.approved = 0;
      result.after = result.before;
    }
    results.push(result);
    const hidden = Object.entries(result.hidden).map(([k, v]) => `${k}=${v}`).join(" ");
    log(
      result.skipped
        ? `  ${p.name}: skipped (${result.skipped})`
        : `  ${p.name}: ${result.before} → ${result.after} approved${hidden ? ` · hidden ${hidden}` : ""}${result.failures.length ? ` · ${result.failures.length} failures` : ""}`,
    );
  };

  const meters: MeterSummary[] = [];
  try {
    await pool(batch, input.concurrency ?? 4, processProperty);
  } finally {
    for (const r of readers.values()) {
      const m = await r.close().catch(() => undefined);
      if (m) meters.push(m);
    }
  }
  meters.push(downloads.summary());
  const order = new Map(batch.map((p, i) => [p.id, i]));
  results.sort((a, b) => order.get(a.propertyId)! - order.get(b.propertyId)!);
  return {
    candidates: due.length,
    waiting: below.length - due.length,
    topUp: { due: topUpDue.length, selected: topUp.length, waiting: topping.length - topUpDue.length },
    properties: results,
    uploads,
    megabytes: +(uploadedBytes / 1e6).toFixed(2),
    meters,
  };
}

/** Hospedagens do destino com anúncio vinculado e quantas já têm o mínimo de fotos aprovadas. */
export async function mediaCoverage(db: AnyDatabase, destination: string, minimum: number) {
  const [row] = await db
    .select({
      linked: sql<number>`count(*)`.mapWith(Number),
      ready: sql<number>`count(*) filter (where (select count(*) from ${schema.mediaAsset} m where m.property_id = ${schema.property.id} and m.status = 'approved') >= ${minimum})`.mapWith(Number),
    })
    .from(schema.property)
    .innerJoin(schema.destination, eq(schema.destination.id, schema.property.destinationId))
    .where(
      and(
        eq(schema.destination.slug, destination),
        notInArray(schema.property.status, ["merged", "closed"]),
        sql`exists (select 1 from ${schema.externalRef} r join ${schema.source} s on s.id = r.source_id where r.property_id = ${schema.property.id} and s.key in ('booking_coleta', 'airbnb_coleta'))`,
      ),
    );
  return row ?? { linked: 0, ready: 0 };
}
