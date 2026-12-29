import { and, asc, inArray, isNull, sql } from "drizzle-orm";
import { schema, type AnyDatabase } from "@qe/db";

/**
 * `publish.revalidate` (ADR-0021, §5.4): envia ao site as revalidações registradas na transação de
 * cada publicação (e de cada desfazer) e reenvia até o site confirmar, inclusive depois de o
 * processo reiniciar: o estado fica em `pending_revalidation`, não na memória.
 *
 * - Uma chamada por conjunto de tags: publicações seguidas do mesmo destino pendentes juntas são
 *   confirmadas por uma revalidação só (a tag é a do destino inteiro).
 * - Falha (rede, 5xx, 401): soma uma tentativa e espera antes da próxima (1, 2, 4… até 60 min).
 * - Cada envio marca as linhas antes da chamada e guarda a geração de cada uma (`xmin`, a transação do
 *   Postgres que escreveu a linha por último); depois, só fecha as que continuam nessa geração. Um
 *   desfazer, uma retirada ou outro envio durante a chamada muda a geração: o pedido novo não se perde,
 *   nem com dois envios no mesmo milissegundo.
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

/**
 * Geração da linha: o Postgres a troca sozinho em toda escrita, então quem reabre não precisa lembrar.
 * `xmin` é o id da transação que escreveu, então a troca depende de cada escrita ter a sua: as
 * marcações daqui rodam em autocommit (`db`, nunca dentro de um `db.transaction`) e a retirada
 * (`withdrawPublication`) abre transação própria. Duas escritas na mesma transação ficam com a mesma geração.
 */
const generation = sql<string>`xmin::text`;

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
    const marked = await db
      .update(pr)
      .set({ lastAttemptAt: now })
      .where(and(inArray(pr.publicationId, rows.map((r) => r.publicationId)), isNull(pr.confirmedAt)))
      .returning({ id: pr.publicationId, generation });
    // Outro envio confirmou todas entre a leitura e a marca.
    if (!marked.length) continue;
    const ids = marked.map((m) => m.id);
    // Um UPDATE só: todas as linhas marcadas ficam na mesma geração.
    const mine = and(inArray(pr.publicationId, ids), sql`${generation} = ${marked[0]!.generation}`);
    report.attempted++;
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
      const done = await db.update(pr).set({ confirmedAt: now }).where(mine).returning({ id: pr.publicationId });
      report.confirmed.push(...done.map((d) => d.id));
    } else {
      await db.update(pr).set({ attempts: sql`${pr.attempts} + 1` }).where(mine);
      report.failed.push({ tags, publicationIds: ids, error });
    }
  }
  return report;
}
