import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { comparisonFrontmatter } from "./schemas";
import { readComparison, readMdx, repoRoot } from "./loaders";
import { arrivalFrontmatter, articleFrontmatter, destinationFileSchema, itineraryFrontmatter, itineraryHubFrontmatter, seasonFrontmatter, tourFrontmatter } from "./schemas";

const readYaml = <T>(slug: string) => parse(readFileSync(path.join(repoRoot(), "data/destinos", slug, "destino.yaml"), "utf8")) as T;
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

  it("evento pede as datas da edição, na ordem, e só evento as leva", () => {
    const ok = (x: object) => tourFrontmatter.safeParse({ ...tour, trilha: undefined, ...x }).success;
    expect(ok({ tipo: "evento", evento: { de: "2027-08-20", ate: "2027-08-29" } })).toBe(true);
    expect(ok({ tipo: "evento" })).toBe(false);
    expect(ok({ tipo: "evento", evento: { de: "2027-08-29", ate: "2027-08-20" } })).toBe(false);
    expect(ok({ tipo: "museu", evento: { de: "2027-08-20", ate: "2027-08-29" } })).toBe(false);
  });

  it("dado e pergunta: a fonte do dado é obrigatória, a da pergunta não; sameAs só com URL", () => {
    const ok = (x: object) => tourFrontmatter.safeParse({ ...tour, ...x }).success;
    const fonte = { titulo: "Fonte oficial", url: "https://example.com" };
    expect(ok({ dados: [{ rotulo: "Construção", valor: "1710", fonte }] })).toBe(true);
    expect(ok({ dados: [{ rotulo: "Construção", valor: "1710" }] })).toBe(false);
    expect(ok({ perguntas: [{ pergunta: "Quando abre?", resposta: "Todos os dias, das 8h às 17h.", fonte }] })).toBe(true);
    expect(ok({ mesmo_que: ["Q42"] })).toBe(false);
  });

  it("artigo: só o básico é obrigatório", () => {
    const { title, description, updated } = readMdx(template("artigo.mdx"), articleFrontmatter).frontmatter;
    expect(articleFrontmatter.parse({ title, description, updated })).toMatchObject({ perguntas: [], fontes: [] });
  });

  it("roteiro: um item por dia, períodos na ordem e três fontes", () => {
    const r = readMdx(template("roteiro.mdx"), itineraryFrontmatter).frontmatter;
    const ok = (x: object) => itineraryFrontmatter.safeParse({ ...r, ...x }).success;
    const p = (quando: string) => ({ quando, texto: "Comece pela praça e suba até a igreja." });
    const one = (...periodos: object[]) => ({ dias: 1, roteiro: [{ titulo: "Dia 1: centro", periodos }] });
    expect(ok({ dias: 3 })).toBe(false);
    expect(ok(one(p("manha"), p("noite")))).toBe(true);
    expect(ok(one(p("noite"), p("manha")))).toBe(false);
    expect(ok(one(p("manha"), p("manha")))).toBe(false);
    expect(ok({ fontes: r.fontes.slice(0, 2) })).toBe(false);
    expect(readMdx(template("roteiros.mdx"), itineraryHubFrontmatter).frontmatter.fontes).toHaveLength(3);
  });

  it("hospedagens da página: pede ao menos um filtro ou o tempo a pé", () => {
    const article = readMdx(template("artigo.mdx"), articleFrontmatter).frontmatter;
    const ok = (x: object) => articleFrontmatter.safeParse({ ...article, hospedagens: { titulo: "Onde ficar sem carro", motivo: "Perto da praça, para fazer tudo a pé.", ...x } }).success;
    expect(ok({ ate_min: 10 })).toBe(true);
    expect(ok({ filtros: ["piscina"] })).toBe(true);
    expect(ok({})).toBe(false);
  });

  it("artigo: roteiro é opcional; levantamento não aceita resposta escrita", () => {
    const { title, description, updated } = readMdx(template("artigo.mdx"), articleFrontmatter).frontmatter;
    const ok = (x: object) => articleFrontmatter.safeParse({ title, description, updated, ...x }).success;
    expect(ok({ roteiro: [{ titulo: "Sem carro", periodos: [{ quando: "manha", texto: "Comece pela praça e suba até a igreja." }] }] })).toBe(true);
    expect(ok({ levantamento: { lugar: "praca" } })).toBe(true);
    expect(ok({ levantamento: { lugar: "praca" }, resposta: "x".repeat(100) })).toBe(false);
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

  it("quando ir: exige os 12 meses na ordem; eventos e perfis podem faltar", () => {
    const s = readMdx(template("quando-ir.mdx"), seasonFrontmatter).frontmatter;
    const ok = (x: unknown) => seasonFrontmatter.safeParse(x).success;
    expect(ok({ ...s, eventos: undefined, melhor_para: undefined, foto: undefined })).toBe(true);
    expect(ok({ ...s, meses: s.meses.slice(1) })).toBe(false);
    expect(ok({ ...s, meses: [...s.meses].reverse() })).toBe(false);
    expect(ok({ ...s, meses: s.meses.map((m) => ({ ...m, max: m.min })) })).toBe(false);
    expect(ok({ ...s, meses: s.meses.map((m) => ({ ...m, preco: 300 })) })).toBe(false);
  });
});

describe("comparação com três lados ou mais", () => {
  const side = (nome: string, extra = {}) => ({ nome, escolha_se: ["quer ficar no centro", "vai ficar poucos dias"], ...extra });
  const base = {
    title: "Qual é a melhor praia da cidade?", description: "Compare as três praias da cidade por acesso e movimento.", updated: "2026-12-22",
    resposta: "Fique na primeira praia se quer movimento, na segunda se quer silêncio e na terceira se vai com crianças pequenas.",
    fontes: [{ titulo: "Fonte", url: "https://example.com" }],
  };
  const rows = (n: number) => ["Acesso", "Movimento", "Estrutura"].map((criterio) => ({ criterio, valores: Array.from({ length: n }, () => "Fácil") }));
  const ok = (v: object) => comparisonFrontmatter.safeParse({ ...base, ...v }).success;

  it("pede assunto, um valor por lado e nenhum critério", () => {
    const lados = [side("Praia A"), side("Praia B"), side("Praia C")];
    expect(ok({ lados, linhas: rows(3), assunto: "Praias da cidade" })).toBe(true);
    expect(ok({ lados, linhas: rows(3) })).toBe(false);
    expect(ok({ lados, linhas: rows(2), assunto: "Praias da cidade" })).toBe(false);
    expect(ok({ lados: [side("Praia A", { criterios: { region: "centro" } }), ...lados.slice(1)], linhas: rows(3), assunto: "Praias da cidade" })).toBe(false);
    expect(ok({ lados: lados.slice(0, 2), linhas: rows(2) })).toBe(true);
  });
});

describe("destino de praia", () => {
  const raw = readYaml<{ filtros: { tipo?: string; opcoes?: { texto?: string; texto_longe?: string }[] }[] }>("sao-miguel-dos-milagres");

  it("texto e texto_longe de uma região andam juntos: um vale perto, o outro a mais de 1.500 m", () => {
    expect(destinationFileSchema.safeParse(raw).success).toBe(true);
    for (const key of ["texto", "texto_longe"] as const) {
      const copy = structuredClone(raw);
      delete copy.filtros.find((f) => f.tipo === "region")!.opcoes!.find((o) => o.texto)![key];
      expect(destinationFileSchema.safeParse(copy).success, key).toBe(false);
    }
  });
});
