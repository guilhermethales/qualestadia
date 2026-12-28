import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { site as siteParam } from "next/root-params";
import type { Property } from "@qe/domain";
import { Section } from "@/components/guide-home";
import { Breadcrumbs, JsonLd, PageHeader } from "@/components/layout";
import { getOpenSections, getRanking, getStaysBundle, latest } from "@/lib/data";
import { formatDate, kindLabel } from "@/lib/format";
import { formatGuideScore, GROUP_TEXT, GROUP_TITLE, guideWeights, rankingTitle } from "@/lib/guide-score";
import { cardPrice, formatScore, ratingsOf } from "@/lib/listing-facts";
import { pageMetadata } from "@/lib/metadata";
import { absoluteUrl, requireGuide } from "@/lib/site";

/** Página inteira no HTML: sem isto, buscador e IA recebem só o "Carregando…" dentro do <main>. */
export const ensureStatic = "navigation";

export async function generateMetadata(): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const [{ config }, open, groups] = await Promise.all([getStaysBundle(site.destination), getOpenSections(site.destination), getRanking(site.destination)]);
  return pageMetadata(site, {
    title: rankingTitle(groups, config.name),
    description: `Pousadas, hotéis, casas e chalés de ${config.name}, da maior para a menor nota do guia, que junta notas de hóspedes, comodidades e preço.`,
    path: "/ranking",
    indexable: open.ranking,
  });
}

const list = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} e ${names.at(-1)}` : names[0]);

export default async function Ranking() {
  const site = requireGuide(await siteParam());
  const [bundle, groups] = await Promise.all([getStaysBundle(site.destination), getRanking(site.destination)]);
  const { config } = bundle;
  if (!groups.length || !config.guideScore) notFound();
  const regions = new Map(bundle.regions.map((r) => [r.slug, r.name]));
  const title = rankingTitle(groups, config.name);
  const updated = latest(...groups.flatMap((g) => g.properties.map((p) => p.updatedAt)));
  return (
    <div className="space-y-12">
      <PageHeader title={title} intro="Da maior para a menor nota do guia, que compara cada hospedagem com as outras da cidade.">
        <Breadcrumbs items={[{ href: "/", label: config.name }, { label: "Ranking" }]} />
      </PageHeader>
      {groups.map(({ group, properties }) => (
        <Section key={group} id={`ranking-${group}`} title={GROUP_TITLE[group]}>
          <p>
            {list(properties.slice(0, 3).map((p) => `${p.name.trim()} (${formatGuideScore(p.guideScore!.score)})`))} ocupam as três primeiras posições entre as {properties.length} {GROUP_TEXT[group]} de {config.name} com nota do guia.
          </p>
          <RankingTable properties={properties} regions={regions} />
        </Section>
      ))}
      <Section id="como-funciona" title="Como o ranking funciona">
        <p>
          A nota vai de 5 a 10, e 7,5 é o meio da cidade. Pesam nela: {guideWeights(config.guideScore).map((w) => `${w.label.toLowerCase().replaceAll("booking", "Booking").replace("airbnb", "Airbnb").replace("google maps", "Google Maps")} (${w.weight}%)`).join(", ")}. O que falta sai da conta, e o peso vai para o resto. Hospedagem sem avaliações ou preço suficientes fica fora do ranking.
        </p>
        <p className="text-sm text-muted">
          Pagamento não muda a posição. Quando duas notas parecem iguais, vale a nota sem arredondar.{" "}
          <Link href="/como-medimos#nota-do-guia" className="underline">Como calculamos</Link>
          {updated && ` · Fichas atualizadas até ${formatDate(updated)}`}
        </p>
      </Section>
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "CollectionPage",
          name: title,
          url: absoluteUrl(site, "/ranking"),
          inLanguage: "pt-BR",
          ...(updated ? { dateModified: updated } : {}),
          about: { "@type": "Place", name: config.name },
          mainEntity: groups.map(({ group, properties }) => ({
            "@type": "ItemList",
            name: `${GROUP_TITLE[group]} de ${config.name}, pela nota do guia`,
            itemListOrder: "https://schema.org/ItemListOrderDescending",
            numberOfItems: properties.length,
            itemListElement: properties.map((p, i) => ({ "@type": "ListItem", position: i + 1, url: absoluteUrl(site, `/hospedagem/${p.slug}`), name: p.name.trim() })),
          })),
        }}
      />
    </div>
  );
}

/** Uma linha por hospedagem. No celular ficam a colocação, o nome e a nota; as fontes vão abaixo do nome. */
function RankingTable({ properties, regions }: { properties: Property[]; regions: Map<string, string> }) {
  return (
    <div className="rounded-xl border border-line bg-paper">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-line text-xs text-muted">
          <tr>
            <th scope="col" className="w-12 px-3 py-3 font-medium sm:px-5">Lugar</th>
            <th scope="col" className="px-2 py-3 font-medium">Hospedagem</th>
            <th scope="col" className="hidden px-2 py-3 font-medium md:table-cell">Notas dos hóspedes</th>
            <th scope="col" className="hidden px-2 py-3 text-right font-medium md:table-cell">Fim de semana desde</th>
            <th scope="col" className="px-3 py-3 text-right font-medium sm:px-5">Nota do guia</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {properties.map((p) => {
            const price = cardPrice(p);
            const ratings = [
              ...ratingsOf(p).slice(0, 2).map(({ rating }) => `${rating.channel === "booking" ? "Booking" : "Airbnb"} ${formatScore(rating)}`),
              ...(p.google ? [`Google Maps ${formatScore({ score: p.google.score, scale: 5 })}`] : []),
            ].join(" · ");
            return (
              <tr key={p.id}>
                <td className="px-3 py-3 align-top text-base font-semibold tabular-nums sm:px-5">{p.guideScore!.position}º</td>
                <td className="px-2 py-3 align-top">
                  <Link href={`/hospedagem/${p.slug}`} className="font-medium text-ink underline">{p.name.trim()}</Link>
                  <span className="block text-xs text-muted">{[kindLabel(p), regions.get(p.region)].filter(Boolean).join(" · ")}</span>
                  <span className="block text-xs text-muted md:hidden">{ratings}</span>
                </td>
                <td className="hidden px-2 py-3 align-top text-muted md:table-cell">{ratings}</td>
                <td className="hidden px-2 py-3 text-right align-top tabular-nums text-muted md:table-cell">{price ? `${price.from} no ${price.source}` : "Sem preço coletado"}</td>
                <td className="px-3 py-3 text-right align-top text-lg font-semibold tabular-nums text-ink sm:px-5">{formatGuideScore(p.guideScore!.score)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
