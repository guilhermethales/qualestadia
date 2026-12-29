import Image from "next/image";
import { skipOptimizer } from "@/lib/images";
import Link from "next/link";
import {
  ateLugar,
  deLugar,
  effectiveMeasurement,
  formatWalk,
  minutes,
  SLOPE_LABEL,
  type DestinationConfig,
  type Place,
  type Region,
} from "@qe/domain";
import { upperFirst, whereText, type BeachGuide } from "@/lib/beach";
import { coverPhoto, type Bar, type BestPick, type RegionOverview } from "@/lib/guide-overview";
import type { CreditedPhoto } from "@/lib/entities";
import { kindLabel, plural } from "@/lib/format";
import { AllIcon, AttributeIcon, PlaceIcon } from "./guide-icons";

/**
 * Blocos da home do guia, iguais para todos os destinos. O texto vem de `content/<destino>/home.mdx`;
 * os números, dos dados publicados. Tudo é HTML do servidor, legível sem JavaScript.
 */

export interface CityPhoto extends CreditedPhoto {
  alt: string;
}

export function Section({ id, title, intro, children }: { id: string; title: string; intro?: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="space-y-4">
      <div className="space-y-1">
        <h2 id={id} className="font-serif text-2xl font-semibold md:text-3xl">{title}</h2>
        {intro && <p className="max-w-3xl text-muted">{intro}</p>}
      </div>
      {children}
    </section>
  );
}

export function PhotoCredit({ photo }: { photo: CityPhoto }) {
  return (
    <>
      Foto: <a href={photo.fonte} className="underline">{photo.credito}</a>,{" "}
      {photo.licenca_url ? <a href={photo.licenca_url} className="underline">{photo.licenca}</a> : photo.licenca}
    </>
  );
}

export function GuideHero({ title, intro, photo }: { title: string; intro?: string; photo?: CityPhoto }) {
  if (!photo)
    return (
      <div className="space-y-3">
        <h1 className="font-serif text-4xl leading-tight font-semibold text-ink md:text-5xl">{title}</h1>
        {intro && <p className="max-w-3xl text-lg text-muted">{intro}</p>}
      </div>
    );
  return (
    <figure>
      <div className="relative isolate flex min-h-[340px] items-end overflow-hidden rounded-2xl bg-ink md:min-h-[440px]">
        <Image src={photo.arquivo} unoptimized={skipOptimizer(photo.arquivo)} alt={photo.alt} fill preload sizes="(min-width: 1152px) 1112px, 100vw" className="-z-10 object-cover" />
        <div aria-hidden className="absolute inset-0 -z-10 bg-linear-to-t from-black/85 via-black/45 to-transparent" />
        <div className="space-y-3 p-6 text-white md:p-10">
          <h1 className="font-serif text-4xl leading-tight font-semibold md:text-6xl">{title}</h1>
          {intro && <p className="max-w-2xl text-lg text-white/90">{intro}</p>}
        </div>
      </div>
      <figcaption className="mt-2 text-xs text-muted"><PhotoCredit photo={photo} /></figcaption>
    </figure>
  );
}

const shortcut = "flex h-full items-center gap-3 rounded-xl border border-line bg-paper px-4 py-3 text-sm font-medium text-ink hover:border-accent";

export function Shortcuts({ config, anchors, landings, beaches = [] }: {
  config: DestinationConfig;
  anchors: Place[];
  landings: DestinationConfig["landings"];
  /** Destino sem âncora a pé: as praias com hospedagem, no lugar de "Perto de". */
  beaches?: { slug: string; phrase: string }[];
}) {
  const attributeOf = (token: string) => config.filters.find((f) => f.slug === token || f.options?.some((o) => o.slug === token))?.key;
  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {anchors.map((a) => (
        <li key={a.slug}>
          <Link href={`/perto-de/${a.slug}`} className={shortcut}>
            <span className="text-accent"><PlaceIcon kind={a.kind} /></span>Perto {deLugar(a)}
          </Link>
        </li>
      ))}
      {beaches.map((b) => (
        <li key={b.slug}>
          <Link href={`/regioes/${b.slug}`} className={shortcut}>
            <span className="text-accent"><PlaceIcon kind="praia" /></span>{upperFirst(b.phrase)}
          </Link>
        </li>
      ))}
      {landings.map((l) => (
        <li key={l.slug}>
          <Link href={`/hospedagens/${l.slug}`} className={shortcut}>
            <span className="text-accent"><AttributeIcon attribute={attributeOf(l.filter)} /></span>
            {l.title.replace(` em ${config.name}`, "")}
          </Link>
        </li>
      ))}
      <li>
        <Link href="/hospedagens" className="flex h-full items-center gap-3 rounded-xl bg-accent px-4 py-3 text-sm font-medium text-accent-ink">
          <AllIcon />Todas as hospedagens
        </Link>
      </li>
    </ul>
  );
}

/** Destaques em uma linha só: quatro colunas no computador; no celular, a linha rola para o lado. */
export function BestStays({ picks, regions, anchor, beach }: { picks: BestPick[]; regions: Region[]; anchor?: Place; beach?: BeachGuide }) {
  return (
    <ol className="-mx-5 flex snap-x scroll-px-5 gap-4 overflow-x-auto px-5 pb-2 lg:mx-0 lg:grid lg:auto-cols-fr lg:grid-flow-col lg:overflow-visible lg:px-0 lg:pb-0">
      {picks.map(({ label, reason, property }) => {
        const cover = coverPhoto(property);
        const walk = anchor && formatWalk(effectiveMeasurement(property, { place: anchor.slug }, "walk"));
        return (
          <li key={property.id} className="w-[270px] shrink-0 snap-start lg:w-auto">
            <article className="relative flex h-full flex-col overflow-hidden rounded-xl border border-line bg-paper">
              {cover && (
                <div className="relative aspect-[4/3]">
                  <Image src={cover.src} unoptimized={skipOptimizer(cover.src)} alt={cover.alt} fill sizes="270px" className="object-cover" />
                </div>
              )}
              <div className="flex flex-1 flex-col gap-2 p-4">
                <p className="text-sm font-semibold text-brand">{label}</p>
                <h3 className="text-lg leading-snug font-semibold">
                  <Link href={`/hospedagem/${property.slug}`} className="after:absolute after:inset-0 hover:underline">{property.name}</Link>
                </h3>
                <p className="text-sm text-muted">{[kindLabel(property), whereText(property, { regions, beach })].filter(Boolean).join(" · ")}</p>
                {property.sponsored && <p className="text-xs text-amber-900">Patrocinado</p>}
                <p className="text-sm">{reason}</p>
                {walk && anchor && (
                  <p className="mt-auto border-t border-line pt-2 text-sm">
                    <span className="font-medium">{walk}</span> <span className="text-muted">{ateLugar(anchor)}</span>
                  </p>
                )}
              </div>
            </article>
          </li>
        );
      })}
    </ol>
  );
}

export function CityGallery({ photos }: { photos: CityPhoto[] }) {
  return (
    <ul className="grid grid-cols-2 gap-3 lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none">
      {photos.map((p) => (
        <li key={p.arquivo}>
          <figure>
            <div className="relative aspect-[4/3] overflow-hidden rounded-xl">
              <Image src={p.arquivo} unoptimized={skipOptimizer(p.arquivo)} alt={p.alt} fill sizes="(min-width: 1024px) 275px, 50vw" className="object-cover" />
            </div>
            <figcaption className="mt-1 text-xs text-muted">
              {p.legenda && <span className="block text-sm text-ink">{p.legenda}</span>}
              <PhotoCredit photo={p} />
            </figcaption>
          </figure>
        </li>
      ))}
    </ul>
  );
}

export function RegionGuide({
  regions,
  notes,
  published,
  anchor,
  beach,
}: {
  regions: RegionOverview[];
  notes: { slug: string; para_quem: string; texto: string }[];
  published: Region[];
  anchor?: Place;
  /** Destino sem âncora a pé: cada cartão é uma praia, com o nome curto. */
  beach?: BeachGuide;
}) {
  return (
    <ul className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
      {regions.map((r) => {
        const note = notes.find((n) => n.slug === r.slug);
        const text = note?.texto ?? published.find((p) => p.slug === r.slug)?.description;
        return (
          <li key={r.slug} className="flex flex-col gap-2 rounded-xl border border-line bg-paper p-5">
            <h3 className="font-serif text-xl font-semibold">
              <Link href={`/regioes/${r.slug}`} className="hover:underline">{beach?.regions[r.slug]?.name ?? r.name}</Link>
            </h3>
            {note && <p className="text-sm"><strong className="font-semibold">Para quem é:</strong> {note.para_quem}</p>}
            {text && <p className="text-sm text-muted">{text}</p>}
            <p className="mt-auto border-t border-line pt-2 text-sm">
              {plural(r.total, "hospedagem", "hospedagens")}
              {r.medianMin !== undefined && anchor && `, em geral a ${r.medianMin} min a pé ${deLugar(anchor)}`}
              {r.slope && ` (${SLOPE_LABEL[r.slope]})`}
            </p>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Gráfico de barras em uma tabela de verdade: o leitor de tela e os robôs leem rótulo e valor, e a
 * barra é só o desenho. Uma série, uma cor; o valor vai na ponta.
 */
export function BarTable({ title, note, unit, bars }: { title: string; note: string; unit: string; bars: Bar[] }) {
  const max = Math.max(1, ...bars.map((b) => b.value));
  return (
    <div className="rounded-xl border border-line bg-paper p-5">
      <table className="w-full text-sm">
        <caption className="mb-3 text-left">
          <span className="block font-semibold">{title}</span>
          <span className="block text-xs text-muted">{note}</span>
        </caption>
        <thead className="sr-only">
          <tr><th scope="col">Categoria</th><th scope="col">{unit}</th></tr>
        </thead>
        <tbody>
          {bars.map((b) => (
            <tr key={b.label}>
              <th scope="row" className="w-2/5 py-1.5 pr-3 text-left font-normal">{b.label}</th>
              <td className="py-1.5">
                <span className="flex items-center gap-2">
                  <span aria-hidden className="h-4 rounded-r bg-accent" style={{ width: `${(b.value / max) * 82}%`, minWidth: b.value ? 2 : 0 }} />
                  <span className="tabular-nums">{b.value}</span>
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export interface Question {
  question: string;
  answer: string;
  source?: { titulo: string; url: string };
}

/** Do frontmatter para a página. */
export const toQuestions = (items: { pergunta: string; resposta: string; fonte?: { titulo: string; url: string } }[]): Question[] =>
  items.map((q) => ({ question: q.pergunta, answer: q.resposta, ...(q.fonte ? { source: q.fonte } : {}) }));

export function QuestionList({ items }: { items: Question[] }) {
  return (
    <dl className="grid gap-x-10 gap-y-6 md:grid-cols-2">
      {items.map((q) => (
        <div key={q.question} className="space-y-1">
          <dt className="font-semibold">{q.question}</dt>
          <dd className="text-muted">
            {q.answer}
            {q.source && <span className="mt-1 block text-xs">Fonte: <a href={q.source.url} className="underline">{q.source.titulo}</a></span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export interface GuideNumbers {
  total: number;
  measured: number;
  within10: number;
  nearest?: { name: string; seconds: number };
  regions: RegionOverview[];
}

/** Perguntas que os dados respondem sozinhos. As do `home.mdx` vêm antes. */
export function dataQuestions(n: GuideNumbers, config: DestinationConfig, anchor: Place | undefined, landings: { title: string; count: number; nearest?: string }[]) {
  const out: { question: string; answer: string }[] = [];
  const closest = n.regions.find((r) => r.medianMin !== undefined);
  if (anchor && n.measured > 0 && n.nearest) {
    out.push({
      question: `Quantas hospedagens ficam a até 10 minutos a pé ${deLugar(anchor)}?`,
      answer: `Das ${n.measured} com localização exata e trajeto medido, ${n.within10} ficam a até 10 minutos a pé. A mais perto é ${n.nearest.name}, a ${minutes(n.nearest.seconds)} min.`,
    });
  }
  if (anchor && closest) {
    out.push({
      question: `Qual região de ${config.name} fica mais perto ${deLugar(anchor)}?`,
      answer: `${closest.name}: metade das hospedagens medidas ali fica a até ${closest.medianMin} minutos a pé ${deLugar(anchor)}.`,
    });
  }
  for (const l of landings) {
    out.push({
      question: `Quantas ${l.title.charAt(0).toLowerCase()}${l.title.slice(1)} existem?`,
      answer: `O guia lista ${l.count}.${l.nearest ? ` A mais perto ${anchor ? deLugar(anchor) : "do centro"} é ${l.nearest}.` : ""}`,
    });
  }
  return out;
}
