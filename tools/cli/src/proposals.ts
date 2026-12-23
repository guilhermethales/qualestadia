import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  loadDestinationConfig,
  loadMergeDecisions,
  mergeDecisionsPath,
  mergeDecisionsToYaml,
  mergeOpenProposals,
  mergeSideKey,
  repoRoot,
  type MergeDecision,
  type OpenMergeProposal,
  type OpenMergeProposalSide,
} from "@qe/content";
import { createDb } from "@qe/db";
import { openMergeProposals } from "@qe/ingest";

/**
 * `pnpm qe proposals:render <destino> [--md <arquivo>]`: robô de PR de curadoria (ADR-0011). Lê as
 * propostas de junção abertas no banco de DATABASE_URL (qe_readonly basta) e reescreve
 * `data/curadoria/<destino>/_juncoes.yaml` na árvore de trabalho: decisões tomadas ficam, proposta
 * aberta nova entra como `pendente`, `pendente` sem proposta aberta sai. Com `--md`, grava o corpo do
 * PR (uma tabela para decidir sem abrir o YAML). Quem abre o PR é a Action `curation-pr.yml`.
 */
export async function proposalsRenderCommand(args: string[]) {
  const mdAt = args.indexOf("--md");
  const md = mdAt >= 0 ? args[mdAt + 1] : undefined;
  if (mdAt >= 0 && !md) throw new Error("--md exige o caminho do arquivo");
  const [dest] = args.filter((a, i) => !a.startsWith("--") && i !== mdAt + 1);
  if (!dest) throw new Error("uso: pnpm qe proposals:render <destino> [--md <arquivo>]");
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("proposals:render exige DATABASE_URL (qe_readonly basta).");
  const config = loadDestinationConfig(dest);
  const { db, client } = createDb(url, { max: 2, prepare: true });
  let open: OpenMergeProposal[];
  try {
    open = await openMergeProposals(db, dest);
  } finally {
    await client.end();
  }
  const next = mergeOpenProposals(loadMergeDecisions(dest), open);
  const file = mergeDecisionsPath(dest);
  const rel = path.relative(repoRoot(), file);
  const before = existsSync(file) ? readFileSync(file, "utf8") : null;
  const text = mergeDecisionsToYaml(config.name, next);
  const pending = next.filter((d) => d.decision === "pending");
  if (before === null && !next.length) console.log(`${dest}: nenhuma proposta de junção aberta; ${rel} não foi criado.`);
  else if (before === text) console.log(`${dest}: ${rel} sem mudança (${pending.length} pendente(s)).`);
  else {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
    console.log(`${dest}: ${rel} atualizado: ${pending.length} pendente(s), ${next.length - pending.length} decidida(s).`);
  }
  if (md) {
    writeFileSync(md, prBody(config.name, rel, pending, open));
    console.log(`${dest}: corpo do PR em ${md}`);
  }
}

const SOURCE_LABEL: Record<string, string> = {
  booking_coleta: "Booking",
  airbnb_coleta: "Airbnb",
  cadastur: "Cadastur",
  overture: "Overture",
  site_oficial: "Site oficial",
};
const STATUS_LABEL: Record<string, string> = { published: "publicada", draft: "rascunho", closed: "encerrada", merged: "juntada" };

/** O GitHub recusa corpo de PR acima de 65.536 caracteres; a tabela é cortada antes. */
const BODY_LIMIT = 60_000;

const cell = (v: string) => v.replace(/\|/g, "\\|").replace(/\n/g, " ");

function sideCell(s: OpenMergeProposalSide | undefined, d: MergeDecision["a"]): string {
  const name = cell(d.name ?? s?.name ?? "(sem nome)");
  const title = d.url ? `[${name}](${d.url})` : name;
  const lines = [`**${SOURCE_LABEL[d.source] ?? d.source}** · ${title}`];
  if (s) {
    const extra = [
      s.address && cell(s.address),
      s.cnpj && `CNPJ ${s.cnpj}`,
      s.phone && cell(s.phone),
      s.website && cell(s.website),
      s.location &&
        `[mapa](https://www.openstreetmap.org/?mlat=${s.location.lat}&mlon=${s.location.lng}#map=18/${s.location.lat}/${s.location.lng})${s.location.precision === "approx" ? " (aprox.)" : ""}`,
      `ficha em ${STATUS_LABEL[s.propertyStatus] ?? s.propertyStatus}`,
    ].filter(Boolean);
    lines.push(extra.join(" · "));
  }
  return lines.join("<br>");
}

function prBody(destination: string, file: string, pending: MergeDecision[], open: OpenMergeProposal[]): string {
  const bySide = new Map<string, OpenMergeProposalSide>();
  for (const p of open) for (const s of [p.a, p.b]) bySide.set(mergeSideKey(s), s);
  const kinds = new Map<string, number>();
  for (const d of pending) {
    const k = `${SOURCE_LABEL[d.a.source] ?? d.a.source} × ${SOURCE_LABEL[d.b.source] ?? d.b.source}`;
    kinds.set(k, (kinds.get(k) ?? 0) + 1);
  }
  const head = [
    `Propostas de junção abertas em ${destination}, escritas pelo robô de curadoria (\`pnpm qe proposals:render\`, ADR-0011).`,
    "",
    "**Como decidir:** abra os dois lados e confira nome, endereço, fotos e mapa. No arquivo, troque `decisao: pendente` por `juntar` (é a mesma hospedagem) ou `separar` (não é) e preencha `por` e `em` (AAAA-MM-DD). Na dúvida, deixe pendente: pode fazer o merge com só parte decidida, e o resto volta no próximo PR. Regras em `data/curadoria/AGENTS.md`.",
    "",
    `Arquivo: \`${file}\``,
    "",
    "Enquanto a proposta está aberta, a hospedagem sem coordenada exata fica em rascunho (ADR-0029). No merge, o `curation:sync` aplica as decisões no staging; na promoção, na produção. Depois, pede a publicação.",
    "",
    `### ${pending.length} pendente(s)`,
    "",
    ...[...kinds.entries()].sort((x, y) => y[1] - x[1]).map(([k, n]) => `- ${k}: ${n}`),
    "",
  ];
  const table = ["| # | Lado A | Lado B | Sinais |", "|---|---|---|---|"];
  const rows = pending.map((d, i) => {
    const signals = [
      d.rule && `\`${d.rule}\``,
      d.score !== undefined && `nome ${Math.round(d.score * 100)}%`,
      d.distanceM !== undefined && d.distanceM !== null && `${Math.round(d.distanceM)} m`,
    ]
      .filter(Boolean)
      .join("<br>");
    return `| ${i + 1} | ${sideCell(bySide.get(mergeSideKey(d.a)), d.a)} | ${sideCell(bySide.get(mergeSideKey(d.b)), d.b)} | ${signals} |`;
  });
  const foot = [
    "",
    "---",
    "PR aberto e atualizado todo dia pela Action `curation-pr.yml`. Pode decidir editando o arquivo no próprio PR: a rodada seguinte mantém as decisões e só acrescenta ou tira pendentes.",
  ];
  let body = [...head, ...table, ...rows, ...foot].join("\n");
  // Corpo grande demais: tira linhas do fim da tabela até caber, com o aviso.
  for (let n = rows.length; body.length > BODY_LIMIT && n > 0; n -= 10) {
    const cut = rows.slice(0, n - 10);
    body = [...head, ...table, ...cut, "", `… e mais ${pending.length - cut.length} no arquivo.`, ...foot].join("\n");
  }
  if (!pending.length) body = [...head.slice(0, 7), "Nenhuma proposta pendente.", ...foot].join("\n");
  return `${body}\n`;
}

