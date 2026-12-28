import Image from "next/image";
import { skipOptimizer } from "@/lib/images";
import Link from "next/link";
import { EDITOR, type GuideSite } from "@qe/sites";
import { formatDate } from "@/lib/format";
import { imageEntity, personEntity, publisherEntity, websiteEntity } from "@/lib/entities";
import { absoluteUrl } from "@/lib/site";
import { PhotoCredit, type CityPhoto } from "./guide-home";

/** Partes comuns das páginas escritas (comparações e passeios). */

export function LeadPhoto({ photo }: { photo: CityPhoto }) {
  return (
    <figure>
      <div className="relative aspect-[16/9] overflow-hidden rounded-2xl bg-accent-soft md:aspect-[21/9]">
        <Image src={photo.arquivo} unoptimized={skipOptimizer(photo.arquivo)} alt={photo.alt} fill preload sizes="(min-width: 1152px) 1112px, 100vw" className="object-cover" />
      </div>
      <figcaption className="mt-2 text-xs text-muted">
        {photo.legenda && <>{photo.legenda}. </>}
        <PhotoCredit photo={photo} />
      </figcaption>
    </figure>
  );
}

/** Quem assina e quando o texto foi revisado, em toda página escrita. */
export function Byline({ updated, opinion }: { updated: string; opinion?: boolean }) {
  return (
    <p className="text-sm text-muted">
      {opinion && "Artigo de opinião. "}Por <Link href={`/sobre#${EDITOR.slug}`} className="underline">{EDITOR.name}</Link>. Texto revisado em <time dateTime={updated}>{formatDate(updated)}</time>.
    </p>
  );
}

/** Quem assina um texto de opinião. Os dados saem de `sites/index.ts › EDITOR`, iguais em todos os guias. */
export function AuthorCard({ dest }: { dest: string }) {
  const experience = EDITOR.experience?.[dest];
  const initials = EDITOR.name.split(" ").slice(0, 2).map((n) => n[0]).join("");
  return (
    <aside aria-labelledby="autor" className="flex max-w-3xl gap-4 rounded-xl border border-line bg-paper p-5">
      {EDITOR.photo ? <Image src={EDITOR.photo} alt={`Retrato de ${EDITOR.name}`} width={80} height={80} className="size-20 shrink-0 rounded-full object-cover" /> : <span aria-hidden className="flex size-20 shrink-0 items-center justify-center rounded-full bg-accent-soft font-serif text-xl font-semibold">{initials}</span>}
      <div className="space-y-2">
        <p className="text-sm text-muted">Quem escreve</p>
        <h2 id="autor" className="font-serif text-xl font-semibold">{EDITOR.name}</h2>
        {experience && <p className="font-medium">{experience}</p>}
        <p>{EDITOR.role} no Qual Estadia. {EDITOR.bio}</p>
        <p className="text-sm text-muted">Este é um artigo de opinião: o veredito é do guia, e os fatos têm as fontes listadas na página.</p>
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <a href={EDITOR.linkedin} className="underline">LinkedIn de {EDITOR.name}</a>
          <Link href={`/sobre#${EDITOR.slug}`} className="underline">Como o guia é feito</Link>
        </p>
      </div>
    </aside>
  );
}

/** Resposta direta no topo: o trecho que a busca e as IAs citam. */
export function Answer({ text, updated, opinion, children }: { text: string; updated: string; opinion?: boolean; children?: React.ReactNode }) {
  return (
    <div className="max-w-3xl space-y-3 text-lg">
      <p>{text}</p>
      {children}
      <Byline updated={updated} opinion={opinion} />
    </div>
  );
}

export function SourceList({ items, checked }: { items: { titulo: string; url: string }[]; checked?: string }) {
  return (
    <section aria-labelledby="fontes" className="space-y-2 text-sm">
      <h2 id="fontes" className="font-serif text-xl font-semibold">Fontes</h2>
      {checked && <p className="text-muted">Consultadas em {formatDate(checked)}.</p>}
      <ul className="list-disc space-y-1 pl-5">
        {items.map((f) => <li key={f.url}><a href={f.url} className="underline">{f.titulo}</a></li>)}
      </ul>
    </section>
  );
}

/** Tabela de linhas com rótulo, em HTML de verdade. A primeira coluna fica parada ao rolar. */
export function FactTable({ caption, columns, rows, minWidth }: { caption: string; columns: string[]; rows: { key: string; head: React.ReactNode; cells: React.ReactNode[] }[]; minWidth: string }) {
  return (
    <div role="region" aria-label={caption} tabIndex={0} className="relative isolate overflow-x-auto rounded-xl border border-line bg-paper">
      <table className="w-full text-left text-sm" style={{ minWidth }}>
        <caption className="sr-only">{caption}</caption>
        <thead className="text-muted">
          <tr>{columns.map((c) => <th key={c} scope="col" className="border-b border-line p-3 font-medium first:sticky first:left-0 first:bg-paper">{c}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-b border-line align-top last:border-0">
              <th scope="row" className="sticky left-0 max-w-44 bg-paper p-3 font-semibold">{r.head}</th>
              {r.cells.map((c, i) => <td key={i} className="p-3">{c}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Um fato por linha, com a fonte ao lado: o formato mais fácil de conferir e de citar. */
export function FactSheet({ caption, items }: { caption: string; items: { rotulo: string; valor: string; fonte: { titulo: string; url: string } }[] }) {
  return (
    <FactTable
      caption={caption}
      minWidth="560px"
      columns={["Dado", "Valor", "Fonte"]}
      rows={items.map((f) => ({ key: f.rotulo, head: f.rotulo, cells: [f.valor, <a key="f" href={f.fonte.url} className="underline">{f.fonte.titulo}</a>] }))}
    />
  );
}

export function faqGraph(questions: { question: string; answer: string }[]) {
  return questions.length > 0
    ? [{ "@type": "FAQPage", mainEntity: questions.map((q) => ({ "@type": "Question", name: q.question, acceptedAnswer: { "@type": "Answer", text: q.answer } })) }]
    : [];
}

/** Artigo + perguntas para os robôs. */
export function articleGraph(site: GuideSite, path: string, a: { title: string; description: string; updated: string; photo?: CityPhoto; sources: { url: string }[]; questions: { question: string; answer: string }[]; about: unknown; opinion?: boolean }) {
  const publisher = publisherEntity(site);
  return [
    publisher,
    websiteEntity(site),
    {
      "@type": "Article",
      headline: a.title,
      ...(a.opinion ? { genre: "Opinião" } : {}),
      description: a.description,
      inLanguage: "pt-BR",
      dateModified: a.updated,
      url: absoluteUrl(site, path),
      mainEntityOfPage: absoluteUrl(site, path),
      ...(a.photo ? { image: imageEntity(site, a.photo) } : {}),
      about: a.about,
      citation: a.sources.map((s) => s.url),
      isPartOf: { "@id": websiteEntity(site)["@id"] },
      author: personEntity(EDITOR, site.destination),
      publisher: { "@id": publisher["@id"] },
    },
    ...faqGraph(a.questions),
  ];
}
