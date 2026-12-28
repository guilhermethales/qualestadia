import { describe, expect, it } from "vitest";
import { clockText, houseRuleRows, houseRulesOf } from "./house-rules";

describe("regras da casa na ficha", () => {
  it("texto do guia a partir dos campos (Casa da Praça 43)", () => {
    const rows = houseRuleRows({
      checkIn: { from: "14:00", until: "18:00" },
      checkOut: { from: "08:00", until: "10:00" },
      children: { welcome: "all" },
      cribs: "unavailable",
      extraBeds: "unavailable",
      checkInMinAge: 0,
      parties: "not_allowed",
      pets: { policy: "not_allowed" },
    });
    expect(rows.map((r) => [r.label, r.text])).toEqual([
      ["Entrada", "Das 14h às 18h"],
      ["Saída", "Das 8h às 10h"],
      ["Idade para fazer o check-in", "Sem idade mínima"],
      ["Crianças", "Aceita crianças de qualquer idade"],
      ["Berço e cama extra", "Não há"],
      ["Pets", "Não aceita"],
      ["Festas e eventos", "Não são permitidos"],
    ]);
  });

  it("variações: só início ou só fim, berço diferente da cama extra, pets com custo, crianças cobradas como adultos", () => {
    const rows = houseRuleRows({
      checkIn: { from: "14:00" },
      checkOut: { until: "12:00" },
      children: { welcome: "older_than", olderThan: 1, chargedAsAdultsFrom: 10 },
      cribs: "unavailable",
      extraBeds: "on_request",
      pets: { policy: "allowed", fee: "may_apply" },
      smoking: "not_allowed",
      quietHours: { from: "22:00", until: "08:00" },
    });
    expect(Object.fromEntries(rows.map((r) => [r.label, r.text]))).toEqual({
      Entrada: "A partir das 14h",
      Saída: "Até 12h",
      Crianças: "Aceita crianças maiores de 1 ano; a partir de 10 anos, pagam como adultos",
      Berço: "Não há",
      "Cama extra": "Mediante pedido",
      Pets: "Aceita; pode haver cobrança",
      Fumar: "Não é permitido",
      "Horário de silêncio": "Das 22h às 8h",
    });
    expect(clockText("23:30")).toBe("23h30");
  });

  it("o que o anúncio não informa não aparece; sem regras, nada", () => {
    expect(houseRuleRows({ pets: { policy: "on_request", fee: "free" } })).toEqual([{ key: "pets", label: "Pets", text: "Aceita, mediante pedido, sem custo" }]);
    expect(houseRulesOf({})).toBeUndefined();
    expect(houseRulesOf({ listingRules: [{ linkId: "b", channel: "booking", observedAt: "2026-12-28" }] })).toBeUndefined();
    expect(houseRulesOf({ listingRules: [{ linkId: "b", channel: "booking", observedAt: "2026-12-28", parties: "not_allowed" }] })).toMatchObject({
      source: "Booking",
      observedAt: "2026-12-28",
    });
  });
});
