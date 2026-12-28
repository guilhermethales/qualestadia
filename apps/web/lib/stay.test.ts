import { describe, expect, it } from "vitest";
import type { BookingLink, Property } from "@qe/domain";
import { buildTargetUrl } from "./outbound";
import { channelStayParams, parseStay, stayFromQuery, stayLabel, stayNights } from "./stay";

// 28/12/2026, 10h em Brasília.
const NOW = new Date("2026-12-28T13:00:00Z");

describe("estadia escolhida na ficha", () => {
  it("aceita datas futuras com saída depois da entrada; adultos padrão 2", () => {
    expect(parseStay({ checkin: "2027-01-08", checkout: "2027-01-10" }, NOW)).toEqual({ checkin: "2027-01-08", checkout: "2027-01-10", adults: 2 });
    expect(parseStay({ checkin: "2026-12-28", checkout: "2026-12-29", adults: "6" }, NOW)?.adults).toBe(6);
  });

  it("hoje é o dia de Brasília, não o UTC", () => {
    // 29/12 às 1h UTC ainda é 28/12 em Brasília.
    const lateNight = new Date("2026-12-29T01:00:00Z");
    expect(parseStay({ checkin: "2026-12-28", checkout: "2026-12-30" }, lateNight)).toBeDefined();
  });

  it("recusa entrada passada, saída antes ou igual, mais de 30 noites, dia inexistente e adultos fora de 1–16", () => {
    expect(parseStay({ checkin: "2026-12-27", checkout: "2026-12-29" }, NOW)).toBeUndefined();
    expect(parseStay({ checkin: "2027-01-10", checkout: "2027-01-10" }, NOW)).toBeUndefined();
    expect(parseStay({ checkin: "2027-01-10", checkout: "2027-01-08" }, NOW)).toBeUndefined();
    expect(parseStay({ checkin: "2027-01-01", checkout: "2027-02-01" }, NOW)).toBeUndefined();
    expect(parseStay({ checkin: "2027-02-27", checkout: "2027-02-30" }, NOW)).toBeUndefined();
    expect(parseStay({ checkin: "2027-01-08", checkout: "2027-01-10", adults: "0" }, NOW)).toBeUndefined();
    expect(parseStay({ checkin: "2027-01-08", checkout: "2027-01-10", adults: "17" }, NOW)).toBeUndefined();
    expect(parseStay({ checkin: "2027-01-08", checkout: "2027-01-10", adults: "2a" }, NOW)).toBeUndefined();
    expect(parseStay({ checkin: "08/01/2027", checkout: "10/01/2027" }, NOW)).toBeUndefined();
  });

  it("lê os parâmetros curtos do /ir/", () => {
    expect(stayFromQuery(new URLSearchParams("ci=2027-01-08&co=2027-01-10&a=4"), NOW)).toEqual({ checkin: "2027-01-08", checkout: "2027-01-10", adults: 4 });
    expect(stayFromQuery(new URLSearchParams("p=property&pos=1"), NOW)).toBeUndefined();
  });

  it("noites e rótulo", () => {
    expect(stayNights({ checkin: "2027-01-30", checkout: "2027-02-01" })).toBe(2);
    expect(stayLabel({ checkin: "2027-01-08", checkout: "2027-01-10", adults: 2 })).toBe("8 a 10 de jan · 2 noites · 2 adultos");
    expect(stayLabel({ checkin: "2027-01-31", checkout: "2027-02-01", adults: 1 })).toBe("31 de jan a 1 de fev · 1 noite · 1 adulto");
  });
});

describe("saída com as datas no formato de cada canal", () => {
  const stay = { checkin: "2027-01-08", checkout: "2027-01-10", adults: 6 };
  const property = { slug: "casa-da-praca-43" } as Property;
  const link = (channel: BookingLink["channel"], url: string, utm = false) => ({ id: "x", channel, url, status: "ok", utm }) as unknown as BookingLink;

  it("Booking: checkin, checkout, group_adults, sem crianças, 1 quarto", () => {
    const u = new URL(buildTargetUrl(link("booking", "https://www.booking.com/hotel/br/casa-da-praca-43.html"), property, "x", stay));
    expect(Object.fromEntries(u.searchParams)).toEqual({ checkin: "2027-01-08", checkout: "2027-01-10", group_adults: "6", group_children: "0", no_rooms: "1" });
  });

  it("Airbnb: check_in, check_out, adults", () => {
    const u = new URL(buildTargetUrl(link("airbnb", "https://www.airbnb.com.br/rooms/123"), property, "x", stay));
    expect(Object.fromEntries(u.searchParams)).toEqual({ check_in: "2027-01-08", check_out: "2027-01-10", adults: "6" });
  });

  it("sem datas, o link fica como está", () => {
    expect(buildTargetUrl(link("booking", "https://www.booking.com/hotel/br/casa-da-praca-43.html"), property, "x")).toBe("https://www.booking.com/hotel/br/casa-da-praca-43.html");
  });

  it("site oficial não recebe datas (formato desconhecido), só UTM", () => {
    expect(channelStayParams("official_site", stay)).toEqual({});
    const u = new URL(buildTargetUrl(link("official_site", "https://pousada.example/", true), property, "guia.test", stay));
    expect(u.searchParams.has("checkin")).toBe(false);
    expect(u.searchParams.get("utm_content")).toBe("casa-da-praca-43");
  });
});
