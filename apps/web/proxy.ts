import { NextResponse, type NextRequest } from "next/server";
import { getCatalogReader, type CatalogRouting } from "@qe/catalog";
import { getSite, INDEXNOW_KEY, resolveQeEnv, siteForHost, type QeEnv } from "@qe/sites";
import { FAVICON_FILES } from "@/lib/favicon";

/**
 * Host → site (ADR-0004). Reescreve /x para /[site]/x.
 * - Staging/preview: senha (SITE_PASSWORD) e X-Robots-Tag: noindex em tudo. No `next dev`, localhost
 *   dispensa a senha (o túnel do ngrok não).
 * - Produção antes da abertura: com SITE_PASSWORD definida, fica fechada como o staging (senha e noindex
 *   em tudo), já nos domínios finais. Na abertura, apaga-se a variável (docs/runbooks/producao.md).
 * - Previews da Vercel (*.vercel.app) não têm host próprio por guia: use ?__site=<slug> (fica em cookie).
 * - Combinações de filtro (?f= / ?ate=) recebem noindex,follow (ADR-0020).
 * - Fichas (§5.2): slug antigo → 301 para o atual; hospedagem encerrada → 410 (rota `/encerrada/`).
 *   Os dois vêm da versão no ar (`pub.redirect`, `pub.closed_property`).
 * - `/<chave>.txt`: arquivo da chave do IndexNow, igual em todos os hosts.
 * - `/api/revalidate` dispensa a senha do staging: tem o próprio segredo (Bearer).
 */

const SITE_COOKIE = "qe_site";

function env(): QeEnv {
  return resolveQeEnv();
}

function unauthorized() {
  return new NextResponse("Acesso restrito.", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Qual Estadia", charset="UTF-8"' },
  });
}

/**
 * Acesso local no `next dev` (localhost, *.localhost, 127.0.0.1) dispensa a senha. Pelo túnel
 * (ngrok) o host visto é o do túnel (no Host ou, com reescrita, no x-forwarded-host): a senha
 * continua valendo.
 */
function isLocalDev(req: NextRequest, e: QeEnv): boolean {
  if (e !== "development") return false;
  const hostname = (req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "").toLowerCase().replace(/:\d+$/, "");
  return hostname === "localhost" || hostname.endsWith(".localhost") || hostname === "127.0.0.1";
}

function checkPassword(req: NextRequest, e: QeEnv): boolean {
  const password = process.env.SITE_PASSWORD;
  if (!password || isLocalDev(req, e)) return true;
  const auth = req.headers.get("authorization");
  if (!auth?.startsWith("Basic ")) return false;
  const [, pass] = atob(auth.slice(6)).split(":");
  return pass === password;
}

/**
 * Redirects e encerradas da versão no ar, por destino, guardados por 1 min em cada instância. O
 * proxy não usa o cache do Next (`use cache` não vale aqui); depois de uma publicação ou de um
 * desfazer, cada instância passa a ver a versão nova em até 1 min. Erro na leitura não derruba o
 * site: a ficha segue o caminho normal (200 ou 404).
 */
const ROUTING_TTL_MS = 60_000;
const routingCache = new Map<string, { at: number; value: Promise<CatalogRouting | null> }>();

function routingFor(destination: string): Promise<CatalogRouting | null> {
  const now = Date.now();
  const hit = routingCache.get(destination);
  if (hit && now - hit.at < ROUTING_TTL_MS) return hit.value;
  const value = Promise.resolve()
    .then(() => getCatalogReader().routing(destination))
    .catch((err: unknown) => {
      console.error(JSON.stringify({ msg: "routing lookup failed", destination, error: String(err) }));
      routingCache.delete(destination);
      return null;
    });
  routingCache.set(destination, { at: now, value });
  return value;
}

/**
 * Endereço público → rota interna. `sitemap.xml` não pode ser o nome da pasta da rota: o Next trata
 * `app/[site]/sitemap.xml` como a convenção de metadados e a publica sem o site (`/-/sitemap.xml`).
 */
const INTERNAL_PATHS: Record<string, string> = {
  "/sitemap.xml": "/sitemap-index.xml",
  // Ícones por site (cor do tema), nos endereços que navegadores e buscadores procuram sozinhos.
  ...Object.fromEntries(FAVICON_FILES.map((file) => [`/${file}`, `/favicon/${file}`])),
};

const PROPERTY_PATH = /^\/hospedagem\/([a-z0-9-]+)\/?$/;

export async function proxy(req: NextRequest) {
  const e = env();
  const url = req.nextUrl;
  // Fechado: senha (se houver) e noindex em tudo. Na produção, só enquanto a SITE_PASSWORD existir.
  const closed = e !== "production" || Boolean(process.env.SITE_PASSWORD);

  if (closed && url.pathname !== "/api/revalidate" && !checkPassword(req, e)) return unauthorized();

  // Override de site para previews e desenvolvimento.
  const override = url.searchParams.get("__site");
  if (override && e !== "production" && getSite(override)) {
    const clean = url.clone();
    clean.searchParams.delete("__site");
    const res = NextResponse.redirect(clean);
    res.cookies.set(SITE_COOKIE, override, { path: "/", httpOnly: true, sameSite: "lax" });
    return res;
  }

  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "";
  const fromCookie = e !== "production" ? req.cookies.get(SITE_COOKIE)?.value : undefined;
  const site = siteForHost(host, e) ?? (fromCookie ? getSite(fromCookie) : undefined) ?? (e !== "production" ? getSite("portal") : undefined);
  if (!site) return new NextResponse("Site não encontrado.", { status: 404 });

  if (url.pathname === `/${INDEXNOW_KEY}.txt`) return new NextResponse(INDEXNOW_KEY, { headers: { "Content-Type": "text/plain; charset=utf-8" } });

  const rewritten = url.clone();
  rewritten.pathname = `/${site.slug}${url.pathname === "/" ? "" : (INTERNAL_PATHS[url.pathname] ?? url.pathname)}`;

  const propertySlug = site.kind === "guide" ? PROPERTY_PATH.exec(url.pathname)?.[1] : undefined;
  if (site.kind === "guide" && propertySlug) {
    const routing = await routingFor(site.destination);
    const to = routing?.redirects[`/hospedagem/${propertySlug}`];
    if (to) {
      const target = url.clone();
      target.pathname = to;
      return NextResponse.redirect(target, 301);
    }
    if (routing?.closed.includes(propertySlug)) rewritten.pathname = `/${site.slug}/encerrada/${propertySlug}`;
  }

  const isFilterCombo =
    url.pathname.startsWith("/hospedagens") && (url.searchParams.has("f") || url.searchParams.has("ate"));
  // `/hospedagens` é estática; a combinação de filtros é lida a cada pedido, em outra rota.
  if (isFilterCombo && url.pathname === "/hospedagens") rewritten.pathname = `/${site.slug}/filtrar`;

  const res = NextResponse.rewrite(rewritten);

  if (closed) res.headers.set("X-Robots-Tag", "noindex, nofollow");
  else if (isFilterCombo || url.pathname.startsWith("/ir/") || url.pathname.startsWith("/busca"))
    res.headers.set("X-Robots-Tag", "noindex, follow");

  return res;
}

export const config = {
  // Fora: assets internos, otimizador de imagem e arquivos estáticos do public/.
  matcher: ["/((?!_next/static|_next/image|demo/|fotos/).*)"],
};
