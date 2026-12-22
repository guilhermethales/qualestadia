import Image from "next/image";
import Link from "next/link";
import {
  CHANNEL_LABEL,
  effectiveMeasurement,
  hasExactLocation,
  formatDrive,
  formatWalk,
  isNotApplicable,
  orderedChannels,
  priceRanges,
  roomChannels,
  stayToday,
  ateLugar,
  type BookingLink,
  type ListingRating,
  type PriceBand,
  type PriceRange,
  type PageType,
  type PlaceName,
  type Property,
  type Region,
} from "@qe/domain";
import { formatBRL, formatDate, formatDay, plural } from "@/lib/format";
import { OutboundLink } from "./analytics";

export function WalkFact({ property, anchor, anchorPlace }: { property: Property; anchor?: string; anchorPlace?: PlaceName }) {
  if (!anchor) return null;
  const walk = effectiveMeasurement(property, { place: anchor }, "walk");
  const drive = effectiveMeasurement(property, { place: anchor }, "drive");
  const text = isNotApplicable(property, { place: anchor }, "walk") ? "Não se aplica" : formatWalk(walk);
  const driveText = formatDrive(drive);
  return (
    <div className="rounded-lg bg-accent-soft px-3 py-2">
      <p className="text-xs text-muted">A pé {anchorPlace ? ateLugar(anchorPlace) : "até o ponto"}</p>
      <p className="font-medium text-ink">
        {text ?? (hasExactLocation(property) ? "Caminhada não medida" : "A confirmar (localização aproximada)")}
      </p>
      {driveText && <p className="text-xs text-muted">{driveText}</p>}
    </div>
  );
}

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
 * Saída direto do cartão (item 9 da revisão): quem já decidiu não precisa passar pela ficha.
 * Mesmo /ir/ da ficha; `pos` é a posição do cartão na lista.
 */
function CardChannels({ property, pageType, position }: { property: Property; pageType: ListPageType; position: number }) {
  const { primary } = outboundLinks(property);
  return primary.map((l) => (
    <OutboundLink
      key={l.id}
      href={`/ir/${l.id}?p=${pageType}&pos=${position}`}
      className="rounded-lg border border-line bg-paper px-4 py-2 text-sm font-medium text-ink"
    >
      {CHANNEL_LABEL[l.channel]}
      {l.roomType && `: quarto ${roomLabel(property, l)}`}
    </OutboundLink>
  ));
}

/* ------------------------------------------------------------------ */
/* Notas dos anúncios (ADR-0017): cada uma na escala da fonte, nunca juntas */
/* ------------------------------------------------------------------ */

/** Nota como a plataforma mostra: Booking com uma casa ("9,4"), Airbnb com até duas ("4,86"). */
export function formatScore(r: Pick<ListingRating, "score" | "scale">): string {
  return r.score.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: r.scale === 5 ? 2 : 1 });
}

const RATING_SOURCE: Record<ListingRating["channel"], string> = { booking: "Booking", airbnb: "Airbnb" };

/** Notas na ordem dos canais (Booking, depois Airbnb), com o quarto quando o anúncio é de um quarto. */
function ratingsOf(property: Property, { generalOnly = false } = {}) {
  const order = { booking: 0, airbnb: 1 } as const;
  return (property.ratings ?? [])
    .map((r) => ({ rating: r, room: property.links.find((l) => l.id === r.linkId)?.roomType }))
    .filter((x) => !generalOnly || !x.room)
    .sort((a, b) => order[a.rating.channel] - order[b.rating.channel] || (a.room ?? "").localeCompare(b.room ?? ""))
    .map(({ rating, room }) => ({
      rating,
      label: room ? `${RATING_SOURCE[rating.channel]}: quarto ${property.rooms.find((r) => r.slug === room)?.name ?? room}` : RATING_SOURCE[rating.channel],
    }));
}

/** Leitura mais antiga entre as notas exibidas: todas foram lidas nesse dia ou depois. */
const oldestReading = (rs: { rating: ListingRating }[]) => rs.map((r) => r.rating.observedAt).sort()[0]!;

/** Linha de notas do cartão: só os anúncios da hospedagem inteira, lado a lado. */
function CardRatings({ property }: { property: Property }) {
  const rs = ratingsOf(property, { generalOnly: true });
  if (!rs.length) return null;
  return (
    <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
      {rs.map(({ rating, label }) => (
        <span key={rating.linkId}>
          <span className="text-muted">{label}</span> <span className="font-semibold text-ink">{formatScore(rating)}</span>
          <span className="text-muted">/{rating.scale} ({plural(rating.reviewCount, "avaliação", "avaliações")})</span>
        </span>
      ))}
      <span className="text-xs text-muted">notas de {formatDate(oldestReading(rs))}</span>
    </p>
  );
}

/** Bloco da ficha: uma nota por anúncio, com as notas por tema, a fonte e a data da leitura. */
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
              Lida no {RATING_SOURCE[rating.channel]} em {formatDate(rating.observedAt)}
            </p>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted">Cada plataforma usa a sua escala e as suas avaliações. Por isso as notas aparecem separadas.</p>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Preço (ADR-0027): faixa por noite de estadias coletadas, por fonte  */
/* ------------------------------------------------------------------ */

const CHANNEL_ORDER = { booking: 0, airbnb: 1 } as const;

const occupancyLabel = (r: Pick<PriceRange, "adults" | "children">) =>
  `${plural(r.adults, "adulto", "adultos")}${r.children ? ` e ${plural(r.children, "criança", "crianças")}` : ""}`;

const bandText = (b: PriceBand) => (b.min === b.max ? formatBRL(b.min) : `${formatBRL(b.min)} a ${formatBRL(b.max)}`);

const TAXES_TEXT: Record<PriceRange["taxesIncluded"], string> = { yes: "Taxas incluídas", no: "Taxas não incluídas", unknown: "Taxas a confirmar" };

/** Dia da coleta em Brasília (dd/mm). */
const collectedDay = (iso: string) => formatDay(stayToday(new Date(iso)));

const levelSigns = (level: number) => "$".repeat(level);

function levelOf(property: Property, r: PriceRange) {
  return property.priceLevels?.find((l) => l.linkId === r.linkId && l.adults === r.adults && l.children === r.children)?.level;
}

/** Faixas na ordem dos canais (Booking, depois Airbnb); `generalOnly`: sem os anúncios por quarto. */
function rangesOf(property: Property, { generalOnly = false } = {}) {
  const roomOf = (r: PriceRange) => property.links.find((l) => l.id === r.linkId)?.roomType ?? r.roomType;
  return priceRanges(property)
    .filter((r) => !generalOnly || !roomOf(r))
    .sort((a, b) => CHANNEL_ORDER[a.channel] - CHANNEL_ORDER[b.channel])
    .map((r) => ({ range: r, room: roomOf(r) }));
}

/**
 * Linha de preço do cartão: o nível e o menor preço de fim de semana do primeiro anúncio da
 * hospedagem inteira que tenha faixa de fim de semana, com a fonte, a ocupação e a data da coleta.
 */
function CardPrice({ property }: { property: Property }) {
  const hit = rangesOf(property, { generalOnly: true }).find(({ range }) => range.weekend);
  if (!hit) return null;
  const r = hit.range;
  const level = levelOf(property, r);
  const source = RATING_SOURCE[r.channel];
  return (
    <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
      {level && (
        <span className="font-semibold text-ink" title={`Nível de preço ${level} de 4, comparado com as outras hospedagens do guia no ${source}`}>
          {levelSigns(level)}
          <span className="sr-only"> (nível de preço {level} de 4 no {source})</span>
        </span>
      )}
      <span>
        <span className="text-muted">Fim de semana a partir de</span> <span className="font-semibold text-ink">{formatBRL(r.weekend!.min)}</span>
        <span className="text-muted">/noite no {source}</span>
      </span>
      <span className="text-xs text-muted">
        {occupancyLabel(r)} · coletado até {collectedDay(r.collected.to)}
      </span>
    </p>
  );
}

/**
 * Bloco de preço da ficha, em "Onde reservar": um por anúncio e ocupação, com as faixas de fim de
 * semana e de dia de semana, o nível, as datas, a coleta e as taxas. Nunca junta Booking e Airbnb.
 */
export function PriceSection({ property, destinationName, pageType }: { property: Property; destinationName: string; pageType: PageType }) {
  const rs = rangesOf(property);
  if (!rs.length) return null;
  return (
    <div className="space-y-3 border-t border-line pt-4">
      {rs.map(({ range: r, room }) => {
        const level = levelOf(property, r);
        const source = RATING_SOURCE[r.channel];
        const roomName = room ? property.rooms.find((x) => x.slug === room)?.name ?? room : undefined;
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
              {collectedDay(r.collected.from) === collectedDay(r.collected.to)
                ? `em ${collectedDay(r.collected.to)}`
                : `de ${collectedDay(r.collected.from)} a ${collectedDay(r.collected.to)}`}{" "}
              no {source}.{r.weekend ? " Fim de semana: sexta a domingo." : ""} {TAXES_TEXT[r.taxesIncluded]}.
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

export function PropertyCard({
  property,
  regions,
  anchor,
  anchorPlace,
  position,
  pageType,
  extra,
}: {
  property: Property;
  regions: Region[];
  anchor?: string;
  anchorPlace?: PlaceName;
  position: number;
  pageType: ListPageType;
  extra?: React.ReactNode;
}) {
  const region = regions.find((r) => r.slug === property.region);
  const cover = property.media[0];
  const highlight = property.highlights[0];
  const access = property.rooms.map((r) => r.access).filter(Boolean)[0];
  return (
    <article
      className="grid overflow-hidden rounded-xl border border-line bg-paper md:grid-cols-[220px_1fr]"
      data-position={position}
    >
      <div className="relative aspect-[3/2] md:aspect-auto">
        {cover && <Image src={cover.src} alt={cover.alt} fill sizes="(min-width: 768px) 220px, 100vw" className="object-cover" />}
        {property.sponsored && (
          <span className="absolute top-2 left-2 rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-900">Patrocinado</span>
        )}
      </div>
      <div className="space-y-3 p-4">
        <div>
          <h3 className="text-lg font-semibold text-ink">
            <Link href={`/hospedagem/${property.slug}`} className="hover:underline">
              {property.name}
            </Link>
          </h3>
          {region && <p className="text-sm text-accent">{region.name}</p>}
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <WalkFact property={property} anchor={anchor} anchorPlace={anchorPlace} />
          {highlight && (
            <div className="rounded-lg bg-accent-soft px-3 py-2">
              <p className="text-xs text-muted">Destaque</p>
              <p className="font-medium text-ink">{highlight.label}</p>
              {highlight.detail && <p className="text-xs text-muted">{highlight.detail}</p>}
            </div>
          )}
        </div>
        <CardRatings property={property} />
        <CardPrice property={property} />
        {extra}
        {access && <p className="text-xs text-muted">Acesso ao quarto: {access}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <CardChannels property={property} pageType={pageType} position={position} />
          <Link
            href={`/hospedagem/${property.slug}`}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-accent-ink"
          >
            Ver hospedagem
          </Link>
        </div>
      </div>
    </article>
  );
}

export function PropertyList({
  properties,
  regions,
  anchor,
  anchorPlace,
  pageType,
  extra,
}: {
  properties: Property[];
  regions: Region[];
  anchor?: string;
  anchorPlace?: PlaceName;
  pageType: ListPageType;
  extra?: (p: Property) => React.ReactNode;
}) {
  if (properties.length === 0)
    return <p className="rounded-xl border border-line bg-paper p-6 text-muted">Nenhuma hospedagem atende a estes critérios.</p>;
  return (
    <ol className="space-y-4">
      {properties.map((p, i) => (
        <li key={p.slug}>
          <PropertyCard property={p} regions={regions} anchor={anchor} anchorPlace={anchorPlace} position={i + 1} pageType={pageType} extra={extra?.(p)} />
        </li>
      ))}
    </ol>
  );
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
