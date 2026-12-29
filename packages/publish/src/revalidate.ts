import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { schema, type AnyDatabase } from "@qe/db";

/**
 * `publish.revalidate` (ADR-0021, §5.4): envia ao site as revalidações registradas na transação de
 * cada publicação (e de cada desfazer) e reenvia até o site confirmar, inclusive depois de o
 * processo reiniciar: o estado fica em `pending_revalidation`, não na memória.
 *
 * - Uma chamada por conjunto de tags: publicações seguidas do mesmo destino pendentes juntas são
 *   confirmadas por uma revalidação só (a tag é a do destino inteiro).
 * - Falha (rede, 5xx, 401): soma uma tentativa e espera antes da próxima (1, 2, 4… até 60 min).
 * - Cada envio marca as linhas antes da chamada (`last_attempt_at`) e só fecha as que continuam com a
 *   marca: um desfazer ou uma retirada durante a chamada reabre a linha, e o pedido novo não se perde.
 * - O teto de 24 h do ISR garante a convergência mesmo se o site ficar fora por muito tempo.
 *
 * O site responde em `POST /api/revalidate` com `Authorization: Bearer <REVALIDATE_SECRET>`.
 */
export interface RevalidateOptions {
  /** `REVALIDATE_URL`: endereço de `/api/revalidate` do ambiente (qualquer host do app serve). */
  endpoint: string;
  /** `REVALIDATE_SECRET`, o mesmo do site. */
  secret: string;
  now?: Date;
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** Ignora a espera entre tentativas (comando manual). */
  ignoreBackoff?: boolean;
}

export interface RevalidateReport {
  /** Chamadas feitas ao site. */
  attempted: number;
  /** Publicações confirmadas nesta rodada. */
  confirmed: number[];
  failed: { tags: string[]; publicationIds: number[]; error: string }[];
  /** Pendentes que ainda esperam a próxima tentativa. */
  waiting: number;
}

const MINUTE = 60_000;
/** Espera depois de `attempts` falhas: 1, 2, 4, 8… minutos, no máximo 60. */
export const backoffMs = (attempts: number) => Math.min(60 * MINUTE, MINUTE * 2 ** Math.max(0, attempts - 1));

export async function sendPendingRevalidations(db: AnyDatabase, opts: RevalidateOptions): Promise<RevalidateReport> {
  const now = opts.now ?? new Date();
  const doFetch = opts.fetch ?? fetch;
  const pr = schema.pendingRevalidation;
  const pending = await db.select().from(pr).where(isNull(pr.confirmedAt)).orderBy(asc(pr.publicationId));
  const report: RevalidateReport = { attempted: 0, confirmed: [], failed: [], waiting: 0 };

  const groups = new Map<string, typeof pending>();
  for (const row of pending) {
    const key = [...row.tags].sort().join(",");
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  for (const rows of groups.values()) {
    const due = opts.ignoreBackoff || rows.some((r) => !r.lastAttemptAt || now.getTime() - r.lastAttemptAt.getTime() >= backoffMs(r.attempts));
    if (!due) {
      report.waiting += rows.length;
      continue;
    }
    const tags = rows[0]!.tags;
    const ids = rows.map((r) => r.publicationId);
    report.attempted++;
    await db.update(pr).set({ lastAttemptAt: now }).where(and(inArray(pr.publicationId, ids), isNull(pr.confirmedAt)));
    let error: string | null = null;
    try {
      const res = await doFetch(opts.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${opts.secret}` },
        body: JSON.stringify({ tags }),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
      });
      if (!res.ok) error = `HTTP ${res.status}`;
    } catch (e) {
      error = (e as Error).message;
    }
    if (error === null) {
      const done = await db
        .update(pr)
        .set({ confirmedAt: now })
        .where(and(inArray(pr.publicationId, ids), isNull(pr.confirmedAt), eq(pr.lastAttemptAt, now)))
        .returning({ id: pr.publicationId });
      report.confirmed.push(...done.map((d) => d.id));
    } else {
      for (const r of rows) await db.update(pr).set({ attempts: r.attempts + 1 }).where(and(eq(pr.publicationId, r.publicationId), eq(pr.lastAttemptAt, now)));
      report.failed.push({ tags, publicationIds: ids, error });
    }
  }
  return report;
}
