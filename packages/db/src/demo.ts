import type { DestinationCatalog } from "@qe/domain";
import { ensureDestination, publish, PublicationError, type AnyDatabase } from "./publish";

/**
 * Publica um catálogo fictício (`data/demo/<slug>.json`) como versão do destino (ADR-0026).
 * Só para banco local e testes: dados fictícios nunca entram no staging nem na produção
 * (ADR-0025). Rascunhos ficam de fora, como no pipeline real. Recusa se a versão no ar do
 * destino for de dados reais: o demo nunca substitui uma publicação real (checagem dentro da
 * transação da publicação, com o destino bloqueado).
 *
 * A data de referência é a de geração do JSON (meio-dia UTC, como `catalogAsOf`): o demo não
 * "vence" sozinho, igual ao modo JSON.
 */
export async function publishDemoCatalog(db: AnyDatabase, catalog: DestinationCatalog, name: string) {
  if (!catalog.isDemo) throw new PublicationError(`${catalog.destination}: publishDemoCatalog só aceita catálogo com isDemo: true`);
  await ensureDestination(db, catalog.destination, name);
  return publish(
    db,
    {
      destination: catalog.destination,
      isDemo: true,
      generatedAt: new Date(`${catalog.generatedAt}T12:00:00Z`),
      regions: catalog.regions,
      places: catalog.places,
      properties: catalog.properties.filter((p) => p.status === "published"),
      reason: "demo",
    },
    { refuseOverReal: true },
  );
}
