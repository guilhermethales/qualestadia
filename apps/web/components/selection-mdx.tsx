import Link from "next/link";
import {
  deLugar,
  type PlaceName,
  criteriaReferences,
  describeRoomAttribute,
  effectiveMeasurement,
  minutes,
  type AttributeDefinition,
  type Criterion,
  type Property,
  type Region,
} from "@qe/domain";
import { PropertyList } from "./property";

/**
 * Componentes permitidos no MDX (ver content/AGENTS.md). Hospedagens só são citadas via <Hospedagem slug>,
 * para a CI barrar citação de hospedagem demo ou não publicada.
 */
export function selectionComponents(opts: {
  properties: Property[];
  published: Property[];
  regions: Region[];
  criteria?: Criterion;
  /** Âncora exibida nos cartões; padrão: a primeira do critério. */
  anchor?: string;
  anchorPlace?: PlaceName;
  attributes: AttributeDefinition[];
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
        <PropertyList
          properties={opts.properties}
          regions={opts.regions}
          anchor={anchor}
          anchorPlace={opts.anchorPlace}
          pageType="collection"
          extra={(p) => {
            const t = roomAttr ? describeRoomAttribute(p, roomAttr, label(roomAttr)) : undefined;
            return t ? <p className="text-sm font-medium text-ink">{t}</p> : null;
          }}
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
