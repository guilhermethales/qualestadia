import type { Place } from "@qe/domain";
import { tiradentes } from "@qe/sites";
import { describe, expect, it } from "vitest";
import { itinerarySpots, tripEntity, type ItineraryDay } from "./itinerary";

const day = (titulo: string, passeios: string[]): ItineraryDay => ({ titulo, periodos: [{ quando: "manha", texto: "Comece pela praça e suba até a igreja.", passeios }] });
const place = (slug: string) => ({ slug, name: slug, kind: "praca", lat: 1, lng: 2, isAnchor: false }) as unknown as Place;
const tours = [{ slug: "centro", nome: "Centro", lugar: "praca" }, { slug: "igreja", nome: "Igreja", lugar: "igreja" }, { slug: "trilha", nome: "Trilha" }];

describe("roteiro", () => {
  it("mapa: um ponto por lugar, no dia em que aparece primeiro; passeio sem ponto fica fora", () => {
    const spots = itinerarySpots([day("Dia 1: centro", ["centro", "trilha"]), day("Dia 2: igrejas", ["igreja", "centro"])], tours, [place("praca"), place("igreja")]);
    expect(spots.map((s) => [s.name, s.href])).toEqual([["Dia 1: Centro", "/o-que-fazer/centro"], ["Dia 2: Igreja", "/o-que-fazer/igreja"]]);
  });

  it("TouristTrip lista cada passeio uma vez, na ordem dos dias", () => {
    const trip = tripEntity(tiradentes, "/o-que-fazer/roteiros/2-dias", { title: "Roteiro", description: "Dois dias", para_quem: "Quem vai no fim de semana", roteiro: [day("Dia 1: centro", ["igreja"]), day("Dia 2: resto", ["igreja", "trilha"])] }, tours);
    expect(trip.itinerary.itemListElement.map((x) => x.item.name)).toEqual(["Igreja", "Trilha"]);
  });
});
