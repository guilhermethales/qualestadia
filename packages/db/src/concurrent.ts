/**
 * Roda `fn` sobre os itens em ondas de até `width` tarefas concorrentes. Numa transação, o
 * postgres.js manda as consultas concorrentes em sequência pela mesma conexão (pipelining), desde
 * que a conexão use prepared statements (`createDb(url, { prepare: true })`): o custo de ida e
 * volta é pago uma vez por onda, não uma vez por consulta. O primeiro item roda sozinho para
 * preparar os formatos de consulta; consulta inédita não entra no pipeline. Só para tarefas
 * independentes entre si. Devolve os resultados na ordem dos itens.
 *
 * Se alguma falha, a transação já está abortada: as outras falham com 25P02. O erro devolvido é o
 * primeiro que não é esse (a causa).
 */
export async function inWaves<T, R>(items: readonly T[], fn: (item: T, index: number) => Promise<R>, width = 50): Promise<R[]> {
  if (!items.length) return [];
  const out: R[] = [await fn(items[0]!, 0)];
  for (let i = 1; i < items.length; i += width) {
    const settled = await Promise.allSettled(items.slice(i, i + width).map((item, j) => fn(item, i + j)));
    const failed = settled.filter((s): s is PromiseRejectedResult => s.status === "rejected");
    if (failed.length) throw (failed.find((f) => !isAborted(f.reason)) ?? failed[0]!).reason;
    for (const s of settled) out.push((s as PromiseFulfilledResult<R>).value);
  }
  return out;
}

const isAborted = (e: unknown) => {
  const err = e as { code?: string; cause?: { code?: string } } | undefined;
  return err?.code === "25P02" || err?.cause?.code === "25P02";
};
