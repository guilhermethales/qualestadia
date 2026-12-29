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

  it("várias casas com anúncio próprio: o item de uma só diz de qual é e não entra em Principais", () => {
    const unit = (id: string, u: string) => ({ ...link(id, "airbnb"), unit: u });
    const p = prop({
      links: [link("b", "booking"), unit("c2", "Casa 2"), unit("c1", "Casa 1")],
      listingAmenities: [list("b", "booking", { items: ["Wi-Fi"] }), list("c2", "airbnb", { items: ["Wi-Fi", "Berço"] }), list("c1", "airbnb", { items: ["Berço", "Piscina"] })],
    });
    const s = amenitySummaryOf(p)!;
    expect(s.source).toBe("os anúncios do Booking e do Airbnb (2 anúncios)");
    const items = new Map(s.categories.flatMap((c) => c.items).map((i) => [i.text, i]));
    expect(items.get("Wi-Fi")).toEqual({ text: "Wi-Fi" });
    expect(items.get("Piscina")).toEqual({ text: "Piscina", note: "só no anúncio Casa 1", where: "Airbnb, Casa 1" });
    expect(items.get("Berço")).toEqual({ text: "Berço", note: "só em 2 anúncios", where: "Airbnb, Casa 1 e Airbnb, Casa 2" });
    expect(keyAmenities(s).map((k) => k.key)).toEqual(["wifi"]);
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

  it("banheiro privativo e compartilhado no mesmo anúncio viram uma linha só, sem afirmar nenhum dos dois", () => {
    // Casa da Praça 43: o Booking lista os dois no grupo "Banheiro".
    const p = prop({
      links: [link("b", "booking")],
      listingAmenities: [list("b", "booking", { name: "Banheiro", items: ["Papel higiênico", "Banheiro privativo", "Chuveiro", "Banheiro compartilhado"] })],
    });
    const banheiro = amenitySummaryOf(p)!.categories.find((c) => c.key === "banheiro")!;
    expect(banheiro.items.map((i) => i.text)).toEqual(["Papel higiênico", "Banheiro privativo ou compartilhado, conforme a unidade", "Chuveiro"]);
    // Cada um num quarto diferente não é contradição: cada item fica com o seu quarto.
    const rooms = prop({
      rooms: [{ slug: "verde", name: "Suíte verde" }, { slug: "sol", name: "Suíte sol" }] as Property["rooms"],
      links: [link("v", "airbnb", "verde"), link("s", "airbnb", "sol")],
      listingAmenities: [list("v", "airbnb", { items: ["Banheiro privativo"] }), list("s", "airbnb", { items: ["Banheiro compartilhado"] })],
    });
    expect(amenitySummaryOf(rooms)!.categories.find((c) => c.key === "banheiro")!.items).toEqual([
      { text: "Banheiro compartilhado", note: "só no quarto Suíte sol", where: "quarto Suíte sol" },
      { text: "Banheiro privativo", note: "só no quarto Suíte verde", where: "quarto Suíte verde" },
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
  it("não repete o que os destaques do topo e os fatos da seção já mostram", () => {
    const s = summary([{ text: "Wi-Fi" }, { text: "Estacionamento gratuito" }, { text: "Café da manhã" }, { text: "Ar-condicionado" }]);
    expect(keyAmenities(s).map((k) => k.key)).toEqual(["wifi", "estacionamento", "cafe", "ar"]);
    // Destaques: "Vaga privativa perto da hospedagem · Estacionamento" e o filtro "Café da manhã incluso";
    // fato confirmado logo acima: "Ar-condicionado em pelo menos parte dos quartos".
    const above = ["Vaga privativa perto da hospedagem", "Estacionamento", "Café da manhã incluso", "Ar-condicionado em pelo menos parte dos quartos"];
    expect(keyAmenities(s, above).map((k) => k.key)).toEqual(["wifi"]);
  });
  it("conta a piscina e ignora os termos negativos", () => {
    const keys = keyAmenities(summary([{ text: "Piscina ao ar livre" }, { text: "Sem estacionamento" }])).map((k) => k.key);
    expect(keys).toEqual(["piscina"]);
  });
});
