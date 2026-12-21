import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { LINK_MAX_AGE_DAYS, type PropertyKind, stripAccents } from "@qe/domain";
import type { NormalizedFields } from "./contract";

/** Lê um JSON do cache local; ausente = undefined. */
export function readCache<T>(dir: string, name: string): T | undefined {
  const file = path.join(dir, name);
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : undefined;
}

export function writeCache(dir: string, name: string, data: unknown): string {
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  writeFileSync(file, JSON.stringify(data, null, 2));
  return file;
}

/** Dia (AAAA-MM-DD, UTC). */
export const isoDay = (d = new Date()) => d.toISOString().slice(0, 10);

/**
 * Leitura guardada que ainda vale como verificação (mesma janela dos links publicados): dentro
 * dela, não lê a página de novo.
 */
export function isFresh(fetchedAt: string | undefined, asOf = new Date()): boolean {
  if (!fetchedAt) return false;
  const age = (Date.parse(isoDay(asOf)) - Date.parse(fetchedAt.slice(0, 10))) / 86400000;
  return age >= 0 && age <= LINK_MAX_AGE_DAYS;
}

/** JSON com chaves em ordem: o mesmo conteúdo sempre gera o mesmo hash. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object")
    return `{${Object.keys(v)
      .sort()
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  return JSON.stringify(v);
}

export const sha256 = (v: unknown) => createHash("sha256").update(typeof v === "string" ? v : canonical(v)).digest("hex");

/** Hash dos campos normalizados, sem a data de leitura (ler de novo sem mudança = mesmo hash). */
export function contentHash(fields: NormalizedFields): string {
  const { listing, ...rest } = fields;
  return sha256({ ...rest, listing: listing ? { ...listing, verifiedAt: undefined } : undefined });
}

const LOWER = new Set(["de", "da", "do", "das", "dos", "e", "em", "a", "o"]);

/** "POUSADA DO LARGO LTDA" → "Pousada do Largo Ltda". Nome já com caixa mista fica como está. */
export function tidyName(name: string): string {
  const n = name.replace(/\s+/g, " ").trim();
  if (n !== n.toUpperCase()) return n;
  return n
    .toLowerCase()
    .split(" ")
    .map((w, i) => (i > 0 && LOWER.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

/**
 * Tipo da hospedagem a partir do rótulo da fonte (Booking, Airbnb, Cadastur, Overture). Sem
 * correspondência = não informa (a curadoria ou outra fonte decide).
 */
export function kindFrom(label: string | undefined | null): PropertyKind | undefined {
  if (!label) return undefined;
  const t = stripAccents(label.toLowerCase());
  if (/hostel|albergue/.test(t)) return "hostel";
  if (/chale|cabana|cabin|cottage/.test(t)) return "chale";
  if (/pousada|guest.?house|bed.?and.?breakfast|cama e cafe|inn\b|guesthouse/.test(t)) return "pousada";
  if (/hotel|resort|motel|flat|apart.?hotel/.test(t)) return "hotel";
  if (/casa|home|apartamento|apartment|holiday|villa|vila|loft|condominio|temporada|entire|sitio|fazenda|chacara/.test(t)) return "casa";
  return undefined;
}
