import {
  airbnb,
  booking,
  cadastur,
  destinationArea,
  overture,
  site,
  type CollectContext,
  type ExternalRecord,
  type SourceBatch,
} from "@qe/sources";
import { outputDir, readOutput, writeOutput } from "./common";
import type { SourceKey, SourceOutput, SourceRecord } from "./types";

/**
 * Coleta do piloto: chama os adaptadores de `@qe/sources` (os mesmos do importador) e grava o lote
 * no formato do relatório em `.data/<destino>/<fonte>.json`. O cache dos adaptadores (área, planilha,
 * detalhes já lidos) fica na mesma pasta.
 */

const ctx = (destination: string, detailLimit?: number): CollectContext => ({
  cacheDir: outputDir(destination),
  detailLimit,
  log: (l) => console.log(l),
});

const PILOT_KEY: Record<SourceBatch["source"], SourceKey> = {
  booking_coleta: "booking",
  airbnb_coleta: "airbnb",
  cadastur: "cadastur",
  overture: "overture",
  site_oficial: "site",
};

function toPilotRecord(source: SourceKey, r: ExternalRecord): SourceRecord {
  const f = r.fields;
  return {
    source,
    id: r.externalId,
    name: f.name ?? (r.raw as { names?: string[] } | undefined)?.names?.[0] ?? r.externalId,
    url: r.url,
    website: f.website,
    cnpj: f.cnpj,
    phone: f.phone,
    address: f.address,
    kind: f.kindLabel,
    location: f.location && { lat: f.location.lat, lng: f.location.lng, precision: f.location.precision === "exact" ? "exact" : "approximate" },
    inMunicipality: f.inArea,
    photoCount: f.photoCount,
    parking: f.parking ?? (f.listing?.verifiedAt ? "unknown" : undefined),
    amenities: f.amenities,
    // Parcial = página não lida dentro da validade: não conta como verificado.
    verifiedAt: r.partial ? undefined : f.listing?.verifiedAt,
    isRoomListing: f.listing?.roomListing,
    hostId: f.listing?.hostId,
    linksTo: f.linksTo,
    extra: (r.raw ?? undefined) as Record<string, unknown> | undefined,
  };
}

function save(destination: string, batch: SourceBatch): SourceOutput {
  const source = PILOT_KEY[batch.source];
  const output: SourceOutput = {
    source,
    collectedAt: batch.collectedAt,
    revision: batch.mode === "full_list" ? batch.revision : undefined,
    meter: batch.meter,
    records: batch.records.map((r) => toPilotRecord(source, r)),
    notes: batch.notes,
  };
  writeOutput(destination, `${source}.json`, output);
  // O lote no formato do contrato, para `pnpm qe import --from` (importa sem coletar de novo).
  writeOutput(destination, `${batch.source}.batch.json`, batch);
  return output;
}

export const collectArea = (destination: string) => destinationArea(destination, outputDir(destination));
export const collectCadastur = async (destination: string) => save(destination, await cadastur.collect(destination, ctx(destination)));
export const collectOverture = async (destination: string) => save(destination, await overture.collect(destination, ctx(destination)));
export const collectBooking = async (destination: string, opts: { detailLimit?: number } = {}) =>
  save(destination, await booking.collect(destination, ctx(destination, opts.detailLimit)));
export const collectAirbnb = async (destination: string, opts: { detailLimit?: number } = {}) =>
  save(destination, await airbnb.collect(destination, ctx(destination, opts.detailLimit)));

/** Sites citados pelo Cadastur e pelo Overture (rode essas etapas antes). */
export async function collectSites(destination: string) {
  const inputs = (["cadastur", "overture"] as const).flatMap(
    (s) => readOutput<SourceOutput>(destination, `${s}.json`)?.records.filter((r) => r.inMunicipality !== false) ?? [],
  );
  if (inputs.length === 0) throw new Error("Run the cadastur and overture steps first");
  const websites = inputs.filter((r) => r.website).map((r) => ({ url: r.website!, names: [r.name] }));
  return save(destination, await site.collect(destination, ctx(destination), { websites }));
}
