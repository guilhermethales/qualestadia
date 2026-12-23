import type { Metadata } from "next";
import Link from "next/link";
import { site as siteParam } from "next/root-params";
import { Breadcrumbs, PageHeader } from "@/components/layout";
import { getSelectionsIndex, getStaysBundle } from "@/lib/data";
import { plural } from "@/lib/format";
import { pageMetadata } from "@/lib/metadata";
import { requireGuide } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const { config } = await getStaysBundle(site.destination);
  return pageMetadata(site, {
    title: `Seleções de hospedagens em ${config.name}`,
    description: `Listas de hospedagens em ${config.name} que respondem a uma pergunta específica, com critérios explícitos e dados medidos.`,
    path: "/selecoes",
  });
}

export default async function SelectionsIndex() {
  const site = requireGuide(await siteParam());
  const [{ config }, selections] = await Promise.all([getStaysBundle(site.destination), getSelectionsIndex(site.destination)]);
  return (
    <div className="space-y-6">
      <PageHeader title={`Seleções em ${config.name}`} intro="Listas que respondem a uma pergunta específica, com critérios explícitos e dados medidos.">
        <Breadcrumbs items={[{ href: "/", label: config.name }, { label: "Seleções" }]} />
      </PageHeader>
      <ul className="grid gap-4 md:grid-cols-2">
        {selections.map((s) => (
          <li key={s.slug} className="rounded-xl border border-line bg-paper p-5">
            <Link href={`/selecoes/${s.slug}`} className="font-semibold hover:underline">{s.title}</Link>
            <p className="mt-1 text-sm text-muted">{s.description}</p>
            <p className="mt-2 text-xs text-muted">{plural(s.count, "hospedagem", "hospedagens")}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
