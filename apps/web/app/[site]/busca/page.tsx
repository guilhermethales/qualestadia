import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { site as siteParam } from "next/root-params";
import { guides } from "@qe/sites";
import { Track } from "@/components/analytics";
import { PageHeader } from "@/components/layout";
import { getBundle } from "@/lib/data";
import { requireSite } from "@/lib/site";

export const metadata: Metadata = { title: "Buscar destino", robots: { index: false, follow: true } };

const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

export default async function SearchPage(props: PageProps<"/[site]/busca">) {
  const site = requireSite(await siteParam());
  if (site.kind !== "portal") notFound();
  return (
    <div className="space-y-6">
      <PageHeader title="Buscar destino" />
      <Suspense fallback={<p className="text-muted">Buscando…</p>}>
        <Results searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}

async function Results({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = String((await searchParams).q ?? "").trim();
  const all = await Promise.all(guides.map(async (g) => ({ g, name: (await getBundle(g.destination)).config.name })));
  const hits = q ? all.filter(({ name }) => norm(name).includes(norm(q))) : all;
  return (
    <>
      <form action="/busca" method="get" role="search" className="flex max-w-xl gap-2">
        <input name="q" defaultValue={q} aria-label="Destino" className="flex-1 rounded-lg border border-line bg-paper px-4 py-2" />
        <button className="rounded-lg bg-accent px-4 py-2 text-accent-ink">Buscar</button>
      </form>
      {q && <Track event="destination_searched" props={{ query: q, result_count: hits.length, result_destination: hits[0]?.g.destination ?? null }} />}
      <ul className="space-y-2">
        {hits.map(({ g, name }) => (
          <li key={g.slug}><Link href={`/destinos/${g.destination}`} className="underline">{name}</Link></li>
        ))}
        {hits.length === 0 && <li className="text-muted">Ainda não temos guia para “{q}”.</li>}
      </ul>
    </>
  );
}
