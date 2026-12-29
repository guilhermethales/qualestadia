import { describe, expect, it } from "vitest";
import { diffInventory, diffSequences, type Inventory } from "./inventory";

const source: Inventory = { tables: { "public.property": { rows: 2, hash: "10" }, "raw.record": { rows: 1, hash: "7" } }, structure: ["index | a", "owner | b"] };

describe("comparação com a origem", () => {
  it("iguais: nenhuma diferença", () => {
    expect(diffInventory(source, structuredClone(source))).toEqual([]);
  });

  it("acusa linha a menos, conteúdo trocado, tabela que faltou e definição diferente, sem citar contagens", () => {
    const restored: Inventory = { tables: { "public.property": { rows: 2, hash: "11" }, "public.extra": { rows: 0, hash: "0" } }, structure: ["index | a", "owner | c"] };
    expect(diffInventory(source, restored)).toEqual([
      "table public.extra: only in the restored copy",
      "table public.property: same row count, different content",
      "table raw.record: only in the source",
      "missing or changed after restore: owner | b",
      "only after restore: owner | c",
    ]);
    expect(diffInventory(source, { ...source, tables: { ...source.tables, "raw.record": { rows: 0, hash: "0" } } })).toEqual(["table raw.record: row count differs"]);
  });

  it("sequência vale entre a leitura de antes e a de depois do pg_dump", () => {
    const before = { "public.s": "10", "public.nova": null };
    const after = { "public.s": "12", "public.nova": null };
    expect(diffSequences(before, after, { "public.s": "11", "public.nova": null })).toEqual([]);
    expect(diffSequences(before, after, { "public.s": "9", "public.nova": null })).toEqual(["sequence public.s: position differs"]);
    expect(diffSequences(before, after, { "public.s": "13", "public.nova": null })).toEqual(["sequence public.s: position differs"]);
    expect(diffSequences(before, after, { "public.s": "10" })).toEqual(["sequence public.nova: position differs"]);
  });
});
