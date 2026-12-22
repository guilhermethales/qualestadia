import path from "node:path";
import { describe, expect, it } from "vitest";
import { readComparison, readMdx, repoRoot } from "./loaders";
import { arrivalFrontmatter, tourFrontmatter } from "./schemas";

const template = (name: string) => path.join(repoRoot(), "templates", name);

describe("comparações e passeios", () => {
  const tour = readMdx(template("passeio.mdx"), tourFrontmatter).frontmatter;

  it("os modelos valem como estão, com datas aninhadas em texto", () => {
    expect(tour.ficha.conferido_em).toBe("2026-12-22");
    expect(readComparison(template("comparacao.mdx")).sides.map((s) => s.criteria !== undefined)).toEqual([true, true]);
  });

  it("trilha sem dados de segurança e passeio com uma fonte só são recusados", () => {
    expect(tourFrontmatter.safeParse({ ...tour, trilha: undefined }).success).toBe(false);
    expect(tourFrontmatter.safeParse({ ...tour, tipo: "museu" }).success).toBe(false);
    expect(tourFrontmatter.safeParse({ ...tour, fontes: tour.fontes.slice(0, 1) }).success).toBe(false);
  });

  it("como chegar: blocos opcionais podem faltar; origem sem rota e link duplo são recusados", () => {
    const a = readMdx(template("como-chegar.mdx"), arrivalFrontmatter).frontmatter;
    const ok = (x: unknown) => arrivalFrontmatter.safeParse(x).success;
    expect(ok({ ...a, aeroportos: undefined, trecho_final: undefined, onde_ficar: undefined, foto: undefined })).toBe(true);
    const [first, ...rest] = a.origens;
    expect(ok({ ...a, origens: [{ ...first, carro: undefined, onibus: undefined }, ...rest] })).toBe(false);
    expect(ok({ ...a, origens: [first, first] })).toBe(false);
    expect(ok({ ...a, onde_ficar: [{ ...a.onde_ficar[0], landing: "x", perto_de: "y" }] })).toBe(false);
  });
});
