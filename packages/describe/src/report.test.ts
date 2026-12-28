/** Leitura às cegas do teste comparativo: rótulos embaralhados, chave certa, mesma semente = mesmo sorteio. */
import { describe, expect, it } from "vitest";
import type { DescribeReport, PropertyResult } from "./describe";
import { renderCompare, seeded, shuffle } from "./report";
import type { DescribeInput } from "./types";

const input = (slug: string): DescribeInput => ({ propertyId: slug, slug, name: slug, kind: "pousada", city: "Tiradentes", locationPrecision: "listing", facts: [], rooms: [], services: [], walks: [], listings: [] });
const result = (slug: string, text: string): PropertyResult => ({
  slug,
  name: slug,
  status: "approved",
  text,
  attempts: [{ texto: text, reject: [], notes: [] }],
  notes: [],
  signals: [],
  // Nota do avaliador só nos textos de "m1": a média sai dela; sem nota, "—".
  ...(text.startsWith("texto de m1") ? { quality: slug === "a" ? 80 : 70 } : {}),
  usage: { promptTokens: 1, completionTokens: 1, costUsd: 0.01 },
  usageByPass: { write: { promptTokens: 1, completionTokens: 1, costUsd: 0.006 }, judge: { promptTokens: 0, completionTokens: 0, costUsd: 0.004 } },
  ms: 1000,
  input: input(slug),
});
const report = (model: string, slugs: string[]): DescribeReport => ({
  considered: slugs.length, drafts: 0, curated: 0, noListingText: 0, upToDate: 0, planned: slugs.length, approved: slugs.length, rejected: 0, failed: 0,
  signals: {}, usage: { promptTokens: 2, completionTokens: 2, costUsd: 0.01 * slugs.length }, guideHash: "g",
  usageByPass: { write: { promptTokens: 2, completionTokens: 2, costUsd: 0.006 * slugs.length }, judge: { promptTokens: 0, completionTokens: 0, costUsd: 0.004 * slugs.length } },
  models: { write: model, judge: "j" }, results: slugs.map((s) => result(s, `texto de ${model} para ${s}`)),
});

describe("renderCompare", () => {
  it("cada hospedagem tem um texto por configuração, com rótulo; a chave liga rótulo e configuração", () => {
    const slugs = ["a", "b", "c"];
    const runs = ["m1", "m2", "m3"].map((m) => ({ config: `${m}.yaml`, report: report(m, slugs) }));
    const { leitura, chave, resumo } = renderCompare(runs, slugs, 42);
    expect(leitura).not.toMatch(/m1\.yaml|m2\.yaml|m3\.yaml/);
    for (const s of slugs) {
      const section = leitura.split(`## ${s} (${s})`)[1]!.split("\n## ")[0]!;
      const key = chave.split(`## ${s} (${s})`)[1]!.split("\n## ")[0]!;
      for (const [label, m] of [...key.matchAll(/\*\*([A-C])\*\* = (m\d)\.yaml/g)].map((x) => [x[1]!, x[2]!])) {
        const body = section.split(`### ${label}`)[1]!.split("###")[0]!;
        expect(body).toContain(`texto de ${m} para ${s}`);
      }
    }
    expect(resumo).toContain("| m2.yaml | m2 / j | 3 | 0 | 0 | — | 1.0 |");
    expect(resumo).toContain("| m1.yaml | m1 / j | 3 | 0 | 0 | 73 | 1.0 | US$ 0.0300 | US$ 0.0100 | 1.0 s |");
    expect(renderCompare(runs, slugs, 42).leitura).toBe(leitura);
  });

  it("sorteio com semente: repetível", () => {
    const xs = Array.from({ length: 20 }, (_, i) => i);
    expect(shuffle(xs, seeded(7))).toEqual(shuffle(xs, seeded(7)));
    expect(shuffle(xs, seeded(7))).not.toEqual(shuffle(xs, seeded(8)));
  });
});
