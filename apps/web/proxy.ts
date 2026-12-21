import { NextResponse, type NextRequest } from "next/server";
import { getSite, resolveQeEnv, siteForHost, type QeEnv } from "@qe/sites";

/**
 * Host → site (ADR-0004). Reescreve /x para /[site]/x.
 * - Staging/preview: senha (SITE_PASSWORD) e X-Robots-Tag: noindex em tudo. No `next dev`, localhost
 *   dispensa a senha (o túnel do ngrok não).
 * - Previews da Vercel (*.vercel.app) não têm host próprio por guia: use ?__site=<slug> (fica em cookie).
 * - Combinações de filtro (?f= / ?ate=) recebem noindex,follow (ADR-0020).
 */

const SITE_COOKIE = "qe_site";

function env(): QeEnv {
  return resolveQeEnv();
}

function unauthorized() {
  return new NextResponse("Acesso restrito ao ambiente de homologação.", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Qual Estadia staging", charset="UTF-8"' },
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

export function proxy(req: NextRequest) {
  const e = env();
  const url = req.nextUrl;

  if (e !== "production" && !checkPassword(req, e)) return unauthorized();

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

  const rewritten = url.clone();
  rewritten.pathname = `/${site.slug}${url.pathname === "/" ? "" : url.pathname}`;
  const res = NextResponse.rewrite(rewritten);

  const isFilterCombo =
    url.pathname.startsWith("/hospedagens") && (url.searchParams.has("f") || url.searchParams.has("ate"));
  if (e !== "production") res.headers.set("X-Robots-Tag", "noindex, nofollow");
  else if (isFilterCombo || url.pathname.startsWith("/ir/") || url.pathname.startsWith("/busca"))
    res.headers.set("X-Robots-Tag", "noindex, follow");

  return res;
}

export const config = {
  // Fora: assets internos, otimizador de imagem e arquivos estáticos do public/.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|demo/).*)"],
};
