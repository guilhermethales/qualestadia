import Link from "next/link";
import { ITINERARY_DAYS, TOUR_SECTIONS, type TourSection } from "@qe/content";
import { QuestionList, Section, type Question } from "@/components/guide-home";
import { getArticles, getBundle, getItinerariesIndex, getOpenSections, getSeason, getToursIndex } from "@/lib/data";
import { plural } from "@/lib/format";
import { absoluteUrl, requireGuide } from "@/lib/site";
import { cityEvents, isAttraction, isTrail, TOUR_SECTION_LABEL } from "@/lib/tours";
import { Answer } from "./editorial";
import { SectionIcon } from "./guide-icons";
import { Breadcrumbs, JsonLd, PageHeader } from "./layout";
import { RelatedPages } from "./listing";

/** Páginas dentro de /o-que-fazer: o menu de botões e a moldura de eventos, passeios e trilhas. */

/** Botões grandes para as páginas de /o-que-fazer que a cidade tem. `current`: a página aberta. */
export async function TourMenu({ dest, current }: { dest: string; current?: TourSection }) {
  const [open, tours, season, itineraries] = await Promise.all([getOpenSections(dest), getToursIndex(dest), getSeason(dest), getItinerariesIndex(dest)]);
  const items = TOUR_SECTIONS.filter((s) => open[s]);
  if (items.length < 2) return null;
  const note: Record<TourSection, string> = {
    eventos: plural(cityEvents(tours, season?.frontmatter.eventos ?? []).length, "data no ano", "datas no ano"),
    passeios: plural(tours.filter(isAttraction).length, "lugar", "lugares"),
    trilhas: plural(tours.filter(isTrail).length, "trilha", "trilhas"),
    roteiros: `De ${itineraries[0]?.dias ?? ITINERARY_DAYS[0]} a ${plural(itineraries.at(-1)?.dias ?? 1, "dia", "dias")}`,
  };
  return (
    <nav aria-label="O que fazer">
      <ul className="grid grid-cols-2 gap-3 md:auto-cols-fr md:grid-flow-col md:grid-cols-none">
        {items.map((s) => (
          <li key={s}>
            <Link
              href={`/o-que-fazer/${s}`}
              aria-current={s === current ? "page" : undefined}
              className="flex h-full flex-col gap-3 rounded-xl border border-line bg-paper p-4 text-accent transition-colors hover:border-accent hover:bg-accent-soft aria-[current=page]:border-accent aria-[current=page]:bg-accent aria-[current=page]:text-white sm:p-5"
            >
              <SectionIcon section={s} />
              <span>
                <span className="block font-serif text-xl font-semibold sm:text-2xl">{TOUR_SECTION_LABEL[s]}</span>
                <span className="block text-sm opacity-80">{note[s]}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Artigos do guia marcados com a `secao`. */
export async function SectionArticles({ dest, section, city }: { dest: string; section: TourSection; city: string }) {
  const articles = (await getArticles(dest)).filter((a) => a.secao === section);
  if (articles.length === 0) return null;
  return (
    <Section id="guia" title={`Leia também sobre ${city}`}>
      <ul className="grid gap-4 md:grid-cols-2">
        {articles.map((a) => (
          <li key={a.slug} className="relative space-y-1 rounded-xl border border-line bg-paper p-5 hover:border-accent">
            <h3 className="font-serif text-xl leading-snug font-semibold"><Link href={`/guia/${a.slug}`} className="after:absolute after:inset-0 hover:underline">{a.title}</Link></h3>
            <p className="text-sm text-muted">{a.description}</p>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** Página de eventos, passeios ou trilhas: menu, resposta, blocos, artigos, perguntas e JSON-LD. `items`: o que tem página própria. */
export async function TourSectionPage({ site, section, title, answer, updated, items, questions, children }: {
  site: ReturnType<typeof requireGuide>;
  section: Exclude<TourSection, "roteiros">;
  title: string;
  answer: string;
  updated: string;
  items: { slug: string; nome: string }[];
  questions: Question[];
  children: React.ReactNode;
}) {
  const bundle = await getBundle(site.destination);
  const city = bundle.config.name;
  const path = `/o-que-fazer/${section}`;
  return (
    <div className="space-y-12">
      <div className="space-y-6">
        <PageHeader title={title}>
          <Breadcrumbs items={[{ href: "/", label: city }, { href: "/o-que-fazer", label: "O que fazer" }, { label: TOUR_SECTION_LABEL[section] }]} />
        </PageHeader>
        <TourMenu dest={site.destination} current={section} />
        <Answer text={answer} updated={updated} />
      </div>
      {children}
      <SectionArticles dest={site.destination} section={section} city={city} />
      {questions.length > 0 && <Section id="perguntas" title={`Perguntas sobre ${TOUR_SECTION_LABEL[section].toLowerCase()} em ${city}`}><QuestionList items={questions} /></Section>}
      <RelatedPages bundle={bundle} dest={site.destination} path={path} />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "CollectionPage",
              name: title,
              url: absoluteUrl(site, path),
              inLanguage: "pt-BR",
              dateModified: updated,
              about: { "@type": "TouristDestination", name: city },
              ...(items.length > 0 ? { mainEntity: { "@type": "ItemList", name: title, numberOfItems: items.length, itemListElement: items.map((t, i) => ({ "@type": "ListItem", position: i + 1, url: absoluteUrl(site, `/o-que-fazer/${t.slug}`), name: t.nome })) } } : {}),
            },
            ...(questions.length > 0 ? [{ "@type": "FAQPage", mainEntity: questions.map((q) => ({ "@type": "Question", name: q.question, acceptedAnswer: { "@type": "Answer", text: q.answer } })) }] : []),
          ],
        }}
      />
    </div>
  );
}
