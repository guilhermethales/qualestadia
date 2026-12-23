import type { Metadata } from "next";
import type { Site } from "@qe/sites";

interface PageMeta {
  title: string;
  description: string;
  path: string;
  photo?: { arquivo: string; alt: string; largura: number; altura: number };
  /** Data do texto. Com ela, a página se apresenta como artigo. */
  updated?: string;
  /** Página abaixo do mínimo de resultados sai do índice (ADR-0020). */
  indexable?: boolean;
  /** Título sem o nome do site no fim. */
  absoluteTitle?: boolean;
}

/** Título, resumo, canonical e cartão de compartilhamento, iguais em todas as páginas. */
export function pageMetadata(site: Site, p: PageMeta): Metadata {
  const images = p.photo ? [{ url: p.photo.arquivo, alt: p.photo.alt, width: p.photo.largura, height: p.photo.altura }] : undefined;
  const shared = { title: p.title, description: p.description, ...(images ? { images } : {}) };
  const base = { ...shared, url: p.path, siteName: site.name, locale: "pt_BR" };
  return {
    title: p.absoluteTitle ? { absolute: p.title } : p.title,
    description: p.description,
    alternates: { canonical: p.path },
    openGraph: p.updated ? { ...base, type: "article", modifiedTime: p.updated } : { ...base, type: "website" },
    twitter: { ...shared, card: images ? "summary_large_image" : "summary" },
    // Nunca `robots: undefined`: isso apaga o noindex que o layout põe fora de produção.
    ...(p.indexable === false ? { robots: { index: false, follow: true } } : {}),
  };
}
