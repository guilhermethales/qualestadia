import { z } from "zod";
import { cityPhoto } from "./schemas";

/**
 * Quiz de viagem (`data/destinos/<slug>/quiz.yaml`, ADR-0048): as cartas de "quero" e "passo", as paradas
 * que podem entrar no roteiro e o que cada resposta pede da hospedagem. A lógica é uma só para todas as
 * cidades (`apps/web/lib/quiz*.ts`); aqui fica o que muda. Modelo comentado em `templates/quiz.yaml`.
 */

export const QUIZ_COMPANY = ["sozinho", "casal", "familia", "amigos"] as const;
export type QuizCompany = (typeof QUIZ_COMPANY)[number];

/** Na ordem da semana. */
export const WEEKDAYS = ["segunda", "terca", "quarta", "quinta", "sexta", "sabado", "domingo"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export const QUIZ_PHASES = ["jeito", "passeios", "dormir"] as const;
export type QuizPhase = (typeof QUIZ_PHASES)[number];

/** Ilustrações prontas (`apps/web/components/quiz/scenes.tsx`), para o que não tem foto da cidade. */
export const QUIZ_SCENES = ["carro", "cachoeira", "orgao", "lanterna", "panela", "jantar", "moedas", "refugio", "banheira", "piscina", "lareira", "cachorro", "casa", "churrasco", "moto"] as const;
export type QuizScene = (typeof QUIZ_SCENES)[number];

export const PERIODS = ["manha", "tarde", "noite"] as const;
export type Period = (typeof PERIODS)[number];

/** Sem hífen: o id entra no endereço do roteiro, separado por hífens. */
const cardId = z.string().regex(/^[a-z]+$/, "só letras minúsculas, sem hífen nem acento");
const weekdays = z.array(z.enum(WEEKDAYS)).min(1);

/** Tudo o que estiver preenchido precisa valer. `nao`: a pessoa passou a carta ou nem chegou a vê-la. */
const condition = z
  .object({
    sim: z.array(cardId).optional(),
    nao: z.array(cardId).optional(),
    quem: z.array(z.enum(QUIZ_COMPANY)).optional(),
    dias_min: z.number().int().min(2).max(5).optional(),
    /** A viagem inclui ao menos um destes dias da semana. */
    inclui: weekdays.optional(),
  })
  .strict()
  .refine((c) => Object.keys(c).length > 0, "condição vazia");
/** Uma condição, ou uma lista em que basta uma valer. */
const when = z.union([condition, z.array(condition).min(2)]).optional();
export type QuizCondition = z.infer<typeof condition>;
export type QuizWhen = z.infer<typeof when>;

const card = z
  .object({
    id: cardId,
    fase: z.enum(QUIZ_PHASES),
    pergunta: z.string().min(5).max(70).endsWith("?"),
    apoio: z.string().max(110).optional(),
    /** Aparece por um instante depois do "quero": um fato útil ou uma confirmação curta. */
    reacao: z.string().max(110).optional(),
    quando: when,
    /** Uma das três: a foto do passeio, uma foto da cidade ou uma ilustração pronta. */
    foto_de: z.string().optional(),
    foto: cityPhoto.optional(),
    cena: z.enum(QUIZ_SCENES).optional(),
  })
  .strict()
  .refine((c) => [c.foto_de, c.foto, c.cena].filter(Boolean).length === 1, { path: ["foto_de"], message: "informe só um: foto_de, foto ou cena" });

const open = z.union([z.literal("todos"), weekdays]);

const stop = z
  .object({
    id: cardId,
    /** Slug do passeio: nome, foto, duração, entrada e aviso de trilha saem da ficha dele. */
    passeio: z.string().optional(),
    /** Parada sem ficha própria (um jantar, por exemplo). */
    titulo: z.string().max(60).optional(),
    link: z.string().startsWith("/").optional(),
    /** Ilustração, quando a ficha não tem foto ou outra imagem diz melhor. */
    cena: z.enum(QUIZ_SCENES).optional(),
    quando: when,
    /** Em que períodos e dias da semana dá para ir. */
    abre: z.object({ manha: open.optional(), tarde: open.optional(), noite: open.optional() }).strict().refine((o) => Object.keys(o).length > 0, "informe ao menos um período"),
    /** Cada período comporta 2: 1 = até umas duas horas; 2 = o período todo. */
    tamanho: z.union([z.literal(1), z.literal(2)]).default(1),
    /** Quanto avança no período seguinte. */
    emenda: z.union([z.literal(0), z.literal(1), z.literal(2)]).default(0),
    /** O que fica quando não cabe tudo. Padrão 10. */
    peso: z.number().positive().default(10),
    prefere: weekdays.optional(),
    /** Paradas que não cabem no mesmo dia que esta (horários que batem). */
    evita: z.array(cardId).default([]),
    /** Só ocupa período vazio; não conta como pedido da pessoa. */
    preenche: z.boolean().default(false),
    texto: z.string().min(20).max(420),
    adendos: z.array(z.object({ quando: when, dias: weekdays.optional(), texto: z.string().min(10).max(260) }).strict()).default([]),
  })
  .strict()
  .refine((s) => !!s.passeio !== !!s.titulo, { path: ["titulo"], message: "informe passeio ou titulo, só um deles" });

const wish = z
  .object({
    id: cardId,
    quando: when,
    /** Como o pedido aparece na lista do cartão ("Banheira"). */
    rotulo: z.string().min(3).max(50),
    peso: z.number().positive().default(1),
    /** Vem antes de tudo na escolha; quem diz "não" fica de fora. */
    essencial: z.boolean().default(false),
    /** Basta um valer. `comodidade`: expressão regular sobre a lista de comodidades do anúncio. */
    aceita: z
      .object({
        filtros: z.array(z.string()).optional(),
        a_pe_min: z.number().int().positive().optional(),
        regioes: z.array(z.string()).optional(),
        comodidade: z.string().optional(),
        /** Diária no terço mais barato do mesmo tipo (pousadas e hotéis; casas e chalés). */
        diaria_baixa: z.literal(true).optional(),
      })
      .strict()
      .refine((o) => Object.keys(o).length > 0, "informe ao menos um critério"),
  })
  .strict();

const profile = z.object({ nome: z.string().min(3).max(40), frase: z.string().min(20).max(160), cartas: z.array(cardId) }).strict();

type Refs = { sim?: string[]; nao?: string[] };
const refsOf = (w: QuizWhen): string[] => (w ? [w].flat() : []).flatMap((c: Refs) => [...(c.sim ?? []), ...(c.nao ?? [])]);

export const quizFileSchema = z
  .object({
    titulo: z.string().min(10).max(80),
    descricao: z.string().min(30).max(170),
    chamada: z.string().min(10).max(70),
    intro: z.string().min(20).max(200),
    foto: cityPhoto,
    cartas: z.array(card).min(5).max(40),
    paradas: z.array(stop).min(3),
    /** Texto de um período sem nada marcado. */
    livre: z.string().min(20).max(200),
    hospedagem: z.array(wish).min(1),
    /** Vence o de maior proporção de cartas aceitas; `cartas: []` é o padrão. */
    perfis: z.array(profile).min(2),
  })
  .strict()
  .superRefine((q, ctx) => {
    const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
    const seen = new Set<string>();
    q.cartas.forEach((c, i) => {
      // Só carta anterior: assim a ordem das perguntas nunca depende do que ainda não foi respondido.
      for (const r of refsOf(c.quando)) if (!seen.has(r)) issue(["cartas", i, "quando"], `"${r}" precisa ser uma carta anterior a "${c.id}"`);
      if (seen.has(c.id)) issue(["cartas", i, "id"], `id repetido: ${c.id}`);
      seen.add(c.id);
    });
    const known = (path: (string | number)[], ids: string[]) => ids.forEach((r) => !seen.has(r) && issue(path, `carta desconhecida "${r}"`));
    q.paradas.forEach((s, i) => known(["paradas", i], [...refsOf(s.quando), ...s.adendos.flatMap((a) => refsOf(a.quando))]));
    const stops = new Set(q.paradas.map((s) => s.id));
    q.paradas.forEach((s, i) => s.evita.forEach((e) => !stops.has(e) && issue(["paradas", i, "evita"], `parada desconhecida "${e}"`)));
    q.hospedagem.forEach((w, i) => {
      known(["hospedagem", i, "quando"], refsOf(w.quando));
      try {
        if (w.aceita.comodidade) new RegExp(w.aceita.comodidade, "i");
      } catch {
        issue(["hospedagem", i, "aceita", "comodidade"], "expressão regular inválida");
      }
    });
    q.perfis.forEach((p, i) => known(["perfis", i, "cartas"], p.cartas));
    if (!q.perfis.some((p) => p.cartas.length === 0)) issue(["perfis"], "falta o perfil padrão, com cartas: []");
    for (const key of ["paradas", "hospedagem"] as const)
      if (new Set(q[key].map((x) => x.id)).size !== q[key].length) issue([key], "id repetido");
  });

export type Quiz = z.infer<typeof quizFileSchema>;
export type QuizCard = Quiz["cartas"][number];
export type QuizStop = Quiz["paradas"][number];
export type QuizWish = Quiz["hospedagem"][number];
