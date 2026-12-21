import { sql } from "drizzle-orm";

type Executor = { execute: (query: ReturnType<typeof sql>) => Promise<unknown> };

const key = (propertyId: string) => sql`hashtextextended(${`media_asset:${propertyId}`}, 0)`;

/**
 * Trava as fotos de uma hospedagem até o fim da transação (advisory lock). O `media.ingest` e a
 * junção de hospedagens usam a mesma chave: duas rodadas não processam a mesma hospedagem ao mesmo
 * tempo, e uma junção espera a rodada que está gravando fotos na absorvida ou na sobrevivente.
 */
export async function lockPropertyMedia(tx: Executor, propertyIds: string[]): Promise<void> {
  // Ordem fixa: duas transações que travam o mesmo par nunca esperam uma pela outra em círculo.
  for (const id of [...new Set(propertyIds)].sort()) await tx.execute(sql`select pg_advisory_xact_lock(${key(id)})`);
}

/** Tenta travar sem esperar. `false` = outra transação está com a hospedagem. */
export async function tryLockPropertyMedia(tx: Executor, propertyId: string): Promise<boolean> {
  const res = (await tx.execute(sql`select pg_try_advisory_xact_lock(${key(propertyId)}) as ok`)) as unknown;
  const rows = (Array.isArray(res) ? res : (res as { rows: unknown[] }).rows) as { ok: boolean }[];
  return rows[0]?.ok === true;
}
