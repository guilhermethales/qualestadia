import { expect, it, vi } from "vitest";
import ArrivalPage from "@/app/[site]/como-chegar/page";
import ComparisonPage from "@/app/[site]/comparacoes/[slug]/page";
import HomePage from "@/app/[site]/page";
import SeasonPage from "@/app/[site]/quando-ir/page";
import { listComparisons } from "@qe/content";
import { renderHtml } from "./render-page";

/**
 * Milagres só com conteúdo, como está na produção: sem âncora a pé, o `lugar` do `home.mdx` situa a cidade
 * no dado estruturado, e ninguém mede caminhada até ele.
 */
const DEST = "sao-miguel-dos-milagres";
vi.mock("next/cache", () => ({ cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/root-params", () => ({ site: async () => "sao-miguel-dos-milagres" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => "/", notFound: () => { throw new Error("404"); } }));
vi.mock("@qe/catalog", () => ({ getCatalogReader: () => ({ destination: async () => null, listProperties: async () => [], news: async () => [], getProperty: async () => null }) }));

const TOQUE = { "@type": "GeoCoordinates", latitude: -9.256106, longitude: -35.354705 };
type Node = { "@type"?: string; name?: string; geo?: unknown };
function nodes(x: unknown): Node[] {
  if (Array.isArray(x)) return x.flatMap(nodes);
  return x && typeof x === "object" ? [x as Node, ...Object.values(x).flatMap(nodes)] : [];
}
const structured = async (page: React.ReactNode) =>
  [...(await renderHtml(page)).matchAll(/<script type="application\/ld\+json"[^>]*>([^]*?)<\/script>/g)].flatMap((m) => nodes(JSON.parse(m[1]!)));

it("home, quando ir e como chegar levam a coordenada da cidade", async () => {
  for (const page of [await HomePage(), await SeasonPage(), await ArrivalPage()]) {
    const city = (await structured(page)).filter((n) => n["@type"] === "TouristDestination");
    expect(city.map((n) => n.geo)).toContainEqual(TOQUE);
  }
});

it("as 8 comparações levam o lugar Praia do Toque", async () => {
  const all = listComparisons(DEST);
  expect(all).toHaveLength(8);
  for (const { slug } of all) {
    const page = await ComparisonPage({ params: Promise.resolve({ site: DEST, slug }), searchParams: Promise.resolve({}) });
    expect((await structured(page)).filter((n) => n["@type"] === "Place" && n.geo), slug).toEqual([{ "@type": "Place", name: "Praia do Toque", geo: TOQUE }]);
  }
});
