import Link from "next/link";
import type { StaysBlock } from "@qe/content";
import { ateLugar, defaultSort, type Place, type Property } from "@qe/domain";
import { getBundle, listProperties, type Bundle } from "@/lib/data";
import { cardData } from "@/lib/listing";
import { stayPicks } from "@/lib/stays";
import { Section } from "./guide-home";
import { ListingCard } from "./listing-explorer";
import type { ListPageType } from "./property";

/** Até 4 hospedagens em uma linha: quatro colunas no computador; no celular, a linha rola para o lado. */
export function StayRow({ properties, bundle, anchor, pageType, note }: {
  properties: Property[];
  bundle: Pick<Bundle, "regions" | "config">;
  anchor?: Place;
  pageType: ListPageType;
  note?: (p: Property) => string | undefined;
}) {
  return (
    <ol className="relative -mx-5 flex snap-x scroll-px-5 gap-4 overflow-x-auto px-5 pb-2 lg:mx-0 lg:grid lg:grid-cols-4 lg:overflow-visible lg:px-0 lg:pb-0">
      {properties.map((p, i) => (
        <li key={p.id} className="w-[270px] shrink-0 snap-start lg:w-auto">
          <ListingCard card={cardData(p, i + 1, { anchor: anchor?.slug, regions: bundle.regions, config: bundle.config, note: note?.(p) })} pageType={pageType} anchorLabel={anchor && ateLugar(anchor)} eager={false} />
        </li>
      ))}
    </ol>
  );
}

/**
 * "Onde ficar" das páginas de conteúdo, conforme o assunto (`hospedagens` no frontmatter). Destino sem
 * hospedagens publicadas: o bloco não existe. O clique chega ao /ir/ com o slug da página de origem.
 */
export async function StayPicksSection({ dest, spec }: { dest: string; spec?: StaysBlock }) {
  const bundle = await getBundle(dest);
  if (!bundle.hasStays) return null;
  const picks = stayPicks(await listProperties(dest, undefined, defaultSort(bundle.config)), bundle.config, bundle.places, spec);
  if (!picks) return null;
  return (
    <Section id="hospedagens" title={picks.title} intro={`${picks.intro} Pagamento não muda a ordem.`}>
      <StayRow properties={picks.items} bundle={bundle} anchor={picks.anchor} pageType="collection" />
      <p><Link href={picks.href} className="underline">{picks.linkLabel}</Link></p>
    </Section>
  );
}
