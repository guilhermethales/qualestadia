/** Página da hospedagem encerrada: 410, vizinhas com botão pelo /ir/ e texto escapado. */
import { describe, expect, it, vi } from "vitest";
import { loadDemoCatalog, loadDestinationConfig } from "@qe/content";
import type { ClosedProperty } from "@qe/catalog";

const demo = loadDemoCatalog("tiradentes");
const nearby = demo.properties.filter((p) => p.status === "published").slice(0, 2);
let closed: ClosedProperty | null = null;

vi.mock("@/lib/data", () => ({
  findBundle: async () => ({ config: loadDestinationConfig("tiradentes"), isDemo: true, regions: demo.regions, places: demo.places, attributes: [] }),
  getClosedProperty: async () => closed,
}));

const call = async (slug: string) => {
  const { GET } = await import("./route");
  return GET(new Request(`http://tiradentes.localhost:3000/encerrada/${slug}`), { params: Promise.resolve({ site: "tiradentes", slug }) });
};

describe("/encerrada/<slug>", () => {
  it("responde 410 com o aviso e as vizinhas, cada uma com o botão de reserva", async () => {
    closed = { slug: "pousada-fechada", name: "Pousada <Fechada> & Cia", closedAt: "2026-12-17", nearby };
    const res = await call("pousada-fechada");
    expect(res.status).toBe(410);
    expect(res.headers.get("x-robots-tag")).toBe("noindex, follow");
    const html = await res.text();
    expect(html).toContain("Esta hospedagem encerrou as atividades");
    expect(html).toContain("Pousada &lt;Fechada&gt; &amp; Cia encerrou as atividades e saiu do guia em 17/12/2026.");
    expect(html).not.toContain("<Fechada>");
    for (const p of nearby) expect(html).toContain(`href="/hospedagem/${p.slug}"`);
    expect(html).toMatch(/href="\/ir\/[0-9a-f-]+\?p=closed&amp;pos=1"/);
    expect(html).not.toMatch(/min a pé|metros|\bkm\b/);
  });

  it("slug que não está entre as encerradas responde 404", async () => {
    closed = null;
    expect((await call("qualquer")).status).toBe(404);
  });
});
