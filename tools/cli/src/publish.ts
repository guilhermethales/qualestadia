import { loadDestinationConfig } from "@qe/content";
import { createDb, type AnyDatabase } from "@qe/db";
import { listPublications, publishDestination, sendPendingRevalidations, undoPublication, withdrawPublication, type PublishReport } from "@qe/publish";

/**
 * Publicação de um destino pela CLI (ADR-0005, ADR-0021, §5.4). O worker chama as mesmas funções
 * depois de cada coleta, sincronização da curadoria e ingestão de fotos.
 *
 *   publish <destino> [--dry-run] [--force]   monta e põe no ar a versão nova
 *   publish:undo <destino> [versão]           volta para a versão anterior (ou para a indicada)
 *   publish:withdraw <destino>                tira as hospedagens do ar: o guia volta a ser só conteúdo
 *   publish:list <destino>                    versões guardadas e estado da revalidação
 *   publish:revalidate                        reenvia as revalidações pendentes ao site
 *
 * DATABASE_URL: usuário `qe_worker`. Fotos: R2_MEDIA_PUBLIC_URL. Revalidação: REVALIDATE_URL
 * (`https://<host do app>/api/revalidate`) e REVALIDATE_SECRET; sem elas, a revalidação fica
 * pendente no banco e o teto de 24 h do ISR leva a versão ao ar.
 */
function connect(name: string) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error(`${name} exige DATABASE_URL (usuário qe_worker).`);
  // Conexão direta, sem PgBouncer: prepared statements ligados (pipelining; ver createDb).
  return createDb(url, { max: 4, prepare: true });
}

const STATUS: Record<PublishReport["status"], string> = {
  published: "publicada",
  unchanged: "nada mudou desde a versão no ar; nenhuma versão criada",
  empty: "nenhuma hospedagem passou nos portões; nada publicado (guia vazio não vai ao ar)",
  held_after_undo: "a versão no ar foi desfeita: corrija os dados e publique com --force",
  awaiting_first: "sem versão no ar: a primeira publicação é manual",
  too_soon: "publicação recente demais; use --force para publicar agora",
};

function printReport(destination: string, r: PublishReport) {
  const c = r.counts;
  const head = r.dryRun ? `${destination} (prévia, nada gravado)` : destination;
  const version = r.publicationId ? ` → versão ${r.publicationId}` : "";
  console.log(`${head}: ${STATUS[r.status]}${version}`);
  if (r.status === "held_after_undo" || r.status === "too_soon") return;
  console.log(`  publicadas: ${c.published} · rascunhos: ${c.draftTotal} · encerradas (410): ${c.closed} · redirects (301): ${c.redirects}`);
  const reasons = Object.entries(c.drafts).map(([k, n]) => `${k} ${n}`);
  if (reasons.length) console.log(`  rascunhos por motivo: ${reasons.join(", ")}`);
  const d = c.diff;
  console.log(`  contra a versão no ar: +${d.addedTotal} −${d.removedTotal} ~${d.changed} =${d.unchanged}`);
  for (const s of d.added.slice(0, 20)) console.log(`    + ${s}`);
  if (d.addedTotal > 20) console.log(`    … e mais ${d.addedTotal - 20}`);
  for (const s of d.removed.slice(0, 20)) console.log(`    − ${s}`);
  if (d.removedTotal > 20) console.log(`    … e mais ${d.removedTotal - 20}`);
  for (const x of c.renamed) console.log(`    slug: ${x.from} → ${x.to}${x.public ? " (301)" : ""}`);
  for (const b of c.belowMinimum) console.log(`  abaixo do mínimo (noindex): ${b.list} ${b.count}/${b.min}`);
  for (const i of r.invalid.slice(0, 10)) console.log(`  ! documento inválido ${i.slug}: ${i.problems.slice(0, 3).join("; ")}`);
}

/** Envia as revalidações pendentes, se o ambiente tiver o endereço do site. Falha não derruba o comando. */
async function revalidate(db: AnyDatabase, ignoreBackoff: boolean) {
  const endpoint = process.env.REVALIDATE_URL;
  const secret = process.env.REVALIDATE_SECRET;
  if (!endpoint || !secret) {
    console.log("revalidação: REVALIDATE_URL/REVALIDATE_SECRET ausentes; fica pendente no banco (pnpm qe publish:revalidate)");
    return;
  }
  const r = await sendPendingRevalidations(db, { endpoint, secret, ignoreBackoff });
  const parts = [`${r.confirmed.length} confirmada(s)`];
  if (r.failed.length) parts.push(`${r.failed.length} falha(s): ${r.failed.map((f) => f.error).join("; ")}`);
  if (r.waiting) parts.push(`${r.waiting} aguardando nova tentativa`);
  console.log(`revalidação: ${parts.join(", ")}`);
}

export async function publishCommand(args: string[]) {
  const dryRun = args.includes("--dry-run");
  const force = args.includes("--force");
  const [destination] = args.filter((a) => !a.startsWith("--"));
  if (!destination) throw new Error("uso: pnpm qe publish <destino> [--dry-run] [--force]");
  const config = loadDestinationConfig(destination);
  const { db, client } = connect("publish");
  try {
    const r = await publishDestination(db, {
      destination,
      config,
      reason: "manual",
      mediaBaseUrl: process.env.R2_MEDIA_PUBLIC_URL,
      dryRun,
      force,
    });
    printReport(destination, r);
    if (!dryRun && r.status === "published") await revalidate(db, true);
  } finally {
    await client.end();
  }
}

export async function publishUndoCommand(args: string[]) {
  const [destination, to] = args;
  if (!destination || (to !== undefined && !/^\d+$/.test(to))) throw new Error("uso: pnpm qe publish:undo <destino> [versão]");
  const { db, client } = connect("publish:undo");
  try {
    const moved = await undoPublication(db, destination, to ? { to: Number(to) } : {});
    console.log(`${destination}: versão no ar ${moved.from} → ${moved.to}`);
    console.log("  a publicação automática fica segura até a próxima publicação com --force (depois de corrigir os dados)");
    await revalidate(db, true);
  } finally {
    await client.end();
  }
}

export async function publishWithdrawCommand(args: string[]) {
  const [destination] = args;
  if (!destination || args.length > 1 || destination.startsWith("--")) throw new Error("uso: pnpm qe publish:withdraw <destino>");
  const { db, client } = connect("publish:withdraw");
  try {
    const { from } = await withdrawPublication(db, destination);
    console.log(`${destination}: versão ${from} retirada; o guia volta a mostrar só o conteúdo`);
    console.log(`  o worker não publica sozinho enquanto não houver versão no ar; para voltar: pnpm qe publish ${destination}`);
    await revalidate(db, true);
  } finally {
    await client.end();
  }
}

export async function publishListCommand(args: string[]) {
  const [destination] = args;
  if (!destination) throw new Error("uso: pnpm qe publish:list <destino>");
  const { db, client } = connect("publish:list");
  try {
    const list = await listPublications(db, destination);
    if (!list.length) console.log(`${destination}: nenhuma versão publicada`);
    for (const v of list) {
      const c = v.counts as { published?: number; draftTotal?: number; properties?: number };
      const n = c.published ?? c.properties;
      const reval = v.revalidatedAt ? `revalidada ${v.revalidatedAt.toISOString()}` : v.revalidationAttempts ? `revalidação pendente (${v.revalidationAttempts} tentativa(s))` : "revalidação pendente";
      const flags = [v.isCurrent ? "NO AR" : "", v.isDemo ? "fictícia" : ""].filter(Boolean).join(", ");
      console.log(
        `${v.isCurrent ? "*" : " "} ${v.id}  ${v.createdAt.toISOString()}  ${v.reason.padEnd(9)}  ${n ?? "?"} publicadas${c.draftTotal !== undefined ? `, ${c.draftTotal} rascunhos` : ""}  ${reval}${flags ? `  [${flags}]` : ""}`,
      );
    }
  } finally {
    await client.end();
  }
}

export async function publishRevalidateCommand() {
  const { db, client } = connect("publish:revalidate");
  try {
    await revalidate(db, true);
  } finally {
    await client.end();
  }
}
