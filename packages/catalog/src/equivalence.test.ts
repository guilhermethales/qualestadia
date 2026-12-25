/**
 * Equivalência JSON × banco (ADR-0026, docs/arquitetura.md §3.3): o mesmo catálogo fictício,
 * lido do JSON e da versão publicada no banco (como `qe_web`), dá o mesmo resultado em todas as
 * leituras que o site faz — bundle do destino, listas, cada filtro de landing, cada seleção,
 * ordenação por tempo a pé, cada ficha e cada link.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listSelections, loadDemoCatalog, loadDestinationConfig } from "@qe/content";
import { defaultSort, tokenToCriterion } from "@qe/domain";
import { JsonCatalogReader } from "./index";
import { createDbReader, DEMO_DESTINATIONS } from "./test-db";

const json = new JsonCatalogReader();
let db: Awaited<ReturnType<typeof createDbReader>>;
beforeAll(async () => {
  db = await createDbReader();
}, 60_000);
afterAll(() => db.close());

describe.each(DEMO_DESTINATIONS)("equivalência JSON × banco: %s", (dest) => {
  const config = loadDestinationConfig(dest);
  const demo = loadDemoCatalog(dest);

  it("bundle do destino", async () => {
    const [a, b] = await Promise.all([json.destination(dest), db.reader.destination(dest)]);
    expect(b).toEqual(a);
  });

  it("lista completa", async () => {
    const a = await json.listProperties(dest);
    expect(a.length).toBeGreaterThan(0);
    expect(await db.reader.listProperties(dest)).toEqual(a);
  });

  it.each(config.landings.map((l) => [l.slug, l.filter] as const))("landing %s", async (_, filter) => {
    const opts = { criteria: tokenToCriterion(config, filter), sort: defaultSort(config) };
    expect(await db.reader.listProperties(dest, opts)).toEqual(await json.listProperties(dest, opts));
  });

  const selections = listSelections(dest);
  it.runIf(selections.length > 0).each(selections.map((s) => [s.slug, s] as const))("seleção %s", async (_, sel) => {
    const opts = { criteria: sel.criteria, sort: sel.sort ?? defaultSort(config) };
    expect(await db.reader.listProperties(dest, opts)).toEqual(await json.listProperties(dest, opts));
  });

  it("ordenação por tempo a pé até cada âncora", async () => {
    for (const place of config.anchors) {
      const opts = { sort: { walkTime: place } };
      expect((await db.reader.listProperties(dest, opts)).map((p) => p.slug), place).toEqual(
        (await json.listProperties(dest, opts)).map((p) => p.slug),
      );
    }
  });

  it("ordem padrão do guia (medidas, região, ficha completa) e filtro por tipo", async () => {
    const regions = (await json.destination(dest))?.regions ?? [];
    const kinds = config.filters.filter((f) => f.kind === "property_kind").flatMap((f) => f.options ?? []);
    for (const opts of [
      { sort: defaultSort(config) },
      { sort: defaultSort(config, regions) },
      ...kinds.map((o) => ({ criteria: tokenToCriterion(config, o.slug), sort: defaultSort(config, regions) })),
    ]) {
      expect((await db.reader.listProperties(dest, opts)).map((p) => p.slug), JSON.stringify(opts)).toEqual(
        (await json.listProperties(dest, opts)).map((p) => p.slug),
      );
    }
  });

  it("cada ficha, inclusive rascunho (nulo nos dois)", async () => {
    for (const p of demo.properties) expect(await db.reader.getProperty(dest, p.slug), p.slug).toEqual(await json.getProperty(dest, p.slug));
    expect(await db.reader.getProperty(dest, "nao-existe")).toBeNull();
  });

  it("cada link, e id inválido ou de outro destino", async () => {
    for (const p of demo.properties)
      for (const l of p.links) expect(await db.reader.findLink(dest, l.id), l.id).toEqual(await json.findLink(dest, l.id));
    expect(await db.reader.findLink(dest, "nao-e-uuid")).toBeNull();
    const other = DEMO_DESTINATIONS.find((d) => d !== dest)!;
    const foreign = loadDemoCatalog(other).properties.find((p) => p.status === "published")!.links[0]!;
    expect(await db.reader.findLink(dest, foreign.id)).toBeNull();
  });
});
