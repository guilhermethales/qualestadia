import {
  listDestinationSlugs,
  loadAttributeDefinitions,
  loadDemoCatalog,
  loadDestinationConfig,
} from "@qe/content";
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
} from "@qe/domain";

/**
 * Único ponto de troca entre dados fictícios (JSON) e banco (views pub.*).
 * As páginas só conhecem esta interface. Ver ADR-0026.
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
  /** Somente hospedagens publicadas. */
  listProperties(dest: string, opts?: { criteria?: Criterion; sort?: SortSpec }): Promise<Property[]>;
  getProperty(dest: string, slug: string): Promise<Property | null>;
  findLink(linkId: string): Promise<{ destination: string; property: Property; link: BookingLink } | null>;
  /** Inclui rascunhos — só para validação e diagnóstico. */
  allProperties(dest: string): Promise<Property[]>;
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

  async allProperties(dest: string) {
    return loadDemoCatalog(dest).properties;
  }

  async listProperties(dest: string, opts: { criteria?: Criterion; sort?: SortSpec } = {}) {
    const published = (await this.allProperties(dest)).filter((p) => p.status === "published");
    return applyCriteria(published, opts.criteria, opts.sort ?? "name");
  }

  async getProperty(dest: string, slug: string) {
    return (await this.listProperties(dest)).find((p) => p.slug === slug) ?? null;
  }

  async findLink(linkId: string) {
    for (const destination of listDestinationSlugs()) {
      for (const property of await this.listProperties(destination)) {
        const link = property.links.find((l) => l.id === linkId);
        if (link) return { destination, property, link };
      }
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

/** Trava de produção: dados fictícios nunca vão ao ar (ADR-0026, Q32). */
export function assertSourceAllowed(source: CatalogSource = catalogSource()) {
  if (process.env.QE_ENV === "production" && source === "json")
    throw new Error("CATALOG_SOURCE=json não é permitido em produção (QE_ENV=production).");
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
