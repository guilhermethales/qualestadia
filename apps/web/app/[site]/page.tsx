import type { Metadata } from "next";
import { deLugar } from "@qe/domain";
import Link from "next/link";
import { site as siteParam } from "next/root-params";
import type { GuideSite } from "@qe/sites";
import { JsonLd, PageHeader } from "@/components/layout";
import { Mdx } from "@/components/mdx";
import { getArticles, getBundle, getGuideHome, getRaioX, getSelectionsIndex, publishedGuides } from "@/lib/data";
import { absoluteUrl, requireSite } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  const site = requireSite(await siteParam());
  if (site.kind === "portal") return { alternates: { canonical: "/" } };
  const home = await getGuideHome(site.destination);
  return {
    title: { absolute: home?.frontmatter.title ?? site.name },
    description: home?.frontmatter.description ?? site.tagline,
    alternates: { canonical: "/" },
  };
}

export default async function Home() {
  const site = requireSite(await siteParam());
  return site.kind === "portal" ? <PortalHome /> : <GuideHome site={site} />;
}

async function PortalHome() {
  const cards = await Promise.all(
    (await publishedGuides()).map(async (g) => ({ guide: g, raio: await getRaioX(g.destination), bundle: await getBundle(g.destination) })),
  );
  return (
    <div className="space-y-12">
      <PageHeader
        title="Escolha o destino. Depois, a hospedagem certa."
        intro="Guias locais de hospedagem com dados verificáveis: caminhada medida pelo trajeto, estrutura confirmada e links diretos para reservar."
      />
      <form action="/busca" method="get" className="flex max-w-xl gap-2" role="search">
        <label htmlFor="q" className="sr-only">Buscar destino</label>
        <input id="q" name="q" placeholder="Buscar destino" className="flex-1 rounded-lg border border-line bg-paper px-4 py-2" />
        <button className="rounded-lg bg-accent px-4 py-2 text-accent-ink">Buscar</button>
      </form>
      <section id="destinos" className="space-y-4">
        <h2 className="font-serif text-2xl font-semibold">Destinos</h2>
        <ul className="grid gap-4 md:grid-cols-2">
          {cards.map(({ guide, raio, bundle }) => (
            <li key={guide.slug} className="rounded-xl border border-line bg-paper p-5">
              <h3 className="font-serif text-xl font-semibold">
                <Link href={`/destinos/${guide.destination}`} className="hover:underline">
                  {bundle.config.name}
                </Link>
              </h3>
              <p className="mt-1 text-sm text-muted">{guide.tagline}</p>
              <p className="mt-3 text-sm">{raio.total} hospedagens no guia</p>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

async function GuideHome({ site }: { site: GuideSite }) {
  const dest = site.destination;
  const [home, bundle, raio, selections, articles] = await Promise.all([
    getGuideHome(dest),
    getBundle(dest),
    getRaioX(dest),
    getSelectionsIndex(dest),
    getArticles(dest),
  ]);
  const anchorPlace = bundle.places.find((p) => p.slug === raio.anchor);
  const anchors = bundle.places.filter((p) => p.isAnchor);
  return (
    <div className="space-y-12">
      <PageHeader title={home?.frontmatter.headline ?? site.name} intro={home?.frontmatter.intro} />

      {raio.anchor && (
        <section aria-labelledby="raio-x" className="rounded-xl bg-accent-soft p-5">
          <h2 id="raio-x" className="font-serif text-xl font-semibold">Raio-X das hospedagens em {bundle.config.name}</h2>
          <dl className="mt-3 grid gap-4 sm:grid-cols-3">
            <div><dt className="text-sm text-muted">No guia</dt><dd className="text-2xl font-semibold">{raio.total}</dd></div>
            <div><dt className="text-sm text-muted">Até 10 min a pé {anchorPlace ? deLugar(anchorPlace) : ""}</dt><dd className="text-2xl font-semibold">{raio.nearCount}</dd></div>
            <div><dt className="text-sm text-muted">Perto e com vaga no local</dt><dd className="text-2xl font-semibold">{raio.nearWithParking}</dd></div>
          </dl>
          <p className="mt-3 text-xs text-muted">Calculado a partir dos dados publicados. <Link href="/como-medimos" className="underline">Como medimos</Link></p>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="font-serif text-2xl font-semibold">Encontre uma hospedagem para sua viagem</h2>
        <ul className="flex flex-wrap gap-2">
          {anchors.map((a) => (
            <li key={a.slug}><Link href={`/perto-de/${a.slug}`} className="block rounded-full border border-line bg-paper px-4 py-2 text-sm">Perto {deLugar(a)}</Link></li>
          ))}
          {bundle.config.landings.map((l) => (
            <li key={l.slug}><Link href={`/hospedagens/${l.slug}`} className="block rounded-full border border-line bg-paper px-4 py-2 text-sm">{l.title.replace(` em ${bundle.config.name}`, "")}</Link></li>
          ))}
          <li><Link href="/hospedagens" className="block rounded-full bg-accent px-4 py-2 text-sm text-accent-ink">Todas as hospedagens</Link></li>
        </ul>
      </section>

      {selections.some((s) => s.indexable) && (
        <section className="space-y-3">
          <h2 className="font-serif text-2xl font-semibold">Seleções</h2>
          <ul className="grid gap-4 md:grid-cols-2">
            {selections.filter((s) => s.indexable).map((s) => (
              <li key={s.slug} className="rounded-xl border border-line bg-paper p-5">
                <Link href={`/selecoes/${s.slug}`} className="font-semibold hover:underline">{s.title}</Link>
                <p className="mt-1 text-sm text-muted">{s.description}</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="font-serif text-2xl font-semibold">Regiões</h2>
        <ul className="grid gap-4 md:grid-cols-3">
          {bundle.regions.map((r) => (
            <li key={r.slug} className="rounded-xl border border-line bg-paper p-5">
              <Link href={`/regioes/${r.slug}`} className="font-semibold hover:underline">{r.name}</Link>
              {r.description && <p className="mt-1 text-sm text-muted">{r.description}</p>}
            </li>
          ))}
        </ul>
      </section>

      {home && <Mdx source={home.body} />}

      {articles.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-serif text-2xl font-semibold">Guia</h2>
          <ul className="space-y-2">
            {articles.map((a) => (
              <li key={a.slug}><Link href={`/guia/${a.slug}`} className="underline">{a.title}</Link></li>
            ))}
          </ul>
        </section>
      )}

      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "WebSite",
          name: site.name,
          url: absoluteUrl(site, "/"),
          publisher: { "@type": "Organization", name: "Qual Estadia" },
        }}
      />
    </div>
  );
}
