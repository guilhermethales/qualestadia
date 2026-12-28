/**
 * `describe.property` em banco efêmero (PGlite), como `qe_worker`, com escritor e avaliador falsos. O
 * cenário segue o caminho real: a curadoria grava regiões, lugares e uma hospedagem curada; o
 * importador traz anúncios do Booking com texto (no bruto) e lista de comodidades.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { parse } from "yaml";
import {
  curationFileSchema,
  loadAmenityMap,
  loadAttributeDefinitions,
  loadDescriptionGuide,
  loadDestinationConfig,
  loadDestinationGeography,
  repoRoot,
  toCurationRecord,
  type CurationFile,
  type DescriptionGuide,
} from "@qe/content";
import { schema, type AnyDatabase } from "@qe/db";
import { createTestDb } from "@qe/db/testing";
import { syncCuration } from "@qe/curation";
import { importBatch } from "@qe/ingest";
import { contentHash, type ExternalRecord, type NormalizedFields, type SourceBatch } from "@qe/sources";
import { describeDestination, guideHashOf } from "./describe";
import { inputHashOf, loadDestinationInputs, usefulGroup } from "./inputs";
import { sha256 } from "./text";
import { FormatError, ProviderError, ProviderStoppedError, type Describer } from "./model";
import type { Feedback } from "./prompt";
import type { DescribeInput, Draft, JudgeAnswer, JudgeScore } from "./types";

let db: AnyDatabase;
let client: Awaited<ReturnType<typeof createTestDb>>["client"];

const config = loadDestinationConfig("tiradentes");
const guide: DescriptionGuide = { ...loadDescriptionGuide("tiradentes"), config: { ...loadDescriptionGuide("tiradentes").config, concorrencia: 1 } };
const at = (day: number, hour = 12) => new Date(Date.UTC(2026, 11, day, hour));
const NOW = at(22);
const LARGO = { lat: -21.1105, lng: -44.177 };
const east = (m: number) => ({ lat: LARGO.lat, lng: LARGO.lng + m / (111_320 * Math.cos((LARGO.lat * Math.PI) / 180)) });

const LARGO_TEXT = "Venha se hospedar no nosso cantinho aconchegante! A apenas 3 minutos da Matriz, com jardim e terraço. Alguns quartos têm lareira.";

function booking(slug: string, name: string, m: number, description: string | undefined, amenities: string[]): ExternalRecord {
  const fields: NormalizedFields = {
    name,
    kind: "pousada",
    location: { ...east(m), precision: "exact" },
    amenities,
    listing: { verifiedAt: "2026-12-21" },
  };
  return {
    externalId: slug,
    fetchedAt: "2026-12-21T09:00:00.000Z",
    contentHash: contentHash(fields),
    fields,
    raw: description ? { description } : {},
    url: `https://www.booking.com/hotel/br/${slug}.html`,
  };
}

const batch = (records: ExternalRecord[]): SourceBatch => ({
  source: "booking_coleta",
  destination: "tiradentes",
  revision: "2026-12-21T09:00:00.000Z",
  mode: "discovery",
  collectedAt: "2026-12-21T09:00:00.000Z",
  complete: true,
  meter: { source: "booking_coleta", requests: 3, failures: 0, blocks: 0, gone: 0, failureRate: 0, parseFailures: 0, megabytes: 0, minutes: 0, errors: [] },
  records,
  notes: [],
});

const allYes = (): JudgeAnswer[] => [1, 2, 3, 4].map((n) => ({ n, sim: true, motivo: "" }));
/** Notas 3 em tudo, menos a fluidez (7), com 2: nota 70 de 100 e uma anotação. */
const SCORES: JudgeScore[] = [5, 6, 7, 8, 9, 10].map((n) => ({ n, nota: n === 7 ? 2 : 3, motivo: n === 7 ? "frases em sequência mecânica" : "" }));

/** Escritor e avaliador falsos: um roteiro de rascunhos por hospedagem; o avaliador aprova tudo, salvo `judge`. */
function fakeDescriber(script: Record<string, (Draft | Error)[]>, judge: (slug: string, text: string) => JudgeAnswer[] = () => allYes()) {
  const calls = { write: [] as { slug: string; feedback?: Feedback }[], judge: [] as string[] };
  const d: Describer = {
    models: { write: "fake/writer", judge: "fake/judge" },
    async write(input: DescribeInput, feedback?: Feedback) {
      calls.write.push({ slug: input.slug, ...(feedback ? { feedback } : {}) });
      const next = script[input.slug]?.shift();
      if (!next) throw new Error(`no draft left for ${input.slug}`);
      if (next instanceof Error) throw next;
      return { draft: next, usage: { promptTokens: 100, completionTokens: 50, costUsd: 0.001 } };
    },
    async judge(input: DescribeInput, text: string) {
      calls.judge.push(input.slug);
      return { answers: judge(input.slug, text), scores: SCORES, improvement: "Ligar as frases.", usage: { promptTokens: 80, completionTokens: 20, costUsd: 0.0005 } };
    },
  };
  return { d, calls };
}

const GOOD = "A Pousada do Largo é uma pousada no Centro Histórico de Tiradentes. Tem jardim e terraço, e alguns quartos têm lareira.";
const good = (texto = GOOD): Draft => ({
  texto,
  afirmacoes: [
    { trecho: "jardim", origem: "comodidade:booking", apoio: "Jardim" },
    { trecho: "Alguns quartos têm lareira", origem: "anuncio:booking", apoio: "Alguns quartos têm lareira" },
  ],
});

const HOTEL = (): Draft => ({ texto: "O Hotel Serra Azul é um hotel em Tiradentes, com piscina.", afirmacoes: [{ trecho: "piscina", origem: "comodidade:booking", apoio: "Piscina" }] });

async function prop(slug: string) {
  const [p] = await db.select().from(schema.property).where(eq(schema.property.slug, slug));
  return p!;
}

async function row(slug: string) {
  const [r] = await db.select().from(schema.propertyDescription).where(eq(schema.propertyDescription.propertyId, (await prop(slug)).id));
  return r;
}

const run = (describer: Describer | undefined, over: Partial<Parameters<typeof describeDestination>[1]> = {}) =>
  describeDestination(db, { destination: "tiradentes", config, guide, describer, now: () => NOW, ...over });

beforeAll(async () => {
  ({ db, client } = await createTestDb());
  await client.exec("SET ROLE qe_worker");
  const template = curationFileSchema.parse(parse(readFileSync(path.join(repoRoot(), "templates/curadoria.yaml"), "utf8")) as CurationFile);
  await syncCuration(db, {
    destination: "tiradentes",
    destinationName: "Tiradentes",
    sha: "sha-1",
    records: [toCurationRecord("tiradentes", template)],
    attributes: loadAttributeDefinitions(),
    selections: [],
    geography: { geography: loadDestinationGeography("tiradentes")!, config },
    now: at(20),
  });
  const r = await importBatch(db, {
    batch: batch([
      booking("pousada-do-largo", "Pousada do Largo", 150, LARGO_TEXT, ["Jardim", "Terraço", "Toalhas"]),
      booking("hotel-serra-azul", "Hotel Serra Azul", 350, "Hotel com piscina e sauna.", ["Piscina"]),
      booking("pousada-muda", "Pousada Muda", 550, undefined, ["Jardim"]),
    ]),
    destinationName: "Tiradentes",
    amenities: loadAmenityMap(),
    now: at(21, 9),
  });
  expect(r.status).toBe("promoted");
  // A descrição só é escrita para quem está no ar: as hospedagens do cenário entram publicadas.
  await db.update(schema.property).set({ status: "published" });
}, 120_000);

afterAll(async () => {
  await client.close();
});

beforeEach(async () => {
  await db.delete(schema.propertyDescription);
  await db.delete(schema.jobEvent);
});

describe("loadDestinationInputs", () => {
  it("grupos de pouco valor ficam fora; segurança doméstica do Airbnb e acessibilidade ficam", () => {
    for (const g of ["Idiomas falados", "Segurança", "Serviços de recepção", "Atividades"]) expect(usefulGroup(g), g).toBe(false);
    for (const g of ["Segurança doméstica", "Acessibilidade", "Piscina", undefined]) expect(usefulGroup(g), g).toBe(true);
  });

  it("texto do anúncio do bruto, lista de comodidades e fatos; bruto vencido e link quebrado ficam fora", async () => {
    const { candidates } = await loadDestinationInputs(db, { destination: "tiradentes", config, now: NOW });
    const largo = candidates.find((c) => c.doc.slug === "pousada-do-largo")!.input;
    expect(largo.kind).toBe("pousada");
    expect(largo.city).toBe("Tiradentes");
    expect(largo.listings).toEqual([
      { channel: "booking", text: LARGO_TEXT, amenities: ["Jardim", "Terraço", "Toalhas"], amenityGroups: [{ items: ["Jardim", "Terraço", "Toalhas"] }] },
    ]);
    expect(largo.facts.find((f) => f.key === "jardim")).toMatchObject({ state: "yes", label: "Jardim" });
    // Só a lista, sem texto: o anúncio entra nas entradas, sem `text`.
    expect(candidates.find((c) => c.doc.slug === "pousada-muda")!.input.listings).toEqual([
      { channel: "booking", amenities: ["Jardim"], amenityGroups: [{ items: ["Jardim"] }] },
    ]);

    // Bruto vencido: o texto sai, a lista continua.
    const later = new Date(at(21, 9).getTime() + 31 * 86_400_000);
    const lists = await loadDestinationInputs(db, { destination: "tiradentes", config, now: at(22) });
    expect(lists.candidates.find((c) => c.doc.slug === "pousada-do-largo")!.input.listings[0]!.text).toBe(LARGO_TEXT);
    await db.update(schema.rawRecord).set({ expiresAt: at(21, 10) });
    const expired = await loadDestinationInputs(db, { destination: "tiradentes", config, now: NOW });
    expect(expired.candidates.find((c) => c.doc.slug === "pousada-do-largo")!.input.listings[0]!.text).toBeUndefined();
    await db.update(schema.rawRecord).set({ expiresAt: later });

    // Link quebrado: o anúncio sai das entradas, como sai da ficha.
    const p = await prop("pousada-do-largo");
    await db.update(schema.bookingLink).set({ status: "broken" }).where(eq(schema.bookingLink.propertyId, p.id));
    const broken = await loadDestinationInputs(db, { destination: "tiradentes", config, now: NOW });
    expect(broken.candidates.find((c) => c.doc.slug === "pousada-do-largo")!.input.listings).toEqual([]);
    await db.update(schema.bookingLink).set({ status: "ok" }).where(eq(schema.bookingLink.propertyId, p.id));
  });
});

describe("describeDestination", () => {
  it("plan: conta curada, sem texto de anúncio (só a lista não basta) e a escrever, sem chamar a IA", async () => {
    const r = await run(undefined, { plan: true });
    expect(r.drafts).toBe(0);
    expect(r.curated).toBe(1);
    expect(r.noListingText).toBe(1);
    expect(r.planned).toBe(2);
    expect(r.results).toEqual([]);
  });

  it("rascunho espera entrar no ar; pedido pelo nome, entra", async () => {
    const p = await prop("hotel-serra-azul");
    await db.update(schema.property).set({ status: "draft" }).where(eq(schema.property.id, p.id));
    try {
      const r = await run(undefined, { plan: true });
      expect(r.drafts).toBe(1);
      expect(r.planned).toBe(1);
      const named = await run(undefined, { plan: true, slugs: ["hotel-serra-azul"] });
      expect(named.drafts).toBe(0);
      expect(named.planned).toBe(1);
    } finally {
      await db.update(schema.property).set({ status: "published" }).where(eq(schema.property.id, p.id));
    }
  });

  it("aprova e grava; rodada seguinte pula por hash; texto igual com --all mantém a data", async () => {
    const { d, calls } = fakeDescriber({ "pousada-do-largo": [good()], "hotel-serra-azul": [HOTEL()] });
    const r = await run(d);
    expect(r.approved).toBe(2);
    expect(r.usage.costUsd).toBeCloseTo(0.003);
    // Gasto separado por passada: duas escritas e duas conferências.
    expect(r.usageByPass.write.costUsd).toBeCloseTo(0.002);
    expect(r.usageByPass.judge.costUsd).toBeCloseTo(0.001);
    const saved = (await row("pousada-do-largo"))!;
    expect(saved).toMatchObject({ status: "approved", text: GOOD, model: "fake/writer + fake/judge", guideHash: guideHashOf(guide), attempts: 1 });
    expect(saved.generatedAt).toEqual(NOW);
    expect((saved.review as { claims: unknown[] }).claims).toHaveLength(2);
    expect(saved.review).toMatchObject({ usageByPass: { write: { costUsd: 0.001 }, judge: { costUsd: 0.0005 } } });
    // Notas do avaliador: 70 de 100; a nota 2 vira anotação, e a aprovação não muda.
    expect(saved.review).toMatchObject({ quality: 70, notes: expect.arrayContaining([{ item: 7, code: "avaliador", detail: "nota 2: frases em sequência mecânica" }]) });
    expect(r.results.find((x) => x.slug === "pousada-do-largo")!.attempts[0]).toMatchObject({ quality: 70, improvement: "Ligar as frases." });
    expect(calls.judge).toEqual(["hotel-serra-azul", "pousada-do-largo"]);

    const again = await run(fakeDescriber({}).d);
    expect(again.upToDate).toBe(2);
    expect(again.planned).toBe(0);

    const later = new Date(NOW.getTime() + 3_600_000);
    await run(fakeDescriber({ "pousada-do-largo": [good()] }).d, { all: true, slugs: ["pousada-do-largo"], now: () => later });
    expect((await row("pousada-do-largo"))!.generatedAt).toEqual(NOW);
  });

  it("conferência fixa reprova: reescreve com os motivos, sem chamar o avaliador; depois aprova", async () => {
    const { d, calls } = fakeDescriber({ "pousada-do-largo": [good("A pousada fica a 3 minutos da Matriz."), good()] });
    const r = await run(d, { slugs: ["pousada-do-largo"] });
    expect(r.approved).toBe(1);
    expect(calls.write).toHaveLength(2);
    expect(calls.write[1]!.feedback!.reasons.join(" ")).toMatch(/algarismo/);
    expect(calls.judge).toEqual(["pousada-do-largo"]);
    expect((await row("pousada-do-largo"))!.attempts).toBe(2);
  });

  it("a terceira tentativa recebe também os motivos da primeira, para não trazê-los de volta", async () => {
    const no = (slug: string, text: string) => allYes().map((a) => (a.n === 1 && text.includes("terraço") ? { ...a, sim: false, motivo: "liga o terraço ao jardim" } : a));
    const { d, calls } = fakeDescriber({ "pousada-do-largo": [good("A pousada fica a 3 minutos da Matriz."), good(), good("A Pousada do Largo é uma pousada no Centro Histórico de Tiradentes.")] }, no);
    await run(d, { slugs: ["pousada-do-largo"] });
    expect(calls.write).toHaveLength(3);
    expect(calls.write[1]!.feedback!.earlier).toBeUndefined();
    expect(calls.write[2]!.feedback!.reasons.join(" ")).toMatch(/terraço/);
    expect(calls.write[2]!.feedback!.earlier!.join(" ")).toMatch(/algarismo/);
  });

  it("três reprovações (código, avaliador, formato) → rejected sem texto e job_event de registro (o alerta é o resumo do worker)", async () => {
    const { d } = fakeDescriber(
      { "pousada-do-largo": [good("Tem piscina aquecida e nota alta no Booking."), good(), new FormatError("response is not JSON")] },
      () => allYes().map((a) => (a.n === 1 ? { ...a, sim: false, motivo: "inventou a vista" } : a)),
    );
    const r = await run(d, { slugs: ["pousada-do-largo"] });
    expect(r.rejected).toBe(1);
    const saved = (await row("pousada-do-largo"))!;
    expect(saved).toMatchObject({ status: "rejected", text: null, attempts: 3 });
    expect((saved.review as { lastDraft: string }).lastDraft).toBe(GOOD);
    const [ev] = await db.select().from(schema.jobEvent).where(and(eq(schema.jobEvent.job, "describe.property"), eq(schema.jobEvent.level, "info")));
    expect(ev!.data).toMatchObject({ destination: "tiradentes", slug: "pousada-do-largo" });
  });

  it("falha do provedor mantém a descrição anterior e registra aviso; chave recusada para a rodada", async () => {
    await run(fakeDescriber({ "pousada-do-largo": [good()] }).d, { slugs: ["pousada-do-largo"] });
    const before = (await row("pousada-do-largo"))!;
    const r = await run(fakeDescriber({ "pousada-do-largo": [new ProviderError("OpenRouter HTTP 500")] }).d, { slugs: ["pousada-do-largo"], all: true });
    expect(r.failed).toBe(1);
    expect(r.stopped).toMatch(/all 1 descriptions failed/);
    expect((await row("pousada-do-largo"))!.text).toBe(before.text);
    const [ev] = await db.select().from(schema.jobEvent).where(eq(schema.jobEvent.job, "describe.property"));
    expect(ev!.level).toBe("warn");

    const stopped = await run(fakeDescriber({ "hotel-serra-azul": [new ProviderStoppedError("credits")], "pousada-do-largo": [good()] }).d, { all: true });
    expect(stopped.stopped).toBe("credits");
    expect(stopped.results).toEqual([]);
  });

  it("--dry-run chama a IA e não grava nada", async () => {
    const r = await run(fakeDescriber({ "pousada-do-largo": [good()] }).d, { slugs: ["pousada-do-largo"], dryRun: true });
    expect(r.approved).toBe(1);
    expect(r.results[0]!.text).toBe(GOOD);
    expect(await row("pousada-do-largo")).toBeUndefined();
  });

  it("medição nova muda as entradas: a descrição é refeita", async () => {
    await run(fakeDescriber({ "pousada-do-largo": [good()], "hotel-serra-azul": [HOTEL()] }).d);
    const p = await prop("pousada-do-largo");
    const [largo] = await db.select().from(schema.place).where(eq(schema.place.slug, "largo-das-forras"));
    await db.insert(schema.measurement).values({
      propertyId: p.id,
      targetPlaceId: largo!.id,
      ruleKey: null,
      mode: "walk",
      method: "route_osm",
      state: "yes",
      fromLocation: p.location!,
      toLocation: largo!.location,
      distanceM: 200,
      durationS: 160,
      slopeClass: "gentle",
      engineVersion: "test",
      computedAt: NOW,
      isCurrent: true,
    });
    const { candidates } = await loadDestinationInputs(db, { destination: "tiradentes", config, now: NOW });
    expect(candidates.find((c) => c.doc.slug === "pousada-do-largo")!.input.walks).toEqual([
      { place: "largo-das-forras", name: largo!.name, ...(largo!.article ? { article: largo!.article } : {}), minutes: 3, main: true },
    ]);
    const r = await run(undefined, { plan: true });
    expect(r.planned).toBe(1);
    expect(r.upToDate).toBe(1);
  });
});

// Por último: a casa deste teste fica no banco e mudaria as contagens dos testes de cima.
describe("loadDestinationInputs: dados do anúncio do ADR-0039", () => {
  it("a mesma casa relida com tamanho, camas, vaga privativa perto e regras da casa tem as mesmas entradas", async () => {
    const casa = (extra: Partial<NormalizedFields>, fetchedAt: string): ExternalRecord => {
      const fields: NormalizedFields = {
        name: "Casa da Ladeira",
        kind: "casa",
        location: { ...east(750), precision: "exact" },
        amenities: ["Cozinha", "Wi-Fi"],
        listing: { verifiedAt: fetchedAt.slice(0, 10), ...extra.listing },
        ...(extra.parking ? { parking: extra.parking } : {}),
        ...(extra.houseRules ? { houseRules: extra.houseRules } : {}),
      };
      return { externalId: "casa-da-ladeira", fetchedAt, contentHash: contentHash(fields), fields, raw: { description: "Casa com cozinha." }, url: "https://www.booking.com/hotel/br/casa-da-ladeira.html" };
    };
    const load = async () => {
      const { candidates } = await loadDestinationInputs(db, { destination: "tiradentes", config, now: NOW });
      return candidates.find((c) => c.doc.slug === "casa-da-ladeira")!;
    };
    const importAt = async (rec: ExternalRecord, iso: string) => {
      const r = await importBatch(db, { batch: { ...batch([rec]), mode: "verify", revision: `verify:${iso}`, collectedAt: iso, complete: true }, destinationName: "Tiradentes", amenities: loadAmenityMap(), now: new Date(iso) });
      expect(r.status, JSON.stringify(r.gateFailures)).toBe("promoted");
    };

    // Antes do ADR-0039, a frase "privativo em localização próxima" dava "na rua ou nas proximidades".
    await importAt(casa({ parking: "street_or_nearby" }, "2026-12-21T10:00:00.000Z"), "2026-12-21T10:00:00.000Z");
    await db.update(schema.property).set({ status: "published" });
    const before = await load();

    await importAt(
      casa(
        {
          parking: "private_nearby",
          listing: { verifiedAt: "2026-12-21", wholeUnit: true, capacity: 6, bedrooms: 3, bathrooms: 4, areaM2: 134, units: [{ name: "Casa inteira", capacity: 6, beds: ["Quarto 1: 2 camas de solteiro", "Quarto 2: 1 cama de casal"] }] },
          houseRules: { checkIn: { from: "14:00", until: "18:00" }, pets: { policy: "not_allowed" }, parties: "not_allowed" },
        },
        "2026-12-21T11:00:00.000Z",
      ),
      "2026-12-21T11:00:00.000Z",
    );
    const after = await load();

    // A ficha recebe os dados novos…
    expect(after.doc.attributes.hospedes_max).toMatchObject({ state: "yes", value: 6 });
    expect(after.doc.attributes.estacionamento).toMatchObject({ state: "yes", value: "privativo_proximo" });
    expect(after.doc.attributes.aceita_pets).toMatchObject({ state: "no" });
    expect(after.doc.rooms.map((r) => r.slug)).toContain("booking-casa-da-ladeira");
    // …e a descrição vê a casa como antes: nada a refazer.
    expect(after.input).toEqual(before.input);
    expect(inputHashOf(after.input, sha256)).toBe(inputHashOf(before.input, sha256));
  });
});
