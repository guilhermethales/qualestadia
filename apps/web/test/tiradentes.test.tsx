import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { defaultSort, parseFilterParams } from "@qe/domain";
import FilteredPage from "@/app/[site]/filtrar/page";
import PropertyPage from "@/app/[site]/hospedagem/[slug]/page";
import { FilterBar, FilterPanel } from "@/components/filters";
import { findBundle, listCityStays, listProperties } from "@/lib/data";
import { quickFilters } from "@/lib/filters";
import { cardData } from "@/lib/listing";
import { renderHtml, visibleText } from "./render-page";

/**
 * Tiradentes não muda com o guia "praia primeiro": cartões, fichas, filtros e ordem conferidos contra o que
 * o site mostrava antes dele (`__snapshots__/tiradentes`, gerado no commit 732c5d5). Mudança de propósito em
 * Tiradentes: `pnpm --filter web test -- -u`, e confira a diferença no PR.
 */
vi.mock("next/cache", () => ({ cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/root-params", () => ({ site: async () => "tiradentes" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => "/", notFound: () => { throw new Error("404"); } }));

const DEST = "tiradentes";
const golden = (name: string) => `./__snapshots__/tiradentes/${name}`;
const json = (x: unknown) => `${JSON.stringify(x, null, 1)}\n`;

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-20T12:00:00Z") });
});
afterAll(() => {
  vi.useRealTimers();
});

describe("Tiradentes igual a antes", () => {
  it("cartões, na ordem do guia", async () => {
    const b = (await findBundle(DEST))!;
    const props = await listCityStays(DEST, undefined, defaultSort(b.config, b.regions));
    expect(props.length).toBeGreaterThan(5);
    const cards = props.map((p) => cardData(p, { anchor: "largo-das-forras", regions: b.regions, config: b.config }));
    await expect(json(cards)).toMatchFileSnapshot(golden("cartoes.json"));
  });

  it("filtros: painel, filtros rápidos e filtros ligados", async () => {
    const b = (await findBundle(DEST))!;
    const all = await listCityStays(DEST);
    const anchor = b.places.find((p) => p.slug === "largo-das-forras");
    const states = [{}, { f: "piscina" }, { f: "vaga-no-local,pousada", ate: "10" }].map((q) => parseFilterParams(b.config, q));
    const out = await Promise.all(
      states.map(async (state) => ({
        quick: quickFilters(all, b.config, state),
        bar: visibleText(await renderHtml(<FilterBar all={all} config={b.config} state={state} />)).split("\n"),
        panel: visibleText(await renderHtml(<FilterPanel config={b.config} state={state} anchorPlace={anchor} />)).split("\n"),
      })),
    );
    await expect(json(out)).toMatchFileSnapshot(golden("filtros.json"));
  });

  it("lista com filtro", async () => {
    const page = await FilteredPage({ params: Promise.resolve({ site: DEST }), searchParams: Promise.resolve({ f: "vaga-no-local" }) });
    await expect(`${visibleText(await renderHtml(page))}\n`).toMatchFileSnapshot(golden("lista-com-filtro.txt"));
  });

  it("fichas", async () => {
    for (const p of await listProperties(DEST)) {
      const page = await PropertyPage({ params: Promise.resolve({ site: DEST, slug: p.slug }), searchParams: Promise.resolve({}) });
      await expect(`${visibleText(await renderHtml(page))}\n`).toMatchFileSnapshot(golden(`ficha-${p.slug}.txt`));
    }
  });
});
