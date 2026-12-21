import type { Metadata } from "next";
import { site as siteParam } from "next/root-params";
import { portal } from "@qe/sites";
import { PageHeader } from "@/components/layout";
import { getBundle, publishedGuides } from "@/lib/data";
import { originOf, requireGuide } from "@/lib/site";

export const metadata: Metadata = { title: "Outros destinos", alternates: { canonical: "/outros-destinos" } };

/** Único ponto de link guia → outros guias (links contextuais, sem rodapé de rede — ADR-0001). */
export default async function OtherDestinations() {
  const current = requireGuide(await siteParam());
  await getBundle(current.destination); // guia sem versão publicada: 404
  const others = await Promise.all(
    (await publishedGuides()).filter((g) => g.slug !== current.slug).map(async (g) => ({ g, name: (await getBundle(g.destination)).config.name })),
  );
  const portalOrigin = originOf(portal);
  return (
    <div className="space-y-6">
      <PageHeader title="Outros destinos" intro={`${current.name} é ${current.endorsement}.`} />
      <ul className="space-y-2">
        {others.map(({ g, name }) => {
          const href = portalOrigin ? `${portalOrigin}/destinos/${g.destination}` : undefined;
          return <li key={g.slug}>{href ? <a href={href} className="underline">{name}</a> : name}</li>;
        })}
      </ul>
      {portalOrigin && (
        <p>
          <a href={`${portalOrigin}/`} className="font-medium text-accent underline">
            Ver todos os destinos no {portal.name}
          </a>
        </p>
      )}
    </div>
  );
}
