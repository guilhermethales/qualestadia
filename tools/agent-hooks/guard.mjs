// PreToolUse do Claude Code e do Codex: barra o que não admite exceção (saída 2 = bloqueado, com o motivo).
// Evita engano do agente; não é barreira de segurança. Quem garante é o ruleset do GitHub e a CI.
// No Codex, uma worktree usa os hooks e este script do checkout principal: a branch em que se trabalha pode
// não ter o arquivo ou ter outra versão dele. Hook novo ou alterado só roda depois de aprovado em `/hooks`.
// Sem dependências e compatível com Node antigo: roda antes de o PATH da sessão estar certo.
import { execFileSync } from "node:child_process";
import path from "node:path";

const PROTECTED = /^(main|production)$/;

let raw = "";
for await (const chunk of process.stdin) raw += chunk;
const { tool_input: input = {}, cwd = process.cwd() } = JSON.parse(raw);

const git = (dir, ...args) => {
  try {
    return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
};
const block = (reason) => {
  console.error(reason);
  process.exit(2);
};

function checkFile(file) {
  const abs = path.resolve(cwd, file);
  // A raiz é a do arquivo, não a da sessão: ele pode estar em outra worktree.
  let dir = path.dirname(abs);
  let root = git(dir, "rev-parse", "--show-toplevel");
  while (!root && dir !== path.dirname(dir)) {
    dir = path.dirname(dir);
    root = git(dir, "rev-parse", "--show-toplevel");
  }
  if (!root) return;
  const rel = path.join(git(dir, "rev-parse", "--show-prefix") ?? "", path.relative(dir, abs));
  if (/(^|\/)regioes\.geojson$/.test(rel)) block(`${rel} é gerado: edite o geografia.yaml e rode "pnpm qe geo:regions <destino>".`);
  if (rel === "pnpm-lock.yaml") block("pnpm-lock.yaml é gerado: use pnpm add, remove ou install.");
  if (rel.startsWith("packages/db/migrations/meta/")) block(`${rel} é gerado: rode "pnpm --filter @qe/db db:generate".`);
  if (/^packages\/db\/migrations\/[^/]+\.sql$/.test(rel) && git(root, "cat-file", "-e", `origin/main:${rel}`) !== null)
    block(`${rel} já está na main e pode ter sido aplicada: crie uma migração nova.`);
}

const words = (s) => (s.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((w) => w.replace(/^(["'])(.*)\1$/, "$2"));

function checkCommand(command) {
  let dir = cwd;
  // Barra invertida no fim da linha continua o comando na linha seguinte: junta como o shell faz. O \0 marca a emenda.
  const joined = command.replace(/(?<!\\)((?:\\\\)*)\\\r?\n/g, "$1\0");
  for (const piece of joined.split(/&&|\|\||[;|&\n]/)) {
    const part = piece.replace(/^[\s\0({]+|[\s\0]+$/g, "");
    const w = words(part.replace(/\0/g, ""));
    while (/^\w+=/.test(w[0] ?? "")) w.shift();
    if (w[0] === "cd" && w[1]) dir = path.resolve(dir, w[1].replace(/^~(?=\/|$)/, process.env.HOME ?? "~"));
    if (w[0] === "git") checkGit(w.slice(1), dir);
    if (w[0] === "gh") checkGh(w.slice(1), part.includes("\0"));
    const vercel = w.findIndex((x) => /^(vercel|vc)(@.+)?$/.test(x));
    if (vercel >= 0 && vercel <= 2) checkVercel(w.slice(vercel + 1));
  }
}

function checkVercel(args) {
  // A CLI só reconhece o comando se antes dele houver apenas opções globais. Com outra opção ali, ou só um
  // caminho, ela faz deploy: `--cwd build --prod` e `--prod build` publicam; `--cwd x build --prod`, não.
  let i = 0;
  while (/^-/.test(args[i] ?? "")) {
    if (/^(--(cwd|local-config|global-config|scope|token|team|api)|-[AQStT])$/.test(args[i])) i += 2;
    else if (/^(--(cwd|local-config|global-config|scope|token|team|api)=|--(debug|no-color|no-retry|non-interactive)$|-d$|-[AQStT].)/.test(args[i])) i++;
    else break;
  }
  const sub = /^(promote|rollback|redeploy|build|pull|env|list|ls|inspect|logs)$/.test(args[i] ?? "") ? args[i] : "deploy";
  // O valor vem junto ("=production") ou na palavra seguinte. `-e` só é o ambiente no redeploy: no deploy da
  // CLI 59 é uma variável (`-e CHAVE=valor`).
  const target = args.join(" ").match(sub === "redeploy" ? /(?:^| )(?:--(?:target|environment)|-e)[= ](\S+)/ : /(?:^| )--(?:target|environment)[= ](\S+)/)?.[1];
  const production =
    (sub === "deploy" && (args.some((a) => /^--prod(=|$)/.test(a)) || target === "production")) ||
    (/^(promote|rollback)$/.test(sub) && args[i + 1] !== "status") ||
    // Sem destino, o redeploy repete o do deploy original, que pode ser o de produção.
    (sub === "redeploy" && target !== "preview");
  if (production) block("O site de produção só muda pela Action promote.yml (ADR-0037).");
}

// A confirmação do Claude Code e a do Codex reconhecem só o começo "gh workflow run", mas o gh aceita opções
// antes do `run`, e o comando pode vir quebrado em linhas. Opção sem "=" leva a palavra seguinte.
function checkGh(args, broken) {
  const names = [];
  for (let i = 0; i < args.length && names.length < 2; i++) {
    if (!args[i].startsWith("-")) names.push(args[i]);
    else if (/^(--[^=]+|-\w)$/.test(args[i])) i++;
  }
  if (names.join(" ") === "workflow run" && (broken || args.slice(0, 2).join(" ") !== "workflow run"))
    block('Escreva numa linha só, com "gh workflow run" primeiro e as opções (-R, --ref, -f) depois: só assim a confirmação aparece.');
}

function checkGit(args, base) {
  let dir = base;
  while (args[0]?.startsWith("-")) {
    const flag = args.shift();
    if (flag === "-C") dir = path.resolve(dir, args.shift() ?? ".");
    else if (flag === "-c") args.shift();
  }
  const [sub, ...rest] = args;
  if (sub !== "push" && sub !== "commit") return;
  const branch = git(dir, "branch", "--show-current") ?? "";
  if (sub === "commit" && PROTECTED.test(branch)) block(`Commit direto na ${branch}: crie uma branch.`);
  if (sub !== "push") return;
  const refs = rest.filter((a) => !a.startsWith("-")).slice(1);
  // Várias branches de uma vez podem levar a main e a production junto, de qualquer branch.
  const many = (r) => /^\+?:$/.test(r) || (r.includes("*") && !/^\+?refs\/tags\//.test(r));
  if (rest.some((a) => /^--(all|branches|mirror)$/.test(a)) || refs.some(many))
    block("Este push leva várias branches, talvez a main e a production: envie só a sua (git push origin <branch>).");
  const target = (r) => (r.replace(/^\+/, "").split(":").pop() ?? "").replace(/^refs\/heads\//, "");
  const hits = refs.some((r) => PROTECTED.test(target(r)) || (target(r) === "HEAD" && PROTECTED.test(branch)));
  if (hits || (refs.length === 0 && PROTECTED.test(branch)))
    block("A main só muda por PR, e a production só pela Action promote.yml (ADR-0025).");
}

const command = input.command ?? "";
if (/^\*\*\* Begin Patch/m.test(command))
  for (const m of command.matchAll(/^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/gm)) checkFile(m[1].trim());
else if (command) checkCommand(command);
if (input.file_path) checkFile(input.file_path);
