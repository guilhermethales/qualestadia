// Rode com: node --test tools/agent-hooks/guard.test.mjs
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const guard = fileURLToPath(new URL("./guard.mjs", import.meta.url));
const tmp = mkdtempSync(path.join(tmpdir(), "qe-guard-"));
after(() => rmSync(tmp, { recursive: true, force: true }));

const git = (dir, ...a) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { stdio: "pipe" });
const onMain = path.join(tmp, "on-main");
const onBranch = path.join(tmp, "on-branch");
mkdirSync(path.join(onMain, "packages/db/migrations"), { recursive: true });
git(onMain, "init", "-q", "-b", "main");
writeFileSync(path.join(onMain, "packages/db/migrations/0001_old.sql"), "select 1;");
git(onMain, "add", ".");
git(onMain, "commit", "-q", "-m", "x");
git(onMain, "update-ref", "refs/remotes/origin/main", "HEAD");
git(onMain, "worktree", "add", "-q", "-b", "feature", onBranch);

const run = (tool_input, cwd = onBranch) => spawnSync("node", [guard], { input: JSON.stringify({ tool_input, cwd }), encoding: "utf8" }).status;
const cases = (title, expected, list) =>
  test(title, () => {
    for (const [input, cwd] of list) assert.equal(run(typeof input === "string" ? { command: input } : input, cwd), expected, JSON.stringify(input));
  });

cases("bloqueia push e commit na main e na production", 2, [
  ["git push origin main"],
  ["git add x && git push origin HEAD:main"],
  ["git push origin abc:refs/heads/production"],
  ["git push --force origin +feature:main"],
  ["git push", onMain],
  ["git push origin HEAD", onMain],
  ["git commit -m x", onMain],
  [`git -C ${onMain} commit -m x`],
  [`cd ${onMain} && git commit -m x`],
  ["git push --all"],
  ["git push --all origin"],
  ["git push --branches origin"],
  ["git push --mirror origin"],
  ["git push origin 'refs/heads/*:refs/heads/*'"],
  ["git push origin :"],
]);
cases("deixa passar o trabalho normal na branch", 0, [
  ["git push -u origin feature"],
  ["git push origin fix-main-menu"],
  ["git push origin :old-branch"],
  ["git push origin 'refs/tags/*'"],
  ["git push"],
  ['git commit -m "push origin main"'],
  [`cd ${onBranch} && git commit -m x`, onMain],
  ["git log main"],
  ["pnpm validate"],
]);
cases("produção na Vercel só pela Action", 2, [
  ["vercel deploy --prebuilt --prod"],
  ["pnpm dlx vercel@69 --prod"],
  ["vc --prod"],
  ["vercel --prod=true"],
  ["vercel --target=production"],
  ["vercel deploy --target production"],
  ["vercel deploy --environment=production"],
  ["vercel --cwd apps/web deploy --target=production"],
  // Valor de opção com nome de comando, e opção não global antes do comando: a CLI faz deploy.
  ["vercel --cwd build --prod"],
  ["vercel --cwd=build --prod"],
  ["vercel --cwd list --prod"],
  ["vercel -S build --prod"],
  ["vercel --project build --prod"],
  ["vercel --project=pull --target=production"],
  ["vercel --prod build"],
  ["vercel --environment production build"],
  ["vercel --cwd build promote abc"],
  ["vercel --scope status promote abc"],
  ["vercel promote abc"],
  ["vercel rollback abc"],
  ["vercel redeploy abc"],
  ["vercel redeploy abc -e production"],
]);
cases("consulta, build local e prévia na Vercel passam", 0, [
  ['grep -rn "vercel --prod" docs'],
  ["vercel deploy"],
  ["vercel deploy --target=preview"],
  ["vercel redeploy abc --target=preview"],
  ["vercel redeploy abc -e preview"],
  ["vercel redeploy abc --environment preview"],
  ["vercel --cwd build"],
  ["vercel --cwd deploy build --prod"],
  ["vercel --cwd=apps/web --debug pull --environment=production"],
  ["vercel -S time promote status"],
  ["vercel promote status"],
  ["vercel rollback status"],
  ["vercel pull --environment=production"],
  ["vercel build --prod"],
]);
cases("gh workflow run com opção antes do run escaparia da confirmação", 2, [
  ["gh -R o/r workflow run promote.yml"],
  ["gh -Ro/r workflow run promote.yml"],
  ["gh --repo=o/r workflow run promote.yml"],
  ["gh workflow -R o/r run promote.yml"],
  ["gh workflow --ref main run promote.yml"],
  ["gh -f sha=abc workflow run promote.yml"],
]);
cases("comando quebrado em linhas é lido inteiro", 2, [
  ["git push origin \\\n  main"],
  ["git push \\\n  origin HEAD:production"],
  ["git \\\n  push origin main"],
  ["git push \\\n  --force \\\n  origin +feature:main"],
  ["git push origin \\\r\n  main"],
  ["git push origin ma\\\nin"], // o shell junta sem espaço
  ["git \\\n  commit -m x", onMain],
  ["cd /tmp && \\\n  git push origin main"],
  ["vercel \\\n  --prod"],
  ["vercel deploy \\\n  --prod"],
  ["vercel deploy --prebuilt \\\n  --target \\\n  production"],
  ["pnpm dlx vercel@69 deploy \\\n  --prod"],
  ["vercel \\\n  promote abc"],
  // Não se sabe se a confirmação reconhece a forma quebrada: a guarda pede uma linha só.
  ["gh workflow \\\n  run promote.yml"],
  ["gh \\\n  workflow run promote.yml"],
  ["gh workflow run \\\n  promote.yml"],
  ["gh workflow run promote.yml \\\n  -f sha=abc"],
  ["gh -R o/r \\\n  workflow run promote.yml"],
]);
cases("comando normal quebrado em linhas passa", 0, [
  ["git push \\\n  -u origin feature"],
  ["git commit \\\n  -m x"],
  ["git add a \\\n  b && \\\n  git commit -m x"],
  ["vercel build \\\n  --prod"],
  ["vercel deploy \\\n  --target=preview"],
  ["gh pr create \\\n  --title x \\\n  --body-file b.md"],
  ["gh run list \\\n  --workflow promote.yml"],
  ["git fetch origin main && \\\n  gh workflow run promote.yml"], // a emenda fica fora do comando do gh
  ["gh workflow run promote.yml \\\n  && gh run list"],
  ["pnpm qe publish tiradentes \\\n  --dry-run"],
  ["git log \\\n  main"],
  ["echo 'fim \\\\'\ngit status"], // barra dupla não continua a linha
]);
test("barra dupla no fim da linha não junta: o push seguinte é outro comando", () => {
  assert.equal(run({ command: "echo fim \\\\\ngit push origin main" }), 2);
});
cases("o resto do gh passa", 0, [
  ["gh workflow run -R o/r promote.yml"], // quem pede a confirmação é a regra de cada agente
  ["gh -R o/r workflow list"],
  ["gh workflow -R o/r view promote.yml"],
  ["gh run list --workflow promote.yml"],
  ['gh pr comment 1 --body "gh -R o/r workflow run x"'],
]);
cases("bloqueia arquivo gerado e migração que já está na main", 2, [
  [{ file_path: path.join(onBranch, "packages/db/migrations/0001_old.sql") }],
  [{ file_path: path.join(onBranch, "packages/db/migrations/0001_old.sql") }, onMain],
  [{ file_path: "packages/db/migrations/meta/_journal.json" }],
  [{ file_path: "data/destinos/x/regioes.geojson" }],
  ["*** Begin Patch\n*** Update File: pnpm-lock.yaml\n@@\n*** End Patch"],
  ["*** Begin Patch\n*** Update File: notas.txt\n*** Move to: pnpm-lock.yaml\n@@\n*** End Patch"],
]);
cases("deixa editar o resto", 0, [
  [{ file_path: "packages/db/migrations/0002_new.sql" }],
  [{ file_path: "data/destinos/x/geografia.yaml" }],
  [{ file_path: "/tmp/qualquer.txt" }],
  ["*** Begin Patch\n*** Update File: notas.txt\n*** Move to: outra.txt\n@@\n*** End Patch"],
]);

// O hook do Codex roda no diretório da worktree, mas com o script do checkout principal.
test("o hook do Codex usa o script do checkout principal", () => {
  const hooks = JSON.parse(readFileSync(new URL("../../.codex/hooks.json", import.meta.url), "utf8"));
  const { command } = hooks.hooks.PreToolUse[0].hooks[0];
  const runHook = (cwd) => spawnSync("sh", ["-c", command], { cwd, input: JSON.stringify({ tool_input: { command: "git push origin main" }, cwd }) }).status;
  const script = (dir) => path.join(dir, "tools/agent-hooks/guard.mjs");
  mkdirSync(path.dirname(script(onMain)), { recursive: true });
  copyFileSync(guard, script(onMain));
  assert.equal(runHook(onBranch), 2, "worktree sem o script");
  mkdirSync(path.dirname(script(onBranch)), { recursive: true });
  writeFileSync(script(onBranch), "process.exit(0);");
  assert.equal(runHook(onBranch), 2, "worktree com o script alterado");
  assert.equal(runHook(onMain), 2, "checkout principal");
});
