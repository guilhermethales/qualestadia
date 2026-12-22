import {
  CHANNEL_LABEL,
  orderedChannels,
  roomChannels,
  type AttributeValue,
  type BookingLink,
  type PageType,
  type Property,
} from "@qe/domain";
import { formatDate, formatDay, plural } from "@/lib/format";
import { SOURCE_NAME, TAXES_TEXT, bandText, collectedDay, formatScore, levelOf, levelSigns, occupancyLabel, rangesOf, ratingsOf } from "@/lib/listing-facts";
import { Check, CircleHelp, X } from "lucide-react";
import { amenitySummaryOf } from "@/lib/amenities";
import { AmenityList } from "./amenities";
import { OutboundLink } from "./analytics";

/** Tipo de página da lista, enviado ao /ir/ e ao PostHog (`page_type`). */
export type ListPageType = Exclude<PageType, "property" | "unknown">;

/** Links de saída de uma hospedagem: gerais (Booking > Airbnb); só por quarto quando não há geral. */
function outboundLinks(property: Property) {
  const general = orderedChannels(property);
  const perRoom = roomChannels(property);
  return general.length > 0 ? { primary: general, secondary: perRoom } : { primary: perRoom, secondary: [] };
}

function roomLabel(property: Property, l: BookingLink) {
  return property.rooms.find((r) => r.slug === l.roomType)?.name ?? l.roomType;
}

/**
 * Bloco "Onde reservar": Booking > Airbnb (ADR-0028). Todo clique passa por /ir/.
 * Se a hospedagem só tem anúncio por quarto, ele vira o botão principal, com o quarto no rótulo.
 */
export function ChannelButtons({ property, pageType }: { property: Property; pageType: PageType }) {
  const { primary, secondary } = outboundLinks(property);
  if (primary.length === 0) return null;
  const roomName = (l: BookingLink) => roomLabel(property, l);
  return (
    <div className="space-y-3">
      <ul className="space-y-2">
        {primary.map((l, i) => (
          <li key={l.id}>
            <OutboundLink
              href={`/ir/${l.id}?p=${pageType}&pos=${l.roomType ? "room" : i + 1}`}
              className={
                i === 0
                  ? "block rounded-lg bg-accent px-4 py-3 text-center font-medium text-accent-ink"
                  : "block rounded-lg border border-line bg-paper px-4 py-3 text-center font-medium text-ink"
              }
            >
              {CHANNEL_LABEL[l.channel]}
              {l.roomType && `: quarto ${roomName(l)}`}
            </OutboundLink>
          </li>
        ))}
      </ul>
      {secondary.length > 0 && (
        <ul className="space-y-1 text-sm">
          {secondary.map((l) => (
            <li key={l.id}>
              <OutboundLink href={`/ir/${l.id}?p=${pageType}&pos=room`} className="underline">
                {CHANNEL_LABEL[l.channel]}: {roomName(l)}
              </OutboundLink>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted">Preço e disponibilidade são consultados no Booking ou no Airbnb.</p>
    </div>
  );
}

/** Bloco da ficha: uma nota por anúncio, com as notas por tema, a fonte e a data da leitura (ADR-0017). */
export function RatingsSection({ property }: { property: Property }) {
  const rs = ratingsOf(property);
  if (!rs.length) return null;
  return (
    <section className="space-y-3">
      <h2 className="font-serif text-2xl font-semibold">Notas dos hóspedes</h2>
      <ul className="grid gap-3 sm:grid-cols-2">
        {rs.map(({ rating, label }) => (
          <li key={rating.linkId} className="rounded-xl border border-line bg-paper p-4">
            <p className="text-sm text-muted">{label}</p>
            <p>
              <span className="text-3xl font-semibold text-ink">{formatScore(rating)}</span>
              <span className="text-muted"> de {rating.scale}</span>
            </p>
            <p className="text-sm text-muted">{plural(rating.reviewCount, "avaliação", "avaliações")}</p>
            {rating.subscores && rating.subscores.length > 0 && (
              <dl className="mt-3 space-y-1 text-sm">
                {rating.subscores.map((s) => (
                  <div key={s.key} className="flex justify-between gap-2 border-b border-line pb-1">
                    <dt>{s.label}</dt>
                    <dd className="font-medium">{formatScore({ score: s.score, scale: rating.scale })}</dd>
                  </div>
                ))}
              </dl>
            )}
            <p className="mt-3 text-xs text-muted">
              Lida no {SOURCE_NAME[rating.channel]} em {formatDate(rating.observedAt)}
            </p>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted">Cada plataforma usa a sua escala e as suas avaliações. Por isso as notas aparecem separadas.</p>
    </section>
  );
}

/** Atributo da hospedagem pronto para a ficha: rótulo, estado e, se houver, o valor por extenso. */
export interface FactRow {
  key: string;
  label: string;
  state: AttributeValue["state"];
  /** Valor de atributo de lista ("Vaga na propriedade"); ausente em sim/não. */
  value?: string;
}

const FACT_ORDER: Record<AttributeValue["state"], number> = { yes: 0, no: 1, not_applicable: 2, unknown: 3 };

function FactItem({ fact }: { fact: FactRow }) {
  const yes = fact.state === "yes";
  const Icon = yes ? Check : fact.state === "unknown" ? CircleHelp : X;
  // "Não" e "a confirmar" por extenso: desconhecido nunca vira "não" (regra 2).
  const detail = yes ? fact.value : fact.state === "no" ? "Não" : fact.state === "not_applicable" ? "Não se aplica" : "A confirmar";
  return (
    <li className="flex items-start gap-3">
      <span
        className={`mt-0.5 grid size-6 shrink-0 place-items-center rounded-full ${yes ? "bg-accent text-accent-ink" : "border border-line text-muted"}`}
        aria-hidden
      >
        <Icon className="size-3.5" strokeWidth={2.5} />
      </span>
      <span className={yes ? "" : "text-muted"}>
        {fact.label}
        {detail && <span className="block text-sm text-muted">{detail}</span>}
      </span>
    </li>
  );
}

/**
 * "Estrutura e comodidades": em cima, os atributos da hospedagem (fatos com evidência, os mesmos dos
 * filtros), o que tem primeiro e o que falta confirmar no fim; embaixo, a lista dos anúncios somada
 * (ADR-0017), que não é fato conferido.
 */
export function FacilitiesSection({ property, facts }: { property: Property; facts: FactRow[] }) {
  const summary = amenitySummaryOf(property);
  if (!facts.length && !summary) return null;
  const sorted = [...facts].sort((a, b) => FACT_ORDER[a.state] - FACT_ORDER[b.state]);
  return (
    <section className="space-y-3">
      <h2 className="font-serif text-2xl font-semibold">Estrutura e comodidades</h2>
      <div className="divide-y divide-line rounded-xl border border-line bg-paper">
        {sorted.length > 0 && (
          <ul className="grid gap-x-10 gap-y-4 p-5 sm:grid-cols-2">
            {sorted.map((f) => (
              <FactItem key={f.key} fact={f} />
            ))}
          </ul>
        )}
        {summary && (
          <div className="p-5">
            <AmenityList summary={summary} />
          </div>
        )}
      </div>
    </section>
  );
}

/**
 * Bloco de preço da ficha, em "Onde reservar" (ADR-0027): um por anúncio e ocupação, com as faixas
 * de fim de semana e de dia de semana, o nível, as datas, a coleta e as taxas. Nunca junta Booking e Airbnb.
 */
export function PriceSection({ property, destinationName, pageType }: { property: Property; destinationName: string; pageType: PageType }) {
  const rs = rangesOf(property);
  if (!rs.length) return null;
  return (
    <div className="space-y-3 border-t border-line pt-4">
      {rs.map(({ range: r, roomName }) => {
        const level = levelOf(property, r);
        const source = SOURCE_NAME[r.channel];
        const from = collectedDay(r.collected.from);
        const to = collectedDay(r.collected.to);
        return (
          <section key={`${r.linkId}|${r.adults}|${r.children}`} className="space-y-2 text-sm">
            <h3 className="font-semibold text-ink">
              Preço por noite no {source}
              {roomName && `, quarto ${roomName}`}, {occupancyLabel(r)}
            </h3>
            <dl className="space-y-1">
              {r.weekend && (
                <div className="flex justify-between gap-2">
                  <dt className="text-muted">Fim de semana</dt>
                  <dd className="font-medium text-ink">{bandText(r.weekend)}</dd>
                </div>
              )}
              {r.weekday && (
                <div className="flex justify-between gap-2">
                  <dt className="text-muted">Dia de semana</dt>
                  <dd className="font-medium text-ink">{bandText(r.weekday)}</dd>
                </div>
              )}
              {level && (
                <div className="flex justify-between gap-2">
                  <dt className="text-muted">Nível de preço</dt>
                  <dd className="font-medium text-ink">
                    {levelSigns(level)}
                    <span className="text-muted"> de $$$$</span>
                  </dd>
                </div>
              )}
            </dl>
            {level && <p className="text-xs text-muted">Nível comparado com as outras hospedagens de {destinationName} no {source}, no fim de semana.</p>}
            <p className="text-xs text-muted">
              Estadias de 2 noites ({plural(r.samples, "data", "datas")} entre {formatDay(r.stays.from)} e {formatDay(r.stays.to)}), coletadas{" "}
              {from === to ? `em ${to}` : `de ${from} a ${to}`} no {source}.{r.weekend ? " Fim de semana: sexta a domingo." : ""} {TAXES_TEXT[r.taxesIncluded]}.
            </p>
            <OutboundLink
              href={`/ir/${r.linkId}?p=${pageType}&pos=price`}
              className="block rounded-lg border border-line bg-paper px-4 py-2 text-center font-medium text-ink"
            >
              Ver preço para as suas datas
            </OutboundLink>
          </section>
        );
      })}
    </div>
  );
}
