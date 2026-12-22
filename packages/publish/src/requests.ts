import { and, gt, isNotNull, isNull, lt, or, sql, eq } from "drizzle-orm";
import { schema, type AnyDatabase } from "@qe/db";

/**
 * Pedido de publicação durável. O worker grava `destination.publish_requested_at` antes de pôr o
 * pedido na fila; toda publicação que olha o destino inteiro grava `publish_checked_at` com o instante
 * em que começou (`publishDestination`). Pedido mais novo que a última conferência e mais velho que a
 * janela de espera se perdeu no caminho (Redis fora do ar entre o banco e a fila): o
 * `sweeper.reconcile` pede de novo. Pedir de novo é barato: sem mudança, a publicação não cria versão.
 */
export async function requestPublication(db: AnyDatabase, destination: string, now = new Date()): Promise<void> {
  const d = schema.destination;
  await db
    .update(d)
    .set({ publishRequestedAt: sql`greatest(${d.publishRequestedAt}, ${now.toISOString()}::timestamptz)` })
    .where(eq(d.slug, destination));
}

export interface LostPublishRequest {
  destination: string;
  requestedAt: Date;
  checkedAt: Date | null;
}

/** Destinos com pedido de publicação mais velho que `olderThanMs` e ainda não atendido. */
export async function lostPublishRequests(db: AnyDatabase, { now = new Date(), olderThanMs }: { now?: Date; olderThanMs: number }): Promise<LostPublishRequest[]> {
  const d = schema.destination;
  const rows = await db
    .select({ destination: d.slug, requestedAt: d.publishRequestedAt, checkedAt: d.publishCheckedAt })
    .from(d)
    .where(
      and(
        isNotNull(d.publishRequestedAt),
        lt(d.publishRequestedAt, new Date(now.getTime() - olderThanMs)),
        or(isNull(d.publishCheckedAt), gt(d.publishRequestedAt, d.publishCheckedAt)),
      ),
    )
    .orderBy(d.slug);
  return rows.map((r) => ({ destination: r.destination, requestedAt: r.requestedAt!, checkedAt: r.checkedAt }));
}
