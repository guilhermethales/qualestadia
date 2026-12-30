import { describe, expect, it } from "vitest";
import { nearestBeach } from "@qe/domain";
import { beachLine, beachSeeds, checkGeography, checkSecondPoints, geographyFileSchema, regionAt, toGeography, type RegionAreasFile } from "./geography";
import { listDestinationSlugs, loadDestinationConfig, loadDestinationGeography } from "./loaders";

const square = (x0: number, y0: number, x1: number, y1: number) => [[[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]]];
const areas = (over: Partial<RegionAreasFile["metadata"]> = {}): RegionAreasFile => ({
  type: "FeatureCollection",
  metadata: {
    destination: "teste",
    generatedAt: "2026-12-21T00:00:00Z",
    osmBase: "2026-12-21T00:00:00Z",
    bufferM: 600,
    seeds: [
      { name: "Centro", osm: "node/1", lat: 0.5, lng: 0.5, region: "centro" },
      { name: "Sítio", osm: "node/2", lat: 1.5, lng: 1.5, region: null },
    ],
    ...over,
  },
  features: [
    { type: "Feature", properties: { slug: "centro" }, geometry: { type: "MultiPolygon", coordinates: square(0, 0, 1, 1) } },
    { type: "Feature", properties: { slug: "arredores" }, geometry: { type: "MultiPolygon", coordinates: square(1, 0, 2, 1) } },
  ],
});
const file = (over: Record<string, unknown> = {}) =>
  geographyFileSchema.parse({
    regioes: [
      { slug: "centro", nome: "Centro", tipo: "centro_historico", bairros_osm: ["Centro"] },
      { slug: "arredores", nome: "Arredores", tipo: "arredores", resto: true },
    ],
    lugares: [{ slug: "praca", nome: "Praça", tipo: "praca", lat: 0.5, lng: 0.5, precisao: "exact", ancora: true, artigo: "a" }],
    ...over,
  });
const config = { anchors: ["praca"], walkFilters: [{ anchor: "praca", optionsMin: [5] }] };

describe("checkGeography", () => {
  it("destino que publica descrições exige na_frase em toda região", () => {
    const geo = toGeography("teste", file(), areas());
    expect(checkGeography(geo, config)).toEqual([]);
    expect(checkGeography(geo, { ...config, description: { publish: true } })).toEqual([
      'região "centro": o destino publica descrições; diga em na_frase como a região entra numa frase ("na zona rural de …")',
      'região "arredores": o destino publica descrições; diga em na_frase como a região entra numa frase ("na zona rural de …")',
    ]);
    const withPhrase = file({
      regioes: [
        { slug: "centro", nome: "Centro", tipo: "centro_historico", bairros_osm: ["Centro"], na_frase: "no Centro de Teste" },
        { slug: "arredores", nome: "Arredores", tipo: "arredores", resto: true, na_frase: "nos arredores de Teste" },
      ],
    });
    expect(checkGeography(toGeography("teste", withPhrase, areas()), { ...config, description: { publish: true } })).toEqual([]);
    expect(toGeography("teste", withPhrase, areas()).regions[1]!.phrase).toBe("nos arredores de Teste");
  });


  it("município vizinho: a região não lista bairros, precisa existir e o contorno segue o recorte", () => {
    const clip = { lat: 0.5, lng: 2.5, radiusM: 3000 };
    const municipalities = [{ uf: "MG", name: "Teste" }, { uf: "MG", name: "Vizinho", region: "vila", clip }];
    const regioes = [
      { slug: "centro", nome: "Centro", tipo: "centro_historico", bairros_osm: ["Centro"] },
      { slug: "arredores", nome: "Arredores", tipo: "arredores", resto: true },
      { slug: "vila", nome: "Vila", tipo: "arredores" },
    ];
    const withVila = (neighbors?: RegionAreasFile["metadata"]["neighbors"]) => {
      const a = areas(neighbors ? { neighbors } : {});
      a.features.push({ type: "Feature", properties: { slug: "vila" }, geometry: { type: "MultiPolygon", coordinates: square(2, 0, 3, 1) } });
      return a;
    };
    const neighbors = [{ name: "Vizinho", region: "vila", clip }];
    expect(checkGeography(toGeography("teste", file({ regioes }), withVila(neighbors)), { ...config, municipalities })).toEqual([]);
    expect(checkGeography(toGeography("teste", file({ regioes }), withVila([{ ...neighbors[0]!, clip: { ...clip, radiusM: 2000 } }])), { ...config, municipalities })).toEqual([
      expect.stringContaining("regioes.geojson desatualizado"),
    ]);
    expect(checkGeography(toGeography("teste", file(), areas()), { ...config, municipalities })).toContain('município Vizinho: a região "vila" do destino.yaml não está em regioes');
  });

  it("geografia coerente não tem problema; regionAt acha a região do ponto", () => {
    const geo = toGeography("teste", file(), areas());
    expect(checkGeography(geo, config)).toEqual([]);
    expect(regionAt(geo, { lat: 0.5, lng: 1.5 })).toBe("arredores");
    expect(regionAt(geo, { lat: 5, lng: 5 })).toBeUndefined();
  });

  it("sem regioes.geojson, ou desatualizado em bairros ou raio, pede o geo:regions", () => {
    expect(checkGeography(toGeography("teste", file(), null), config)).toEqual(["regioes.geojson não existe: rode pnpm qe geo:regions teste"]);
    const moreNames = file({
      regioes: [
        { slug: "centro", nome: "Centro", tipo: "centro_historico", bairros_osm: ["Centro", "Prainha"] },
        { slug: "arredores", nome: "Arredores", tipo: "arredores", resto: true },
      ],
    });
    expect(checkGeography(toGeography("teste", moreNames, areas()), config)).toEqual([
      "regioes.geojson desatualizado (bairros ou raio mudaram no geografia.yaml): rode pnpm qe geo:regions teste",
    ]);
    expect(checkGeography(toGeography("teste", file({ contorno_raio_m: 800 }), areas()), config)).toHaveLength(1);
  });

  it("região resto, bairro repetido, âncora e lugar fora do município", () => {
    const bad = file({
      regioes: [
        { slug: "centro", nome: "Centro", tipo: "centro_historico", bairros_osm: ["Centro"] },
        { slug: "norte", nome: "Norte", tipo: "bairro", bairros_osm: ["Centro"] },
      ],
      lugares: [
        { slug: "praca", nome: "Praça", tipo: "praca", lat: 0.5, lng: 0.5, precisao: "exact" },
        { slug: "longe", nome: "Longe", tipo: "outro", lat: 9, lng: 9, precisao: "approx", ancora: true },
      ],
    });
    expect(checkGeography(toGeography("teste", bad, areas()), config)).toEqual([
      'bairro "Centro" em mais de uma região',
      'exatamente uma região precisa de "resto: true" (há 0)',
      'lugar "praca" é âncora no destino.yaml: marque "ancora: true"',
      'lugar "longe" tem "ancora: true" mas não está em ancoras do destino.yaml',
      "regioes.geojson não tem as mesmas regiões do geografia.yaml: rode pnpm qe geo:regions teste",
      'lugar "longe" fica fora de todas as regiões (fora do município?)',
    ]);
  });

  it("praia pode cair até 400 m fora da linha de costa; praça, só 20 m", () => {
    const at = (tipo: string, offshoreM: number) => {
      const geo = toGeography("teste", file(), areas());
      const lng = 2 + offshoreM / 111_320; // a leste da região arredores
      return checkGeography({ ...geo, places: [...geo.places, { ...geo.places[0]!, slug: "ponto", isAnchor: false, kind: tipo as "praia", lat: 0.1, lng }] }, config);
    };
    expect(at("praia", 12)).toEqual([]);
    expect(at("praca", 12)).toEqual([]);
    expect(at("praia", 220)).toEqual([]);
    expect(at("praca", 220)).toHaveLength(1);
    expect(at("praia", 550)).toHaveLength(1);
  });

  it("os arquivos de São Miguel dos Milagres no repositório estão coerentes", () => {
    const geo = loadDestinationGeography("sao-miguel-dos-milagres")!;
    expect(checkGeography(geo, loadDestinationConfig("sao-miguel-dos-milagres"))).toEqual([]);
  });

  it.each([
    ["paraty", { lat: -23.2206, lng: -44.7131 }, "centro-historico"],
    ["gramado", { lat: -29.378444, lng: -50.873012 }, "centro"], // Rua Coberta
    ["ouro-preto", { lat: -20.38541, lng: -43.50363 }, "centro-historico"], // Praça Tiradentes
    ["morro-de-sao-paulo", { lat: -13.37828, lng: -38.91692 }, "vila-e-primeiras-praias"], // Praça Aureliano Lima
    ["angra-dos-reis", { lat: -23.008304, lng: -44.315634 }, "centro"], // Estação Santa Luzia
    ["ilha-grande", { lat: -23.140259, lng: -44.168409 }, "abraao"], // Igreja de São Sebastião
    ["ilhabela", { lat: -23.779, lng: -45.35865 }, "vila"], // Praça Coronel Julião
  ])("os arquivos de %s no repositório estão coerentes", (slug, point, region) => {
    const geo = loadDestinationGeography(slug)!;
    expect(checkGeography(geo, loadDestinationConfig(slug))).toEqual([]);
    expect(regionAt(geo, point)).toBe(region);
  });

  it("bairro listado pela referência do OSM conta como atualizado", () => {
    const byRef = file({
      regioes: [
        { slug: "centro", nome: "Centro", tipo: "centro_historico", bairros_osm: ["node/1"] },
        { slug: "arredores", nome: "Arredores", tipo: "arredores", resto: true },
      ],
    });
    expect(checkGeography(toGeography("teste", byRef, areas()), config)).toEqual([]);
  });

  it("os arquivos de Tiradentes no repositório estão coerentes", () => {
    const geo = loadDestinationGeography("tiradentes")!;
    expect(checkGeography(geo, loadDestinationConfig("tiradentes"))).toEqual([]);
    expect(regionAt(geo, { lat: -21.1103631, lng: -44.1738917 })).toBe("centro-historico"); // Largo das Forras
    expect(regionAt(geo, { lat: -21.114791, lng: -44.1674914 })).toBe("estacao-varzea-e-bandeirantes"); // Estação
  });
});

describe("destino de praia (ADR-0047)", () => {
  const dest = "sao-miguel-dos-milagres";
  const geo = loadDestinationGeography(dest)!;
  const milagres = loadDestinationConfig(dest);
  const line = beachLine(geo);
  /** O contorno (banco) e a conta (site) precisam dar a mesma praia. */
  const both = (lat: number, lng: number) => {
    const region = regionAt(geo, { lat, lng });
    if (region) expect(nearestBeach({ lat, lng }, line)!.beach.region).toBe(region);
    return region;
  };

  it("as dez praias, de norte para sul, caem nelas mesmas", () => {
    expect(line.map((b) => b.region)).toEqual([
      "porto-de-pedras",
      "praia-do-patacho",
      "praia-da-lage",
      "praia-de-tatuamunha",
      "praia-de-porto-da-rua",
      "praia-do-toque",
      "praia-de-sao-miguel",
      "praia-do-riacho",
      "praia-do-marceneiro",
      "barra-de-camaragibe",
    ]);
    for (const b of line) expect(both(b.lat, b.lng)).toBe(b.region);
  });

  it.each<[string, number, number, string | undefined]>([
    ["farol de Porto de Pedras", -9.156792, -35.298032, "porto-de-pedras"],
    ["praia da vila de Porto de Pedras", -9.1623398, -35.2954288, "porto-de-pedras"],
    ["vila Lajes", -9.1945389, -35.3229651, "praia-da-lage"],
    ["vila Tatuamunha", -9.2168427, -35.339101, "praia-de-tatuamunha"],
    ["Associação Peixe-Boi", -9.21392, -35.33701, "praia-de-tatuamunha"],
    ["ponte de Tatuamunha", -9.22195, -35.33855, "praia-de-tatuamunha"],
    ["foz do Tatuamunha", -9.22893, -35.33822, "praia-de-tatuamunha"],
    ["vila Porto da Rua", -9.238257, -35.352504, "praia-de-porto-da-rua"],
    ["igreja matriz", -9.26571, -35.37373, "praia-de-sao-miguel"],
    ["Fonte Milagrosa", -9.26448, -35.37251, "praia-de-sao-miguel"],
    ["Mirante Alto do Cruzeiro", -9.2641505, -35.3734054, "praia-de-sao-miguel"],
    ["sede de São Miguel", -9.267217, -35.376312, "praia-de-sao-miguel"],
    ["povoado de Barra de Camaragibe", -9.3089519, -35.4135676, "barra-de-camaragibe"],
    ["sede de Passo de Camaragibe, a 12 km do mar", -9.2367833, -35.4901015, undefined],
    ["interior de Passo de Camaragibe", -9.2465965, -35.5016, undefined],
  ])("ponto conhecido: %s", (_, lat, lng, region) => {
    expect(both(lat, lng)).toBe(region);
  });

  // Dez pontos por praia, de ponta a ponta, sobre a linha de costa do OSM. Trechos com nome no OSM;
  // Tatuamunha vai do fim da Lage à foz. Toque e Barra de Camaragibe têm só um ponto lá, sem começo nem fim.
  it.each<[string, [number, number][]]>([
    ["praia-do-patacho", [[-9.17516, -35.29732], [-9.17776, -35.29827], [-9.18037, -35.29919], [-9.18293, -35.30022], [-9.18539, -35.30149], [-9.18781, -35.30283], [-9.18988, -35.30460], [-9.19210, -35.30626], [-9.19409, -35.30818], [-9.19519, -35.31074]]],
    ["praia-da-lage", [[-9.19602, -35.31320], [-9.19642, -35.31546], [-9.19722, -35.31760], [-9.19862, -35.31941], [-9.20038, -35.32081], [-9.20240, -35.32187], [-9.20439, -35.32295], [-9.20649, -35.32384], [-9.20871, -35.32431], [-9.21096, -35.32462]]],
    ["praia-de-tatuamunha", [[-9.21277, -35.32595], [-9.21464, -35.32708], [-9.21665, -35.32796], [-9.21869, -35.32870], [-9.22070, -35.32954], [-9.22264, -35.33052], [-9.22429, -35.33194], [-9.22561, -35.33370], [-9.22702, -35.33538], [-9.22846, -35.33705]]],
    ["praia-de-porto-da-rua", [[-9.23296, -35.33975], [-9.23434, -35.34106], [-9.23594, -35.34217], [-9.23771, -35.34294], [-9.23943, -35.34381], [-9.24101, -35.34493], [-9.24240, -35.34629], [-9.24383, -35.34762], [-9.24550, -35.34859], [-9.24729, -35.34933]]],
    ["praia-de-sao-miguel", [[-9.26651, -35.36454], [-9.26740, -35.36523], [-9.26831, -35.36591], [-9.26917, -35.36663], [-9.26998, -35.36741], [-9.27078, -35.36821], [-9.27144, -35.36912], [-9.27212, -35.37004], [-9.27301, -35.37071], [-9.27379, -35.37153]]],
    ["praia-do-riacho", [[-9.28112, -35.37908], [-9.28143, -35.37980], [-9.28175, -35.38050], [-9.28210, -35.38119], [-9.28246, -35.38188], [-9.28286, -35.38254], [-9.28334, -35.38314], [-9.28394, -35.38362], [-9.28447, -35.38418], [-9.28496, -35.38478]]],
    ["praia-do-marceneiro", [[-9.29441, -35.39385], [-9.29513, -35.39401], [-9.29583, -35.39420], [-9.29654, -35.39440], [-9.29723, -35.39464], [-9.29794, -35.39486], [-9.29865, -35.39502], [-9.29938, -35.39512], [-9.30011, -35.39519], [-9.30084, -35.39521]]],
  ])("a areia de %s, de ponta a ponta, é dela", (region, sand) => {
    const own = sand.filter(([lat, lng]) => both(lat, lng) === region).length;
    expect(own).toBeGreaterThanOrEqual(9); // a divisa fica no meio entre os pontos, não onde a areia muda de nome
  });

  it("no interior de São Miguel e de Porto de Pedras, fica com a praia mais próxima e a distância", () => {
    expect(both(-9.2380896, -35.4071155)).toBe("praia-de-sao-miguel");
    expect(both(-9.17, -35.33)).toBe("praia-do-patacho");
    expect(both(-9.1492, -35.4078)).toBe("praia-da-lage");
    expect(Math.round(nearestBeach({ lat: -9.17, lng: -35.33 }, line)!.distanceM / 500) / 2).toBe(3.5); // km
  });

  it("foz do Tatuamunha: a margem norte é Tatuamunha; a sul, Porto da Rua", () => {
    expect(both(-9.2275, -35.3375)).toBe("praia-de-tatuamunha"); // margem norte
    expect(both(-9.2305, -35.3395)).toBe("praia-de-porto-da-rua"); // margem sul
    expect(both(-9.235, -35.343)).toBe("praia-de-porto-da-rua"); // mais ao sul
  });

  // Longitude da malha do IBGE na latitude de cada praia.
  it.each([
    ["porto-de-pedras", -9.16103, -35.29503],
    ["praia-de-tatuamunha", -9.22656, -35.33492],
    ["praia-do-toque", -9.25611, -35.35485],
    ["praia-do-riacho", -9.28316, -35.3834],
    ["praia-do-marceneiro", -9.29755, -35.39495],
    ["barra-de-camaragibe", -9.31024, -35.41163],
  ])("%s: 10 m para cada lado do limite do IBGE dá a mesma praia", (region, lat, lng) => {
    expect(both(lat, lng + 0.0001)).toBe(region);
    expect(both(lat, lng - 0.0001)).toBe(region);
  });

  it("do outro lado do rio de divisa já é Japaratinga: fica fora", () => {
    expect(both(-9.120482, -35.281159)).toBeUndefined(); // Barreira do Boqueirão
    expect(both(-9.1525, -35.29)).toBeUndefined(); // margem norte do Manguaba, dentro dos 1.500 m
  });

  it("a costa inteira, até 1.450 m para dentro e para fora, tem praia, e sempre a mais próxima", () => {
    const kLat = 111_195;
    const kLng = kLat * Math.cos((9.23 * Math.PI) / 180);
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1]!, line[i]!];
      const [dx, dy] = [(b.lng - a.lng) * kLng, (b.lat - a.lat) * kLat];
      const len = Math.hypot(dx, dy);
      // Passo que não cai no meio exato entre duas praias.
      for (let t = 0.03; t < 1; t += 0.06)
        for (let d = -1450; d <= 1450; d += 145) {
          const p = { lat: a.lat + (dy * t + (d * dx) / len) / kLat, lng: a.lng + (dx * t - (d * dy) / len) / kLng };
          expect(regionAt(geo, p), JSON.stringify(p)).toBe(nearestBeach(p, line)!.beach.region);
        }
    }
  });

  it("praia, ordem ou recorte mudou: pede o geo:regions", () => {
    const stale = [expect.stringContaining("regioes.geojson desatualizado (praias, faixa ou recorte mudaram)")];
    expect(checkGeography(geo, milagres)).toEqual([]);
    expect(checkGeography({ ...geo, regions: [...geo.regions].reverse() }, milagres)).toEqual(stale);
    expect(checkGeography({ ...geo, places: geo.places.map((p) => (p.slug === "praia-do-toque" ? { ...p, lat: p.lat + 0.001 } : p)) }, milagres)).toEqual(stale);
    const municipalities = milagres.municipalities.map((m) => (m.clip ? { ...m, clip: { ...m.clip, radiusM: 3000 } } : m));
    expect(checkGeography(geo, { ...milagres, municipalities })).toEqual(stale);
  });

  // Divisa estimada pelo nome que os anúncios usam; pontos na costa e para dentro.
  it.each<[string, number, number, string]>([
    ["costa, 60 m ao norte da divisa", -9.30727, -35.40785, "praia-do-marceneiro"],
    ["costa, 60 m ao sul da divisa", -9.30802, -35.40866, "barra-de-camaragibe"],
    ["costa, 300 m ao norte", -9.30651, -35.40582, "praia-do-marceneiro"],
    ["costa, 300 m ao sul", -9.30922, -35.41044, "barra-de-camaragibe"],
    ["para dentro, ao norte", -9.3055, -35.4085, "praia-do-marceneiro"],
    ["para dentro, ao sul", -9.3078, -35.4125, "barra-de-camaragibe"],
    ["Riacho, 60 m ao norte da divisa com o Marceneiro", -9.29024, -35.38835, "praia-do-riacho"],
    ["Marceneiro, 60 m ao sul da divisa com o Riacho", -9.29105, -35.38909, "praia-do-marceneiro"],
  ])("divisas do Marceneiro: %s", (_, lat, lng, region) => {
    expect(both(lat, lng)).toBe(region);
  });

  it("o segundo ponto só troca Barra por Marceneiro, e nenhuma distância muda", () => {
    const plain = line.map(({ secondPoint: _, ...b }) => b);
    const swaps = new Set<string>();
    for (let lat = -9.12; lat > -9.33; lat -= 0.0021)
      for (let lng = -35.45; lng < -35.28; lng += 0.0023) {
        const [a, b] = [nearestBeach({ lat, lng }, plain)!, nearestBeach({ lat, lng }, line)!];
        expect(b.distanceM).toBe(a.distanceM);
        if (a.beach.region !== b.beach.region) swaps.add(`${a.beach.region} > ${b.beach.region}`);
      }
    expect([...swaps]).toEqual(["barra-de-camaragibe > praia-do-marceneiro"]);
  });

  it("só o Marceneiro usa o segundo ponto, em todos os destinos", () => {
    const users = listDestinationSlugs().flatMap((d) => (loadDestinationGeography(d)?.regions ?? []).filter((r) => r.secondPoint).map((r) => `${d}/${r.slug}`));
    expect(users).toEqual([`${dest}/praia-do-marceneiro`]);
  });

  it("segundo ponto inválido ou fora da ordem da costa é erro claro", () => {
    const point = (secondPoint: { lat: number; lng: number }, slug = "praia-do-marceneiro") =>
      checkSecondPoints({ ...geo, regions: geo.regions.map((r) => (r.slug === slug ? { ...r, secondPoint } : r)) });
    const at = (slug: string) => { const { lat, lng } = geo.places.find((p) => p.slug === slug)!; return { lat, lng }; };
    expect(checkSecondPoints(geo)).toEqual([]);
    const order = 'região "praia-do-marceneiro": segundo_ponto fora da ordem da costa: precisa ficar entre Praia do Riacho e Barra de Camaragibe';
    expect(point({ lat: -9.2765, lng: -35.3755 })).toEqual([order]); // entre São Miguel e Riacho
    expect(point({ lat: -9.3135, lng: -35.4155 })).toEqual([order]); // depois da Barra
    expect(point({ lat: -9.3065, lng: -35.3 })).toEqual([expect.stringMatching(/fica a \d+ m da linha das praias \(máximo: 1500 m\)/)]);
    expect(point(at("barra-de-camaragibe"))).toEqual(['região "praia-do-marceneiro": segundo_ponto repete o ponto do lugar "barra-de-camaragibe"']);
    expect(point(at("praia-do-marceneiro"))).toEqual(['região "praia-do-marceneiro": segundo_ponto repete o ponto do lugar "praia-do-marceneiro"']);
    expect(point({ lat: -9.2, lng: -35.32 }, "barra-de-camaragibe")).toContain('região "barra-de-camaragibe": segundo_ponto fora da ordem da costa: precisa ficar depois de Praia do Marceneiro');
    // Sai no validate, junto com os outros problemas; sem mudar o contorno, ele também acusa o arquivo velho.
    const moved = checkGeography({ ...geo, regions: geo.regions.map((r) => (r.secondPoint ? { ...r, secondPoint: { lat: -9.3135, lng: -35.4155 } } : r)) }, milagres);
    expect(moved).toEqual([order, expect.stringContaining("regioes.geojson desatualizado")]);
    // Destino que não é de praia, e coordenada que não existe.
    const town = file({ regioes: [{ slug: "centro", nome: "Centro", tipo: "bairro", bairros_osm: ["Centro"], segundo_ponto: { lat: 0.4, lng: 0.4 } }, { slug: "arredores", nome: "Arredores", tipo: "arredores", resto: true }] });
    expect(checkGeography(toGeography("teste", town, areas()), config)).toEqual(['região "centro": segundo_ponto só vale com lugar, em destino de praia']);
    expect(() => file({ regioes: [{ slug: "a", nome: "A", tipo: "praia", lugar: "a", segundo_ponto: { lat: -93, lng: -35 } }] })).toThrow();
    expect(() => file({ regioes: [{ slug: "a", nome: "A", tipo: "praia", lugar: "a", segundo_ponto: { lat: -9 } }] })).toThrow();
  });

  it("o segundo ponto entra no arquivo de contornos com a região dele", () => {
    expect(beachSeeds(geo).filter((s) => s.region === "praia-do-marceneiro").map((s) => [s.lat, s.lng])).toEqual([[-9.2975477, -35.3949364], [-9.306, -35.4042]]);
  });

  it("região sem lugar, com lugar que não existe ou com resto é erro", () => {
    const [first, second, ...others] = geo.regions;
    const { place: _, ...noPlace } = first!;
    const problems = checkGeography({ ...geo, regions: [{ ...noPlace, rest: true }, { ...second!, place: "nada" }, ...others] }, milagres);
    expect(problems).toContain('região "porto-de-pedras": falta o lugar (se uma região tem lugar, todas têm)');
    expect(problems).toContain('região "porto-de-pedras": destino de praia não leva bairros_osm nem resto');
    expect(problems).toContain('região "praia-do-patacho": o lugar "nada" não está em lugares');
  });

  it("os outros destinos não são de praia", () => {
    for (const slug of ["tiradentes", "paraty", "ilhabela", "ilha-grande", "morro-de-sao-paulo"]) expect(beachLine(loadDestinationGeography(slug)!)).toEqual([]);
  });
});
