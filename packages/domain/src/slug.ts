import { stripAccents } from "./matching";

/**
 * Slug de URL a partir do nome (ADR-0029): minúsculas, sem acento, palavras separadas por hífen,
 * até 60 caracteres. O slug é só URL; o ID da hospedagem é o uuid.
 */
export function slugify(name: string): string {
  return (
    stripAccents(name.toLowerCase())
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60)
      .replace(/-+$/, "") || "hospedagem"
  );
}

/**
 * O slug ainda corresponde ao nome: é o slug do nome ou ele com o sufixo de colisão
 * (`pousada-do-largo-2`). Nome "Pousada 2" com slug `pousada-2` também corresponde.
 */
export function slugMatchesName(slug: string, name: string): boolean {
  const base = slugify(name);
  return slug === base || new RegExp(`^${base}-\\d+$`).test(slug);
}

/**
 * Categoria da unidade inteira de um anúncio do Booking (casa, chalé), com as camas de cada quarto
 * (ADR-0039): `booking-<id do anúncio>`. Não tem link próprio: o link do anúncio é o da hospedagem.
 */
export const bookingUnitSlug = (externalId: string) => `booking-${externalId}`;
export const isBookingUnitSlug = (slug: string) => slug.startsWith("booking-");

/** Primeiro slug livre a partir do nome: `base`, `base-2`, `base-3`… */
export function uniqueSlug(name: string, taken: ReadonlySet<string>): string {
  const base = slugify(name);
  let slug = base;
  for (let i = 2; taken.has(slug); i++) slug = `${base}-${i}`;
  return slug;
}
