import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { checkCurationRecord, curationFileSchema, toCurationRecord, type CurationFile } from "./curation";
import { loadAttributeDefinitions, repoRoot } from "./loaders";

const defs = new Map(loadAttributeDefinitions().map((a) => [a.key, a]));
const template = () => parse(readFileSync(path.join(repoRoot(), "templates/curadoria.yaml"), "utf8")) as CurationFile;
const check = (raw: unknown, today = "2026-12-20") =>
  checkCurationRecord(toCurationRecord("tiradentes", curationFileSchema.parse(raw)), defs, today);

describe("curadoria: formato", () => {
  it("o modelo passa sem erros nem avisos", () => {
    expect(check(template())).toEqual({ errors: [], warnings: [] });
  });

  it("normaliza: valor de enum implica yes, evidência vira lista, canal site → official_site", () => {
    const rec = toCurationRecord("tiradentes", curationFileSchema.parse(template()));
    expect(rec.attributes.find((a) => a.key === "estacionamento")).toEqual({
      key: "estacionamento",
      state: "yes",
      value: "na_propriedade",
      evidence: ["ev-owner-0412"],
    });
    expect(rec.rooms.find((r) => r.slug === "luxo")!.attributes[0]!.evidence).toEqual(["ev-site-luxo", "ev-owner-0412"]);
    expect(rec.links.map((l) => l.channel)).toEqual(["booking", "official_site"]);
  });

  it("unknown não existe na curadoria: apaga-se o fato", () => {
    const raw = template();
    raw.atributos.piscina = { estado: "unknown" as never, evidencia: "ev-owner-0412" };
    expect(curationFileSchema.safeParse(raw).success).toBe(false);
  });

  it("valor só com estado yes", () => {
    const raw = template();
    raw.atributos.estacionamento = { estado: "no", valor: "na_propriedade", evidencia: "ev-owner-0412" };
    expect(curationFileSchema.safeParse(raw).success).toBe(false);
  });
});

describe("curadoria: regras", () => {
  it("fato sem evidência é erro", () => {
    const raw = template();
    raw.atributos.piscina = { estado: "yes" };
    expect(check(raw).errors).toContain("atributos › piscina: fato sem evidência");
  });

  it("evidência citada precisa estar declarada", () => {
    const raw = template();
    raw.atributos.piscina = { estado: "yes", evidencia: "ev-inexistente" };
    expect(check(raw).errors).toContain('atributos › piscina: evidência "ev-inexistente" não declarada em evidencias');
  });

  it("atributo de quarto não vale na hospedagem, e vice-versa", () => {
    const raw = template();
    raw.atributos.banheira_hidromassagem = { estado: "yes", evidencia: "ev-owner-0412" };
    raw.quartos.luxo!.atributos.piscina = { estado: "yes", evidencia: "ev-owner-0412" };
    const { errors } = check(raw);
    expect(errors).toContain("atributos › banheira_hidromassagem: escopo room_type, não property/location");
    expect(errors).toContain("quartos › luxo › piscina: escopo property, não room_type");
  });

  it("valor de enum inexistente e atributo desconhecido", () => {
    const raw = template();
    raw.atributos.estacionamento = { valor: "heliponto", evidencia: "ev-owner-0412" };
    raw.atributos.spa = { estado: "yes", evidencia: "ev-owner-0412" };
    const { errors } = check(raw);
    expect(errors).toContain('atributos › estacionamento: valor "heliponto" não existe');
    expect(errors).toContain("atributos › spa: atributo desconhecido (cadastre em data/atributos.yaml)");
  });

  it("link por quarto precisa de quarto do arquivo; datas no futuro são erro", () => {
    const raw = template();
    raw.links.push({ canal: "airbnb", url: "https://www.airbnb.com/rooms/1", verificado_em: "2027-01-01", quarto: "suite" });
    const { errors } = check(raw);
    expect(errors).toContain('links › airbnb › suite: quarto "suite" não existe em quartos');
    expect(errors).toContain("links › airbnb › suite: verificado_em no futuro");
  });

  it("evidência sem uso é aviso", () => {
    const raw = template();
    raw.evidencias["ev-sobrando"] = { tipo: "site_visit", em: "2026-12-01" };
    expect(check(raw).warnings).toEqual(["evidencias › ev-sobrando: não é citada por nenhum fato"]);
  });

  it("datas que não existem no calendário são erro", () => {
    const raw = template();
    raw.evidencias["ev-owner-0412"]!.em = "2026-11-31";
    expect(curationFileSchema.safeParse(raw).success).toBe(false);
  });

  it("evidência repetida na mesma lista é erro", () => {
    const raw = template();
    raw.quartos.luxo!.atributos.banheira_hidromassagem = { estado: "yes", evidencia: ["ev-owner-0412", "ev-owner-0412"] };
    expect(curationFileSchema.safeParse(raw).success).toBe(false);
  });

  it("a mesma URL em dois links do canal é erro (ficha e quarto)", () => {
    const raw = template();
    raw.links.push({ canal: "booking", url: raw.links[0]!.url, verificado_em: "2026-12-10", quarto: "luxo" });
    expect(check(raw).errors).toContain("links › booking › luxo: a mesma URL já está em outro link do canal");
  });

  it("link de Booking ou Airbnb precisa ser https e do domínio do canal (ADR-0028)", () => {
    const raw = template();
    raw.links = [
      { canal: "booking", url: "https://booking.com.golpe.net/hotel", verificado_em: "2026-12-10" },
      { canal: "airbnb", url: "http://www.airbnb.com.br/rooms/1", verificado_em: "2026-12-10" },
    ];
    const { errors } = check(raw);
    expect(errors).toContain("links › booking: booking.com.golpe.net não é domínio do canal booking (aceitos: booking.com)");
    expect(errors).toContain("links › airbnb: a URL precisa ser https");
  });
});
