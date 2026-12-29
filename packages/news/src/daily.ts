import { and, desc, eq } from "drizzle-orm";
import { listNews, listTours, loadGuideHome } from "@qe/content";
import { schema, type AnyDatabase } from "@qe/db";
import { slugify, type DestinationConfig, type NewsPhoto, type NewsStory } from "@qe/domain";
import type { LlmClient } from "@qe/llm";
import type { FoundPage, NewsPage, NewsReader } from "./reader";
import { writeStory, type NewsGuide } from "./write";

/** Página mais velha que isto não é notícia. */
const MAX_AGE_DAYS = 5;
const MAX_PAGES = 12;
/** Títulos já publicados que o modelo recebe, para não repetir. */
const RECENT = 40;
const DAY_MS = 86_400_000;
const shiftDay = (day: string, by: number) => new Date(Date.parse(day) + by * DAY_MS).toISOString().slice(0, 10);

export const brasiliaDay = (now: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(now);

export interface DailyNewsOptions {
  config: DestinationConfig;
  guide: NewsGuide;
  reader: NewsReader;
  llm: LlmClient;
  now?: Date;
  /** Escreve e confere, sem gravar. */
  dryRun?: boolean;
  log?: (line: string) => void;
}

export interface DailyNewsReport {
  /**
   * `scheduled`: há notícia com data marcada para hoje; `already`: a de hoje já está no banco;
   * `rest`: dia de folga, há notícia a menos de `everyDays` dias, já publicada ou com data marcada;
   * `published`: escrita agora; `nothing`: sem fato novo; `rejected`: não passou na conferência.
   */
  status: "scheduled" | "already" | "rest" | "published" | "nothing" | "rejected";
  day: string;
  story?: NewsStory;
  found: number;
  read: number;
  reasons: string[];
  costUsd: number;
}

function cityPhotos(destination: string): NewsPhoto[] {
  const all = [...(loadGuideHome(destination)?.frontmatter.fotos ?? []), ...listTours(destination).flatMap((t) => t.frontmatter.foto ?? [])];
  return [...new Map(all.map((p) => [p.arquivo, p])).values()];
}

/** Endereço curto, sem cortar palavra no meio. */
export function shortSlug(title: string): string {
  // `slugify` corta em 60 caracteres: junta palavras até antes desse limite.
  let slug = "";
  for (const [i] of title.split(/\s+/).entries()) {
    const next = slugify(title.split(/\s+/).slice(0, i + 1).join(" "));
    if (next.length >= 60) break;
    slug = next;
  }
  return slug || slugify(title);
}

/** Quantas vezes o texto fala da cidade; rua, avenida ou escola com o mesmo nome não conta. */
export function cityMentions(text: string, city: string): number {
  const name = city.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return [...text.matchAll(new RegExp(`(?<!(?:rua|avenida|av\\.|praça|largo|escola|colégio|rodovia|palácio|viaduto|bairro|jardim|feriado de|dia de)\\s)(?<!\\p{L})${name}(?!\\p{L})`, "giu"))].length;
}

/** Uma página por endereço, da mais nova para a mais antiga, que cite a cidade e ainda não tenha virado notícia. */
async function findPages(opts: DailyNewsOptions, queries: string[], day: string, used: Set<string>): Promise<{ found: number; pages: NewsPage[] }> {
  const log = opts.log ?? (() => {});
  const results = await Promise.allSettled(queries.map((q) => opts.reader.search(q)));
  results.forEach((r, i) => r.status === "rejected" && log(`busca "${queries[i]}" falhou: ${(r.reason as Error).message}`));
  if (results.every((r) => r.status === "rejected")) throw new Error("news.daily: every news search failed");
  const oldest = new Date(Date.parse(day) - MAX_AGE_DAYS * DAY_MS).toISOString().slice(0, 10);
  const fresh = new Map<string, FoundPage>();
  for (const p of results.flatMap((r) => (r.status === "fulfilled" ? r.value : []))) if (p.date >= oldest && !used.has(p.url) && !/previs[aã]o do tempo/i.test(p.title)) fresh.set(p.url, p);
  const picked = [...fresh.values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, MAX_PAGES);
  const pages = (await Promise.all(picked.map((p) => opts.reader.read(p)))).filter((p): p is NewsPage => p !== null && !used.has(p.url));
  // Página que só cita a cidade de passagem (lista de destinos, notícia de outro lugar) gasta leitura à toa.
  const name = opts.config.name;
  return { found: fresh.size, pages: pages.filter((p) => cityMentions(p.title, name) > 0 || cityMentions(p.text, name) > 2) };
}

/**
 * `news.daily` (ADR-0038): no máximo uma notícia a cada `everyDays` dias por destino (padrão 2: dia sim, dia não). A do dia pode ser um arquivo com
 * data marcada (`content/<destino>/noticias/`); sem ele, procura, escreve, confere e grava em `pub.news`.
 */
export async function publishDailyNews(db: AnyDatabase, opts: DailyNewsOptions): Promise<DailyNewsReport> {
  const { config } = opts;
  const now = opts.now ?? new Date();
  const day = brasiliaDay(now);
  const report: DailyNewsReport = { status: "nothing", day, found: 0, read: 0, reasons: [], costUsd: 0 };
  if (!config.news) throw new Error(`${config.slug}: destino.yaml has no "noticias"`);

  const written = listNews(config.slug);
  if (written.some((n) => n.frontmatter.publicar_em === day)) return { ...report, status: "scheduled" };
  const { pubNews } = schema;
  // Com as retiradas: o fato de uma notícia que saiu do ar também não volta.
  const past = await db.select({ day: pubNews.day, data: pubNews.data }).from(pubNews).where(eq(pubNews.destination, config.slug)).orderBy(desc(pubNews.day)).limit(200);
  if (past.some((p) => p.day === day)) return { ...report, status: "already" };
  const near = Array.from({ length: config.news.everyDays - 1 }, (_, i) => [shiftDay(day, -i - 1), shiftDay(day, i + 1)]).flat();
  if (past.some((p) => near.includes(p.day)) || written.some((n) => near.includes(n.frontmatter.publicar_em))) return { ...report, status: "rest" };

  const used = new Set(past.flatMap((p) => p.data.sources.map((s) => s.url)));
  const { found, pages } = await findPages(opts, config.news.queries, day, used);
  report.found = found;
  report.read = pages.length;
  if (pages.length < 2) return { ...report, reasons: ["menos de 2 páginas novas sobre a cidade"] };

  const photos = cityPhotos(config.slug);
  // Inclui as com data marcada para os próximos dias: a de hoje não pode adiantar o assunto delas.
  const titles = [...written.map((n) => ({ day: n.frontmatter.publicar_em, title: n.frontmatter.title })), ...past.map((p) => ({ day: p.day, title: p.data.title }))];
  const r = await writeStory(opts.llm, opts.guide, {
    city: config.name,
    uf: config.municipalities[0]?.uf ?? "",
    today: day,
    pages,
    published: titles.sort((a, b) => b.day.localeCompare(a.day)).slice(0, RECENT).map((t) => t.title),
    photos: photos.map((p) => p.alt),
  });
  report.costUsd = r.usage.costUsd;
  if (r.status !== "approved") return { ...report, status: r.status, reasons: r.problems };

  const d = r.draft;
  const photo = photos[d.foto - 1];
  const taken = new Set([...written.map((n) => n.slug), ...past.map((p) => p.data.slug)]);
  const base = shortSlug(d.titulo);
  const story: NewsStory = {
    slug: taken.has(base) ? `${base}-${day}` : base,
    title: d.titulo.trim(),
    description: d.descricao.trim(),
    lead: d.lide.trim(),
    date: day,
    updated: day,
    sections: d.secoes.map((s) => ({ title: s.titulo.trim() || null, paragraphs: s.paragrafos.map((p) => p.trim()).filter(Boolean) })),
    ...(photo ? { photo } : {}),
    sources: [...new Set(d.fontes)].flatMap((n) => {
      const p = pages[n - 1];
      return p ? [{ titulo: `${new URL(p.url).hostname.replace(/^www\./, "")}: ${p.title}`, url: p.url }] : [];
    }),
  };
  if (!opts.dryRun) {
    const saved = await db.insert(pubNews).values({ destination: config.slug, slug: story.slug, day, data: story, model: r.model }).onConflictDoNothing().returning({ id: pubNews.id });
    // Dois workers no mesmo deploy: vale a primeira.
    if (!saved.length) return { ...report, status: "already" };
  }
  return { ...report, status: "published", story };
}

/** Tira uma notícia do dia do site. `false`: não há notícia no ar com esse endereço. */
export async function withdrawNews(db: AnyDatabase, destination: string, slug: string, now = new Date()): Promise<boolean> {
  const { pubNews } = schema;
  const rows = await db.update(pubNews).set({ withdrawnAt: now }).where(and(eq(pubNews.destination, destination), eq(pubNews.slug, slug))).returning({ id: pubNews.id });
  return rows.length > 0;
}
