import Image from "next/image";
import Link from "next/link";
import { EDITOR, type GuideSite } from "@qe/sites";
import type { NewsStory } from "@qe/domain";
import { imageEntity, personEntity, publisherEntity, websiteEntity } from "@/lib/entities";
import { formatDate } from "@/lib/format";
import { skipOptimizer } from "@/lib/images";
import type { NewsItem } from "@/lib/news";
import { absoluteUrl } from "@/lib/site";
import { PhotoCredit } from "./guide-home";

export function NewsCards({ items }: { items: NewsItem[] }) {
  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((n) => (
        <li key={n.slug} className="relative flex flex-col overflow-hidden rounded-xl border border-line bg-paper">
          {n.photo && (
            <div className="relative aspect-[16/9] bg-accent-soft">
              <Image src={n.photo.arquivo} unoptimized={skipOptimizer(n.photo.arquivo)} alt={n.photo.alt} fill sizes="(min-width: 1024px) 360px, (min-width: 640px) 50vw, 100vw" className="object-cover" />
            </div>
          )}
          <div className="flex flex-1 flex-col gap-2 p-4">
            <p className="text-sm text-muted"><time dateTime={n.date}>{formatDate(n.date)}</time></p>
            <h3 className="font-serif text-xl leading-snug font-semibold">
              <Link href={`/noticias/${n.slug}`} className="after:absolute after:inset-0 hover:underline">{n.title}</Link>
            </h3>
            <p className="text-sm text-muted">{n.description}</p>
            {n.photo && <p className="relative z-10 mt-auto text-xs text-muted"><PhotoCredit photo={n.photo} /></p>}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Quem assina, quando saiu e, se mudou depois, quando foi atualizada. */
export function NewsByline({ date, updated }: { date: string; updated: string }) {
  return (
    <p className="text-sm text-muted">
      Por <Link href={`/sobre#${EDITOR.slug}`} className="underline">{EDITOR.name}</Link>. Publicada em <time dateTime={date}>{formatDate(date)}</time>
      {updated > date && <>, atualizada em <time dateTime={updated}>{formatDate(updated)}</time></>}.
    </p>
  );
}

/** Corpo da notícia do dia: só parágrafos, sem interpretar marcação. */
export function NewsBody({ sections }: { sections: NewsStory["sections"] }) {
  return (
    <div className="qe-prose">
      {sections.map((s, i) => (
        <section key={i}>
          {s.title && <h2>{s.title}</h2>}
          {s.paragraphs.map((p, k) => <p key={k}>{p}</p>)}
        </section>
      ))}
    </div>
  );
}

export function newsGraph(site: GuideSite, n: NewsItem, about: unknown) {
  const publisher = publisherEntity(site);
  const url = absoluteUrl(site, `/noticias/${n.slug}`);
  return [
    publisher,
    websiteEntity(site),
    {
      "@type": "NewsArticle",
      headline: n.title,
      description: n.description,
      inLanguage: "pt-BR",
      // O dia começa à meia-noite de Brasília; a hora exata não é guardada.
      datePublished: `${n.date}T00:00:00-03:00`,
      dateModified: `${n.updated}T00:00:00-03:00`,
      url,
      mainEntityOfPage: url,
      ...(n.photo ? { image: imageEntity(site, n.photo) } : {}),
      about,
      citation: n.sources.map((s) => s.url),
      isPartOf: { "@id": websiteEntity(site)["@id"] },
      author: personEntity(EDITOR),
      publisher: { "@id": publisher["@id"] },
    },
  ];
}
