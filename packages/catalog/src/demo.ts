import { loadDemoCatalog } from "@qe/content";
import { catalogAsOf, withCurrentLinks, type Property } from "@qe/domain";

/**
 * Módulo interno (fora dos `exports` do pacote): catálogo demo com rascunhos e com a validade
 * dos links já aplicada (`expired`, ver withCurrentLinks). O leitor público filtra só o publicado;
 * `./diagnostics` expõe tudo para o validador. O leitor do banco (F1) aplica a mesma regra de
 * validade com o relógio da requisição.
 */
export function loadDemoProperties(dest: string): Property[] {
  const catalog = loadDemoCatalog(dest);
  const asOf = catalogAsOf(catalog);
  return catalog.properties.map((p) => withCurrentLinks(p, asOf));
}
