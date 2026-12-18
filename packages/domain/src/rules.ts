import type { DestinationConfig } from "./destination";
import type { AttributeValue, BookingChannel, BookingLink, Property } from "./types";

/* ------------------------------------------------------------------ */
/* Portão de publicação por hospedagem (ADR-0019)                      */
/* ------------------------------------------------------------------ */

export type GateFailure =
  | { reason: "location_unverified" }
  | { reason: "few_channels"; have: number; need: number }
  | { reason: "few_photos"; have: number; need: number }
  | { reason: "required_attribute_unknown"; attribute: string };

export function publishGate(property: Property, config: DestinationConfig): GateFailure[] {
  const out: GateFailure[] = [];
  if (property.locationPrecision === "approx" || property.locationPrecision === "unknown")
    out.push({ reason: "location_unverified" });
  const channels = property.links.filter((l) => l.status === "ok").length;
  if (channels < config.publishMinimum.channels)
    out.push({ reason: "few_channels", have: channels, need: config.publishMinimum.channels });
  const photos = property.media.length;
  if (photos < config.publishMinimum.photos)
    out.push({ reason: "few_photos", have: photos, need: config.publishMinimum.photos });
  for (const key of config.publishMinimum.requiredAttributes) {
    const v = property.attributes[key];
    if (!v || v.state === "unknown") out.push({ reason: "required_attribute_unknown", attribute: key });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Exibição de atributo de quarto: "só no quarto Luxo" exige que todas  */
/* as outras categorias tenham estado conhecido `no`.                  */
/* ------------------------------------------------------------------ */

export interface RoomAttributeSummary {
  roomsWith: string[];
  /** Todas as demais categorias são `no` (estado conhecido). */
  exclusive: boolean;
  /** Alguma categoria tem estado desconhecido. */
  hasUnknown: boolean;
}

export function summarizeRoomAttribute(property: Property, key: string): RoomAttributeSummary {
  const roomsWith = property.rooms.filter((r) => r.attributes[key]?.state === "yes").map((r) => r.name);
  const others = property.rooms.filter((r) => r.attributes[key]?.state !== "yes");
  const hasUnknown = others.some((r) => {
    const s = r.attributes[key]?.state;
    return s === undefined || s === "unknown";
  });
  return { roomsWith, exclusive: roomsWith.length > 0 && !hasUnknown, hasUnknown };
}

export function describeRoomAttribute(property: Property, key: string, label: string): string | undefined {
  const s = summarizeRoomAttribute(property, key);
  if (s.roomsWith.length === 0) return undefined;
  if (s.roomsWith.length === property.rooms.length) return `${label} em todos os quartos`;
  const list = joinPt(s.roomsWith);
  const noun = s.roomsWith.length === 1 ? "no quarto" : "nos quartos";
  return s.exclusive ? `${label} só ${noun} ${list}` : `${label} ${noun} ${list}`;
}

export function joinPt(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} e ${items.at(-1)}`;
}

/* ------------------------------------------------------------------ */
/* Ordem dos canais de reserva (ADR-0017): Booking > Airbnb > direto   */
/* ------------------------------------------------------------------ */

const CHANNEL_ORDER: BookingChannel[] = [
  "booking",
  "airbnb",
  "booking_engine",
  "official_site",
  "whatsapp",
  "phone",
];

export const CHANNEL_LABEL: Record<BookingChannel, string> = {
  booking: "Ver no Booking",
  airbnb: "Ver no Airbnb",
  booking_engine: "Reservar direto com a pousada",
  official_site: "Site oficial da pousada",
  whatsapp: "Conversar no WhatsApp",
  phone: "Ligar para a pousada",
};

/** Só canais confirmados; links por quarto ficam fora da lista principal. */
export function orderedChannels(property: Property): BookingLink[] {
  return property.links
    .filter((l) => l.status === "ok" && !l.roomType)
    .sort((a, b) => CHANNEL_ORDER.indexOf(a.channel) - CHANNEL_ORDER.indexOf(b.channel));
}

export function isKnown(v: AttributeValue | undefined): boolean {
  return !!v && v.state !== "unknown";
}
