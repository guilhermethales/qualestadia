import { describe, expect, it } from "vitest";
import { loadDemoCatalog } from "@qe/content";
import type { Property } from "@qe/domain";
import { amenityCategory, amenitySummaryOf, keyAmenities, shortRoomName } from "./amenities";

const base = loadDemoCatalog("tiradentes").properties[0]!;

function prop(over: Partial<Property>): Property {
  return { ...base, name: "Pouso Nobre", rooms: [], links: [], listingAmenities: undefined, ...over };
}

const link = (id: string, channel: "booking" | "airbnb", roomType?: string) =>
  ({ id, channel, url: `https://example.com/${id}`, verifiedAt: "2026-12-17", status: "ok", ...(roomType ? { roomType } : {}) }) as Property["links"][number];

const list = (linkId: string, channel: "booking" | "airbnb", ...groups: { name?: string; items: string[] }[]) => ({ linkId, channel, groups, observedAt: "2026-12-17" });

describe("ficha: comodidades dos anúncios", () => {
  it("grupo do guia pelo texto, com o mais específico primeiro", () => {
    expect(amenityCategory("Tranca na porta do quarto")).toBe("seguranca");
    expect(amenityCategory("Talheres para crianças")).toBe("familia");
    expect(amenityCategory("Detector de fumaça")).toBe("seguranca");
    expect(amenityCategory("Permitido fumar")).toBe("regras");
    expect(amenityCategory("É permitido deixar as bagagens")).toBe("chegada");
    expect(amenityCategory("Máquina de lavar louça")).toBe("cozinha");
    expect(amenityCategory("Máquina de lavar na acomodação (Gratuito)")).toBe("lavanderia");
    expect(amenityCategory("Lareira interna: a lenha")).toBe("clima");
    expect(amenityCategory("Lareira externa")).toBe("externo");
    expect(amenityCategory("Vista para o jardim")).toBe("vista");
    expect(amenityCategory("Cabides")).toBe("quarto");
    expect(amenityCategory("Bidê de banheiro")).toBe("banheiro");
    expect(amenityCategory("Toalhas de praia / piscina", "Piscina")).toBe("lazer");
  });

  it("sem casar pelo texto, vale o título do grupo da página; sem título, Outros", () => {
    expect(amenityCategory("Aberta o ano todo", "Piscina")).toBe("lazer");
    expect(amenityCategory("Casa de um piso")).toBe("outros");
  });

  it("nome do quarto sem o nome da hospedagem", () => {
    expect(shortRoomName("Pouso Nobre", "Pouso Nobre (Suíte verde)")).toBe("Suíte verde");
    expect(shortRoomName("Pouso Nobre", "Pouso Nobre - suíte sol poente")).toBe("Suíte sol poente");
    expect(shortRoomName("Pouso Nobre (suíte sol poente)", "Pouso Nobre  (Suíte verde)")).toBe("Suíte verde");
    expect(shortRoomName("Pouso Nobre", "Chalé (térreo)")).toBe("Chalé (térreo)");
  });

  it("quartos do mesmo canal: uma lista só, sem repetir, com o quarto quando o item não está em todos", () => {
    const p = prop({
      rooms: ["verde", "jardim", "poente"].map((s) => ({ slug: s, name: `Pouso Nobre (Suíte ${s})` })) as Property["rooms"],
      links: [link("v", "airbnb", "verde"), link("j", "airbnb", "jardim"), link("p", "airbnb", "poente")],
      listingAmenities: [
        list("v", "airbnb", { items: ["Wi-Fi", "Berço", "Permitido animais"] }),
        list("j", "airbnb", { items: ["Wi-Fi", "Permitido animais"] }),
        list("p", "airbnb", { items: ["wi-fi", "Cozinha"] }),
      ],
    });
    const s = amenitySummaryOf(p)!;
    expect(s.source).toBe("os anúncios do Airbnb (3 quartos)");
    expect(s.total).toBe(4);
    expect(s.categories.map((c) => [c.key, c.items])).toEqual([
      ["internet", [{ text: "Wi-Fi" }]],
      ["cozinha", [{ text: "Cozinha", note: "só no quarto Suíte poente", where: "quarto Suíte poente" }]],
      ["familia", [{ text: "Berço", note: "só no quarto Suíte verde", where: "quarto Suíte verde" }]],
      ["regras", [{ text: "Permitido animais", note: "em 2 dos 3 quartos", where: "quarto Suíte jardim e quarto Suíte verde" }]],
    ]);
  });

  it("Booking e Airbnb: sem dizer de qual canal (a redação difere); quarto só quando só anúncio de quarto lista", () => {
    const p = prop({
      rooms: [{ slug: "chale", name: "Chalé" }] as Property["rooms"],
      links: [link("a", "airbnb"), link("b", "booking"), link("c", "airbnb", "chale")],
      listingAmenities: [
        list("a", "airbnb", { items: ["Wi-Fi", "Lareira interna"] }),
        list("b", "booking", { name: "Internet", items: ["Wi-Fi"] }, { name: "Pets", items: ["Pets permitidos. Sem custos adicionais."] }),
        list("c", "airbnb", { items: ["Berço", "Cabides"] }),
      ],
    });
    const s = amenitySummaryOf(p)!;
    expect(s.source).toBe("os anúncios do Booking e do Airbnb (2 anúncios)");
    expect(s.categories.map((c) => [c.key, c.items])).toEqual([
      ["clima", [{ text: "Lareira interna" }]],
      ["internet", [{ text: "Wi-Fi" }]],
      ["quarto", [{ text: "Cabides", note: "só no quarto Chalé", where: "Airbnb, quarto Chalé" }]],
      ["familia", [{ text: "Berço", note: "só no quarto Chalé", where: "Airbnb, quarto Chalé" }]],
      ["regras", [{ text: "Pets permitidos. Sem custos adicionais" }]],
    ]);
  });

  it("sem lista publicada, nada", () => {
    expect(amenitySummaryOf(prop({}))).toBeUndefined();
    expect(amenitySummaryOf(prop({ links: [link("a", "airbnb")], listingAmenities: [list("a", "airbnb", { items: [] })] }))).toBeUndefined();
  });
});

describe("keyAmenities", () => {
  const summary = (items: { text: string; note?: string }[]) => ({ categories: [{ key: "internet" as const, label: "Internet", items }], total: items.length, source: "" });
  it("não conta vista da piscina nem item de um quarto só", () => {
    const keys = keyAmenities(summary([{ text: "Vista da piscina" }, { text: "Ar-condicionado", note: "só no quarto Suíte" }, { text: "Wi-Fi" }])).map((k) => k.key);
    expect(keys).toEqual(["wifi"]);
  });
  it("conta a piscina e ignora os termos negativos", () => {
    const keys = keyAmenities(summary([{ text: "Piscina ao ar livre" }, { text: "Sem estacionamento" }])).map((k) => k.key);
    expect(keys).toEqual(["piscina"]);
  });
});
