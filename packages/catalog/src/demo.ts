import { loadDemoCatalog } from "@qe/content";
import { catalogAsOf, withCurrentListingData, type Property } from "@qe/domain";

/**
 * Módulo interno (fora dos `exports` do pacote): catálogo demo com rascunhos e com a validade
 * dos links, notas e cotações já aplicada (ver withCurrentListingData). O leitor público filtra só o publicado;
 * `./diagnostics` expõe tudo para o validador. O leitor do banco (F1) aplica a mesma regra de
 * validade com o relógio da requisição.
 */
export function loadDemoProperties(dest: string): Property[] {
  const catalog = loadDemoCatalog(dest);
  const asOf = catalogAsOf(catalog);
  return catalog.properties.map((p) => withCurrentListingData(p, asOf));
}
