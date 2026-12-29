import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { site as siteParam } from "next/root-params";
import { listComparisons } from "@qe/content";
import { criteriaReferences, mainAnchor } from "@qe/domain";
import { Track } from "@/components/analytics";
import { ChooseCards, DuelTable, duelNote, SideBySide } from "@/components/comparison";
import { Answer, articleGraph, AuthorCard, LeadPhoto, SourceList } from "@/components/editorial";
import { QuestionList, Section, toQuestions } from "@/components/guide-home";
import { Breadcrumbs, JsonLd, PageHeader } from "@/components/layout";
import { RelatedPages } from "@/components/listing";
import { Mdx } from "@/components/mdx";
import { PropertyMap } from "@/components/property-map";
import { selectionComponents } from "@/components/selection-mdx";
import { StayPicksSection, StayRow } from "@/components/stays";
import { bestOfEach, comparisonLabel, groupedPoints, profileDuel, sharedIds, sideBySide } from "@/lib/comparison";
import { getBundle, getComparison, getGuideHome, getMentionedStays, listCityStays, publishedGuides } from "@/lib/data";
import { plural } from "@/lib/format";
import { cityEntity, cityPlace } from "@/lib/entities";
import { pageMetadata } from "@/lib/metadata";
import { requireGuide } from "@/lib/site";

/** Página inteira no HTML: sem isto, buscador e IA recebem só o "Carregando…" dentro do <main>. */
export const ensureStatic = "navigation";
/** De propósito: a troca de página espera o conteúdo, em vez de mostrar um aviso de carregamento. */
export const instant = false;

export async function generateStaticParams() {
  return (await publishedGuides()).flatMap((g) => listComparisons(g.destination).map((c) => ({ site: g.slug, slug: c.slug })));
}

export async function generateMetadata(props: PageProps<"/[site]/comparacoes/[slug]">): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const { slug } = await props.params;
  const c = await getComparison(site.destination, slug);
  if (!c) return {};
  const { title, description, foto, updated } = c.frontmatter;
  return pageMetadata(site, { title, description, path: `/comparacoes/${slug}`, photo: foto, updated, indexable: c.indexable });
}

export default async function ComparisonPage(props: PageProps<"/[site]/comparacoes/[slug]">) {
  const site = requireGuide(await siteParam());
  const { slug } = await props.params;
  const [c, bundle, home] = await Promise.all([getComparison(site.destination, slug), getBundle(site.destination), getGuideHome(site.destination)]);
  if (!c) notFound();
  const { config, places } = bundle;
  const fm = c.frontmatter;
  const path = `/comparacoes/${slug}`;
  const place = (s: string | undefined) => places.find((p) => p.slug === s);
  // Pontos de medida: a âncora principal primeiro e, depois, as citadas nos critérios dos lados.
  const sideAnchors = c.sides.map((s) => place(s.criteria && criteriaReferences(s.criteria).places[0]));
  const anchor = place(mainAnchor(config));
  const anchors = [...new Set([anchor, ...sideAnchors])].filter((p) => p !== undefined);
  // No dado estruturado, destino sem âncora a pé leva o lugar que situa a cidade.
  const about = [...new Set([cityPlace(places, config, home), ...anchors])].filter((p) => p !== undefined);
  const names = c.sides.map((s) => s.name);
  const either = comparisonLabel(names, fm.assunto);
  const both = comparisonLabel(names, fm.assunto, "e");
  const [a, b] = c.sides;
  // O catálogo inteiro só quando há dois lados com hospedagens para comparar.
  const [published, all] = await Promise.all([getMentionedStays(site.destination, c.body), a?.properties && b?.properties && c.indexable ? listCityStays(site.destination) : []]);
  // Com vila vizinha, os perfis que dependem de caminhada não se comparam.
  const duelAnchor = c.sides.some((s) => s.neighbor) ? undefined : anchor;
  const duel = a?.properties && b?.properties && c.indexable ? profileDuel(a.properties, b.properties, all, duelAnchor?.slug) : [];
  const best = bestOfEach(c.sides);
  const points = groupedPoints(c.sides, anchor?.slug);
  const shared = sharedIds(c.sides);
  const listed = c.sides.flatMap((s, i) => (s.properties?.length ? [i] : []));
  const questions = toQuestions(fm.perguntas);
  const { Hospedagem } = selectionComponents({ properties: [], published, bundle, attributes: bundle.attributes });

  return (
    <div className="space-y-12">
      <div className="space-y-6">
        <PageHeader title={fm.title}>
          <Breadcrumbs items={[{ href: "/", label: config.name }, { href: "/comparacoes", label: "Comparações" }, { label: either }]} />
        </PageHeader>
        <Answer text={fm.resposta} updated={fm.updated} opinion />
        {fm.foto && <LeadPhoto photo={fm.foto} />}
      </div>

      <Section id="lado-a-lado" title={`${both}, lado a lado`} intro={listed.length > 0 ? "Os números saem das hospedagens publicadas no guia. “A confirmar” quer dizer que falta o dado, não que falta na hospedagem." : undefined}>
        <SideBySide
          caption={`${both}, lado a lado`}
          names={names}
          written={fm.linhas.map((l) => ({ label: l.criterio, values: l.valores }))}
          computed={listed.length > 0 ? sideBySide(c.sides, anchors) : []}
        />
        {shared.size > 0 && <p className="text-sm text-muted">{plural(shared.size, "hospedagem atende", "hospedagens atendem")} aos dois lados e {shared.size === 1 ? "conta" : "contam"} em ambos.</p>}
      </Section>

      <Section id="qual-escolher" title={fm.assunto ? `${fm.assunto}: qual escolher?` : `Qual escolher: ${either}?`}>
        <ChooseCards sides={c.sides} />
      </Section>

      {listed.map((i) => (
        <Section key={names[i]} id={`onde-ficar-${i + 1}`} title={`Onde ficar: ${names[i]}`} intro={best[i]!.length < c.sides[i]!.properties!.length ? `${best[i]!.length} de ${c.sides[i]!.properties!.length}, na ordem do guia${best[i]!.some((p) => shared.has(p.id)) || shared.size === 0 ? "" : ", sem repetir as que atendem aos dois lados"}. Pagamento não muda a ordem.` : undefined}>
          <StayRow properties={best[i]!} bundle={bundle} anchor={sideAnchors[i] ?? anchor} pageType="collection" />
        </Section>
      ))}

      {listed.length === 0 && <StayPicksSection dest={site.destination} />}

      {duel.length > 0 && (
        <Section id="para-quem" title={`${either}: qual é melhor para cada perfil?`} intro={duelNote(duelAnchor)}>
          <DuelTable rows={duel} names={[names[0]!, names[1]!]} caption="Notas por perfil de viajante" />
        </Section>
      )}

      {c.body.trim() && <Mdx source={c.body} components={{ Hospedagem }} />}

      {points.length > 0 && (
        <Section id="mapa" title={`${both} no mapa`} intro="Só aparecem as hospedagens com localização exata.">
          <PropertyMap
            points={points}
            anchors={anchors.map((p) => ({ name: p.name, kind: p.kind, lat: p.lat, lng: p.lng }))}
            groups={listed.length === 2 ? [...names, ...(points.some((p) => p.group === 2) ? ["Nos dois"] : [])] : undefined}
            label={`Mapa: ${both}`}
            fit
          />
        </Section>
      )}

      {questions.length > 0 && <Section id="perguntas" title={`Perguntas sobre ${either}`}><QuestionList items={questions} /></Section>}
      <AuthorCard dest={site.destination} />
      <SourceList items={fm.fontes} checked={fm.updated} />
      <RelatedPages bundle={bundle} dest={site.destination} path={path} />

      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@graph": articleGraph(site, path, {
            title: fm.title, description: fm.description, updated: fm.updated, photo: fm.foto, sources: fm.fontes, questions, opinion: true,
            about: [cityEntity(site, config.name, home?.frontmatter.mesmo_que), ...about.map((p) => ({ "@type": "Place", name: p.name, geo: { "@type": "GeoCoordinates", latitude: p.lat, longitude: p.lng } }))],
          }),
        }}
      />
      <Track event="collection_viewed" props={{ page_type: "comparison", page_slug: slug, result_count: points.length }} />
    </div>
  );
}
