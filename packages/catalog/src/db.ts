import { and, desc, eq, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { loadAttributeDefinitions, loadDestinationConfig } from "@qe/content";
import { schema, type AnyDatabase } from "@qe/db";
import { applyCriteria, catalogAsOf, isBookable, withCurrentListingData, type Criterion, type NewsStory, type Property, type SortSpec } from "@qe/domain";
import { isProductionEnv } from "./env";
import type { CatalogReader, DestinationBundle } from "./index";
import { nearbyOf, type CatalogRouting, type ClosedProperty } from "./routing";

const { destination, pubBookingLink, pubClosedProperty, pubNews, pubProperty, pubRedirect } = schema;
// `destination` e `pub.destination` têm o mesmo nome de tabela: sem alias, o join fica ambíguo.
const pubDestination = alias(schema.pubDestination, "pub_destination");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Leitor da versão publicada no banco (ADR-0005). Roda com o usuário `qe_web`, que só lê `pub.*`
 * e o ponteiro `destination.current_publication_id`.
 *
 * Mesmo comportamento do `JsonCatalogReader`: os documentos de `pub.property.data` têm o formato
 * publicado, a validade dos links é aplicada na leitura (relógio da requisição; nos dados
 * fictícios, a data de geração) e os filtros usam o mesmo `applyCriteria`. A suíte de
 * equivalência (`equivalence.test.ts`) garante o mesmo resultado nos dois modos.
 *
 * Configuração do destino e catálogo de atributos vêm dos YAML do repositório, como no modo JSON.
 *
 * Em produção, uma versão fictícia no ar é erro em qualquer leitura (páginas, sitemap e `/ir/`):
 * a carga do demo recusa staging e produção, mas olha o ambiente de quem roda o comando, não o
 * banco. O leitor é a última barreira (ADR-0026).
 */
export interface DbCatalogReaderOptions {
  /** Relógio da requisição, para a validade dos links. */
  now?: () => Date;
  /** Aceita versão fictícia no ar. Padrão: só fora de produção. */
  allowDemo?: boolean;
}

export class DemoInProductionError extends Error {
  override name = "DemoInProductionError";
}

/** Postgres 42P01, direto ou embrulhado pelo Drizzle. */
const undefinedTable = (e: unknown): boolean => e instanceof Error && ((e as { code?: string }).code === "42P01" || undefinedTable(e.cause));

/** Congela o documento e tudo dentro dele: a lista guardada é a mesma para todas as páginas. */
function deepFreeze<T>(value: T): T {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) return value;
  for (const inner of Object.values(value)) deepFreeze(inner);
  return Object.freeze(value);
}

export class DbCatalogReader implements CatalogReader {
  readonly source = "db" as const;
  /**
   * Documentos da versão no ar, um conjunto por destino (docs/arquitetura.md §3.3). Fica fora do cache do
   * Next porque ele é ignorado quando a página é refeita por revalidação: só com ele, cada ficha refeita
   * baixa o catálogo inteiro cinco vezes. A versão no ar é conferida no banco a cada leitura, e a validade
   * de links, notas e preços é aplicada depois: nada disso fica preso aqui.
   */
  private readonly stored = new Map<string, { version: string; documents: Promise<Property[]> }>();
  private readonly now: () => Date;
  private readonly allowDemo: boolean;

  constructor(
    private readonly db: AnyDatabase,
    opts: DbCatalogReaderOptions = {},
  ) {
    this.now = opts.now ?? (() => new Date());
    this.allowDemo = opts.allowDemo ?? !isProductionEnv();
  }

  /** Versão no ar do destino: metadados e data de referência para a validade dos links. */
  private async current(dest: string) {
    const [row] = await this.db
      .select({
        publicationId: pubDestination.publicationId,
        isDemo: pubDestination.isDemo,
        regions: pubDestination.regions,
        places: pubDestination.places,
        generatedAt: pubDestination.generatedAt,
      })
      .from(destination)
      .innerJoin(pubDestination, eq(pubDestination.publicationId, destination.currentPublicationId))
      .where(eq(destination.slug, dest));
    if (!row) return null;
    if (row.isDemo && !this.allowDemo)
      throw new DemoInProductionError(`${dest}: a versão no ar é fictícia; dados fictícios não vão para produção`);
    const asOf = catalogAsOf({ isDemo: row.isDemo, generatedAt: row.generatedAt.toISOString().slice(0, 10) }, this.now());
    return { ...row, asOf };
  }

  async destination(slug: string): Promise<DestinationBundle | null> {
    const cur = await this.current(slug);
    if (!cur) return null;
    return {
      config: loadDestinationConfig(slug),
      isDemo: cur.isDemo,
      regions: cur.regions,
      places: cur.places,
      attributes: new Map(loadAttributeDefinitions().map((a) => [a.key, a])),
    };
  }

  /**
   * Todas as publicadas da versão no ar, com a validade dos links aplicada (inclusive as sem link
   * válido agora). Fora da interface: o validador confere as referências do MDX contra este conjunto.
   */
  async allPublished(dest: string): Promise<Property[]> {
    const cur = await this.current(dest);
    if (!cur) return [];
    return (await this.documents(dest, cur)).map((p) => withCurrentListingData(p, cur.asOf));
  }

  /** Lê o catálogo uma vez por versão; pedidos simultâneos esperam a mesma leitura. */
  private documents(dest: string, cur: { publicationId: number; generatedAt: Date }): Promise<Property[]> {
    // O horário entra porque o staging é trocado por uma cópia da produção: o número pode se repetir.
    const version = `${cur.publicationId}@${cur.generatedAt.toISOString()}`;
    const held = this.stored.get(dest);
    if (held?.version === version) return held.documents;
    const entry = { version, documents: this.readDocuments(cur.publicationId) };
    this.stored.set(dest, entry);
    const discard = () => {
      if (this.stored.get(dest) === entry) this.stored.delete(dest);
    };
    // Falha não fica guardada, nem lista vazia (banco no meio de uma restauração).
    entry.documents.then((all) => all.length === 0 && discard(), discard);
    return entry.documents;
  }

  private async readDocuments(publicationId: number): Promise<Property[]> {
    const rows = await this.db.select({ data: pubProperty.data }).from(pubProperty).where(eq(pubProperty.publicationId, publicationId));
    return rows.map((r) => deepFreeze(r.data));
  }

  /** Listas, contagens e sitemap: só hospedagens publicadas e reserváveis agora (ADR-0020). */
  async listProperties(dest: string, opts: { criteria?: Criterion; sort?: SortSpec } = {}) {
    return applyCriteria((await this.allPublished(dest)).filter(isBookable), opts.criteria, opts.sort ?? "name");
  }

  /** Ficha: qualquer publicada, mesmo sem link válido no momento. */
  async getProperty(dest: string, slug: string) {
    const cur = await this.current(dest);
    if (!cur) return null;
    const [row] = await this.db
      .select({ data: pubProperty.data })
      .from(pubProperty)
      .where(and(eq(pubProperty.publicationId, cur.publicationId), eq(pubProperty.slug, slug)));
    return row ? withCurrentListingData(row.data, cur.asOf) : null;
  }

  /** Link de uma hospedagem publicada DESTE destino, na versão no ar. */
  async findLink(dest: string, linkId: string) {
    if (!UUID.test(linkId)) return null;
    const cur = await this.current(dest);
    if (!cur) return null;
    const [row] = await this.db
      .select({ data: pubProperty.data })
      .from(pubBookingLink)
      .innerJoin(
        pubProperty,
        and(eq(pubProperty.publicationId, pubBookingLink.publicationId), eq(pubProperty.id, pubBookingLink.propertyId)),
      )
      .where(and(eq(pubBookingLink.publicationId, cur.publicationId), eq(pubBookingLink.id, linkId)));
    if (!row) return null;
    const property = withCurrentListingData(row.data, cur.asOf);
    const link = property.links.find((l) => l.id === linkId);
    return link ? { destination: dest, property, link } : null;
  }

  /** Redirects e encerradas da versão no ar: desfazer a publicação desfaz os dois junto. */
  async routing(dest: string): Promise<CatalogRouting> {
    const cur = await this.current(dest);
    if (!cur) return { redirects: {}, closed: [] };
    const [redirects, closed] = await Promise.all([
      this.db.select({ from: pubRedirect.fromPath, to: pubRedirect.toPath }).from(pubRedirect).where(eq(pubRedirect.publicationId, cur.publicationId)),
      this.db.select({ slug: pubClosedProperty.slug }).from(pubClosedProperty).where(eq(pubClosedProperty.publicationId, cur.publicationId)),
    ]);
    return { redirects: Object.fromEntries(redirects.map((r) => [r.from, r.to])), closed: closed.map((c) => c.slug).sort() };
  }

  /** Independe da versão no ar: notícia não é versionada com as hospedagens. */
  async news(dest: string): Promise<NewsStory[]> {
    try {
      const rows = await this.db.select({ data: pubNews.data }).from(pubNews).where(and(eq(pubNews.destination, dest), isNull(pubNews.withdrawnAt))).orderBy(desc(pubNews.day));
      return rows.map((r) => r.data);
    } catch (e) {
      // O build da promoção (e o do PR) lê o banco antes de o worker aplicar a migração que cria a tabela.
      if (undefinedTable(e)) return [];
      throw e;
    }
  }

  async closedProperty(dest: string, slug: string): Promise<ClosedProperty | null> {
    const cur = await this.current(dest);
    if (!cur) return null;
    const [row] = await this.db
      .select()
      .from(pubClosedProperty)
      .where(and(eq(pubClosedProperty.publicationId, cur.publicationId), eq(pubClosedProperty.slug, slug)));
    if (!row) return null;
    const bookable = (await this.allPublished(dest)).filter(isBookable);
    return {
      slug: row.slug,
      name: row.name,
      closedAt: row.closedAt.toISOString().slice(0, 10),
      nearby: nearbyOf(bookable, { location: row.location, regionSlug: row.regionSlug }),
    };
  }
}
