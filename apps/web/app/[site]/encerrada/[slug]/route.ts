import { CHANNEL_LABEL, orderedChannels, roomChannels, type Property } from "@qe/domain";
import { findBundle, getClosedProperty } from "@/lib/data";
import { formatDate, KIND_LABEL } from "@/lib/format";
import { requireGuide } from "@/lib/site";

/**
 * Hospedagem encerrada (§5.2): 410 com conteúdo útil. O `proxy.ts` reescreve `/hospedagem/<slug>`
 * para cá quando o slug está entre as encerradas da versão no ar. Página não pode mudar o status
 * da resposta; um route handler pode, por isso o HTML é montado aqui, enxuto e sem scripts.
 *
 * Mostra as 5 reserváveis mais perto (a linha reta só ordena; nenhuma distância ou tempo aparece)
 * com o botão de reserva pelo `/ir/` (`page_type = closed`). Fora do índice e do sitemap.
 */
export async function GET(_req: Request, ctx: RouteContext<"/[site]/encerrada/[slug]">) {
  const { site: siteSlug, slug } = await ctx.params;
  const site = requireGuide(siteSlug);
  const [closed, bundle] = await Promise.all([getClosedProperty(site.destination, slug), findBundle(site.destination)]);
  const headers = {
    "Content-Type": "text/html; charset=utf-8",
    "X-Robots-Tag": "noindex, follow",
    "Cache-Control": "public, s-maxage=300, stale-while-revalidate=3600",
  };
  if (!closed || !bundle) return new Response("Página não encontrada.", { status: 404, headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" } });

  const regionName = (p: Property) => bundle.regions.find((r) => r.slug === p.region)?.name;
  const items = closed.nearby
    .map((p, i) => {
      const link = orderedChannels(p)[0] ?? roomChannels(p)[0];
      const where = [KIND_LABEL[p.kind], regionName(p)].filter(Boolean).join(" · ");
      const button = link ? `<a class="btn" rel="nofollow" href="/ir/${link.id}?p=closed&amp;pos=${i + 1}">${esc(CHANNEL_LABEL[link.channel])}</a>` : "";
      return `<li><div><a href="/hospedagem/${esc(p.slug)}">${esc(p.name)}</a><span>${esc(where)}</span></div>${button}</li>`;
    })
    .join("\n");
  const t = site.theme;
  const html = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, follow">
<title>${esc(closed.name)} encerrou as atividades · ${esc(site.name)}</title>
<style>
body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:${t.surface};color:${t.ink};line-height:1.5}
header,main{max-width:44rem;margin:0 auto;padding:1rem 1.25rem}
header a{color:${t.ink};font-weight:600;text-decoration:none}
h1{font-family:Georgia,serif;font-size:2rem;line-height:1.2;margin:1.5rem 0 .5rem}
p{color:${t.muted}}
ul{list-style:none;padding:0;margin:1.5rem 0}
li{display:flex;justify-content:space-between;align-items:center;gap:1rem;background:${t.paper};border:1px solid ${t.border};border-radius:.75rem;padding:.875rem 1rem;margin-bottom:.5rem}
li a{color:${t.ink};font-weight:600}
li span{display:block;font-size:.875rem;color:${t.muted}}
.btn{flex:none;background:${t.accent};color:${t.accentInk};border-radius:.5rem;padding:.5rem .875rem;text-decoration:none;font-weight:500}
.all{color:${t.accent}}
</style>
</head>
<body>
<header><a href="/">${esc(site.name)}</a></header>
<main>
<h1>Esta hospedagem encerrou as atividades</h1>
<p>${esc(closed.name)} encerrou as atividades e saiu do guia em ${formatDate(closed.closedAt)}.</p>
${items ? `<h2>Hospedagens perto</h2>\n<ul>\n${items}\n</ul>` : ""}
<p><a class="all" href="/hospedagens">Ver todas as hospedagens em ${esc(bundle.config.name)}</a></p>
</main>
</body>
</html>
`;
  return new Response(html, { status: 410, headers });
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
