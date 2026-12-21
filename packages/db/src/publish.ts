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
  reason: PublicationReason;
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

/** Confere o conjunto antes de abrir a transação: um documento inválido barra a versão inteira. */
function check(input: PublicationInput) {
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
  if (problems.length) throw new PublicationError(`publicação de ${input.destination} recusada:\n- ${problems.join("\n- ")}`);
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
  check(input);
  return db.transaction(async (tx) => {
    // Bloqueia o destino até o fim da transação: publicações do mesmo destino entram uma de cada vez.
    const [dest] = await tx
      .select({ id: schema.destination.id })
      .from(schema.destination)
      .where(eq(schema.destination.slug, input.destination))
      .for("update");
    if (!dest) throw new PublicationError(`destino ${input.destination} não existe na tabela destination`);
    if (opts.refuseOverReal) {
      const [live] = await tx
        .select({ isDemo: pubDestination.isDemo })
        .from(schema.destination)
        .innerJoin(pubDestination, eq(pubDestination.publicationId, schema.destination.currentPublicationId))
        .where(eq(schema.destination.id, dest.id));
      if (live && !live.isDemo)
        throw new PublicationError(`${input.destination}: a versão no ar tem dados reais; o demo não a substitui`);
    }

    const links = input.properties.flatMap((p) => p.links.map((l) => ({ id: l.id, propertyId: p.id })));
    const [pub] = await tx
      .insert(schema.publication)
      .values({
        destinationId: dest.id,
        reason: input.reason,
        counts: { properties: input.properties.length, links: links.length },
      })
      .returning({ id: schema.publication.id });
    const publicationId = pub!.id;

    await tx.insert(schema.pubDestination).values({
      publicationId,
      destinationId: dest.id,
      slug: input.destination,
      isDemo: input.isDemo,
      regions: input.regions,
      places: input.places,
      generatedAt: input.generatedAt,
    });
    if (input.properties.length)
      await tx.insert(schema.pubProperty).values(
        input.properties.map((p) => ({
          publicationId,
          id: p.id,
          slug: p.slug,
          name: p.name,
          regionSlug: p.region,
          location: { lat: p.lat, lng: p.lng },
          data: p,
        })),
      );
    if (links.length) await tx.insert(schema.pubBookingLink).values(links.map((l) => ({ publicationId, ...l })));

    await tx.update(schema.destination).set({ currentPublicationId: publicationId }).where(eq(schema.destination.id, dest.id));
    await tx.insert(schema.pendingRevalidation).values({ publicationId, tags: [`destination:${input.destination}`] });

    // Limpeza: a recém-criada está entre as 10 mais novas, então o ponteiro nunca aponta para uma apagada.
    const keep = await tx
      .select({ id: schema.publication.id })
      .from(schema.publication)
      .where(eq(schema.publication.destinationId, dest.id))
      .orderBy(desc(schema.publication.id))
      .limit(KEEP_PUBLICATIONS);
    await tx.delete(schema.publication).where(
      and(
        eq(schema.publication.destinationId, dest.id),
        notInArray(
          schema.publication.id,
          keep.map((k) => k.id),
        ),
      ),
    );
    return { publicationId };
  });
}

/** Cria o destino se ainda não existir (carga dos dados fictícios; na F1 real, vem do `destino.yaml`). */
export async function ensureDestination(db: AnyDatabase, slug: string, name: string): Promise<void> {
  await db.insert(schema.destination).values({ slug, name }).onConflictDoNothing({ target: schema.destination.slug });
}
