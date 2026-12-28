import Link from "next/link";
import { site as siteParam } from "next/root-params";
import { CONTACT_EMAIL, getSite, type Site } from "@qe/sites";
import { CookiePreferencesButton } from "./cookie-consent";
import { getOpenSections } from "@/lib/data";
import { absoluteUrl } from "@/lib/site";
import { MobileMenu } from "./mobile-menu";

export function DemoBanner({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <div role="note" className="bg-amber-100 px-4 py-1.5 text-center text-xs text-amber-900">
      Dados fictícios: hospedagens, fotos e medições desta versão são de demonstração.
    </div>
  );
}

export async function SiteHeader({ site, live }: { site: Site; /** O guia está no ar. */ live: boolean }) {
  const open = site.kind === "guide" && live ? await getOpenSections(site.destination) : { stays: false, tours: false, comparisons: false, arrival: false, season: false, itineraries: false, ranking: false, news: false };
  const links =
    site.kind === "guide"
      ? site.nav.filter((n) => !n.section || open[n.section]).map((n) => ({ href: n.href, label: n.label }))
      : [
          { href: "/#destinos", label: "Destinos" },
          { href: "/busca", label: "Buscar" },
        ];
  return (
    <header className="border-b border-line bg-surface">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-x-6 gap-y-3 px-5 py-4 md:flex-wrap">
        <Link href="/" className="flex min-w-0 items-center gap-2 font-serif text-xl leading-tight font-semibold text-ink">
          <span aria-hidden className="grid size-7 place-items-center rounded-full bg-brand text-sm text-white">
            {site.name.slice(0, 1)}
          </span>
          {site.name}
        </Link>
        <nav aria-label="Principal" className="hidden flex-wrap gap-x-5 gap-y-2 text-sm text-ink md:flex">
          {links.map((n) => (
            <Link key={n.href} href={n.href} className="hover:underline">
              {n.label}
            </Link>
          ))}
        </nav>
        <MobileMenu>
          <nav aria-label="Principal" className="flex flex-col text-sm text-ink">
            {links.map((n) => (
              <Link key={n.href} href={n.href} className="rounded-lg px-3 py-2.5 hover:bg-accent-soft">
                {n.label}
              </Link>
            ))}
          </nav>
        </MobileMenu>
      </div>
    </header>
  );
}

export function SiteFooter({ site, usesOsm }: { site: Site; usesOsm: boolean }) {
  return (
    <footer className="mt-16 bg-ink text-sm text-white/80">
      <div className="mx-auto max-w-6xl space-y-4 px-5 py-10">
        <p className="font-serif text-lg text-white">
          {site.name}
          {site.kind === "guide" && <span className="ml-2 text-sm font-normal text-white/60">· {site.endorsement}</span>}
        </p>
        <p className="max-w-3xl">
          Guia independente. Quando você reserva a partir dos nossos links, podemos receber uma comissão, sem custo
          extra para você. Destaques pagos aparecem sempre com o rótulo “Patrocinado” e não mudam a ordem das seleções.
        </p>
        <nav aria-label="Rodapé" className="flex flex-wrap gap-5 underline">
          {site.kind === "guide" && <Link href="/como-medimos">Como medimos</Link>}
          {site.kind === "guide" && <Link href="/outros-destinos">Outros destinos</Link>}
          <Link href="/sobre">Sobre</Link>
          <a href={`mailto:${CONTACT_EMAIL}`} className="wrap-anywhere">{CONTACT_EMAIL}</a>
          {site.googleTagId && <CookiePreferencesButton />}
        </nav>
        {usesOsm && (
          <p className="text-xs text-white/50">
            Mapas e rotas: © colaboradores do OpenStreetMap (ODbL) · © openrouteservice.org by HeiGIT.
          </p>
        )}
      </div>
    </footer>
  );
}

/**
 * Trilha visível e `BreadcrumbList` (§5.3). O último item é a página atual, sem link. URLs absolutas
 * no host do site da requisição (sem domínio público no ambiente, caminhos relativos).
 */
export async function Breadcrumbs({ items }: { items: { href?: string; label: string }[] }) {
  const site = getSite(await siteParam());
  return (
    <nav aria-label="Trilha" className="text-xs text-muted">
      {site && (
        <JsonLd
          data={{
            "@context": "https://schema.org",
            "@type": "BreadcrumbList",
            itemListElement: items.map((it, i) => ({
              "@type": "ListItem",
              position: i + 1,
              name: it.label,
              ...(it.href ? { item: absoluteUrl(site, it.href) } : {}),
            })),
          }}
        />
      )}
      <ol className="flex flex-wrap gap-1">
        {items.map((it, i) => (
          <li key={i} className="flex gap-1">
            {i > 0 && <span aria-hidden>›</span>}
            {it.href ? (
              <Link href={it.href} className="underline">
                {it.label}
              </Link>
            ) : (
              <span aria-current="page">{it.label}</span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

export function JsonLd({ data }: { data: unknown }) {
  return (
    <script
      type="application/ld+json"
      // JSON.stringify não escapa "<"; evita fechar a tag script.
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }}
    />
  );
}

export function PageHeader({ title, intro, children }: { title: string; intro?: string; children?: React.ReactNode }) {
  return (
    <div className="space-y-3">
      {children}
      <h1 className="font-serif text-4xl leading-tight font-semibold text-ink md:text-5xl">{title}</h1>
      {intro && <p className="max-w-3xl text-lg text-muted">{intro}</p>}
    </div>
  );
}
