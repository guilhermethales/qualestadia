import { Check, Footprints, Sparkles, SquareParking, type LucideIcon } from "lucide-react";
import {
  ateLugar,
  effectiveMeasurement,
  isPrivateRoomOnly,
  minutes,
  SLOPE_LABEL,
  type AttributeDefinition,
  type Place,
  type Property,
  type Region,
  type DestinationConfig,
} from "@qe/domain";
import { kindLabel } from "@/lib/format";
import { confirmedFilters } from "@/lib/listing";

/** Atributo de estacionamento dos destinos (enum: vaga na propriedade, rua fácil…). */
export const PARKING_KEY = "estacionamento";
const MAX_HIGHLIGHTS = 3;

/** Número de um atributo `number` confirmado; ausente ou "a confirmar" = undefined (nunca zero). */
function numberOf(p: Property, key: string): number | undefined {
  const v = p.attributes[key];
  return v?.state === "yes" && typeof v.value === "number" && v.value > 0 ? v.value : undefined;
}

const decimal = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 1 });

/**
 * "Casa inteira · Centro Histórico · até 6 hóspedes · 3 quartos · 4 banheiros · 134 m²": capacidade e
 * tamanho só dos anúncios (`hospedes_max`, `quartos`, `banheiros`, `area_m2`), nunca estimados; o que
 * o anúncio não diz fica de fora. Sem `hospedes_max`, a capacidade é a do maior quarto do anúncio. Só a
 * casa ou o chalé com anúncio da casa toda leva "até N" e o tamanho; com anúncio só de quarto, é a
 * capacidade do quarto. Sem `region` (a praia mais próxima já está logo acima), a linha começa pelo tipo.
 */
export function overviewLine(p: Property, region: Region | undefined): string {
  const whole = (p.kind === "casa" || p.kind === "chale") && !isPrivateRoomOnly(p);
  const capacity = Math.max(0, ...p.rooms.map((r) => r.capacityAdults ?? 0));
  const guests = whole ? numberOf(p, "hospedes_max") : undefined;
  const adults = `${capacity} ${capacity === 1 ? "adulto" : "adultos"}`;
  const rooms = p.rooms.length === 1 ? "quarto" : "quartos";
  const people = guests
    ? `até ${guests} ${guests === 1 ? "hóspede" : "hóspedes"}`
    : capacity > 0
      ? whole
        ? `até ${adults}`
        : `${rooms} para até ${adults}`
      : undefined;
  const bedrooms = whole ? numberOf(p, "quartos") : undefined;
  const bathrooms = whole ? numberOf(p, "banheiros") : undefined;
  const area = whole ? numberOf(p, "area_m2") : undefined;
  return [
    kindLabel(p),
    region?.name,
    people,
    bedrooms && `${decimal(bedrooms)} ${bedrooms === 1 ? "quarto" : "quartos"}`,
    bathrooms && `${decimal(bathrooms)} ${bathrooms === 1 ? "banheiro" : "banheiros"}`,
    area && `${decimal(area)} m²`,
  ]
    .filter(Boolean)
    .join(" · ");
}

interface Highlight {
  key: string;
  icon: LucideIcon;
  label: string;
  detail?: string;
}

/**
 * Até 3 destaques, só do que está nos dados: o tempo a pé medido até a âncora principal, os da curadoria,
 * o estacionamento e os filtros confirmados. Nada escrito à mão.
 */
export function highlightsOf(p: Property, ctx: { anchor?: Place; config: DestinationConfig; attributes: AttributeDefinition[] }): Highlight[] {
  // O tempo a pé medido até a âncora principal vem primeiro: é a pergunta do guia.
  const out: Highlight[] = [];
  const m = ctx.anchor && effectiveMeasurement(p, { place: ctx.anchor.slug }, "walk");
  if (ctx.anchor && m?.durationS !== undefined)
    out.push({
      key: "walk",
      icon: Footprints,
      label: `${minutes(m.durationS)} min a pé ${ateLugar(ctx.anchor)}`,
      detail: ["Trajeto medido pelas ruas", ...(m.slopeClass ? [SLOPE_LABEL[m.slopeClass]] : [])].join(" · "),
    });
  out.push(...p.highlights.map((h, i) => ({ key: `h${i}`, icon: Sparkles, label: h.label, ...(h.detail ? { detail: h.detail } : {}) })));
  const parking = p.attributes[PARKING_KEY];
  const def = ctx.attributes.find((d) => d.key === PARKING_KEY);
  const parkingLabel = parking?.state === "yes" ? def?.enumValues?.find((e) => e.value === parking.value)?.label : undefined;
  if (parkingLabel) out.push({ key: "parking", icon: SquareParking, label: parkingLabel, detail: "Estacionamento" });
  const parkingFilter = ctx.config.filters.find((f) => f.key === PARKING_KEY);
  const parkingTexts = new Set(parkingFilter?.options?.map((o) => o.label) ?? []);
  for (const label of confirmedFilters(p, ctx.config))
    if (!parkingTexts.has(label) && !out.some((h) => h.label === label)) out.push({ key: `f-${label}`, icon: Check, label });
  return out.slice(0, MAX_HIGHLIGHTS);
}

/** Abaixo das fotos: tipo, região e capacidade, e os destaques com ícone. */
export function StayOverview({ property: p, region, anchor, config, attributes }: {
  property: Property;
  region?: Region;
  anchor?: Place;
  config: DestinationConfig;
  attributes: AttributeDefinition[];
}) {
  const items = highlightsOf(p, { anchor, config, attributes });
  return (
    <section aria-label="Resumo" className="@container space-y-4">
      <p className="text-lg font-medium text-ink">{overviewLine(p, region)}</p>
      {items.length > 0 && (
        <ul className="grid gap-4 border-y border-line py-5 @xl:grid-cols-3">
          {items.map(({ key, icon: Icon, label, detail }) => (
            <li key={key} className="flex items-start gap-3">
              <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent">
                <Icon className="size-[18px]" strokeWidth={1.75} />
              </span>
              <span>
                <span className="block font-medium leading-snug">{label}</span>
                {detail && <span className="block text-sm text-muted">{detail}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
