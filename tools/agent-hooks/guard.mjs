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
  for (const part of command.split(/&&|\|\||[;|&\n]/)) {
    const w = words(part.replace(/^[\s({]+/, ""));
    while (/^\w+=/.test(w[0] ?? "")) w.shift();
    if (w[0] === "cd" && w[1]) dir = path.resolve(dir, w[1].replace(/^~(?=\/|$)/, process.env.HOME ?? "~"));
    if (w[0] === "git") checkGit(w.slice(1), dir);
    const vercel = w.findIndex((x) => /^(vercel|vc)(@.+)?$/.test(x));
    if (vercel >= 0 && vercel <= 2) checkVercel(w.slice(vercel + 1));
  }
}

function checkVercel(args) {
  const sub = args.find((a) => /^(deploy|promote|rollback|redeploy|build|pull|env|list|ls|inspect|logs)$/.test(a)) ?? "deploy";
  // `--target` e `--environment` aceitam o valor junto ("=production") ou na palavra seguinte.
  const target = args.join(" ").match(/(?:^| )--(?:target|environment)[= ](\S+)/)?.[1];
  const production =
    (sub === "deploy" && (args.some((a) => /^--prod(=|$)/.test(a)) || target === "production")) ||
    (/^(promote|rollback)$/.test(sub) && args[args.indexOf(sub) + 1] !== "status") ||
    // Sem destino, o redeploy repete o do deploy original, que pode ser o de produção.
    (sub === "redeploy" && target !== "preview");
  if (production) block("O site de produção só muda pela Action promote.yml (ADR-0037).");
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
