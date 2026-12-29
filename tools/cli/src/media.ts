import { loadDestinationConfig } from "@qe/content";
import { createDb } from "@qe/db";
import { ingestMedia, mediaCoverage, memoryStore, r2StoreFromEnv } from "@qe/media";
import { airbnb, booking } from "@qe/sources";

/**
 * `pnpm qe media:ingest <destino> [--limit n] [--all] [--dry-run]`: fotos dos anúncios vinculados →
 * R2 e `media_asset` (ADR-0009, ADR-0039). Processa quem tem menos fotos aprovadas que o mínimo de
 * publicação e não teve anúncio lido nos últimos 7 dias; depois, até 100 que já têm o mínimo e ainda
 * não têm o teto (30), sem leitura nos últimos 30 dias. `--all` ignora as duas esperas; com `--limit`,
 * as hospedagens com Booking e Airbnb primeiro. Exige DATABASE_URL (qe_worker) e as variáveis R2_*
 * (menos na prévia, que não envia nem grava). O worker roda o mesmo todo dia e a cada mudança.
 */
export async function mediaIngestCommand(args: string[]) {
  const i = args.indexOf("--limit");
  const limit = i >= 0 ? Number(args[i + 1]) : undefined;
  const dryRun = args.includes("--dry-run");
  const all = args.includes("--all");
  const [destination] = args.filter((a, j) => !a.startsWith("--") && args[j - 1] !== "--limit");
  if (!destination || (limit !== undefined && !(limit > 0))) throw new Error("uso: pnpm qe media:ingest <destino> [--limit n] [--all] [--dry-run]");
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("media:ingest exige DATABASE_URL (usuário qe_worker).");
  const minimum = loadDestinationConfig(destination).publishMinimum.photos;
  const store = dryRun ? memoryStore() : r2StoreFromEnv();
  // Até 4 hospedagens ao mesmo tempo: conexões para as consultas concorrentes.
  const { db, client } = createDb(url, { max: 4, prepare: true });
  try {
    const r = await ingestMedia(db, {
      destination,
      minimum,
      limit,
      dryRun,
      recheckAfterDays: all ? 0 : undefined,
      topUpRecheckAfterDays: all ? 0 : undefined,
      store,
      readers: { booking_coleta: () => booking.media!({ log: console.log }), airbnb_coleta: () => airbnb.media!({ log: console.log }) },
      log: (l) => console.log(l),
    });
    const approved = r.properties.reduce((n, p) => n + p.approved, 0);
    const failed = r.properties.filter((p) => p.failures.length);
    console.log(`${dryRun ? "prévia (nada enviado nem gravado)" : "concluído"}: ${r.properties.length} hospedagens, ${approved} fotos aprovadas, ${r.uploads} envios (${r.megabytes} MB)`);
    if (r.waiting) console.log(`  ${r.waiting} abaixo do mínimo com anúncio lido há menos de 7 dias (--all inclui)`);
    if (r.topUp.due) console.log(`  ${r.topUp.selected} de ${r.topUp.due} com o mínimo e sem o teto de fotos nesta rodada (o resto, nas próximas)`);
    if (r.topUp.waiting) console.log(`  ${r.topUp.waiting} com o mínimo e sem o teto, com anúncio lido há menos de 30 dias (--all inclui)`);
    for (const m of r.meters) console.log(`  ${m.source}: ${m.requests} requisições, ${m.failures} falhas (${m.blocks} bloqueios), ${m.megabytes} MB, ${m.minutes} min`);
    for (const p of failed) for (const f of p.failures.slice(0, 5)) console.log(`  ! ${p.name}: ${f}`);
    const c = await mediaCoverage(db, destination, minimum);
    console.log(`cobertura: ${c.ready}/${c.linked} hospedagens com anúncio têm ≥ ${minimum} fotos aprovadas`);
  } finally {
    await client.end();
  }
}
