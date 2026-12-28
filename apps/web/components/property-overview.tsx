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
import { SOURCE_NAME, bandText, collectedDay, occupancyLabel, rangesOf } from "@/lib/listing-facts";

/** Atributo de estacionamento dos destinos (enum: vaga na propriedade, rua fácil…). */
const PARKING_KEY = "estacionamento";
const MAX_HIGHLIGHTS = 3;

/**
 * "Casa inteira · Canjica · até 4 adultos": capacidade só dos anúncios, nunca estimada. Só a casa ou o chalé com
 * anúncio da casa toda leva "até N"; com anúncio só de quarto, é a capacidade do quarto.
 */
export function overviewLine(p: Property, region: Region | undefined): string {
  const capacity = Math.max(0, ...p.rooms.map((r) => r.capacityAdults ?? 0));
  const whole = (p.kind === "casa" || p.kind === "chale") && !isPrivateRoomOnly(p);
  const adults = `${capacity} ${capacity === 1 ? "adulto" : "adultos"}`;
  const rooms = p.rooms.length === 1 ? "quarto" : "quartos";
  const people = capacity > 0 ? (whole ? `até ${adults}` : `${rooms} para até ${adults}`) : undefined;
  return [kindLabel(p), region?.name, people].filter(Boolean).join(" · ");
}

interface Highlight {
  key: string;
  icon: LucideIcon;
  label: string;
  detail?: string;
}

/**
 * Até 3 destaques, só do que está nos dados: os da curadoria, o tempo a pé medido até a âncora principal,
 * o estacionamento e os filtros confirmados. Nada escrito à mão.
 */
export function highlightsOf(p: Property, ctx: { anchor?: Place; config: DestinationConfig; attributes: AttributeDefinition[] }): Highlight[] {
  const out: Highlight[] = p.highlights.map((h, i) => ({ key: `h${i}`, icon: Sparkles, label: h.label, ...(h.detail ? { detail: h.detail } : {}) }));
  const m = ctx.anchor && effectiveMeasurement(p, { place: ctx.anchor.slug }, "walk");
  if (ctx.anchor && m?.durationS !== undefined)
    out.push({
      key: "walk",
      icon: Footprints,
      label: `${minutes(m.durationS)} min a pé ${ateLugar(ctx.anchor)}`,
      detail: ["Trajeto medido pelas ruas", ...(m.slopeClass ? [SLOPE_LABEL[m.slopeClass]] : [])].join(" · "),
    });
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

/**
 * Topo de "Onde reservar": a faixa de fim de semana do primeiro anúncio da hospedagem inteira (ou o
 * primeiro com faixa), com canal, ocupação e coleta (ADR-0027). O detalhe fica embaixo dos botões.
 */
export function PriceHeadline({ property }: { property: Property }) {
  const all = rangesOf(property);
  const pick = all.find(({ range, room }) => !room && range.weekend) ?? all.find(({ range }) => range.weekend ?? range.weekday);
  if (!pick) return null;
  const { range: r, roomName } = pick;
  const band = r.weekend ?? r.weekday!;
  return (
    <div>
      <p>
        <span className="text-2xl font-semibold text-ink">{bandText(band)}</span>
        <span className="text-muted"> /noite</span>
      </p>
      <p className="text-sm text-muted">
        {r.weekend ? "Fim de semana" : "Dia de semana"} no {SOURCE_NAME[r.channel]}
        {roomName && `, quarto ${roomName}`}, {occupancyLabel(r)} · {band.samples} {band.samples === 1 ? "data" : "datas"}, coleta de {collectedDay(r.collected.from)} a {collectedDay(r.collected.to)}
      </p>
      <a href="#quanto-custa" className="text-sm underline">Ver por data e comparar</a>
    </div>
  );
}
