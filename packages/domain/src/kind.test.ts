import { describe, expect, it } from "vitest";
import { kindFromName, resolveKind, type KindClaim } from "./kind";

const at = new Date("2026-12-01");
const k = (sourceKey: string, kind: KindClaim["kind"]): KindClaim => ({ sourceKey, fieldKey: "core:kind", observedAt: at, kind });

describe("kindFromName", () => {
  it("primeira palavra de tipo, inteira, sem acento nem caixa", () => {
    expect(kindFromName("Pousada Pequena Tiradentes")).toBe("pousada");
    expect(kindFromName("POUSO DA MARI")).toBe("pousada");
    expect(kindFromName("Casa de Violeta Pousada")).toBe("pousada");
    expect(kindFromName("Tiradentes Boutique Hotel")).toBe("hotel");
    expect(kindFromName("CHALÉS DE SÃO JoSÉ")).toBe("chale");
    expect(kindFromName("Chale repousar")).toBe("chale");
    expect(kindFromName("Hostel estação")).toBe("hostel");
  });
  it("casa, flat, apartamento e palavra parecida não dizem o tipo", () => {
    expect(kindFromName("Casa Trindade")).toBeUndefined();
    expect(kindFromName("Flat Duplo - 2 quartos")).toBeUndefined();
    expect(kindFromName("Apartamento Superior")).toBeUndefined();
    expect(kindFromName("Hotelaria Mineira")).toBeUndefined();
    expect(kindFromName(undefined)).toBeUndefined();
  });
  it("palavra que é nome de propriedade de objeto não vira tipo", () => {
    expect(kindFromName("Constructor Hotel")).toBe("hotel");
    expect(kindFromName("Constructor toString __proto__ hasOwnProperty")).toBeUndefined();
    expect(resolveKind([k("booking_coleta", "pousada")], "Constructor Inn")).toMatchObject({ kind: "pousada", source: "claim" });
  });
});

describe("resolveKind", () => {
  it("o nome vence Booking e Airbnb", () => {
    expect(resolveKind([k("booking_coleta", "hotel")], "Pousada Mãe D'Água")).toEqual({ kind: "pousada", source: "name" });
    expect(resolveKind([k("airbnb_coleta", "hotel")], "Pousada Pequena Tiradentes")?.kind).toBe("pousada");
    expect(resolveKind([k("booking_coleta", "pousada")], "Hotel Serra Vista")?.kind).toBe("hotel");
  });
  it("curadoria e proprietário vencem o nome", () => {
    expect(resolveKind([k("curadoria", "hotel"), k("booking_coleta", "pousada")], "Pousada do Largo")).toMatchObject({ kind: "hotel", source: "claim" });
    expect(resolveKind([k("proprietario", "casa")], "Pouso do Largo")?.kind).toBe("casa");
  });
  it("a fonte diz casa: o nome só leva a chalé, no anúncio da casa inteira ou de um quarto", () => {
    expect(resolveKind([k("airbnb_coleta", "casa")], "Pouso Elohim / Casa para 6 pessoas")?.kind).toBe("casa");
    expect(resolveKind([k("airbnb_coleta", "casa")], "Quarto 5 - Pouso Alice Laura")?.kind).toBe("casa");
    expect(resolveKind([k("booking_coleta", "casa")], "Pousada Vila Verde")?.kind).toBe("casa");
    expect(resolveKind([k("airbnb_coleta", "casa")], "Chalé 1, Vila das Ânforas")?.kind).toBe("chale");
  });
  it("a fonte diz pousada num quarto do Airbnb: o nome também vence", () => {
    expect(resolveKind([k("airbnb_coleta", "pousada")], "Chalés da Estrada Velha, Quarto familiar 1")?.kind).toBe("chale");
  });
  it("sem tipo no nome, a precedência das fontes; sem nada, nulo", () => {
    expect(resolveKind([k("airbnb_coleta", "chale"), k("booking_coleta", "pousada")], "Solar da Ponte")).toMatchObject({ kind: "pousada", source: "claim" });
    expect(resolveKind([], "Chalés do Vale")).toEqual({ kind: "chale", source: "name" });
    expect(resolveKind([], "Solar da Ponte")).toBeNull();
  });
});
