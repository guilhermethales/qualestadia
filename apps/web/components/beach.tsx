import Link from "next/link";
import { hasExactLocation, isAirbnbOnly, type Property } from "@qe/domain";
import { beachDistance, beachText, type BeachGuide } from "@/lib/beach";

/** Para quem é a praia: `regioes` do `home.mdx`, o mesmo texto na home, na ficha e na página da praia. */
export interface BeachNote {
  slug: string;
  para_quem: string;
  texto: string;
}

export const beachNoteText = (n: BeachNote) => `Para ${n.para_quem}. ${n.texto}`;

/** Ficha de destino sem âncora a pé: no lugar de "Caminhada", a praia mais próxima e para quem ela é. */
export function BeachSection({ property: p, beach, notes }: { property: Property; beach: BeachGuide; notes: BeachNote[] }) {
  const region = beach.regions[p.region];
  if (!region) return null;
  const note = notes.find((n) => n.slug === p.region);
  return (
    <section className="space-y-3">
      <h2 className="font-serif text-2xl font-semibold">{beachText(p, beach)}</h2>
      {note && <p>{beachNoteText(note)}</p>}
      {!hasExactLocation(p) && (
        <p>
          {isAirbnbOnly(p) ? "O Airbnb mostra o endereço exato depois da reserva." : "Os anúncios não mostram o endereço exato."} Usamos o ponto
          aproximado do anúncio. Se a praia for decisiva, confirme com quem hospeda.
        </p>
      )}
      <p className="text-sm"><Link href={`/regioes/${p.region}`} className="underline">Hospedagens {region.phrase}</Link></p>
      <p className="text-xs text-muted">
        {beachDistance(p, beach) && "Distância em linha reta até a linha das praias; pela estrada é mais. "}
        Mais próxima não quer dizer pé na areia nem acesso direto. <Link href="/como-medimos#praia" className="underline">Como sabemos a praia</Link>
      </p>
    </section>
  );
}
