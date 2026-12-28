/**
 * Avisa o site que as notícias do destino mudaram (`POST /api/revalidate`). Notícia não tem versão em
 * `publication`, então não passa pelo `pending_revalidation`: falhou, o job inteiro tenta de novo, e a
 * nova rodada encontra a notícia do dia já gravada e só refaz o aviso.
 */
export async function revalidateNews(destination: string, opts: { endpoint: string; secret: string; fetch?: typeof fetch }): Promise<void> {
  const res = await (opts.fetch ?? fetch)(opts.endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${opts.secret}` },
    body: JSON.stringify({ tags: [`news:${destination}`] }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`news revalidation: HTTP ${res.status}`);
}
