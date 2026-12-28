import { describe, expect, it } from "vitest";
import { singleRoom } from "./rooms";
import type { ListingInput } from "./types";

const airbnb = (text: string, room?: string): ListingInput => ({ channel: "airbnb", text, amenities: [], ...(room ? { room } : {}) });

describe("singleRoom", () => {
  it("acha um quarto só pelo texto do anúncio ou pelo nome", () => {
    expect(singleRoom({ name: "Chalé Segredo da Serra", listings: [{ channel: "booking", text: "O chalé conta com 1 quarto, sala de estar e cozinha.", amenities: [] }] })).toBe(true);
    expect(singleRoom({ name: "Townhouse", listings: [airbnb("Quarto e sala mobiliado, para até cinco pessoas.")] })).toBe(true);
    expect(singleRoom({ name: "1-Loft encantador próx ao centro", listings: [airbnb("Espaço aconchegante.")] })).toBe(true);
  });

  it("qualquer sinal de mais de um quarto desfaz", () => {
    expect(singleRoom({ name: "Casa", listings: [airbnb("Tem um quarto de casal no térreo. No andar de cima, outro quarto com duas camas.")] })).toBe(false);
    expect(singleRoom({ name: "Villa", listings: [airbnb("A Casa Ornos é um estúdio. A Casa Elia tem três suítes.")] })).toBe(false);
    expect(singleRoom({ name: "Pousada", listings: [{ channel: "booking", text: "Todos os quartos têm TV. Há um estúdio de ioga.", amenities: [] }] })).toBe(false);
    expect(singleRoom({ name: "Casa Araucária", listings: [airbnb("Conta com 01 quarto de casal com TV, um quarto duplo com uma cama de casal.")] })).toBe(false);
    expect(singleRoom({ name: "Casa com vista", listings: [airbnb("2 lofts independentes. 1 a 2 pessoas: Loft 1 completo.")] })).toBe(false);
    expect(singleRoom({ name: "Apto", listings: [airbnb("Cortinas blackout no quarto e sala.")] })).toBe(false);
  });

  it("anúncio de um quarto de uma hospedagem maior não conta", () => {
    expect(singleRoom({ name: "Pousada Em Cantos de Minas", listings: [airbnb("Suíte com 1 quarto e banheiro.", "Suíte Ouro Preto")] })).toBe(false);
  });

  it("sem sinal, não diz nada", () => {
    expect(singleRoom({ name: "Casa Tapera Veia", listings: [airbnb("Casa aconchegante e bem decorada.")] })).toBe(false);
  });
});
