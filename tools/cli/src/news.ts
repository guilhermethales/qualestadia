import { loadDestinationConfig } from "@qe/content";
import { createDb } from "@qe/db";
import { createLlmClient, providerKeysFromEnv } from "@qe/llm";
import { loadNewsGuide, publishDailyNews, revalidateNews, webNewsReader, withdrawNews } from "@qe/news";

function database(command: string) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error(`${command} exige DATABASE_URL (usuário qe_worker).`);
  return createDb(url, { max: 2, prepare: true });
}

async function tellSite(destination: string) {
  const { REVALIDATE_URL: endpoint, REVALIDATE_SECRET: secret } = process.env;
  if (!endpoint || !secret) return console.log("site não avisado (sem REVALIDATE_URL e REVALIDATE_SECRET): a mudança aparece em até 24 h.");
  await revalidateNews(destination, { endpoint, secret });
  console.log("site avisado.");
}

/** `pnpm qe news <destino> [--dry-run]`: a notícia do dia (ADR-0038), como o worker faz. A prévia escreve e confere, sem gravar. */
export async function newsCommand(args: string[]) {
  const dryRun = args.includes("--dry-run");
  const [destination] = args.filter((a) => !a.startsWith("--"));
  if (!destination) throw new Error("uso: pnpm qe news <destino> [--dry-run]");
  if (!process.env.OPENROUTER_API_KEY) throw new Error("news exige OPENROUTER_API_KEY.");
  const { db, client } = database("news");
  try {
    const log = console.log;
    const r = await publishDailyNews(db, { config: loadDestinationConfig(destination), guide: loadNewsGuide(), reader: webNewsReader(), llm: createLlmClient({ keys: providerKeysFromEnv(), log }), dryRun, log });
    console.log(`${destination} ${r.day}: ${r.status}${dryRun ? " (prévia, nada gravado)" : ""} · ${r.found} páginas novas, ${r.read} lidas · US$ ${r.costUsd.toFixed(4)}`);
    for (const reason of r.reasons) console.log(`  - ${reason}`);
    if (r.story) console.log(JSON.stringify(r.story, null, 2));
    if (!dryRun) await tellSite(destination);
  } finally {
    await client.end();
  }
}

/** `pnpm qe news:withdraw <destino> <slug>`: tira do ar uma notícia do dia. As de `content/` saem por PR. */
export async function newsWithdrawCommand(args: string[]) {
  const [destination, slug] = args;
  if (!destination || !slug) throw new Error("uso: pnpm qe news:withdraw <destino> <slug>");
  const { db, client } = database("news:withdraw");
  try {
    if (!(await withdrawNews(db, destination, slug))) throw new Error(`${destination}: nenhuma notícia do dia com o endereço "${slug}"`);
    console.log(`${slug}: fora do ar.`);
    await tellSite(destination);
  } finally {
    await client.end();
  }
}
