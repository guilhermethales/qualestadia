/** Foto com crédito, no formato dos arquivos de conteúdo (`cityPhoto` de `@qe/content`). */
export interface NewsPhoto {
  arquivo: string;
  alt: string;
  legenda?: string;
  largura: number;
  altura: number;
  credito: string;
  licenca: string;
  licenca_url?: string;
  fonte: string;
}

/**
 * Notícia do dia como vai para o banco e o site (ADR-0038). Só texto puro, em parágrafos: o texto vem
 * de um modelo que leu páginas de terceiros e nunca passa pelo renderizador de MDX, que executa código.
 */
export interface NewsStory {
  slug: string;
  title: string;
  description: string;
  /** O fato em uma ou duas frases. */
  lead: string;
  /** Dia da publicação e da última revisão (AAAA-MM-DD, Brasília). */
  date: string;
  updated: string;
  sections: { title: string | null; paragraphs: string[] }[];
  photo?: NewsPhoto;
  sources: { titulo: string; url: string }[];
}
