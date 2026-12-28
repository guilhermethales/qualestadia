import { describe, expect, it } from "vitest";
import { loadDemoCatalog } from "@qe/content";
import type { Property } from "@qe/domain";
import { overviewLine } from "./property-overview";

const base = loadDemoCatalog("tiradentes").properties[0]!;
const region = { slug: "centro-historico", name: "Centro Histórico", kind: "centro_historico" as const };
const num = (value: number) => ({ state: "yes" as const, value, evidence: "informado no anúncio do Booking", verifiedAt: "2026-12-28" });
const link = { id: "l", channel: "booking" as const, url: "https://www.booking.com/hotel/br/x.html", verifiedAt: "2026-12-28", status: "ok" as const };

function prop(over: Partial<Property>): Property {
  return { ...base, kind: "casa", links: [link], rooms: [], attributes: {}, ...over };
}

describe("linha do resumo da ficha", () => {
  it("casa inteira: hóspedes, quartos, banheiros e área do anúncio", () => {
    const p = prop({ attributes: { hospedes_max: num(6), quartos: num(3), banheiros: num(4), area_m2: num(134) } });
    expect(overviewLine(p, region)).toBe("Casa inteira · Centro Histórico · até 6 hóspedes · 3 quartos · 4 banheiros · 134 m²");
  });

  it("sem os números, a capacidade do quarto do anúncio; o que falta não aparece (nunca zero)", () => {
    const rooms = [{ slug: "u", name: "Casa de 3 Quartos", capacityAdults: 6, attributes: {} }];
    expect(overviewLine(prop({ rooms }), region)).toBe("Casa inteira · Centro Histórico · até 6 adultos");
    expect(overviewLine(prop({ rooms, attributes: { quartos: num(1), banheiros: { state: "unknown" } } }), region)).toBe("Casa inteira · Centro Histórico · até 6 adultos · 1 quarto");
  });

  it("pousada: o tamanho de um anúncio não vale para a hospedagem toda", () => {
    const p = prop({ kind: "pousada", rooms: [{ slug: "s", name: "Suíte", capacityAdults: 2, attributes: {} }], attributes: { hospedes_max: num(4), quartos: num(2) } });
    expect(overviewLine(p, region)).toBe("Pousada · Centro Histórico · quarto para até 2 adultos");
  });
});
