import { and, desc, eq, notInArray } from "drizzle-orm";
import { alias, type PgDatabase, type PgQueryResultHKT } from "drizzle-orm/pg-core";
import { propertySchema } from "@qe/content";
import { channelUrlProblem, type Place, type Property, type Region } from "@qe/domain";
import * as schema from "./schema";
import type { PublicationReason } from "./schema/vocab";

/** Qualquer conexão Drizzle com o schema do projeto (postgres.js em produção, PGlite nos testes). */
export type AnyDatabase = PgDatabase<PgQueryResultHKT, typeof schema>;

/** Publicações guardadas por destino; as mais antigas são apagadas a cada publicação (§3.3). */
export const KEEP_PUBLICATIONS = 10;

export interface PublicationInput {
  /** Slug do destino; a linha em `destination` precisa existir. */
  destination: string;
  isDemo: boolean;
  /** Data de referência da versão. Nos dados fictícios, é a data em que foram gerados. */
  generatedAt: Date;
  regions: Region[];
  places: Place[];
  /** Só hospedagens aprovadas no portão (`status: "published"`), no formato publicado. */
  properties: Property[];
  /** Encerradas que já estiveram no ar: 410 com as vizinhas (§5.2). */
  closed?: ClosedPropertyEntry[];
  /** Conjunto inteiro de redirects desta versão (caminhos relativos ao host do guia). */
  redirects?: RedirectEntry[];
  reason: PublicationReason;
  /** Publicadas, rascunhos por motivo, diferenças contra a anterior (`publication.counts`). */
  counts?: Record<string, unknown>;
  /** Hash do conteúdo, para não criar versão igual à que está no ar. */
  contentHash?: string;
}

export interface ClosedPropertyEntry {
  id: string;
  slug: string;
  name: string;
  closedAt: Date;
  location?: { lat: number; lng: number };
  regionSlug?: string;
}

export interface RedirectEntry {
  fromPath: string;
  toPath: string;
  code?: 301 | 308;
}

export interface PublishOptions {
  /**
   * Recusa se a versão no ar do destino tiver dados reais. Conferido dentro da transação, depois
   * do bloqueio do destino: nenhuma publicação concorrente entra entre a checagem e a troca.
   */
  refuseOverReal?: boolean;
}

// `destination` e `pub.destination` têm o mesmo nome de tabela: sem alias, o join fica ambíguo.
const pubDestination = alias(schema.pubDestination, "pub_destination");

export class PublicationError extends Error {
  override name = "PublicationError";
}

type Tx = Parameters<Parameters<AnyDatabase["transaction"]>[0]>[0];

/** Confere o conjunto antes de gravar: um documento inválido barra a versão inteira. */
export function checkPublication(input: PublicationInput) {
  const problems: string[] = [];
  for (const p of input.properties) {
    const r = propertySchema.safeParse(p);
    if (!r.success) problems.push(`${p.slug ?? "?"}: ${r.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`);
    if (p.status !== "published") problems.push(`${p.slug}: status ${p.status} não é publicável`);
    if (p.isDemo !== input.isDemo) problems.push(`${p.slug}: isDemo ${p.isDemo} numa versão com isDemo ${input.isDemo}`);
    for (const l of p.links ?? []) {
      const bad = channelUrlProblem(l.channel, l.url, { demo: input.isDemo });
      if (bad) problems.push(`${p.slug}: link ${l.id}: ${bad}`);
    }
  }
  const slugs = new Set(input.properties.map((p) => p.slug));
  const closedSlugs = new Set<string>();
  for (const c of input.closed ?? []) {
    if (slugs.has(c.slug)) problems.push(`${c.slug}: encerrada e publicada na mesma versão`);
    closedSlugs.add(c.slug);
  }
  const froms = new Set<string>();
  for (const r of input.redirects ?? []) {
    if (!r.fromPath.startsWith("/") || !r.toPath.startsWith("/")) problems.push(`redirect ${r.fromPath} → ${r.toPath}: caminho precisa começar com /`);
    if (froms.has(r.fromPath)) problems.push(`redirect repetido para ${r.fromPath}`);
    froms.add(r.fromPath);
    const live = (path: string) => {
      const m = /^\/hospedagem\/([^/]+)$/.exec(path);
      return !m || slugs.has(m[1]!) || closedSlugs.has(m[1]!);
    };
    if (!live(r.toPath)) problems.push(`redirect ${r.fromPath} → ${r.toPath}: destino não está nesta versão`);
    if (/^\/hospedagem\/([^/]+)$/.test(r.fromPath) && slugs.has(r.fromPath.slice("/hospedagem/".length)))
      problems.push(`redirect ${r.fromPath}: a página está no ar nesta versão`);
  }
  if (problems.length) throw new PublicationError(`publicação de ${input.destination} recusada:\n- ${problems.join("\n- ")}`);
}

/** Bloqueia a linha do destino até o fim da transação: publicações do mesmo destino entram uma de cada vez. */
export async function lockDestination(tx: Tx | AnyDatabase, slug: string): Promise<{ id: string; currentPublicationId: number | null }> {
  const [dest] = await tx
    .select({ id: schema.destination.id, currentPublicationId: schema.destination.currentPublicationId })
    .from(schema.destination)
    .where(eq(schema.destination.slug, slug))
    .for("update");
  if (!dest) throw new PublicationError(`destino ${slug} não existe na tabela destination`);
  return dest;
}

/**
 * Grava uma versão nova do destino em `pub.*` e a põe no ar, tudo numa transação (ADR-0005,
 * ADR-0021): publicação, documentos, índice de links, troca do ponteiro, revalidação pendente e
 * limpeza das versões antigas. Se qualquer passo falhar, a versão anterior continua no ar.
 */
export async function publish(
  db: AnyDatabase,
  input: PublicationInput,
  opts: PublishOptions = {},
): Promise<{ publicationId: number }> {
  checkPublication(input);
  return db.transaction(async (tx) => {
    const dest = await lockDestination(tx, input.destination);
    if (opts.refuseOverReal) {
      const [live] = await tx
        .select({ isDemo: pubDestination.isDemo })
        .from(schema.destination)
        .innerJoin(pubDestination, eq(pubDestination.publicationId, schema.destination.currentPublicationId))
        .where(eq(schema.destination.id, dest.id));
      if (live && !live.isDemo)
        throw new PublicationError(`${input.destination}: a versão no ar tem dados reais; o demo não a substitui`);
    }
    return writePublication(tx, dest.id, input);
  });
}

/**
 * Grava a versão e a põe no ar, dentro de uma transação já aberta e com o destino já bloqueado
 * (`lockDestination`). O chamador confere o conjunto antes (`checkPublication`).
 */
export async function writePublication(tx: Tx, destinationId: string, input: PublicationInput): Promise<{ publicationId: number }> {
  const links = input.properties.flatMap((p) => p.links.map((l) => ({ id: l.id, propertyId: p.id })));
  const [pub] = await tx
    .insert(schema.publication)
    .values({
      destinationId,
      reason: input.reason,
      counts: input.counts ?? { properties: input.properties.length, links: links.length },
      contentHash: input.contentHash ?? null,
    })
    .returning({ id: schema.publication.id });
  const publicationId = pub!.id;

  await tx.insert(schema.pubDestination).values({
    publicationId,
    destinationId,
    slug: input.destination,
    isDemo: input.isDemo,
    regions: input.regions,
    places: input.places,
    generatedAt: input.generatedAt,
  });
  // Em lotes: centenas de documentos JSONB numa instrução só passam do limite de parâmetros.
  for (let i = 0; i < input.properties.length; i += 200)
    await tx.insert(schema.pubProperty).values(
      input.properties.slice(i, i + 200).map((p) => ({
        publicationId,
        id: p.id,
        slug: p.slug,
        name: p.name,
        regionSlug: p.region,
        location: { lat: p.lat, lng: p.lng },
        data: p,
      })),
    );
  for (let i = 0; i < links.length; i += 1000)
    await tx.insert(schema.pubBookingLink).values(links.slice(i, i + 1000).map((l) => ({ publicationId, ...l })));
  if (input.closed?.length)
    await tx.insert(schema.pubClosedProperty).values(
      input.closed.map((c) => ({
        publicationId,
        id: c.id,
        slug: c.slug,
        name: c.name,
        closedAt: c.closedAt,
        location: c.location ?? null,
        regionSlug: c.regionSlug ?? null,
      })),
    );
  for (let i = 0; i < (input.redirects?.length ?? 0); i += 1000)
    await tx
      .insert(schema.pubRedirect)
      .values(input.redirects!.slice(i, i + 1000).map((r) => ({ publicationId, fromPath: r.fromPath, toPath: r.toPath, code: r.code ?? 301 })));

  await tx.update(schema.destination).set({ currentPublicationId: publicationId }).where(eq(schema.destination.id, destinationId));
  await tx.insert(schema.pendingRevalidation).values({ publicationId, tags: [destinationTag(input.destination)] });

  // Limpeza: a recém-criada está entre as 10 mais novas, então o ponteiro nunca aponta para uma apagada.
  const keep = await tx
    .select({ id: schema.publication.id })
    .from(schema.publication)
    .where(eq(schema.publication.destinationId, destinationId))
    .orderBy(desc(schema.publication.id))
    .limit(KEEP_PUBLICATIONS);
  await tx.delete(schema.publication).where(
    and(
      eq(schema.publication.destinationId, destinationId),
      notInArray(
        schema.publication.id,
        keep.map((k) => k.id),
      ),
    ),
  );
  return { publicationId };
}

/** Tag de cache do destino no site (ADR-0021): cobre todas as páginas e o sitemap do destino. */
export const destinationTag = (slug: string) => `destination:${slug}`;

/** Cria o destino se ainda não existir (carga dos dados fictícios; na F1 real, vem do `destino.yaml`). */
export async function ensureDestination(db: AnyDatabase, slug: string, name: string): Promise<void> {
  await db.insert(schema.destination).values({ slug, name }).onConflictDoNothing({ target: schema.destination.slug });
}
