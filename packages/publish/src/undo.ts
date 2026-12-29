import { and, count, desc, eq } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { destinationTag, lockDestination, PublicationError, schema, type AnyDatabase } from "@qe/db";

const pubDestination = alias(schema.pubDestination, "pub_destination");

export interface PublicationSummary {
  id: number;
  createdAt: Date;
  reason: string;
  isDemo: boolean;
  isCurrent: boolean;
  counts: Record<string, unknown>;
  /** Revalidação do site confirmada (null = pendente ou nunca registrada). */
  revalidatedAt: Date | null;
  revalidationAttempts: number;
}

/** Versões guardadas do destino (as últimas 10), da mais nova para a mais antiga. */
export async function listPublications(db: AnyDatabase, destination: string): Promise<PublicationSummary[]> {
  const [dest] = await db
    .select({ id: schema.destination.id, current: schema.destination.currentPublicationId })
    .from(schema.destination)
    .where(eq(schema.destination.slug, destination));
  if (!dest) throw new PublicationError(`destino ${destination} não existe na tabela destination`);
  const rows = await db
    .select({
      id: schema.publication.id,
      createdAt: schema.publication.createdAt,
      reason: schema.publication.reason,
      counts: schema.publication.counts,
      isDemo: pubDestination.isDemo,
      revalidatedAt: schema.pendingRevalidation.confirmedAt,
      attempts: schema.pendingRevalidation.attempts,
    })
    .from(schema.publication)
    .innerJoin(pubDestination, eq(pubDestination.publicationId, schema.publication.id))
    .leftJoin(schema.pendingRevalidation, eq(schema.pendingRevalidation.publicationId, schema.publication.id))
    .where(eq(schema.publication.destinationId, dest.id))
    .orderBy(desc(schema.publication.id));
  return rows.map((r) => ({
    id: r.id,
    createdAt: r.createdAt,
    reason: r.reason,
    isDemo: r.isDemo,
    isCurrent: r.id === dest.current,
    counts: (r.counts ?? {}) as Record<string, unknown>,
    revalidatedAt: r.revalidatedAt ?? null,
    revalidationAttempts: r.attempts ?? 0,
  }));
}

/**
 * Desfazer (§5.4, ADR-0005): aponta a versão no ar do destino para outra das guardadas (padrão: a
 * anterior à atual) e registra a revalidação do site. Não apaga nada: voltar para a mais nova é o
 * mesmo comando com o número dela.
 *
 * Enquanto a versão no ar não for a mais nova, o `publish.destination` não publica sozinho (senão
 * publicaria de novo o que foi desfeito); a próxima publicação exige `force`, depois de corrigir os
 * dados (ex.: `import:undo-merge`). Uma versão real nunca volta para uma fictícia.
 */
export async function undoPublication(
  db: AnyDatabase,
  destination: string,
  opts: { to?: number } = {},
): Promise<{ from: number; to: number }> {
  return db.transaction(async (tx) => {
    const dest = await lockDestination(tx, destination);
    if (dest.currentPublicationId === null) throw new PublicationError(`${destination}: nenhuma versão no ar para desfazer`);
    const kept = await tx
      .select({ id: schema.publication.id, isDemo: pubDestination.isDemo })
      .from(schema.publication)
      .innerJoin(pubDestination, eq(pubDestination.publicationId, schema.publication.id))
      .where(eq(schema.publication.destinationId, dest.id))
      .orderBy(desc(schema.publication.id));
    const current = kept.find((k) => k.id === dest.currentPublicationId);
    const target = opts.to !== undefined ? kept.find((k) => k.id === opts.to) : kept.find((k) => k.id < dest.currentPublicationId!);
    if (!target)
      throw new PublicationError(
        opts.to !== undefined
          ? `${destination}: a versão ${opts.to} não está entre as guardadas (${kept.map((k) => k.id).join(", ")})`
          : `${destination}: não há versão anterior à ${dest.currentPublicationId} guardada`,
      );
    if (target.id === dest.currentPublicationId) throw new PublicationError(`${destination}: a versão ${target.id} já está no ar`);
    if (target.isDemo && current && !current.isDemo)
      throw new PublicationError(`${destination}: a versão ${target.id} é fictícia; a versão no ar tem dados reais`);

    await tx.update(schema.destination).set({ currentPublicationId: target.id }).where(eq(schema.destination.id, dest.id));
    await queueRevalidation(tx, target.id, destination);
    return { from: dest.currentPublicationId, to: target.id };
  });
}

/**
 * Retirar do ar (`publish:withdraw`, ADR-0046): o destino fica sem versão no ar, e o site volta a
 * mostrar só o conteúdo ("Hospedagens em breve"). As versões guardadas ficam. As hospedagens voltam a
 * rascunho, para o worker não gastar com descrição e Google Maps de quem saiu do ar. A coleta continua.
 *
 * Sem versão no ar, só `pnpm qe publish <destino>` põe as hospedagens de volta (ver `publishDestination`).
 */
export async function withdrawPublication(db: AnyDatabase, destination: string): Promise<{ from: number }> {
  return db.transaction(async (tx) => {
    const dest = await lockDestination(tx, destination);
    const from = dest.currentPublicationId;
    if (from === null) throw new PublicationError(`${destination}: nenhuma versão no ar para retirar`);
    await tx.update(schema.destination).set({ currentPublicationId: null }).where(eq(schema.destination.id, dest.id));
    await tx
      .update(schema.property)
      .set({ status: "draft" })
      .where(and(eq(schema.property.destinationId, dest.id), eq(schema.property.status, "published"), eq(schema.property.isDemo, false)));
    await queueRevalidation(tx, from, destination);
    return { from };
  });
}

/** O que a retirada tiraria do ar, sem gravar nada: a versão e quantas hospedagens ela tem. */
export async function previewWithdrawal(db: AnyDatabase, destination: string): Promise<{ from: number; properties: number }> {
  const [dest] = await db.select({ current: schema.destination.currentPublicationId }).from(schema.destination).where(eq(schema.destination.slug, destination));
  if (!dest) throw new PublicationError(`destino ${destination} não existe na tabela destination`);
  if (dest.current === null) throw new PublicationError(`${destination}: nenhuma versão no ar para retirar`);
  const [row] = await db.select({ n: count() }).from(schema.pubProperty).where(eq(schema.pubProperty.publicationId, dest.current));
  return { from: dest.current, properties: row!.n };
}

/** Registra (ou reabre) a revalidação do site na mesma transação que troca a versão no ar. */
async function queueRevalidation(tx: Pick<AnyDatabase, "insert">, publicationId: number, destination: string) {
  const pr = schema.pendingRevalidation;
  const tags = [destinationTag(destination)];
  await tx
    .insert(pr)
    .values({ publicationId, tags })
    .onConflictDoUpdate({ target: pr.publicationId, set: { tags, attempts: 0, lastAttemptAt: null, confirmedAt: null } });
}
