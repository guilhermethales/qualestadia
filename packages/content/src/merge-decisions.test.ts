import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { repoRoot } from "./loaders";
import {
  checkMergeDecisions,
  mergeDecisionsFileSchema,
  mergeDecisionsToYaml,
  mergeOpenProposals,
  toMergeDecisions,
  type MergeDecision,
  type OpenMergeProposal,
  type OpenMergeProposalSide,
} from "./merge-decisions";

const read = (raw: unknown) => toMergeDecisions(mergeDecisionsFileSchema.parse(raw));
const side = (source: OpenMergeProposalSide["source"], externalId: string, name: string): OpenMergeProposalSide => ({
  source,
  externalId,
  name,
  propertyStatus: "draft",
  propertySlug: name.toLowerCase().replace(/\s+/g, "-"),
});
const proposal = (a: OpenMergeProposalSide, b: OpenMergeProposalSide): OpenMergeProposal => ({ rule: "name", score: 0.9, distanceM: null, a, b });

describe("decisões de junção: formato", () => {
  it("o modelo passa", () => {
    const raw = parse(readFileSync(path.join(repoRoot(), "templates/juncoes.yaml"), "utf8"));
    const decisions = read(raw);
    expect(decisions.length).toBeGreaterThan(0);
    expect(checkMergeDecisions(decisions, "9999-12-31")).toEqual([]);
  });

  it("juntar e separar exigem por e em; pendente não", () => {
    const base = { a: { fonte: "airbnb_coleta", id: "1" }, b: { fonte: "booking_coleta", id: "x" } };
    expect(mergeDecisionsFileSchema.safeParse({ juncoes: [{ ...base, decisao: "pendente" }] }).success).toBe(true);
    expect(mergeDecisionsFileSchema.safeParse({ juncoes: [{ ...base, decisao: "juntar" }] }).success).toBe(false);
    expect(mergeDecisionsFileSchema.safeParse({ juncoes: [{ ...base, decisao: "separar", por: "curadoria", em: "2026-12-20" }] }).success).toBe(true);
  });

  it("fonte desconhecida e o mesmo registro dos dois lados não passam", () => {
    expect(mergeDecisionsFileSchema.safeParse({ juncoes: [{ a: { fonte: "google_places", id: "1" }, b: { fonte: "booking_coleta", id: "x" }, decisao: "pendente" }] }).success).toBe(false);
    expect(mergeDecisionsFileSchema.safeParse({ juncoes: [{ a: { fonte: "booking_coleta", id: "x" }, b: { fonte: "booking_coleta", id: "x" }, decisao: "pendente" }] }).success).toBe(false);
  });

  it("arquivo vazio é válido", () => {
    expect(read({ juncoes: null })).toEqual([]);
    expect(read({})).toEqual([]);
  });

  it("normaliza a ordem dos lados: a mesma dupla ao contrário é o mesmo par", () => {
    const [d] = read({ juncoes: [{ a: { fonte: "booking_coleta", id: "x" }, b: { fonte: "airbnb_coleta", id: "1" }, decisao: "pendente" }] });
    expect([d!.a.source, d!.b.source]).toEqual(["airbnb_coleta", "booking_coleta"]);
  });

  it("par repetido, data no futuro e separar contraditório são erro", () => {
    const sign = { por: "curadoria", em: "2026-12-20" };
    const decisions = read({
      juncoes: [
        { a: { fonte: "airbnb_coleta", id: "1" }, b: { fonte: "booking_coleta", id: "x" }, decisao: "juntar", ...sign },
        { a: { fonte: "booking_coleta", id: "x" }, b: { fonte: "airbnb_coleta", id: "1" }, decisao: "pendente" },
        { a: { fonte: "booking_coleta", id: "x" }, b: { fonte: "booking_coleta", id: "b" }, decisao: "juntar", ...sign },
        { a: { fonte: "airbnb_coleta", id: "1" }, b: { fonte: "booking_coleta", id: "b" }, decisao: "separar", por: "curadoria", em: "2027-01-02" },
      ],
    });
    const errors = checkMergeDecisions(decisions, "2026-12-23");
    expect(errors).toHaveLength(3);
    expect(errors.join("\n")).toMatch(/par repetido/);
    expect(errors.join("\n")).toMatch(/em no futuro/);
    expect(errors.join("\n")).toMatch(/contradiz/);
  });
});

describe("decisões de junção: o robô", () => {
  const casa = proposal(side("booking_coleta", "o1", "A Casa Vermelha"), side("airbnb_coleta", "04974378000147", "A Casa Vermelha Hospedaria"));
  const pousada = proposal(side("booking_coleta", "hotel/br/pousada-x", "Pousada X"), side("airbnb_coleta", "123", "Pousada X - Suíte 2"));

  it("proposta aberta nova entra como pendente, em ordem canônica e pelo nome", () => {
    const out = mergeOpenProposals([], [pousada, casa]);
    expect(out.map((d) => [d.a.source, d.decision])).toEqual([
      ["airbnb_coleta", "pending"],
      ["airbnb_coleta", "pending"],
    ]);
  });

  it("decisão tomada fica; pendente sem proposta aberta sai; o arquivo é estável", () => {
    const decided: MergeDecision = { ...mergeOpenProposals([], [casa])[0]!, decision: "separate", by: "curadoria", on: "2026-12-20", note: "endereços diferentes" };
    const stalePending = mergeOpenProposals([], [proposal(side("booking_coleta", "o9", "Outra"), side("airbnb_coleta", "9", "Outra"))])[0]!;
    const out = mergeOpenProposals([decided, stalePending], [casa, pousada]);
    expect(out).toHaveLength(2);
    expect(out[0]!.decision).toBe("pending");
    expect(out[1]).toEqual(decided);
    // Ler o YAML gerado devolve o mesmo conteúdo, e gerar de novo não muda o texto.
    const text = mergeDecisionsToYaml("tiradentes", out);
    const again = read(parse(text));
    expect(again).toEqual(out);
    expect(mergeDecisionsToYaml("tiradentes", mergeOpenProposals(again, [casa, pousada]))).toBe(text);
  });

  it("sem propostas nem decisões, o arquivo fica vazio e válido", () => {
    const text = mergeDecisionsToYaml("tiradentes", []);
    expect(read(parse(text))).toEqual([]);
  });
});
