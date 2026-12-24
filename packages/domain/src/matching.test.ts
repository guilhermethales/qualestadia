import { describe, expect, it } from "vitest";
import { airbnbRoomGroups, businessName, listingPropertyNames, matchPair, nameSimilarity, normalizeAddress, type MatchSignals } from "./matching";

const LARGO = { lat: -21.1105, lng: -44.177 };
const east = (p: { lat: number; lng: number }, m: number) => ({ lat: p.lat, lng: p.lng + m / (111_320 * Math.cos((p.lat * Math.PI) / 180)) });
const exact = (m = 0) => ({ ...east(LARGO, m), precision: "exact" as const });
const approx = (m = 0) => ({ ...east(LARGO, m), precision: "approx" as const });
let n = 0;
const rec = (source: string, over: Partial<MatchSignals>): MatchSignals => ({ key: `k${++n}`, source, externalId: `e${n}`, ...over });

describe("normalização", () => {
  it("ignora tipo, acentos e stopwords no nome", () => {
    expect(nameSimilarity("Pousada do Largo", "Largo Pousada")).toBe(1);
    expect(nameSimilarity("Pousada Ladeira do Sol", "Hotel Recanto Azul")).toBeLessThan(0.6);
  });
  it("tira palavras de quarto e números do título do anúncio", () => {
    expect(listingPropertyNames("Pousada Vila Rica, Quarto 2")).toEqual(["vila rica"]);
    expect(listingPropertyNames("Suíte 20 - Pousada Vila Rica")).toEqual(["vila rica"]);
    expect(listingPropertyNames("Suíte Standard")).toEqual([]);
  });
  it("nome do negócio no título do anúncio; nome genérico não vale", () => {
    const name = (t: string) => businessName(t, "Tiradentes");
    expect(name("Pousada Santa Maria , Quarto com duas camas 2")).toBe("Pousada Santa Maria");
    expect(name("Quarto 03 -Suíte Jade- Pouso do Bizuca, Quarto 03.")).toBe("Pouso do Bizuca");
    expect(name("Quarto 06-Suíte Azaléia-Pouso do Bisuca")).toBe("Pouso do Bisuca");
    expect(name("Villa Carmela vista para Serra de São José, Suíte.")).toBe("Villa Carmela");
    expect(name("Pousada Em Cantos de Minas - Suite Ouro Preto")).toBe("Pousada Em Cantos de Minas");
    expect(name("Casa da Tuta, Aconchegante quarto de casal")).toBe("Casa da Tuta");
    for (const t of ["Quarto Deluxe", "Suíte Standard Jardim", "Pousada com café da manhã e piscina em Tiradentes", "Suite Camping Cuiabá", "Casa Azul"]) expect(name(t)).toBeNull();
  });
  it("endereço sem CEP, pontuação nem logradouro", () => {
    expect(normalizeAddress("R. Direita, 120 - 36325-000")).toBe(normalizeAddress("Rua Direita 120"));
  });
});

describe("matchPair (ADR-0029)", () => {
  it("nome ≥ 0,85 e ≤ 150 m entre coordenadas exatas junta", () => {
    const v = matchPair(rec("booking_coleta", { name: "Pousada do Largo", location: exact() }), rec("overture", { name: "Largo", location: exact(100) }));
    expect(v).toMatchObject({ kind: "auto", rule: "name_distance" });
  });
  it("coordenada aproximada do Airbnb nunca conta como distância: vira proposta", () => {
    const v = matchPair(rec("booking_coleta", { name: "Pousada do Largo", location: exact() }), rec("airbnb_coleta", { name: "Pousada do Largo", location: approx(50) }));
    expect(v).toMatchObject({ kind: "proposal", rule: "name_approx_distance" });
  });
  it("mesmo domínio e ≤ 150 m junta mesmo com nomes diferentes", () => {
    const v = matchPair(
      rec("booking_coleta", { name: "Solar X", website: "https://www.solar.com.br/reservas", location: exact() }),
      rec("overture", { name: "Hotel Y", website: "solar.com.br", location: exact(120) }),
    );
    expect(v).toMatchObject({ kind: "auto", rule: "domain_distance" });
  });
  it("Cadastur (sem coordenada) junta por nome + telefone ou nome + domínio", () => {
    expect(matchPair(rec("cadastur", { name: "Pousada Vila Rica", phone: "(32) 3355-1234" }), rec("overture", { name: "Vila Rica", phone: "+55 32 3355-1234", location: exact() }))).toMatchObject({ kind: "auto", rule: "name_phone" });
    expect(matchPair(rec("cadastur", { name: "Pousada Vila Rica", website: "vilarica.com" }), rec("overture", { name: "Vila Rica", website: "http://vilarica.com", location: exact() }))).toMatchObject({ kind: "auto", rule: "name_domain" });
  });
  it("coordenadas exatas longe desmentem nome + telefone (rede, homônimas)", () => {
    const v = matchPair(rec("booking_coleta", { name: "Vila Rica", phone: "3355-1234", location: exact() }), rec("overture", { name: "Vila Rica", phone: "3355-1234", location: exact(2000) }));
    expect(v?.kind).not.toBe("auto");
  });
  it("CNPJ sozinho não junta; CNPJ + mesmo endereço junta", () => {
    const a = { name: "A", cnpj: "12345678000199" };
    expect(matchPair(rec("cadastur", a), rec("proprietario", { ...a, name: "B" }))).toBeNull();
    expect(matchPair(rec("cadastur", { ...a, address: "Rua Direita, 120" }), rec("proprietario", { ...a, name: "B", address: "R. Direita 120" }))).toMatchObject({ kind: "auto", rule: "cnpj_address" });
  });
  it("site oficial que aponta para o anúncio junta", () => {
    const listing = rec("booking_coleta", { externalId: "pousada-x", name: "Outro Nome" });
    const site = rec("site_oficial", { name: "Pousada X", website: "x.com.br", linksTo: ["booking_coleta:pousada-x"] });
    expect(matchPair(site, listing)).toMatchObject({ kind: "auto", rule: "site_links_listing" });
  });
  it("mesma fonte não junta", () => {
    expect(matchPair(rec("booking_coleta", { name: "X", location: exact() }), rec("booking_coleta", { name: "X", location: exact() }))).toBeNull();
  });
});

describe("airbnbRoomGroups", () => {
  const room = (host: string, name: string, m: number) => rec("airbnb_coleta", { name, hostId: host, roomListing: true, location: approx(m) });
  it("mesmo anfitrião + mesmo nome + grupo ≤ 1 km junta", () => {
    const r = airbnbRoomGroups([room("h1", "Pousada Vila Rica, Quarto 1", 0), room("h1", "Suíte 2 - Pousada Vila Rica", 800)]);
    expect(r.merges).toHaveLength(1);
    expect(r.proposals).toHaveLength(0);
  });
  it("anfitrião sozinho não junta; título sem nome fica separado", () => {
    const r = airbnbRoomGroups([room("h2", "Suíte Standard", 0), room("h2", "Quarto 3", 10)]);
    expect(r.merges).toHaveLength(0);
  });
  it("o limite vale para o grupo inteiro: cadeia mais larga que 1 km vira proposta", () => {
    const r = airbnbRoomGroups([room("h3", "Pousada Serra, Quarto 1", 0), room("h3", "Pousada Serra, Quarto 2", 830), room("h3", "Pousada Serra, Quarto 3", 1660)]);
    expect(r.merges).toHaveLength(0);
    expect(r.proposals).toHaveLength(2);
  });
});
