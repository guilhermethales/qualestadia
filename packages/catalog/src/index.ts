import { loadAttributeDefinitions, loadDemoCatalog, loadDestinationConfig } from "@qe/content";
import {
  applyCriteria,
  type AttributeDefinition,
  type BookingLink,
  type Criterion,
  type DestinationConfig,
  type Place,
  type Property,
  type Region,
  type SortSpec,
  isBookable,
} from "@qe/domain";
import { loadDemoProperties } from "./demo";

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
  destination(slug: string): Promise<DestinationBundle>;
  /** Listas: publicadas e reserváveis agora (ao menos um link válido). */
  listProperties(dest: string, opts?: { criteria?: Criterion; sort?: SortSpec }): Promise<Property[]>;
  /** Ficha: qualquer publicada, inclusive sem link válido no momento. */
  getProperty(dest: string, slug: string): Promise<Property | null>;
  /** Link de saída de uma hospedagem publicada DESTE destino (nunca de outro site). */
  findLink(dest: string, linkId: string): Promise<{ destination: string; property: Property; link: BookingLink } | null>;
}

export class JsonCatalogReader implements CatalogReader {
  readonly source = "json" as const;

  async destination(slug: string): Promise<DestinationBundle> {
    const catalog = loadDemoCatalog(slug);
    return {
      config: loadDestinationConfig(slug),
      isDemo: catalog.isDemo,
      regions: catalog.regions,
      places: catalog.places,
      attributes: new Map(loadAttributeDefinitions().map((a) => [a.key, a])),
    };
  }

  private published(dest: string) {
    return loadDemoProperties(dest).filter((p) => p.status === "published");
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
}

export type CatalogSource = "json" | "db";

export function catalogSource(): CatalogSource {
  const s = process.env.CATALOG_SOURCE ?? "json";
  if (s !== "json" && s !== "db") throw new Error(`CATALOG_SOURCE inválido: ${s}`);
  return s;
}

/**
 * Trava de produção: dados fictícios nunca vão ao ar (ADR-0026, Q32).
 * Conta como produção QE_ENV=production ou um deploy de produção da Vercel, mesmo com QE_ENV ausente.
 */
export function isProductionEnv(env: Record<string, string | undefined> = process.env): boolean {
  return env.QE_ENV === "production" || env.VERCEL_ENV === "production";
}

export function assertSourceAllowed(source: CatalogSource = catalogSource()) {
  if (isProductionEnv() && source === "json")
    throw new Error("CATALOG_SOURCE=json não é permitido em produção (QE_ENV=production ou VERCEL_ENV=production).");
}

let reader: CatalogReader | undefined;

export function getCatalogReader(): CatalogReader {
  if (reader) return reader;
  const source = catalogSource();
  assertSourceAllowed(source);
  if (source === "db") throw new Error("DbCatalogReader chega na F1 (packages/db).");
  reader = new JsonCatalogReader();
  return reader;
}
