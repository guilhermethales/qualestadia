import { describe, expect, it } from "vitest";
import { pickWinner } from "./precedence";

const at = new Date("2026-12-01");
const claim = (sourceKey: string, fieldKey: string) => ({ sourceKey, fieldKey, observedAt: at });

describe("pickWinner", () => {
  it("nome: Booking vence o Cadastur; curadoria vence os dois", () => {
    expect(pickWinner([claim("cadastur", "core:name"), claim("booking_coleta", "core:name")])?.sourceKey).toBe("booking_coleta");
    expect(pickWinner([claim("booking_coleta", "core:name"), claim("curadoria", "core:name")])?.sourceKey).toBe("curadoria");
    expect(pickWinner([claim("airbnb_coleta", "core:name"), claim("cadastur", "core:name")])?.sourceKey).toBe("cadastur");
  });

  it("demais campos de identidade: Cadastur vence o Booking", () => {
    expect(pickWinner([claim("booking_coleta", "core:cnpj"), claim("cadastur", "core:cnpj")])?.sourceKey).toBe("cadastur");
    expect(pickWinner([claim("booking_coleta", "core:kind"), claim("cadastur", "core:kind")])?.sourceKey).toBe("cadastur");
  });

  it("atributos: o sim do Booking vence o 'não oferecido' do Airbnb", () => {
    expect(pickWinner([claim("airbnb_coleta", "attr:ar_condicionado"), claim("booking_coleta", "attr:ar_condicionado")])?.sourceKey).toBe("booking_coleta");
  });
});
