import { z } from "zod";
import type { AttributeDefinition } from "@qe/domain";

/**
 * Mapa de comodidades das plataformas para atributos (`data/fontes/comodidades.yaml`, ADR-0017).
 * Comodidade listada → `yes`; ausente → nada. "Não" só pela lista do que o anúncio diz não oferecer
 * (Airbnb, anúncio da hospedagem inteira) e pelas regras da casa do Booking (pets, ADR-0039).
 */
export const amenityMapFileSchema = z
  .object({
    comodidades: z.array(
      z
        .object({
          atributo: z.string(),
          texto: z.string().refine((s) => {
            try {
              new RegExp(s);
              return true;
            } catch {
              return false;
            }
          }, "expressão regular inválida"),
          valor: z.string().optional(),
        })
        .strict(),
    ),
    estacionamento: z.object({ no_local: z.string(), privativo_proximo: z.string(), na_rua_ou_proximo: z.string() }).strict(),
  })
  .strict();

export type AmenityMapFile = z.infer<typeof amenityMapFileSchema>;

/**
 * Tira só os acentos (marcas combinantes). `stripAccents` de `@qe/domain` tira todo caractere
 * "diacrítico" do Unicode, inclusive `^` e `` ` ``, o que quebraria as expressões regulares.
 */
const unaccent = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

export interface AmenityMap {
  rules: { attribute: string; pattern: RegExp; value?: string }[];
  parking: { on_site: string; private_nearby: string; street_or_nearby: string };
}

export function toAmenityMap(file: AmenityMapFile): AmenityMap {
  return {
    // Sem acento dos dois lados: "Piscina climatizada" e "piscina climatizada" casam igual.
    rules: file.comodidades.map((c) => ({ attribute: c.atributo, pattern: new RegExp(unaccent(c.texto), "i"), value: c.valor })),
    parking: { on_site: file.estacionamento.no_local, private_nearby: file.estacionamento.privativo_proximo, street_or_nearby: file.estacionamento.na_rua_ou_proximo },
  };
}

/** Atributos (`chave` → valor) afirmados pelas comodidades de um anúncio. */
export function amenityAttributes(map: AmenityMap, amenities: string[]): Map<string, string | undefined> {
  const out = new Map<string, string | undefined>();
  const texts = amenities.map((a) => unaccent(a.trim()));
  for (const r of map.rules)
    if (texts.some((t) => r.pattern.test(t))) out.set(r.attribute, r.value);
  return out;
}

/**
 * Atributos que o anúncio diz **não** ter (lista "não oferecido" do Airbnb, ADR-0017). Só regras sem
 * valor, ou seja, atributos sim/não: "não oferecido" não diz qual valor de um enum falta.
 */
export function notOfferedAttributes(map: AmenityMap, notOffered: string[]): string[] {
  const texts = notOffered.map((a) => unaccent(a.trim()));
  return [...new Set(map.rules.filter((r) => r.value === undefined && texts.some((t) => r.pattern.test(t))).map((r) => r.attribute))];
}

/** Problemas do mapa contra o catálogo: atributo inexistente, escopo de quarto, valor de enum. */
export function checkAmenityMap(map: AmenityMap, defs: AttributeDefinition[]): string[] {
  const byKey = new Map(defs.map((d) => [d.key, d]));
  const problems: string[] = [];
  const checkValue = (where: string, key: string, value: string | undefined) => {
    const d = byKey.get(key);
    if (!d) return problems.push(`${where}: atributo "${key}" não existe em data/atributos.yaml`);
    if (d.scope !== "property" && d.scope !== "location")
      return problems.push(`${where}: "${key}" tem escopo ${d.scope}; o anúncio só afirma atributos da hospedagem ou do entorno`);
    if (d.valueType === "enum" && !d.enumValues?.some((v) => v.value === value))
      return problems.push(`${where}: valor "${value ?? ""}" não existe em ${key}`);
    if (d.valueType !== "enum" && value !== undefined) return problems.push(`${where}: ${key} não é enum; tire o valor`);
    if (d.valueType === "number") return problems.push(`${where}: ${key} é número; o anúncio não informa o valor`);
  };
  map.rules.forEach((r, i) => checkValue(`comodidades[${i}]`, r.attribute, r.value));
  checkValue("estacionamento.no_local", "estacionamento", map.parking.on_site);
  checkValue("estacionamento.privativo_proximo", "estacionamento", map.parking.private_nearby);
  checkValue("estacionamento.na_rua_ou_proximo", "estacionamento", map.parking.street_or_nearby);
  return problems;
}
