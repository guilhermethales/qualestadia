/** Leitura e normalização dos adaptadores, sem rede (HTML e detalhes de exemplo). */
import { describe, expect, it } from "vitest";
import { airbnbPhotos, airbnbRecord, airbnbSize, airbnbStayPrice, brlToCents, listingHit, parseListingDetail, parkingFrom as airbnbParking, type ListingDetail } from "./adapters/airbnb";
import { BOOKING_TYPES, bookingAmenityGroups, bookingHouseRules, bookingUnitSize, bookingUnits, bookingKind, bookingKindId, bookingCardPrice, bookingDescription, bookingPhotos, bookingRating, bookingRecord, bookingSlugOf, missingHotelData, parkingFrom as bookingParking, type HotelDetail } from "./adapters/booking";
import { readSite, siteGone, siteRecord } from "./adapters/site";
import { quarterOf } from "./adapters/cadastur";
import { overtureKind } from "./adapters/overture";
import { contentHash, htmlToText, isFresh, kindFrom, tidyName } from "./common";
import { kindFromLabel } from "./kind";
import { POLICIES, allowsField } from "./policies";

const asOf = new Date("2026-12-21T10:00:00Z");

describe("normalização", () => {
  it("tipo pelo rótulo da fonte; sem correspondência não informa", () => {
    expect(kindFrom("Pousada")).toBe("pousada");
    expect(kindFrom("bed_and_breakfast".replace(/_/g, " "))).toBe("pousada");
    expect(kindFrom("Chalé")).toBe("chale");
    expect(kindFrom("Casa de temporada")).toBe("casa");
    expect(kindFrom("Albergue")).toBe("hostel");
    expect(kindFrom("Barco")).toBeUndefined();
  });
  it("flat do Airbnb é casa; apart-hotel do Cadastur é hotel", () => {
    expect(kindFrom("Espaço inteiro: flat")).toBe("casa");
    expect(kindFrom("Flat/Apart-Hotel")).toBe("hotel");
    expect(kindFrom("Quarto privativo em pousada")).toBe("pousada");
  });
  it("Overture: a categoria genérica 'hotel' não informa o tipo; as específicas valem", () => {
    expect(overtureKind("hotel")).toBeUndefined();
    expect(overtureKind("accommodation")).toBeUndefined();
    expect(overtureKind("bed_and_breakfast")).toBe("pousada");
    expect(overtureKind("guest_house")).toBe("pousada");
    expect(overtureKind("hostel")).toBe("hostel");
    expect(overtureKind("cabin")).toBe("chale");
    expect(overtureKind("resort")).toBe("hotel");
  });
  it("Booking: tipo pelo código da página; 'Hotel' (204) não informa", () => {
    // Trechos da página do hotel lida em 23/12/2026 (o `accommodationTypeName` antigo não vem mais).
    expect(bookingKindId(',"areaMeasurementUnit":"SQUARE_METER","accommodationTypeId":220,"hasRoomsWithDifferentPrivacyLevels":false,')).toBe(220);
    expect(bookingKindId("<html>sem tipo</html>")).toBeUndefined();
    expect(BOOKING_TYPES[220]).toEqual({ label: "Casa de temporada", kind: "casa" });
    expect(BOOKING_TYPES[201]?.kind).toBe("casa");
    expect(BOOKING_TYPES[218]?.kind).toBe("pousada");
    expect(BOOKING_TYPES[204]).toEqual({ label: "Hotel" });
  });
  it("Booking: detalhe do cache sem código, com o nome do tipo antigo, guarda o tipo", () => {
    expect(bookingKind({ kind: "Casa de temporada" })).toBe("casa");
    expect(bookingKind({ kind: "Pousada" })).toBe("pousada");
    expect(bookingKind({ kind: "Hotel" })).toBeUndefined();
    expect(bookingKind({ kindId: 204, kind: "Hotel" })).toBeUndefined();
    expect(bookingKind({})).toBeUndefined();
    const old: HotelDetail = { fetchedAt: "2026-12-19", name: "Casa da Serra", lat: -21.11, lng: -44.17, kind: "Casa de temporada", photoCount: 12, facilities: ["Jardim"] };
    const r = bookingRecord("casa-da-serra", old, { landings: [], inArea: true }, asOf);
    expect(r.partial).toBe(false);
    expect(r.fields.kind).toBe("casa");
  });
  it("tipo pelo rótulo do bruto, com as regras de hoje, por fonte", () => {
    expect(kindFromLabel("overture", "hotel")).toBeUndefined();
    expect(kindFromLabel("overture", "resort")).toBe("hotel");
    expect(kindFromLabel("overture", "inn")).toBe("pousada");
    expect(kindFromLabel("booking_coleta", "Hotel")).toBeUndefined();
    expect(kindFromLabel("booking_coleta", "Casa de hóspedes")).toBe("pousada");
    expect(kindFromLabel("airbnb_coleta", "Espaço inteiro: flat")).toBe("casa");
    expect(kindFromLabel("airbnb_coleta", "Casa de hóspedes")).toBe("casa");
    expect(kindFromLabel("cadastur", "Hotel")).toBe("hotel");
    expect(kindFromLabel("cadastur", null)).toBeUndefined();
  });
  it("nome em caixa alta vira caixa mista; caixa mista fica", () => {
    expect(tidyName("POUSADA DO LARGO")).toBe("Pousada do Largo");
    expect(tidyName("Pousada do LARGO")).toBe("Pousada do LARGO");
  });
  it("leitura vale por 14 dias", () => {
    expect(isFresh("2026-12-07", asOf)).toBe(true);
    expect(isFresh("2026-12-06", asOf)).toBe(false);
    expect(isFresh(undefined, asOf)).toBe(false);
  });
  it("ler de novo sem mudança dá o mesmo hash", () => {
    const f = { name: "X", listing: { verifiedAt: "2026-12-01" } };
    expect(contentHash(f)).toBe(contentHash({ ...f, listing: { verifiedAt: "2026-12-20" } }));
    expect(contentHash(f)).not.toBe(contentHash({ ...f, name: "Y" }));
  });
  it("a nota não muda o hash: muda a cada avaliação nova", () => {
    const f = { name: "X", rating: { score: 9.4, scale: 10 as const, reviewCount: 171 } };
    expect(contentHash(f)).toBe(contentHash({ ...f, rating: { ...f.rating, reviewCount: 172 } }));
    expect(contentHash(f)).toBe(contentHash({ name: "X" }));
  });
  it("HTML da descrição vira texto: quebras, títulos de seção e entidades", () => {
    expect(htmlToText("Casa no centro.<br />Perto da Matriz &amp; do Largo.<br /><br /><b>O espaço</b><br />Sala&nbsp;e  cozinha.")).toBe(
      "Casa no centro.\nPerto da Matriz & do Largo.\n\nO espaço\nSala e cozinha.",
    );
    expect(htmlToText("<p>Um</p><p>Dois &#233; &#xe9;</p>")).toBe("Um\n\nDois é é");
  });
  it("competência do Cadastur ordena por ano e trimestre", () => {
    expect(quarterOf("Terceiro Trimestre 2026")).toBeGreaterThan(quarterOf("Quarto Trimestre 2025"));
  });
});

describe("Booking", () => {
  const detail: HotelDetail = { fetchedAt: "2026-12-19", name: "Pousada do Largo", lat: -21.11, lng: -44.17, kindId: 218, kind: "Pousada", photoCount: 40, parkingText: "Estacionamento privativo no local", facilities: ["Jardim"] };
  it("estacionamento: vaga pública na porta não é da hospedagem", () => {
    expect(bookingParking("Estacionamento público disponível no local")).toBe("street_or_nearby");
    expect(bookingParking("Estacionamento privativo gratuito no local")).toBe("on_site");
    expect(bookingParking("Não há estacionamento disponível")).toBe("none");
    expect(bookingParking("Estacionamento disponível nas proximidades")).toBe("street_or_nearby");
    // Sem dizer onde, não vira vaga (nem "não"): fica a confirmar.
    expect(bookingParking("Estacionamento gratuito")).toBeUndefined();
    expect(bookingParking(undefined)).toBeUndefined();
  });
  it("estacionamento: o nome da rua no endereço não desfaz a vaga privativa", () => {
    expect(bookingParking("Estacionamento privativo em localização próxima, com entrada na Rua Direita.")).toBe("private_nearby");
  });
  it("estacionamento: vaga privativa em localização próxima é da hospedagem, fora dela (Casa da Praça 43)", () => {
    // Textos reais do bloco "Estacionamento" no cache de Tiradentes (12/2026).
    expect(bookingParking("Estacionamento gratuito e privativo disponível em localização próxima (necessita de reserva).")).toBe("private_nearby");
    expect(bookingParking("Estacionamento gratuito e privativo disponível em localização próxima (não necessita de reserva).")).toBe("private_nearby");
    expect(bookingParking("Estacionamento gratuito e público disponível em localização próxima (sem possibilidade de reserva).")).toBe("street_or_nearby");
    expect(bookingParking("Estacionamento gratuito e privativo disponível no local (não necessita de reserva).")).toBe("on_site");
    expect(bookingParking("Estacionamento gratuito e público disponível no local (não necessita de reserva).")).toBe("street_or_nearby");
  });
  it("detalhe recente vira registro completo, com pino exato", () => {
    const r = bookingRecord("pousada-do-largo", detail, { landings: ["city"], inArea: true }, asOf);
    expect(r.partial).toBe(false);
    expect(r.fields).toMatchObject({ name: "Pousada do Largo", kind: "pousada", parking: "on_site", location: { precision: "exact" }, listing: { verifiedAt: "2026-12-19" } });
    expect(r.url).toBe("https://www.booking.com/hotel/br/pousada-do-largo.html");
  });
  // Blocos reais da página da Casa da Praça 43 (innerText, 28/12/2026).
  const casaHighlights = [
    "Destaques da acomodação", "A acomodação inteira para você", "3 quartos, 4 camas, 4 banheiros, 134 m²", "Cozinha privativa",
    "Mesa de jantar, Geladeira, Micro-ondas, Cozinha", "Estacionamento privativo grátis", "Wi-Fi grátis excepcional", "Avaliado como 10.0 pelos hóspedes",
  ];
  const casaRooms = [{ name: "Casa de 3 Quartos", text: "Casa de 3 Quartos\nQuarto 1:\n2 camas de solteiro\nQuarto 2:\n1 cama de casal\nQuarto 3:\n1 cama de casal", occupancy: "6 adultos" }];
  const casaRules = (
    "Regras da casa\nCasa da Praça 43 aceita pedidos especiais - adicione no próximo passo!\nVeja a disponibilidade\nEntrada\nDas 14:00 às 18:00\n" +
    "Informe o horário de sua chegada à acomodação com antecedência.\nSaída\nDas 08:00 às 10:00\nCancelamento/ pré-pagamento\n" +
    "As políticas de cancelamento e pré-pagamento variam de acordo com o tipo de acomodação.\nCrianças e camas\nPolíticas para crianças\n" +
    "Crianças de qualquer idade são bem-vindas.\nPara ver os preços e as informações de ocupação certos, informe quantas crianças fazem parte do seu grupo e a idade delas.\n" +
    "Políticas para berços e camas extras\nBerços e camas extras não estão disponíveis nesta acomodação.\nSem restrições de idade\n" +
    "Não há exigência de idade para o check-in\nFestas\nFestas/eventos não são permitidos\nPets\nPets não permitidos."
  ).split("\n");
  it("tamanho da unidade inteira pelos destaques; sem a linha da unidade inteira, não é unidade inteira", () => {
    expect(bookingUnitSize(casaHighlights)).toEqual({ wholeUnit: true, bedrooms: 3, beds: 4, bathrooms: 4, areaM2: 134 });
    // Chalé Monte Lumier: "Cama" sem número não informa quantas.
    expect(bookingUnitSize(["A acomodação inteira para você", "1 quarto, Cama, 1 banheiro, 55 m²"])).toEqual({ wholeUnit: true, bedrooms: 1, bathrooms: 1, areaM2: 55 });
    // Pousada Casa de Fadas: destaques sem a unidade inteira nem o tamanho.
    expect(bookingUnitSize(["Destaques da acomodação", "Café da manhã excepcional", "Cozinha compacta, Mesa de jantar, Geladeira, Micro-ondas"])).toEqual({ wholeUnit: false });
    expect(bookingUnitSize(undefined)).toBeUndefined();
  });
  it("tabela de quartos: camas por quarto da unidade, opções de cama da categoria e ocupação", () => {
    expect(bookingUnits(casaRooms)).toEqual([
      { name: "Casa de 3 Quartos", capacity: 6, beds: ["Quarto 1: 2 camas de solteiro", "Quarto 2: 1 cama de casal", "Quarto 3: 1 cama de casal"] },
    ]);
    // Hotel Serra Vista: "ou" e "e" da página.
    expect(
      bookingUnits([
        { name: "Quarto Duplo Standard", text: "Quarto Duplo Standard\n1 cama de casal\nou\n2 camas de solteiro", occupancy: "2 adultos" },
        { name: "Quarto Triplo Standard", text: "Quarto Triplo Standard\n1 cama de solteiro\ne\n1 cama de casal", occupancy: "3 adultos" },
        { name: "Chalé", text: "Chalé\n1 cama de casal extragrande" },
      ]),
    ).toEqual([
      { name: "Quarto Duplo Standard", capacity: 2, beds: ["1 cama de casal ou 2 camas de solteiro"] },
      { name: "Quarto Triplo Standard", capacity: 3, beds: ["1 cama de solteiro e 1 cama de casal"] },
      { name: "Chalé", beds: ["1 cama de casal extragrande"] },
    ]);
  });
  it("regras da casa em campos: horários, crianças, berço, idade, festas e pets", () => {
    expect(bookingHouseRules(casaRules)).toEqual({
      checkIn: { from: "14:00", until: "18:00" },
      checkOut: { from: "08:00", until: "10:00" },
      children: { welcome: "all" },
      cribs: "unavailable",
      extraBeds: "unavailable",
      checkInMinAge: 0,
      parties: "not_allowed",
      pets: { policy: "not_allowed" },
    });
    // Hotel Serra Vista e Chalé Monte Lumier (28/12/2026).
    const serra = bookingHouseRules([
      "Entrada", "A partir de 14:00", "Saída", "Até 12:00", "Crianças de qualquer idade são bem-vindas.",
      "Crianças a partir de 6 anos serão cobradas como adultos nesta acomodação.", "Políticas para berços e camas extras", "6 anos de idade ou mais",
      "Cama extra mediante pedido", "R$ 80 por pessoa, por diária", "Não há berços disponíveis nesta acomodação.", "Pets", "Pets permitidos. Custos adicionais podem ser aplicados.",
    ]);
    expect(serra).toEqual({
      checkIn: { from: "14:00" },
      checkOut: { until: "12:00" },
      children: { welcome: "all", chargedAsAdultsFrom: 6 },
      cribs: "unavailable",
      extraBeds: "on_request",
      pets: { policy: "allowed", fee: "may_apply" },
    });
    const chale = bookingHouseRules([
      "Entrada", "Das 14:00 às 23:30", "Saída", "Até 11:00", "Crianças maiores de 1 ano são bem-vindas.", "Fumantes", "Não é permitido fumar.",
      "Pets", "Grátis!Pets permitidos. Sem custos adicionais.", "Pets permitidos mediante pedido. Custos adicionais podem ser aplicados.",
    ]);
    expect(chale).toMatchObject({ children: { welcome: "older_than", olderThan: 1 }, smoking: "not_allowed", pets: { policy: "allowed", fee: "free" } });
    expect(bookingHouseRules(["Pets", "Pets permitidos mediante pedido. Custos adicionais podem ser aplicados."])).toEqual({ pets: { policy: "on_request", fee: "may_apply" } });
    // Bloco sem nada reconhecível (layout novo) não afirma nada.
    expect(bookingHouseRules(["Regras da casa", "Cancelamento/ pré-pagamento"])).toBeUndefined();
    expect(bookingHouseRules(undefined)).toBeUndefined();
  });
  it("registro da unidade inteira: tamanho, capacidade, camas e regras; pousada fica sem tamanho", () => {
    const casa = bookingRecord("casa-da-praca-43", { ...detail, name: "Casa da Praça 43", highlights: casaHighlights, roomRows: casaRooms, houseRules: casaRules }, { landings: [], inArea: true }, asOf);
    expect(casa.fields.listing).toMatchObject({ wholeUnit: true, bedrooms: 3, bathrooms: 4, areaM2: 134, capacity: 6, units: [{ name: "Casa de 3 Quartos", capacity: 6 }] });
    expect(casa.fields.houseRules?.pets).toEqual({ policy: "not_allowed" });
    const pousada = bookingRecord("pousada-do-largo", { ...detail, highlights: ["Café da manhã"], roomRows: [casaRooms[0]!, { ...casaRooms[0]!, name: "Suíte" }] }, { landings: [], inArea: true }, asOf);
    expect(pousada.fields.listing).not.toHaveProperty("wholeUnit");
    expect(pousada.fields.listing).not.toHaveProperty("capacity");
    expect(pousada.fields.listing?.units).toHaveLength(2);
    // Leitura anterior a esta extração: nada de novo, e o registro continua igual.
    expect(bookingRecord("pousada-do-largo", detail, { landings: [], inArea: true }, asOf).fields.listing).toEqual({ verifiedAt: "2026-12-19" });
  });
  // Lista real do cache de Tiradentes (innerText do bloco de comodidades, uma linha por item).
  const facilities = [
    "Banheiro", "Papel higiênico", "Toalhas", "Banheiro privativo", "Chuveiro", "Área ao ar livre", "Churrasqueira", "Jardim",
    "Cozinha", "Cooktop", "Geladeira", "Pets", "Pets permitidos. Sem custos adicionais.", "Atividades", "Trilhas a pé", "Fora da acomodação",
    "Alimentos e bebidas", "Frutas", "Custo adicional", "Vinho / champanhe", "Estacionamento", "Sem estacionamento disponível.", "Geral",
    "Ar-condicionado", "Acessibilidade para cadeirantes", "Todas as unidades são acessíveis para cadeiras de rodas", "Acessibilidade geral",
    "Unidade inteira localizada no térreo", "Piscina ao ar livre", "Grátis!", "Horários de funcionamento", "Aberta o ano todo",
    "Toalhas de praia / piscina", "Idiomas falados", "Português",
  ];
  it("comodidades: títulos viram grupos, qualificadores somem, piscina abre o próprio grupo", () => {
    const groups = bookingAmenityGroups(facilities);
    expect(groups.map((g) => g.name)).toEqual([
      "Banheiro", "Área ao ar livre", "Cozinha", "Pets", "Atividades", "Alimentos e bebidas", "Estacionamento", "Geral", "Acessibilidade", "Piscina", "Idiomas falados",
    ]);
    expect(groups.find((g) => g.name === "Cozinha")?.items).toEqual(["Cooktop", "Geladeira"]);
    expect(groups.find((g) => g.name === "Acessibilidade")?.items).toEqual(["Todas as unidades são acessíveis para cadeiras de rodas", "Unidade inteira localizada no térreo"]);
    expect(groups.find((g) => g.name === "Piscina")?.items).toEqual(["Piscina ao ar livre", "Aberta o ano todo", "Toalhas de praia / piscina"]);
    const items = groups.flatMap((g) => g.items);
    for (const noise of ["Cozinha", "Estacionamento", "Grátis!", "Custo adicional", "Fora da acomodação", "Horários de funcionamento"]) expect(items).not.toContain(noise);
    // Antes do primeiro título: grupo sem nome.
    expect(bookingAmenityGroups(["Wi-Fi", "Geral", "Ar-condicionado"])).toEqual([{ items: ["Wi-Fi"] }, { name: "Geral", items: ["Ar-condicionado"] }]);
  });
  it("registro: comodidades sem os títulos, com os grupos para a ficha", () => {
    const r = bookingRecord("pousada-do-largo", { ...detail, facilities }, { landings: [], inArea: true }, asOf);
    expect(r.fields.amenities).toContain("Pets permitidos. Sem custos adicionais.");
    expect(r.fields.amenities).not.toContain("Cozinha");
    expect(r.fields.amenityGroups?.[0]).toEqual({ name: "Banheiro", items: ["Papel higiênico", "Toalhas", "Banheiro privativo", "Chuveiro"] });
    expect(r.fields.amenitiesNotOffered).toBeUndefined();
  });
  const ld = (agg: object | null) =>
    `<script type="application/ld+json" nonce="">\n${JSON.stringify({ "@type": "Hotel", name: "Pousada do Largo", ...(agg ? { aggregateRating: { "@type": "AggregateRating", ...agg } } : {}) })}\n</script>`;
  const scores =
    `<script>{"reviewsFrontend({\\"input\\":{}})":{"reviewsCount":171,"ratingScores":[` +
    `{"name":"hotel_staff","translation":"Funcionários","value":9.815668106079102,"count":169},` +
    `{"name":"hotel_clean","translation":"Limpeza \\"geral\\"","value":9.525748252868652,"count":169},` +
    `{"name":"hotel_x","translation":null,"value":9}]}}</script>`;
  it("nota: geral pelo JSON-LD, por tema pelas avaliações embutidas", () => {
    expect(bookingRating(ld({ reviewCount: 171, bestRating: 10, ratingValue: 9.4 }) + scores)).toEqual({
      score: 9.4,
      scale: 10,
      reviewCount: 171,
      subscores: [
        { key: "hotel_staff", label: "Funcionários", score: 9.8 },
        { key: "hotel_clean", label: 'Limpeza "geral"', score: 9.5 },
      ],
    });
    // Sem notas por tema, só a geral.
    expect(bookingRating(ld({ reviewCount: 3, bestRating: 10, ratingValue: 8 }))).toEqual({ score: 8, scale: 10, reviewCount: 3 });
  });
  it("nota: hotel sem avaliações ou escala que não é de 0 a 10 não tem nota", () => {
    expect(bookingRating(ld(null) + scores)).toBeUndefined();
    expect(bookingRating(ld({ reviewCount: 0, bestRating: 10, ratingValue: 0 }))).toBeUndefined();
    expect(bookingRating(ld({ reviewCount: 10, bestRating: 5, ratingValue: 4.5 }))).toBeUndefined();
    expect(bookingRating("<html>bloqueado</html>")).toBeUndefined();
  });
  it("descrição: só o texto da acomodação, sem a frase de nota ao lado", () => {
    const html =
      `<p data-testid="property-description" class="x">Em Tiradentes, a Pousada do Largo fica a 200 m da Matriz.\n\nOs quartos têm TV &amp; cofre.</p>` +
      `<p data-testid="property-description-location-score-trans">Casais deram nota <b>8,9</b>.</p>`;
    expect(bookingDescription(html)).toBe("Em Tiradentes, a Pousada do Largo fica a 200 m da Matriz.\n\nOs quartos têm TV & cofre.");
    expect(bookingDescription("<p data-testid=\"property-description\"> </p>")).toBeUndefined();
  });
  it("registro leva a nota nos campos e a descrição só no bruto", () => {
    const rating = { score: 9.4, scale: 10 as const, reviewCount: 171 };
    const r = bookingRecord("pousada-do-largo", { ...detail, rating, description: "Texto." }, { landings: [], inArea: true }, asOf);
    expect(r.fields.rating).toEqual(rating);
    expect(r.fields).not.toHaveProperty("description");
    expect(r.raw).toMatchObject({ description: "Texto." });
  });
  it("detalhe vencido ou ausente vira registro parcial", () => {
    expect(bookingRecord("x", { ...detail, fetchedAt: "2026-11-01" }, { landings: [], inArea: true }, asOf).partial).toBe(true);
    const none = bookingRecord("x", undefined, { landings: [], inArea: null }, asOf);
    expect(none.partial).toBe(true);
    expect(none.fields).toEqual({});
  });
  it("fotos: lista da galeria (hotelPhotos), com texto alternativo e sem a assinatura na origem", () => {
    const photo = (id: string, alt?: string) =>
      `{\nid: '${id}',\nthumb_url: 'https://cf.bstatic.com/xdata/images/hotel/max200/${id}.jpg?k=s${id}&o=',\n` +
      (alt !== undefined ? `alt: ${JSON.stringify(alt)}\n` : "") +
      `,highres_url: 'https://cf.bstatic.com/xdata/images/hotel/max1280x900/${id}.jpg?k=s${id}&o='\n,associated_rooms: [\n'99'\n]\n,grid: {\nphoto_width: 960,\n}\n}`;
    const html = `<script>var x = {\nhotelPhotos: [\n${[photo("1", "Uma \u00e1rea de estar em Pousada X"), photo("2"), photo("1", "repetida")].join("\n,\n")}\n],\nb_other: '/x'\n}</script>`;
    expect(bookingPhotos(html)).toEqual([
      { url: "https://cf.bstatic.com/xdata/images/hotel/max1280x900/1.jpg", downloadUrl: "https://cf.bstatic.com/xdata/images/hotel/max1280x900/1.jpg?k=s1&o=", caption: "Uma área de estar em Pousada X" },
      { url: "https://cf.bstatic.com/xdata/images/hotel/max1280x900/2.jpg", downloadUrl: "https://cf.bstatic.com/xdata/images/hotel/max1280x900/2.jpg?k=s2&o=", caption: undefined },
    ]);
    expect(() => bookingPhotos("<html>bloqueado</html>")).toThrow(/hotelPhotos missing/);
  });
  it("identidade da página: só a URL do próprio hotel vale (redirecionamento para outro hotel não)", () => {
    expect(bookingSlugOf("https://www.booking.com/hotel/br/pousada-do-largo.pt-br.html?aid=1")).toBe("pousada-do-largo");
    expect(bookingSlugOf("https://www.booking.com/hotel/br/pousada-do-largo.html")).toBe("pousada-do-largo");
    expect(bookingSlugOf("https://www.booking.com/hotel/br/outro-hotel.pt-br.html")).toBe("outro-hotel");
    expect(bookingSlugOf("https://www.booking.com/city/br/tiradentes.pt-br.html")).toBeUndefined();
  });
  it("página sem os dados do hotel (desafio anti-robô, layout novo) não conta como leitura", () => {
    expect(missingHotelData({ ...detail, hotelId: "123" })).toEqual([]);
    // "Just a moment": 200 na URL certa, título no lugar do nome, nada do hotel.
    expect(missingHotelData({ facilities: [] })).toEqual(["hotel id", "coordinates", "facilities"]);
    expect(missingHotelData({ ...detail, hotelId: "123", facilities: [] })).toEqual(["facilities"]);
  });
  it("preço do cartão da busca com datas: total com desconto, ocupação e taxas", () => {
    const card = (...lines: string[]) => ["Pousada Exemplo", "Abre numa nova janela", "Quarto Duplo", ...lines, "Ver disponibilidade"].join("\n");
    expect(bookingCardPrice(card("2 diárias, 2 adultos", "R$ 600", "Preço: R$ 600", "Impostos e taxas incluídos"))).toEqual({
      nights: 2,
      adults: 2,
      children: 0,
      total: 60_000,
      taxesIncluded: "yes",
      lines: ["2 diárias, 2 adultos", "Preço: R$ 600", "Impostos e taxas incluídos"],
    });
    // Com desconto, vale o preço atual.
    expect(bookingCardPrice(card("2 diárias, 2 adultos", "R$ 1.200R$ 960", "Preço original: R$ 1.200. Preço atual: R$ 960.", "Impostos e taxas incluídos"))?.total).toBe(96_000);
    // Taxas à parte: o total fica sem elas.
    expect(bookingCardPrice(card("2 diárias, 2 adultos", "R$ 937", "Preço: R$ 937", "+R$ 94 em impostos e taxas"))).toMatchObject({ total: 93_700, taxesIncluded: "no" });
    expect(bookingCardPrice(card("2 diárias, 2 adultos, 1 criança", "Preço: R$ 1.540"))).toMatchObject({ children: 1, total: 154_000, taxesIncluded: "unknown" });
    // Sem datas (busca bloqueada) ou sem preço: não é amostra.
    expect(bookingCardPrice(card("Ver disponibilidade"))).toBeUndefined();
    expect(bookingCardPrice(card("2 diárias, 2 adultos", "Esgotado"))).toBeUndefined();
  });
});

describe("Airbnb", () => {
  const b64 = (s: string) => Buffer.from(s).toString("base64");
  const page = (id: string, node: object | null) =>
    `<html><script id="data-deferred-state-0" type="application/json">${JSON.stringify({ niobeClientData: [[0, { data: { node } }]] })}</script></html>`;
  const node = (id: string) => ({
    id: b64(`StayListing:${id}`),
    spaceType: "PRIVATE_ROOM",
    propertyType: "ROOM",
    personCapacity: 2,
    pdpPresentation: {
      amenities: {
        seeAllAmenitiesGroups: [
          { title: "Estacionamento e instalações", amenities: [{ title: "Estacionamento gratuito na propriedade", available: true }] },
          { title: "Não incluído", amenities: [{ title: "Piscina", available: false }, { title: "Ar-condicionado", available: false }] },
        ],
      },
      mediaTour: { stops: [{ items: [1, 2, 3] }, { items: [4] }] },
      hostInfo: { passportData: { name: "Ana", userId: "h9" } },
      sharingConfig: { propertyType: "Quarto em pousada" },
      location: { isExactLocation: false },
    },
  });
  it("quartos, camas e banheiros do resumo da página; o registro só os leva no espaço inteiro", () => {
    // Resumo real do anúncio 981561 (28/12/2026) e de um quarto privativo (5369473).
    const whole = { ...node("981561"), id: b64("StayListing:981561"), spaceType: "ENTIRE_HOME", personCapacity: 6 };
    whole.pdpPresentation = { ...whole.pdpPresentation, overview: { items: ["6 hóspedes", "2 quartos", "4 camas", "2 banheiros"] } } as typeof whole.pdpPresentation;
    expect(airbnbSize(whole as never)).toEqual({ bedrooms: 2, beds: 4, bathrooms: 2 });
    expect(airbnbSize({ pdpPresentation: { overview: { items: ["1 cama de casal", "Banheiro privativo no quarto"] } } } as never)).toEqual({});
    expect(airbnbSize({ pdpPresentation: { overview: { items: ["Estúdio", "1,5 banheiro"] } } } as never)).toEqual({ bathrooms: 1.5 });
    const hit = { id: "981561", name: "Casa X", title: "", lat: -21.1, lng: -44.1 };
    const d = { ...parseListingDetail("981561", page("981561", whole)), fetchedAt: "2026-12-20" };
    expect(airbnbRecord(hit, d, true, asOf).fields.listing).toMatchObject({ wholeUnit: true, capacity: 6, bedrooms: 2, bathrooms: 2 });
    const room = { ...parseListingDetail("123", page("123", node("123"))), fetchedAt: "2026-12-20", bedrooms: 1, bathrooms: 1 };
    const roomRecord = airbnbRecord({ ...hit, id: "123" }, room, true, asOf).fields.listing;
    expect(roomRecord).toMatchObject({ roomListing: true, capacity: 2 });
    expect(roomRecord).not.toHaveProperty("bedrooms");
    expect(roomRecord).not.toHaveProperty("wholeUnit");
  });
  it("lê comodidades, anfitrião, fotos e tipo do JSON embutido", () => {
    const d = parseListingDetail("123", page("123", node("123")));
    expect(d).toMatchObject({ available: ["Estacionamento gratuito na propriedade"], notOffered: ["Piscina", "Ar-condicionado"], photoCount: 4, host: { id: "h9" }, capacity: 2 });
    // Grupo só com o que não é oferecido não entra.
    expect(d.availableGroups).toEqual([{ name: "Estacionamento e instalações", items: ["Estacionamento gratuito na propriedade"] }]);
  });
  it("registro: grupos e o que não é oferecido nos campos; leitura antiga sem grupos vira um grupo só", () => {
    const hit = { id: "123", name: "Casa X", title: "Casa em Tiradentes", lat: -21.1, lng: -44.1 };
    const d: ListingDetail = { ...parseListingDetail("123", page("123", node("123"))), fetchedAt: "2026-12-20" };
    const r = airbnbRecord(hit, d, true, asOf);
    expect(r.fields).toMatchObject({
      amenities: ["Estacionamento gratuito na propriedade"],
      amenityGroups: [{ name: "Estacionamento e instalações", items: ["Estacionamento gratuito na propriedade"] }],
      amenitiesNotOffered: ["Piscina", "Ar-condicionado"],
    });
    const { availableGroups: _, ...old } = d;
    expect(airbnbRecord(hit, old, true, asOf).fields.amenityGroups).toEqual([{ items: ["Estacionamento gratuito na propriedade"] }]);
    // O que não é oferecido muda o hash: gera fatos.
    expect(airbnbRecord(hit, { ...d, notOffered: ["Piscina"] }, true, asOf).contentHash).not.toBe(r.contentHash);
  });
  it("nota (0 a 5) com as notas por tema e texto da descrição", () => {
    const n = {
      ...node("123"),
      listingRatingStats: {
        overallRatingStats: { ratingCount: "261", ratingAverage: 4.82 },
        categoryRatingStats: [{ categoryTypeA: "CLEANLINESS", value: { ratingAverage: 4.82 } }],
      },
      pdpPresentation: {
        ...node("123").pdpPresentation,
        quality: {
          listingRatingStats: { overallRatingStats: { ratingAverage: 4.82, ratingCount: "261" } },
          categoryRatings: [
            { categoryType: "CLEANLINESS", label: "Limpeza", localizedRating: "4,8" },
            { categoryType: "ACCURACY", label: "Exatidão do anúncio", localizedRating: "4,9" },
          ],
        },
        descriptions: { longDescriptionHtml: { localizedStringWithTranslationPreference: "Casa no centro.<br /><br /><b>O espaço</b><br />Sala e cozinha." } },
      },
    };
    const d = parseListingDetail("123", page("123", n));
    expect(d.rating).toEqual({
      score: 4.82,
      scale: 5,
      reviewCount: 261,
      subscores: [
        { key: "CLEANLINESS", label: "Limpeza", score: 4.8 },
        { key: "ACCURACY", label: "Exatidão do anúncio", score: 4.9 },
      ],
    });
    expect(d.description).toBe("Casa no centro.\n\nO espaço\nSala e cozinha.");
    const r = airbnbRecord({ id: "123", name: "Casa", title: "", lat: -21.1, lng: -44.1 }, { ...d, fetchedAt: "2026-12-20" }, true, asOf);
    expect(r.fields.rating?.score).toBe(4.82);
    expect(r.raw).toMatchObject({ description: d.description });
  });
  it("anúncio novo ou com menos de 3 avaliações: média 0, sem nota", () => {
    const n = {
      ...node("123"),
      pdpPresentation: { ...node("123").pdpPresentation, quality: { listingRatingStats: { overallRatingStats: { ratingAverage: 0, ratingCount: "0" } }, categoryRatings: null } },
    };
    expect(parseListingDetail("123", page("123", n)).rating).toBeUndefined();
    expect(parseListingDetail("123", page("123", node("123"))).rating).toBeUndefined();
  });
  it("preço da busca com datas: valor em reais vira centavos", () => {
    expect(brlToCents("R$\u00a01.034,00")).toBe(103_400);
    expect(brlToCents("R$ 883")).toBe(88_300);
    expect(brlToCents("R$ 706,3")).toBe(70_630);
    expect(brlToCents("-R$\u00a0176,58")).toBeUndefined();
    expect(brlToCents(null)).toBeUndefined();
  });
  it("preço da busca com datas: total da estadia, com desconto, como a busca mostra", () => {
    const lines = (...items: [string, string][]) => ({ priceDetails: [{ items: items.map(([description, priceString]) => ({ description, priceString })) }] });
    // Preço cheio, uma linha.
    expect(
      airbnbStayPrice({ displayPriceStyle: "REGULATED_TOTAL", primaryLine: { price: "R$ 1.034" }, explanationData: lines(["2 noites x R$\u00a0517,00", "R$\u00a01.034,00"]) }),
    ).toMatchObject({ total: 103_400, taxesIncluded: "unknown" });
    // Desconto na diária: a linha principal tem o preço riscado e o com desconto.
    expect(
      airbnbStayPrice({ primaryLine: { originalPrice: "R$ 1.016", discountedPrice: "R$ 846" }, explanationData: lines(["2 noites x R$\u00a0423,00", "R$\u00a0846,00"]) })?.total,
    ).toBe(84_600);
    // Oferta especial em linha à parte: vale a linha "Total".
    expect(
      airbnbStayPrice({
        primaryLine: { originalPrice: "R$ 883", discountedPrice: "R$ 707" },
        explanationData: lines(["2 noites x R$\u00a0441,45", "R$\u00a0882,90"], ["Oferta especial", "-R$\u00a0176,58"], ["Total", "R$\u00a0706,32"]),
      })?.total,
    ).toBe(70_632);
    // Sem detalhe: a linha principal.
    expect(airbnbStayPrice({ primaryLine: { price: "R$ 2.520" } })?.total).toBe(252_000);
    expect(airbnbStayPrice({ primaryLine: {} })).toBeUndefined();
    expect(airbnbStayPrice(undefined)).toBeUndefined();
  });
  it("página de outro anúncio ou sem dados nunca conta como leitura", () => {
    expect(() => parseListingDetail("123", page("456", node("456")))).toThrow(/belongs to listing 456/);
    expect(() => parseListingDetail("123", page("123", null))).toThrow(/without listing data/);
  });
  it("estacionamento: 'não oferecido' explícito vira none, não no", () => {
    expect(airbnbParking(["Estacionamento incluído na rua"], [])).toBe("street_or_nearby");
    expect(airbnbParking([], ["Estacionamento gratuito na propriedade"])).toBe("none");
  });
  it("estacionamento: entrada da propriedade é da hospedagem; fora da propriedade, não", () => {
    expect(airbnbParking(["Estacionamento gratuito na entrada da propriedade"], [])).toBe("on_site");
    expect(airbnbParking(["Garagem residencial gratuita na propriedade"], [])).toBe("on_site");
    expect(airbnbParking(["Estacionamento pago fora da propriedade"], [])).toBe("street_or_nearby");
    expect(airbnbParking(["Estacionamento gratuito em garagem fora da propriedade"], [])).toBe("street_or_nearby");
    expect(airbnbParking(["Estacionamento gratuito fora da propriedade", "Estacionamento gratuito no local"], [])).toBe("on_site");
  });
  it("anúncio por quarto: coordenada aproximada e anfitrião", () => {
    const d: ListingDetail = { ...parseListingDetail("123", page("123", node("123"))), fetchedAt: "2026-12-20" };
    const r = airbnbRecord({ id: "123", name: "Pousada X, Quarto 2", title: "Quarto em Tiradentes", lat: -21.1, lng: -44.1 }, d, true, asOf);
    expect(r.partial).toBe(false);
    expect(r.fields.location).toMatchObject({ precision: "approx" });
    expect(r.fields.listing).toMatchObject({ roomListing: true, hostId: "h9", verifiedAt: "2026-12-20" });
  });
  it("fotos: ordem do tour, cômodo e legenda; baixa a versão de 1440 px", () => {
    const img = (uri: string, extra: object = {}) => ({ image: { uri, altText: null, caption: null, ...extra } });
    const n = {
      ...node("123"),
      pdpPresentation: {
        ...node("123").pdpPresentation,
        mediaTour: {
          stops: [
            { name: "Sala de estar", items: [img("https://a0.muscache.com/im/pictures/1.jpg"), img("https://a0.muscache.com/im/pictures/2.jpg", { caption: "Vista da varanda" })] },
            { name: "", items: [img("https://a0.muscache.com/im/pictures/1.jpg"), img("https://a0.muscache.com/im/pictures/3.jpg?x=1"), { video: {} }] },
          ],
        },
      },
    };
    expect(airbnbPhotos("123", page("123", n))).toEqual([
      { url: "https://a0.muscache.com/im/pictures/1.jpg", downloadUrl: "https://a0.muscache.com/im/pictures/1.jpg?im_w=1440", caption: undefined, area: "Sala de estar" },
      { url: "https://a0.muscache.com/im/pictures/2.jpg", downloadUrl: "https://a0.muscache.com/im/pictures/2.jpg?im_w=1440", caption: "Vista da varanda", area: "Sala de estar" },
      { url: "https://a0.muscache.com/im/pictures/3.jpg", downloadUrl: "https://a0.muscache.com/im/pictures/3.jpg?im_w=1440", caption: undefined, area: undefined },
    ]);
    expect(() => airbnbPhotos("123", page("456", node("456")))).toThrow(/belongs to listing 456/);
  });
  it("releitura: nome e coordenada da página são os mesmos campos da busca (mesmo registro da descoberta)", () => {
    const n = {
      ...node("123"),
      description: { name: { localizedStringWithTranslationPreference: "Pousada X, Quarto 2" } },
      location: { coordinate: { latitude: -21.1304, longitude: -44.1647 } },
    };
    const hit = listingHit("123", page("123", n));
    expect(hit).toEqual({ id: "123", name: "Pousada X, Quarto 2", title: "", lat: -21.1304, lng: -44.1647 });
    const d: ListingDetail = { ...parseListingDetail("123", page("123", n)), fetchedAt: "2026-12-20" };
    const fromSearch = airbnbRecord({ id: "123", name: "Pousada X, Quarto 2", title: "", lat: -21.1304, lng: -44.1647 }, d, true, asOf);
    expect(airbnbRecord(hit, d, true, asOf).contentHash).toBe(fromSearch.contentHash);
    expect(() => listingHit("123", page("456", { ...n, id: b64("StayListing:456") }))).toThrow(/belongs to listing 456/);
    expect(() => listingHit("123", page("123", node("123")))).toThrow(/name missing/);
  });
});

describe("site oficial", () => {
  it("site que não existe mais é resultado, não falha da coleta", () => {
    expect(siteGone({ errorCode: "ENOTFOUND" })).toBe(true);
    expect(siteGone({ status: 404 })).toBe(true);
    expect(siteGone({ status: 410 })).toBe(true);
    expect(siteGone({ error: "Request cannot be constructed from a URL that includes credentials: https://a:b@x" })).toBe(true);
    expect(siteGone({ status: 503 })).toBe(false);
    expect(siteGone({ status: 403 })).toBe(false);
    expect(siteGone({ errorCode: "UND_ERR_CONNECT_TIMEOUT" })).toBe(false);
    expect(siteGone({ errorCode: "ECONNREFUSED" })).toBe(false);
  });

  it("lê JSON-LD e links para anúncios; o registro não carrega nome emprestado", () => {
    const html = `<script type="application/ld+json">{"@type":"Hotel"}</script><a href="https://www.booking.com/hotel/br/pousada-x.pt-br.html">B</a><a href="https://www.airbnb.com.br/rooms/987">A</a>`;
    const p = readSite(html);
    expect(p).toMatchObject({ hasLodgingJsonLd: true, bookingLinks: ["pousada-x"], airbnbLinks: ["987"] });
    const r = siteRecord("x.com.br", ["Pousada X"], { url: "https://x.com.br", ok: true, ...p }, asOf.toISOString());
    expect(r.fields).toEqual({ website: "x.com.br", linksTo: ["booking_coleta:pousada-x", "airbnb_coleta:987"] });
  });
});

describe("política (ADR-0018)", () => {
  it("site oficial só sugere; coleta publica fatos", () => {
    expect(allowsField(POLICIES.site_oficial, "attr:piscina")).toBe(false);
    expect(allowsField(POLICIES.booking_coleta, "attr:piscina")).toBe(true);
    expect(POLICIES.booking_coleta.decisionAdr).toBe("ADR-0017");
  });

  it("coleta do Booking e do Airbnb publica nota e cotação; Cadastur e site oficial não", () => {
    for (const key of ["booking_coleta", "airbnb_coleta"] as const) {
      expect(allowsField(POLICIES[key], "rating")).toBe(true);
      expect(allowsField(POLICIES[key], "price:quote")).toBe(true);
    }
    expect(allowsField(POLICIES.cadastur, "price:quote")).toBe(false);
    expect(allowsField(POLICIES.site_oficial, "rating")).toBe(false);
  });
});
