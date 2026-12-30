import { loadDestinationConfig } from "@qe/content";
import { createDb } from "@qe/db";
import { createLlmClient, providerKeysFromEnv } from "@qe/llm";
import { dataForSeoReader, decidePlace, loadReviewGuide, paidReadingBlock, pendingPlaces, refreshReviews } from "@qe/reviews";

function database(command: string) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error(`${command} exige DATABASE_URL (usuário qe_worker).`);
  return createDb(url, { max: 4, prepare: true });
}

/**
 * `pnpm qe reviews <destino> [--fast] [--dry-run]`: nota, total e comentários do Google Maps e o resumo por
 * IA (ADR-0033). Só busca quem falta e relê quem tem 15 dias ou mais. `--fast` usa a fila prioritária da
 * DataForSEO (minutos em vez de até 45 min, pelo dobro do preço). Exige DATABASE_URL (qe_worker),
 * DATAFORSEO_LOGIN, DATAFORSEO_PASSWORD e OPENROUTER_API_KEY; a prévia, só DATABASE_URL. Recusa o banco do
 * staging, menos na prévia: banco remoto só com QE_ENV=production (`paidReadingBlock`).
 */
export async function reviewsCommand(args: string[]) {
  const dryRun = args.includes("--dry-run");
  const [destination] = args.filter((a) => !a.startsWith("--"));
  if (!destination) throw new Error("uso: pnpm qe reviews <destino> [--fast] [--dry-run]");
  const block = dryRun || !process.env.DATABASE_URL ? null : paidReadingBlock();
  if (block)
    throw new Error(
      `reviews recusado: ${block}. A leitura do Google Maps é paga e só roda na produção (ADR-0025), que pagaria de novo pelos mesmos dados. Para ver o que seria lido, use --dry-run; na produção, rode com QE_ENV=production.`,
    );
  const { DATAFORSEO_LOGIN: login, DATAFORSEO_PASSWORD: password, OPENROUTER_API_KEY: llmKey } = process.env;
  if (!dryRun && (!login || !password || !llmKey)) throw new Error("reviews exige DATAFORSEO_LOGIN, DATAFORSEO_PASSWORD e OPENROUTER_API_KEY (a prévia com --dry-run dispensa).");
  const { db, client } = database("reviews");
  try {
    const log = console.log;
    const r = await refreshReviews(db, {
      config: loadDestinationConfig(destination),
      guide: loadReviewGuide(),
      ...(dryRun ? {} : { google: dataForSeoReader({ login: login!, password: password!, fast: args.includes("--fast"), log }), llm: createLlmClient({ keys: providerKeysFromEnv(), log }) }),
      dryRun,
      log,
    });
    console.log(`${destination}: ${r.enrolled} hospedagens procuradas no Google Maps, de ${r.candidates} que podem entrar`);
    const p = r.planned;
    console.log(`  ${dryRun ? "a fazer" : "feito"}: ${p.lookups} buscas, ${p.checks} conferências de nota, ${p.fullReads} leituras completas, ${p.summaries} resumos`);
    if (dryRun) {
      if (p.lookups) console.log("  as leituras das hospedagens novas só se sabem depois da busca");
      return;
    }
    console.log(`  busca: ${r.matched} achadas, ${r.pending.length} para confirmar, ${r.notFound} fora do Maps`);
    console.log(`  resumos: ${r.summaries.approved} aprovados, ${r.summaries.rejected} reprovados, ${r.summaries.insufficient} com comentários de menos`);
    console.log(`  falhas: ${r.failed} · custo: US$ ${r.googleUsd.toFixed(4)} (DataForSEO) + US$ ${r.llmUsd.toFixed(4)} (IA)`);
    if (r.stopped) console.log(`  ! parou antes do fim: ${r.stopped}`);
    if (r.pending.length) console.log(`para confirmar: pnpm qe reviews:match ${destination}`);
    if (r.changed) console.log(`para levar ao site: pnpm qe publish ${destination}`);
  } finally {
    await client.end();
  }
}

/** `pnpm qe reviews:match <destino> [<slug> sim|nao]`: lista os lugares do Google a confirmar, ou decide um. */
export async function reviewsMatchCommand(args: string[]) {
  const [destination, slug, answer] = args;
  if (!destination || (slug && answer !== "sim" && answer !== "nao")) throw new Error("uso: pnpm qe reviews:match <destino> [<slug> sim|nao]");
  const { db, client } = database("reviews:match");
  try {
    if (slug) {
      await decidePlace(db, destination, slug, answer === "sim");
      console.log(answer === "sim" ? `${slug}: ligada. A leitura vem na próxima rodada: pnpm qe reviews ${destination}` : `${slug}: recusada.`);
      return;
    }
    const rows = await pendingPlaces(db, destination);
    if (!rows.length) console.log("nada a confirmar");
    for (const p of rows)
      console.log(`${p.slug}\n  nossa: ${p.name}\n  Google: ${p.title} (${p.category ?? "sem categoria"}), nome ${Math.round((p.similarity ?? 0) * 100)}% parecido, a ${p.distanceM ?? "?"} m\n  https://www.google.com/maps/place/?q=place_id:${p.placeId}`);
  } finally {
    await client.end();
  }
}
