import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { site as siteParam } from "next/root-params";
import { cityStays, defaultSort, mainAnchor, neighborMunicipality } from "@qe/domain";
import { Breadcrumbs, PageHeader } from "@/components/layout";
import { ListingAnswer, ListingInsights, ListingMetrics, PropertyGrid } from "@/components/listing";
import { getRegionPhrase, getRegionsIndex, getStaysBundle, guidesWithStays, listProperties, staysParams } from "@/lib/data";
import { pageMetadata } from "@/lib/metadata";
import { requireGuide } from "@/lib/site";

/** Página inteira no HTML: sem isto, buscador e IA recebem só o "Carregando…" dentro do <main>. */
export const ensureStatic = "navigation";
/** De propósito: a troca de página espera o conteúdo, em vez de mostrar um aviso de carregamento. */
export const instant = false;

export async function generateStaticParams() {
  const all = await Promise.all(
    (await guidesWithStays()).map(async (g) => (await getStaysBundle(g.destination)).regions.map((r) => ({ site: g.slug, regiao: r.slug }))),
  );
  return staysParams(all.flat(), "regiao");
}

/** "Pousadas e casas no Centro Histórico de X", como se busca. Sem `na_frase`, só o nome da região. */
const regionTitle = (region: string, city: string, phrase?: string) => (phrase ? `Pousadas e casas ${phrase}` : `Onde ficar: ${region}, ${city}`);

export async function generateMetadata(props: PageProps<"/[site]/regioes/[regiao]">): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const { regiao } = await props.params;
  const [b, index, phrase] = await Promise.all([getStaysBundle(site.destination), getRegionsIndex(site.destination), getRegionPhrase(site.destination, regiao)]);
  const r = b.regions.find((x) => x.slug === regiao);
  if (!r) return {};
  return pageMetadata(site, {
    title: regionTitle(r.name, b.config.name, phrase),
    description: r.description ?? `Hospedagens na região ${r.name} em ${b.config.name}.`,
    path: `/regioes/${regiao}`,
    // Portão por lista (§4.7): menos de 3 reserváveis → fora do índice e do sitemap.
    indexable: !!index.find((x) => x.slug === regiao)?.indexable,
  });
}

export default async function RegionPage(props: PageProps<"/[site]/regioes/[regiao]">) {
  const site = requireGuide(await siteParam());
  const { regiao } = await props.params;
  const b = await getStaysBundle(site.destination);
  const r = b.regions.find((x) => x.slug === regiao);
  if (!r) notFound();
  const neighbor = neighborMunicipality(b.config, regiao);
  // Região vizinha: a distância de carro está no texto dela, e o tempo a pé até a cidade não ajuda.
  const anchorSlug = neighbor ? undefined : mainAnchor(b.config);
  const anchor = b.places.find((p) => p.slug === anchorSlug);
  const sort = defaultSort(b.config, b.regions);
  const [properties, published, phrase] = await Promise.all([
    listProperties(site.destination, { region: regiao }, sort),
    listProperties(site.destination),
    getRegionPhrase(site.destination, regiao),
  ]);
  // Região vizinha se compara com o guia inteiro; as da cidade, só com a cidade.
  const all = neighbor ? published : cityStays(published, b.config);
  const title = regionTitle(r.name, b.config.name, phrase);
  const subject = `na região ${r.name}`;
  return (
    <div className="space-y-12">
      <div className="space-y-6">
        <PageHeader title={title} intro={r.description}>
          <Breadcrumbs items={[{ href: "/", label: b.config.name }, { label: r.name }]} />
        </PageHeader>
        <ListingAnswer properties={properties} subject={subject} anchor={anchor} bundle={b} />
      </div>
      <PropertyGrid properties={properties} bundle={b} anchor={anchor} pageType="region" sort={sort} />
      <ListingMetrics properties={properties} anchor={anchor} />
      <ListingInsights site={site} bundle={b} path={`/regioes/${regiao}`} title={title} subject={subject} properties={properties} all={all} anchor={anchor} fitMap />
    </div>
  );
}
