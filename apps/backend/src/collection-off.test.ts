/** `coleta: desligada` e `descoberta: manual` por cidade (ADR-0046) e a agenda de Tiradentes, que não muda. Sem Redis e sem banco. */
import type { Job, Queue } from "bullmq";
import { afterEach, describe, expect, it, vi } from "vitest";
import { destinationFileSchema, listDestinationSlugs, loadDestinationConfig, toDestinationConfig } from "@qe/content";
import type { WorkerConfig } from "./config";
import { BookingSourceProcessor, DescribeProcessor, MeasureProcessor, NewsProcessor, ReviewsProcessor } from "./processors";
import { JOBS, QUEUES, discoverSchedulerId, publishDailySchedulerId, verifySchedulerId } from "./queues";
import { FollowUpService, SchedulesService, type AlertService, type DatabaseService } from "./services";

/** Cidades com `coleta: desligada` e com `descoberta: manual` neste teste; o resto da configuração é o do repositório. */
const { off, manual } = vi.hoisted(() => ({ off: new Set<string>(), manual: new Set<string>() }));
vi.mock("@qe/content", async (original) => {
  const content = await original<typeof import("@qe/content")>();
  return { ...content, loadDestinationConfig: (slug: string) => ({ ...content.loadDestinationConfig(slug), ...(off.has(slug) ? { collectionOff: true } : {}), ...(manual.has(slug) ? { manualDiscovery: true } : {}) }) };
});
afterEach(() => (off.clear(), manual.clear()));

const config: WorkerConfig = {
  databaseUrl: "",
  redisUrl: "",
  sourceCacheRoot: "/tmp/qe-collection-off-test",
  publishDelayMs: 1000,
  env: "production",
  collect: true,
  orsApiKey: "ors",
  r2: { endpoint: "x", accessKeyId: "x", secretAccessKey: "x", bucket: "x", publicUrl: "https://media.test" },
  reviews: { login: "x", password: "x", llmKeys: { openrouter: "or" } },
  llmKeys: { openrouter: "or" },
};

/** Fila falsa: guarda os agendamentos, as rodadas da subida e o que saiu. */
function fakeQueue(existing: string[] = []) {
  const q = {
    upserts: [] as { id: string; repeat: { pattern?: string; every?: number }; template: { name: string; data: unknown } }[],
    added: [] as { name: string; data: unknown; opts: unknown }[],
    removed: [] as string[],
    setGlobalConcurrency: async () => 1,
    getJobSchedulers: async () => existing.map((key) => ({ key })),
    upsertJobScheduler: async (id: string, repeat: never, template: never) => void q.upserts.push({ id, repeat, template }),
    removeJobScheduler: async (id: string) => void q.removed.push(id),
    add: async (name: string, data: unknown, opts: unknown) => void q.added.push({ name, data, opts }),
  };
  return q;
}

/** Subida do worker (ou rodada do sweeper) com todas as funções ligadas, como na produção, para os destinos do banco. */
async function boot(destinations: string[], existing: Record<string, string[]> = {}, atBoot = true) {
  const queues = Object.fromEntries(Object.values(QUEUES).map((name) => [name, fakeQueue(existing[name])]));
  const of = (name: string) => queues[name] as unknown as Queue;
  const database = { db: { select: () => ({ from: async () => destinations.map((slug) => ({ slug })) }) } } as unknown as DatabaseService;
  const service = new SchedulesService(database, config, of(QUEUES.sourceBooking), of(QUEUES.sourceAirbnb), of(QUEUES.measure), of(QUEUES.describe), of(QUEUES.reviews), of(QUEUES.news), of(QUEUES.publish), of(QUEUES.ops));
  await service.apply({ boot: atBoot });
  return queues;
}

/** Uma linha por agendamento e por rodada da subida: fila, id, horário, job, dados e opções. */
const agenda = (queues: Awaited<ReturnType<typeof boot>>, destination?: string) =>
  Object.entries(queues).flatMap(([name, q]) =>
    [
      ...q.upserts.map((u) => ({ data: u.template.data, line: `${name} | ${u.id} | ${u.repeat.pattern ?? `${u.repeat.every} ms`} | ${JSON.stringify(u.template)}` })),
      ...q.added.map((a) => ({ data: a.data, line: `${name} | subida | ${a.name} ${JSON.stringify(a.data)} ${JSON.stringify(a.opts)}` })),
    ]
      .filter((x) => !destination || (x.data as { destination?: string }).destination === destination)
      .map((x) => x.line),
  );

const MILAGRES = "sao-miguel-dos-milagres";

describe("agenda de Tiradentes", () => {
  // Gerado com o código anterior à trava (732c5d5): qualquer diferença aqui muda a produção.
  it("igual à de antes da trava da primeira publicação e da coleta por cidade", async () => {
    expect(agenda(await boot(["tiradentes"]))).toMatchInlineSnapshot(`
      [
        "source-booking | verify__booking_coleta__tiradentes | 0 4 * * * | {"name":"ota.verify","data":{"source":"booking_coleta","destination":"tiradentes"},"opts":{"removeOnComplete":{"count":200},"removeOnFail":{"count":500},"attempts":3,"backoff":{"type":"exponential","delay":900000}}}",
        "source-booking | discover__booking_coleta__tiradentes | 0 2 * * * | {"name":"ota.discover","data":{"source":"booking_coleta","destination":"tiradentes"},"opts":{"removeOnComplete":{"count":200},"removeOnFail":{"count":500},"attempts":3,"backoff":{"type":"exponential","delay":1800000}}}",
        "source-booking | price__booking_coleta__tiradentes | 0 6 * * * | {"name":"price.collect","data":{"source":"booking_coleta","destination":"tiradentes"},"opts":{"removeOnComplete":{"count":200},"removeOnFail":{"count":500},"attempts":3,"backoff":{"type":"exponential","delay":900000}}}",
        "source-booking | media__daily__tiradentes | 0 5 * * * | {"name":"media.ingest","data":{"destination":"tiradentes"},"opts":{"removeOnComplete":{"count":200},"removeOnFail":{"count":500},"attempts":3,"backoff":{"type":"exponential","delay":300000}}}",
        "source-booking | subida | ota.discover {"source":"booking_coleta","destination":"tiradentes"} {"removeOnComplete":{"count":200},"removeOnFail":{"count":500},"attempts":3,"backoff":{"type":"exponential","delay":1800000},"deduplication":{"id":"discover__booking_coleta__tiradentes__catchup"}}",
        "source-booking | subida | ota.verify {"source":"booking_coleta","destination":"tiradentes"} {"removeOnComplete":{"count":200},"removeOnFail":{"count":500},"attempts":3,"backoff":{"type":"exponential","delay":900000},"deduplication":{"id":"verify__booking_coleta__tiradentes__catchup"}}",
        "source-booking | subida | price.collect {"source":"booking_coleta","destination":"tiradentes"} {"removeOnComplete":{"count":200},"removeOnFail":{"count":500},"attempts":3,"backoff":{"type":"exponential","delay":900000},"deduplication":{"id":"price__booking_coleta__tiradentes__catchup"}}",
        "source-booking | subida | media.ingest {"destination":"tiradentes"} {"removeOnComplete":{"count":200},"removeOnFail":{"count":500},"attempts":3,"backoff":{"type":"exponential","delay":300000},"delay":0,"deduplication":{"id":"media__tiradentes","keepLastIfActive":true}}",
        "source-airbnb | verify__airbnb_coleta__tiradentes | 30 4 * * * | {"name":"ota.verify","data":{"source":"airbnb_coleta","destination":"tiradentes"},"opts":{"removeOnComplete":{"count":200},"removeOnFail":{"count":500},"attempts":3,"backoff":{"type":"exponential","delay":900000}}}",
        "source-airbnb | discover__airbnb_coleta__tiradentes | 0 2 * * * | {"name":"ota.discover","data":{"source":"airbnb_coleta","destination":"tiradentes"},"opts":{"removeOnComplete":{"count":200},"removeOnFail":{"count":500},"attempts":3,"backoff":{"type":"exponential","delay":1800000}}}",
        "source-airbnb | price__airbnb_coleta__tiradentes | 0 6 * * * | {"name":"price.collect","data":{"source":"airbnb_coleta","destination":"tiradentes"},"opts":{"removeOnComplete":{"count":200},"removeOnFail":{"count":500},"attempts":3,"backoff":{"type":"exponential","delay":900000}}}",
        "source-airbnb | subida | ota.discover {"source":"airbnb_coleta","destination":"tiradentes"} {"removeOnComplete":{"count":200},"removeOnFail":{"count":500},"attempts":3,"backoff":{"type":"exponential","delay":1800000},"deduplication":{"id":"discover__airbnb_coleta__tiradentes__catchup"}}",
        "source-airbnb | subida | ota.verify {"source":"airbnb_coleta","destination":"tiradentes"} {"removeOnComplete":{"count":200},"removeOnFail":{"count":500},"attempts":3,"backoff":{"type":"exponential","delay":900000},"deduplication":{"id":"verify__airbnb_coleta__tiradentes__catchup"}}",
        "source-airbnb | subida | price.collect {"source":"airbnb_coleta","destination":"tiradentes"} {"removeOnComplete":{"count":200},"removeOnFail":{"count":500},"attempts":3,"backoff":{"type":"exponential","delay":900000},"deduplication":{"id":"price__airbnb_coleta__tiradentes__catchup"}}",
        "measure | measure__daily__tiradentes | 30 5 * * * | {"name":"measure.route","data":{"destination":"tiradentes"},"opts":{"removeOnComplete":{"count":200},"removeOnFail":{"count":500},"attempts":3,"backoff":{"type":"exponential","delay":300000}}}",
        "measure | measure__refresh__tiradentes | 0 3 1 * * | {"name":"measure.route","data":{"destination":"tiradentes","refresh":true},"opts":{"removeOnComplete":{"count":200},"removeOnFail":{"count":500},"attempts":3,"backoff":{"type":"exponential","delay":300000}}}",
        "measure | subida | measure.route {"destination":"tiradentes"} {"removeOnComplete":{"count":200},"removeOnFail":{"count":500},"attempts":3,"backoff":{"type":"exponential","delay":300000},"delay":0,"deduplication":{"id":"measure__tiradentes","keepLastIfActive":true}}",
        "describe | describe__daily__tiradentes | 0 6 * * * | {"name":"describe.property","data":{"destination":"tiradentes"},"opts":{"removeOnComplete":{"count":200},"removeOnFail":{"count":500},"attempts":3,"backoff":{"type":"exponential","delay":300000}}}",
        "describe | subida | describe.property {"destination":"tiradentes"} {"removeOnComplete":{"count":200},"removeOnFail":{"count":500},"attempts":3,"backoff":{"type":"exponential","delay":300000},"delay":0,"deduplication":{"id":"describe__tiradentes","keepLastIfActive":true}}",
        "reviews | reviews__daily__tiradentes | 0 7 * * * | {"name":"reviews.refresh","data":{"destination":"tiradentes"},"opts":{"removeOnComplete":{"count":200},"removeOnFail":{"count":500},"attempts":3,"backoff":{"type":"exponential","delay":1800000}}}",
        "reviews | subida | reviews.refresh {"destination":"tiradentes"} {"removeOnComplete":{"count":200},"removeOnFail":{"count":500},"attempts":3,"backoff":{"type":"exponential","delay":1800000},"deduplication":{"id":"reviews__daily__tiradentes__catchup"}}",
        "news | news__daily__tiradentes | 20 7 * * * | {"name":"news.daily","data":{"destination":"tiradentes"},"opts":{"removeOnComplete":{"count":200},"removeOnFail":{"count":500},"attempts":3,"backoff":{"type":"exponential","delay":300000}}}",
        "news | subida | news.daily {"destination":"tiradentes","catchUp":true} {"removeOnComplete":{"count":200},"removeOnFail":{"count":500},"attempts":3,"backoff":{"type":"exponential","delay":300000},"deduplication":{"id":"news__daily__tiradentes__catchup"}}",
        "publish | publish__daily__tiradentes | 30 6 * * * | {"name":"publish.destination","data":{"destination":"tiradentes","reason":"rotina"},"opts":{"removeOnComplete":{"count":200},"removeOnFail":{"count":500},"attempts":5,"backoff":{"type":"exponential","delay":60000}}}",
        "publish | revalidate | 600000 ms | {"name":"publish.revalidate","data":{}}",
        "ops | notify | 60000 ms | {"name":"ops.notify","data":{},"opts":{"removeOnComplete":{"count":200},"removeOnFail":{"count":500}}}",
        "ops | subida | ops.notify {} {"removeOnComplete":{"count":200},"removeOnFail":{"count":500},"deduplication":{"id":"notify","keepLastIfActive":true}}",
      ]
    `);
  });
});

/** Um `destino.yaml` mínimo com os campos do teste. */
const parse = (extra: object) =>
  toDestinationConfig(
    destinationFileSchema.parse({
      destino: "x",
      nome: "Cidade X",
      municipios: [{ uf: "MG", nome: "Cidade X" }],
      inclinacao: { plano_ate_pct: 5, leve_ate_pct: 10 },
      ancoras: [],
      filtros: [],
      filtros_tempo: [],
      publicacao_minima: { fotos: 3, canais: 1 },
      ...extra,
    }),
  );

describe("coleta: desligada", () => {
  it("destino.yaml: ligada por padrão; outro valor é recusado", () => {
    expect(parse({})).not.toHaveProperty("collectionOff");
    expect(parse({ coleta: "ligada" })).toEqual(parse({}));
    expect(parse({ coleta: "desligada" }).collectionOff).toBe(true);
    expect(() => parse({ coleta: "off" })).toThrow();
  });

  it("a cidade desligada só mantém a publicação de conferência; a agenda de Tiradentes não muda", async () => {
    const alone = agenda(await boot(["tiradentes"]));
    const both = await boot(["tiradentes", MILAGRES]);
    expect(agenda(both, MILAGRES).length).toBeGreaterThan(1);
    expect(agenda(both, "tiradentes")).toEqual(agenda(await boot(["tiradentes"]), "tiradentes"));

    off.add(MILAGRES);
    const paused = await boot(["tiradentes", MILAGRES], { [QUEUES.sourceBooking]: [verifySchedulerId("booking_coleta", MILAGRES), verifySchedulerId("booking_coleta", "tiradentes")] });
    expect(agenda(paused, MILAGRES)).toEqual([expect.stringContaining(`publish | ${publishDailySchedulerId(MILAGRES)} | 30 6 * * *`)]);
    expect(agenda(paused).filter((l) => !l.includes(MILAGRES))).toEqual(alone);
    // O agendamento que existia antes de desligar sai do Redis; o de Tiradentes fica.
    expect(paused[QUEUES.sourceBooking]!.removed).toEqual([verifySchedulerId("booking_coleta", MILAGRES)]);
  });

  it("job que já estava na fila termina sem coletar; o das outras cidades roda", async () => {
    off.add(MILAGRES);
    const ran: string[] = [];
    const svc = (name: string) => ({ run: async (data: { destination: string }) => (ran.push(`${name} ${data.destination}`), { import: null, status: "fresh" }) }) as never;
    const alerts = {} as AlertService;
    const source = new BookingSourceProcessor(svc("verify"), svc("discover"), svc("media"), svc("prices"), alerts);
    const processors = [
      [source, JOBS.otaVerify, "verify"],
      [source, JOBS.otaDiscover, "discover"],
      [source, JOBS.mediaIngest, "media"],
      [source, JOBS.priceCollect, "prices"],
      [new MeasureProcessor(svc("measure"), alerts), JOBS.measureRoute, "measure"],
      [new DescribeProcessor(svc("describe"), alerts), JOBS.describeProperty, "describe"],
      [new ReviewsProcessor(svc("reviews"), alerts), JOBS.reviewsRefresh, "reviews"],
      [new NewsProcessor(svc("news"), alerts), JOBS.newsDaily, "news"],
    ] as const;
    const job = (name: string, destination: string) => ({ name, data: { destination }, attemptsStarted: 1 }) as unknown as Job;
    for (const [p, name] of processors) expect(await p.process(job(name, MILAGRES))).toEqual({ status: "collection_off" });
    expect(ran).toEqual([]);
    for (const [p, name] of processors) await p.process(job(name, "tiradentes"));
    expect(ran).toEqual(processors.map(([, , label]) => `${label} tiradentes`));
  });

  it("publicação com hospedagem nova não pede a descrição por IA da cidade desligada", async () => {
    off.add(MILAGRES);
    const describeQueue = fakeQueue();
    const none = fakeQueue() as unknown as Queue;
    const followUps = new FollowUpService({} as DatabaseService, config, none, none, none, describeQueue as unknown as Queue);
    await followUps.describe(MILAGRES);
    expect(describeQueue.added).toEqual([]);
    await followUps.describe("tiradentes");
    expect(describeQueue.added).toHaveLength(1);
  });
});

describe("descoberta: manual", () => {
  const discovery = (lines: string[]) => lines.filter((l) => l.includes(JOBS.otaDiscover));

  it("destino.yaml: automática por padrão; outro valor é recusado", () => {
    expect(parse({})).not.toHaveProperty("manualDiscovery");
    expect(parse({ descoberta: "automatica" })).toEqual(parse({}));
    expect(parse({ descoberta: "manual" }).manualDiscovery).toBe(true);
    expect(() => parse({ descoberta: "desligada" })).toThrow();
  });

  // Decisão do dono: Milagres abre com um primeiro lote. Mudou a decisão, mude aqui junto com o destino.yaml.
  it("na configuração do repositório, só Milagres está com a descoberta manual", () => {
    expect(listDestinationSlugs().filter((d) => loadDestinationConfig(d).manualDiscovery)).toEqual([MILAGRES]);
  });

  it("Milagres sai da descoberta e mantém todo o resto; a agenda de Tiradentes não muda", async () => {
    manual.add(MILAGRES);
    const both = await boot(["tiradentes", MILAGRES]);
    // O mesmo que Tiradentes, menos a descoberta das duas fontes e o Google Maps, que Milagres não liga.
    const expected = agenda(both, "tiradentes")
      .filter((l) => !l.includes(JOBS.otaDiscover) && !l.startsWith(`${QUEUES.reviews} |`))
      .map((l) => l.replaceAll("tiradentes", MILAGRES));
    expect(agenda(both, MILAGRES)).toEqual(expected);
    for (const job of [JOBS.otaVerify, JOBS.priceCollect, JOBS.mediaIngest, JOBS.newsDaily, JOBS.publishDestination]) expect(expected.some((l) => l.includes(job))).toBe(true);

    expect(discovery(agenda(both, "tiradentes"))).toHaveLength(4);
    expect(agenda(both).filter((l) => !l.includes(MILAGRES))).toEqual(agenda(await boot(["tiradentes"])));
  });

  it("primeira subida com a cidade recém-criada e varredura com o Redis vazio: nenhuma descoberta", async () => {
    manual.add(MILAGRES);
    for (const atBoot of [true, false]) {
      const lines = agenda(await boot([MILAGRES], {}, atBoot));
      expect(lines.length).toBeGreaterThan(1);
      expect(discovery(lines)).toEqual([]);
    }
  });

  it("o agendamento de descoberta que já estava no Redis sai na subida; o de Tiradentes fica", async () => {
    manual.add(MILAGRES);
    const ids = [discoverSchedulerId("booking_coleta", MILAGRES), discoverSchedulerId("booking_coleta", "tiradentes")];
    expect((await boot(["tiradentes", MILAGRES], { [QUEUES.sourceBooking]: ids }))[QUEUES.sourceBooking]!.removed).toEqual([ids[0]]);
  });
});
