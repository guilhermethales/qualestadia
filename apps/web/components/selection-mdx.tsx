import Link from "next/link";
import {
  deLugar,
  type Place,
  criteriaReferences,
  describeRoomAttribute,
  effectiveMeasurement,
  minutes,
  type AttributeDefinition,
  type Criterion,
  type Property,
  type SortSpec,
} from "@qe/domain";
import type { Bundle } from "@/lib/data";
import { PropertyGrid } from "./listing";

/**
 * Componentes permitidos no MDX (ver content/AGENTS.md). Hospedagens só são citadas via <Hospedagem slug>,
 * para a CI barrar citação de hospedagem demo ou não publicada.
 */
export function SelectionCards({ items }: { items: { slug: string; title: string; description: string }[] }) {
  return (
    <ul className="grid gap-4 md:grid-cols-2">
      {items.map((s) => (
        <li key={s.slug} className="rounded-xl border border-line bg-paper p-5">
          <Link href={`/selecoes/${s.slug}`} className="font-semibold hover:underline">{s.title}</Link>
          <p className="mt-1 text-sm text-muted">{s.description}</p>
        </li>
      ))}
    </ul>
  );
}

export function selectionComponents(opts: {
  properties: Property[];
  /** Hospedagens que o texto pode citar com `<Hospedagem>`. */
  published: Pick<Property, "slug" | "name">[];
  bundle: Pick<Bundle, "regions" | "config" | "beach">;
  criteria?: Criterion;
  /** Âncora exibida nos cartões; padrão: a primeira do critério. */
  anchor?: string;
  anchorPlace?: Place;
  attributes: AttributeDefinition[];
  /** Ordem da seleção: dá o nome da ordem no seletor da lista. */
  sort?: SortSpec;
}) {
  const refs = opts.criteria ? criteriaReferences(opts.criteria) : { places: [], attributes: [], rules: [], regions: [] };
  const anchor = opts.anchor ?? refs.places[0];
  const roomAttr = refs.attributes.find((a) => opts.attributes.find((d) => d.key === a)?.scope === "room_type");
  const label = (k: string) => opts.attributes.find((d) => d.key === k)?.label ?? k;

  function Resposta() {
    const n = opts.properties.length;
    if (n === 0) return <p className="text-lg font-medium">Nenhuma hospedagem atende a esta seleção agora.</p>;
    const times = anchor
      ? opts.properties.map((p) => effectiveMeasurement(p, { place: anchor }, "walk")?.durationS).filter((x): x is number => x !== undefined)
      : [];
    return (
      <p className="not-prose text-lg font-medium">
        {n} {n === 1 ? "hospedagem" : "hospedagens"}
        {times.length > 0 && anchor && opts.anchorPlace
          ? `, de ${minutes(Math.min(...times))} a ${minutes(Math.max(...times))} min a pé ${deLugar(opts.anchorPlace)}`
          : ""}
        .
      </p>
    );
  }

  function ListaSelecao() {
    return (
      <div className="not-prose">
        <PropertyGrid
          properties={opts.properties}
          bundle={opts.bundle}
          anchor={opts.anchorPlace}
          pageType="collection"
          sort={opts.sort}
          note={(p) => (roomAttr ? describeRoomAttribute(p, roomAttr, label(roomAttr)) : undefined)}
        />
      </div>
    );
  }

  function Hospedagem({ slug, children }: { slug: string; children?: React.ReactNode }) {
    const p = opts.published.find((x) => x.slug === slug);
    if (!p) return <>{children}</>; // CI barra antes; em runtime, não quebra a página
    return <Link href={`/hospedagem/${p.slug}`}>{children ?? p.name}</Link>;
  }

  return { Resposta, ListaSelecao, Hospedagem };
}
