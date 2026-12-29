import { existsSync } from "node:fs";
import { demoCatalogPath, loadAttributeDefinitions, loadDemoCatalog, loadDestinationConfig } from "@qe/content";
import {
  applyCriteria,
  type AttributeDefinition,
  type BookingLink,
  type Criterion,
  type DestinationConfig,
  type NewsStory,
  type Place,
  type Property,
  type Region,
  type SortSpec,
  isBookable,
} from "@qe/domain";
import { createDb, type AnyDatabase } from "@qe/db";
import { DbClickRecorder, type ClickRecorder } from "./clicks";
import { loadDemoProperties } from "./demo";
import { DbCatalogReader } from "./db";
import { isProductionEnv } from "./env";
import { deepFreeze } from "./freeze";
import type { CatalogRouting, ClosedProperty } from "./routing";

export { isProductionEnv };

/**
 * Único ponto de troca entre dados fictícios (JSON) e banco (versão publicada, pub.*).
 * As páginas só conhecem esta interface. Ver ADR-0005 e ADR-0026.
 * Rascunhos NÃO passam por aqui: ficam em `@qe/catalog/diagnostics`, que o web não importa.
 */
export interface DestinationBundle {
  config: DestinationConfig;
  isDemo: boolean;
  regions: Region[];
  places: Place[];
  attributes: Map<string, AttributeDefinition>;
}

export interface CatalogReader {
  readonly source: "json" | "db";
  /** `null` quando o destino não tem versão publicada: o site o trata como inexistente (404). */
  destination(slug: string): Promise<DestinationBundle | null>;
  /** Listas: publicadas e reserváveis agora (ao menos um link válido). */
  listProperties(dest: string, opts?: { criteria?: Criterion; sort?: SortSpec }): Promise<Property[]>;
  /** Ficha: qualquer publicada, inclusive sem link válido no momento. */
  getProperty(dest: string, slug: string): Promise<Property | null>;
  /** Link de saída de uma hospedagem publicada DESTE destino (nunca de outro site). */
  findLink(dest: string, linkId: string): Promise<{ destination: string; property: Property; link: BookingLink } | null>;
  /** Endereços antigos (301) e fichas encerradas (410) da versão no ar (§5.2). */
  routing(dest: string): Promise<CatalogRouting>;
  /** Ficha encerrada da versão no ar, com as reserváveis mais perto. */
  closedProperty(dest: string, slug: string): Promise<ClosedProperty | null>;
  /** Notícias do dia no ar, da mais nova para a mais antiga (ADR-0038). */
  news(dest: string): Promise<NewsStory[]>;
}

export class JsonCatalogReader implements CatalogReader {
  readonly source = "json" as const;

  async destination(slug: string): Promise<DestinationBundle | null> {
    if (!existsSync(demoCatalogPath(slug))) return null;
    const catalog = loadDemoCatalog(slug);
    return {
      config: loadDestinationConfig(slug),
      isDemo: catalog.isDemo,
      regions: catalog.regions,
      places: catalog.places,
      attributes: new Map(loadAttributeDefinitions().map((a) => [a.key, a])),
    };
  }

  /** Destino sem JSON fictício = sem versão publicada: listas e fichas vazias, como no leitor do banco. */
  private published(dest: string) {
    if (!existsSync(demoCatalogPath(dest))) return [];
    // Congelado como no leitor do banco: código que altera a lista falha já nos testes com o JSON.
    return loadDemoProperties(dest).filter((p) => p.status === "published").map(deepFreeze);
  }

  /** Listas, contagens e sitemap: só hospedagens publicadas e reserváveis agora (ADR-0020). */
  async listProperties(dest: string, opts: { criteria?: Criterion; sort?: SortSpec } = {}) {
    return applyCriteria(this.published(dest).filter(isBookable), opts.criteria, opts.sort ?? "name");
  }

  /** Ficha: qualquer publicada, mesmo sem link válido no momento (a página mostra "reserva indisponível"). */
  async getProperty(dest: string, slug: string) {
    return this.published(dest).find((p) => p.slug === slug) ?? null;
  }

  async findLink(dest: string, linkId: string) {
    for (const property of this.published(dest)) {
      const link = property.links.find((l) => l.id === linkId);
      if (link) return { destination: dest, property, link };
    }
    return null;
  }

  /** Os dados fictícios não têm slugs antigos nem encerradas. */
  async routing(): Promise<CatalogRouting> {
    return { redirects: {}, closed: [] };
  }

  async closedProperty(): Promise<ClosedProperty | null> {
    return null;
  }

  async news(): Promise<NewsStory[]> {
    return [];
  }
}

export type CatalogSource = "json" | "db";

export function catalogSource(): CatalogSource {
  const s = process.env.CATALOG_SOURCE ?? "json";
  if (s !== "json" && s !== "db") throw new Error(`CATALOG_SOURCE inválido: ${s}`);
  return s;
}

export function assertSourceAllowed(source: CatalogSource = catalogSource()) {
  if (isProductionEnv() && source === "json")
    throw new Error("CATALOG_SOURCE=json não é permitido em produção (QE_ENV=production ou VERCEL_ENV=production).");
}

let reader: CatalogReader | undefined;
let database: AnyDatabase | undefined;

/** Conexão do processo no modo `db` (usuário `qe_web`), compartilhada pelo leitor e pelo gravador de cliques. */
function processDb(): AnyDatabase {
  if (database) return database;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("CATALOG_SOURCE=db exige DATABASE_URL (usuário qe_web).");
  // 20 s para abrir a conexão: no build da Vercel (2 núcleos, 4 workers, proxy público do Railway),
  // 5 s não bastou uma vez e a página que esperava derrubou o build inteiro.
  database = createDb(url, { max: 3, connectTimeout: 20 }).db;
  return database;
}

/**
 * Leitor do processo, escolhido por `CATALOG_SOURCE`. No modo `db`, conecta com `DATABASE_URL`,
 * que no site é o usuário `qe_web` (só lê `pub.*` e insere cliques). Em produção, o leitor do
 * banco recusa versão fictícia (ver `DbCatalogReader`).
 */
export function getCatalogReader(): CatalogReader {
  if (reader) return reader;
  const source = catalogSource();
  assertSourceAllowed(source);
  reader = source === "db" ? new DbCatalogReader(processDb()) : new JsonCatalogReader();
  return reader;
}

/**
 * Gravador de cliques de saída: no modo `db`, `outbound_click` no mesmo banco do leitor. No modo
 * `json` não há banco, e o `/ir/` só registra no log (`null`).
 */
export function getClickRecorder(): ClickRecorder | null {
  const source = catalogSource();
  assertSourceAllowed(source);
  return source === "db" ? new DbClickRecorder(processDb()) : null;
}

export { nearbyOf, type CatalogRouting, type ClosedProperty } from "./routing";
export { DbClickRecorder, type ClickRecorder, type OutboundClick } from "./clicks";
export { DbCatalogReader, DemoInProductionError, type DbCatalogReaderOptions } from "./db";
