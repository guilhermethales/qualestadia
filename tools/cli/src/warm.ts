/**
 * `pnpm qe warm`: abre uma vez cada ficha dos sites de produção, pelo sitemap no ar. As fichas são
 * geradas no primeiro acesso (arquitetura §5.4) e cada deploy começa com o cache vazio: sem isto, o
 * primeiro visitante (ou o Google) de cada ficha espera a página ser gerada. Roda no fim da promoção.
 */
import { siteOrigin, sites } from "@qe/sites";

const USAGE = "uso: pnpm qe warm [--concurrency n]";

async function timed(url: string): Promise<{ ok: boolean; ms: number }> {
  const start = Date.now();
  try {
    const res = await fetch(url, { headers: { "user-agent": "qualestadia-warm" }, signal: AbortSignal.timeout(60_000) });
    await res.arrayBuffer();
    return { ok: res.ok, ms: Date.now() - start };
  } catch {
    return { ok: false, ms: Date.now() - start };
  }
}

export async function warmCommand(args: string[]) {
  const at = args.indexOf("--concurrency");
  const concurrency = at >= 0 ? Number(args[at + 1]) : 8;
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error(USAGE);

  for (const site of sites) {
    if (site.kind !== "guide") continue;
    const origin = siteOrigin(site, "production");
    if (!origin) continue;
    const sitemap = await fetch(`${origin}/sitemap-hospedagens.xml`, { headers: { "user-agent": "qualestadia-warm" } });
    if (!sitemap.ok) {
      console.log(`${origin}: sitemap das hospedagens respondeu ${sitemap.status}; nada aberto`);
      continue;
    }
    const urls = [...(await sitemap.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!).filter((u) => u.includes("/hospedagem/"));
    const times: number[] = [];
    let failed = 0;
    let next = 0;
    const start = Date.now();
    await Promise.all(
      Array.from({ length: Math.min(concurrency, urls.length) }, async () => {
        while (next < urls.length) {
          const r = await timed(urls[next++]!);
          times.push(r.ms);
          if (!r.ok) failed++;
        }
      }),
    );
    times.sort((a, b) => a - b);
    const median = times[Math.floor(times.length / 2)] ?? 0;
    console.log(
      `${origin}: ${urls.length} fichas abertas em ${Math.round((Date.now() - start) / 1000)} s` +
        ` (mediana ${(median / 1000).toFixed(1)} s, máximo ${((times.at(-1) ?? 0) / 1000).toFixed(1)} s)` +
        (failed ? `; ${failed} com erro` : ""),
    );
    if (failed) console.log(`::warning::${origin}: ${failed} fichas não abriram`);
  }
}
