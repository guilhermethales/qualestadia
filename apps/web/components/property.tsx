import Image from "next/image";
import Link from "next/link";
import {
  CHANNEL_LABEL,
  effectiveMeasurement,
  formatWalk,
  isNotApplicable,
  orderedChannels,
  roomChannels,
  ateLugar,
  type BookingLink,
  type PlaceName,
  type Property,
  type Region,
} from "@qe/domain";
import { OutboundLink } from "./analytics";

export function WalkFact({ property, anchor, anchorPlace }: { property: Property; anchor?: string; anchorPlace?: PlaceName }) {
  if (!anchor) return null;
  const walk = effectiveMeasurement(property, { place: anchor }, "walk");
  const drive = effectiveMeasurement(property, { place: anchor }, "drive");
  const text = isNotApplicable(property, { place: anchor }, "walk") ? "Não se aplica" : formatWalk(walk);
  return (
    <div className="rounded-lg bg-accent-soft px-3 py-2">
      <p className="text-xs text-muted">A pé {anchorPlace ? ateLugar(anchorPlace) : "até o ponto"}</p>
      <p className="font-medium text-ink">{text ?? "Caminhada não medida"}</p>
      {drive?.durationS && <p className="text-xs text-muted">{Math.ceil(drive.durationS / 60)} min de carro</p>}
    </div>
  );
}

export function PropertyCard({
  property,
  regions,
  anchor,
  anchorPlace,
  position,
  extra,
}: {
  property: Property;
  regions: Region[];
  anchor?: string;
  anchorPlace?: PlaceName;
  position: number;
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
        {extra}
        {access && <p className="text-xs text-muted">Acesso ao quarto: {access}</p>}
        <div className="flex justify-end">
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
  extra,
}: {
  properties: Property[];
  regions: Region[];
  anchor?: string;
  anchorPlace?: PlaceName;
  extra?: (p: Property) => React.ReactNode;
}) {
  if (properties.length === 0)
    return <p className="rounded-xl border border-line bg-paper p-6 text-muted">Nenhuma hospedagem atende a estes critérios.</p>;
  return (
    <ol className="space-y-4">
      {properties.map((p, i) => (
        <li key={p.slug}>
          <PropertyCard property={p} regions={regions} anchor={anchor} anchorPlace={anchorPlace} position={i + 1} extra={extra?.(p)} />
        </li>
      ))}
    </ol>
  );
}

/**
 * Bloco "Onde reservar": Booking > Airbnb (ADR-0028). Todo clique passa por /ir/.
 * Se a hospedagem só tem anúncio por quarto, ele vira o botão principal, com o quarto no rótulo.
 */
export function ChannelButtons({ property, pageType }: { property: Property; pageType: string }) {
  const general = orderedChannels(property);
  const perRoom = roomChannels(property);
  if (general.length === 0 && perRoom.length === 0) return null;
  const roomName = (l: BookingLink) => property.rooms.find((r) => r.slug === l.roomType)?.name ?? l.roomType;
  const primary = general.length > 0 ? general : perRoom;
  const secondary = general.length > 0 ? perRoom : [];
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
