import {
  CHANNEL_LABEL,
  orderedChannels,
  roomChannels,
  type BookingLink,
  type PageType,
  type Property,
} from "@qe/domain";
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
