import {
  Accessibility,
  Bath,
  Building2,
  Church,
  Coffee,
  Droplets,
  Landmark,
  LayoutGrid,
  MapPin,
  Mountain,
  Ship,
  ShoppingCart,
  SquareParking,
  TrainFront,
  Trees,
  Umbrella,
  Waves,
  type LucideIcon,
} from "lucide-react";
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

export function AttributeIcon({ attribute }: { attribute: string | undefined }) {
  const Icon = (attribute && ATTRIBUTE_ICONS[attribute]) || Building2;
  return <Icon aria-hidden className="size-5 shrink-0" />;
}

export function AllIcon() {
  return <LayoutGrid aria-hidden className="size-5 shrink-0" />;
}
