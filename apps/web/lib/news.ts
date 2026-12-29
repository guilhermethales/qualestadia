import type { NewsPhoto, NewsStory } from "@qe/domain";
import type { listNews } from "@qe/content";
import { hasPhoto } from "./photos";

/** Dia de hoje em Brasília (AAAA-MM-DD). */
export const brasiliaDay = (now: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(now);

/** O Google só considera no sitemap de notícias as dos últimos 2 dias. */
export const isRecentNews = (date: string, today: string) => Date.parse(today) - Date.parse(date) <= 2 * 86_400_000;

/** Notícia para as páginas, venha do repositório ou do banco. */
export interface NewsItem {
  slug: string;
  title: string;
  description: string;
  lead: string;
  date: string;
  updated: string;
  photo?: NewsPhoto;
  sources: { titulo: string; url: string }[];
  /**
   * `mdx`: arquivo do repositório, revisado em PR. `sections`: texto puro do banco, escrito por IA a
   * partir de páginas de terceiros; nunca vai para o `<Mdx />`, que executa código.
   */
  body: { mdx: string } | { sections: NewsStory["sections"] };
}

/** Junta as duas origens e esconde as que ainda não chegaram ao dia. Endereço repetido: vale o arquivo. */
export function mergeNews(files: ReturnType<typeof listNews>, stories: NewsStory[], today: string): NewsItem[] {
  const written = files
    .filter((f) => f.frontmatter.publicar_em <= today)
    .map(({ slug, body, frontmatter: f }): NewsItem => ({
      slug,
      title: f.title,
      description: f.description,
      lead: f.resposta,
      date: f.publicar_em,
      // Conferida antes de sair: para o leitor, a revisão não pode ser anterior à publicação.
      updated: f.updated > f.publicar_em ? f.updated : f.publicar_em,
      photo: f.foto,
      sources: f.fontes,
      body: { mdx: body },
    }));
  const taken = new Set(files.map((f) => f.slug));
  const daily = stories.filter((s) => !taken.has(s.slug)).map(({ sections, photo, ...s }): NewsItem => ({
    ...s,
    // O banco guarda o caminho da foto; se ela foi renomeada ou apagada depois, a notícia sai sem foto.
    ...(photo && hasPhoto(photo.arquivo) ? { photo } : {}),
    body: { sections },
  }));
  return [...written, ...daily].sort((a, b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug));
}
