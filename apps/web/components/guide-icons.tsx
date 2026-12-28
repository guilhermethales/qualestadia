import {
  Accessibility,
  Bath,
  Building2,
  CalendarDays,
  Church,
  Coffee,
  Droplets,
  Footprints,
  Landmark,
  LayoutGrid,
  MapPin,
  Mountain,
  Route,
  Ship,
  ShoppingCart,
  SquareParking,
  TrainFront,
  Trees,
  Umbrella,
  Waves,
  type LucideIcon,
  Bus,
  Car,
  CarTaxiFront,
  Plane,
  Van,
} from "lucide-react";
import type { TourKind, TourSection, TransportMode } from "@qe/content";
import type { PlaceKind } from "@qe/domain";

/** Ícones dos atalhos da home. Tipo de lugar ou atributo sem ícone próprio cai no genérico. */
const PLACE_ICONS: Partial<Record<PlaceKind, LucideIcon>> = {
  praca: Trees,
  igreja: Church,
  estacao: TrainFront,
  chafariz: Droplets,
  cais: Ship,
  embarque: Ship,
  praia: Umbrella,
  supermercado: ShoppingCart,
  mirante: Mountain,
};

const TOUR_ICONS: Record<TourKind, LucideIcon> = {
  caminhada: Footprints,
  igreja: Church,
  museu: Landmark,
  monumento: Droplets,
  trem: TrainFront,
  praia: Umbrella,
  natureza: Trees,
  bate_volta: Route,
  motorizado: Car,
  evento: CalendarDays,
  trilha: Mountain,
};

const TRANSPORT_ICONS: Record<TransportMode, LucideIcon> = {
  carro: Car,
  onibus: Bus,
  taxi: CarTaxiFront,
  transfer: Van,
  aviao: Plane,
  trem: TrainFront,
  barco: Ship,
};

/** Por chave de atributo (`data/atributos.yaml`). */
const ATTRIBUTE_ICONS: Record<string, LucideIcon> = {
  estacionamento: SquareParking,
  piscina: Waves,
  piscina_aquecida: Waves,
  banheira_hidromassagem: Bath,
  quarto_sem_degraus: Accessibility,
  cafe_da_manha_incluso: Coffee,
  casarao_colonial_original: Landmark,
  imovel_tombado: Landmark,
  vista_serra: Mountain,
};

export function PlaceIcon({ kind }: { kind: PlaceKind }) {
  const Icon = PLACE_ICONS[kind] ?? MapPin;
  return <Icon aria-hidden className="size-5 shrink-0" />;
}

export function TourIcon({ kind }: { kind: TourKind }) {
  const Icon = TOUR_ICONS[kind];
  return <Icon aria-hidden className="size-5 shrink-0" />;
}

const SECTION_ICONS: Record<TourSection, LucideIcon> = { eventos: CalendarDays, passeios: Landmark, trilhas: Mountain, roteiros: Route };

export function SectionIcon({ section }: { section: TourSection }) {
  const Icon = SECTION_ICONS[section];
  return <Icon aria-hidden className="size-8 shrink-0" />;
}

export function TransportIcon({ mode }: { mode: TransportMode }) {
  const Icon = TRANSPORT_ICONS[mode];
  return <Icon aria-hidden className="size-5 shrink-0" />;
}

export function AttributeIcon({ attribute }: { attribute: string | undefined }) {
  const Icon = (attribute && ATTRIBUTE_ICONS[attribute]) || Building2;
  return <Icon aria-hidden className="size-5 shrink-0" />;
}

export function AllIcon() {
  return <LayoutGrid aria-hidden className="size-5 shrink-0" />;
}
