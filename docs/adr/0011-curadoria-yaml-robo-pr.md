# ADR-0011 — Fatos curados em YAML e robô de PR

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
Não adicionar sistemas novos no MVP; manter revisão e histórico.

## Decisão
Fatos curados e dados de proprietários em `data/curadoria/<destino>/<hospedagem>.yaml`, com evidência por fato. O pipeline gera propostas e um robô abre ou atualiza um PR de curadoria por destino. Depois do merge, a Action chama `/internal/curation/sync {sha}`; até o backend existir, roda `pnpm qe curation:sync <sha>`, que usa a mesma função (`@qe/curation`). Mudanças sem conflito e de baixo risco seguem automáticas.

**Robô de PR.** É uma Action agendada (`.github/workflows/curation-pr.yml`, diária, 09:00 UTC), não um job do worker. Ela lê as propostas abertas do staging com o `qe_readonly`, roda `pnpm qe proposals:render <destino>` e abre ou atualiza o PR "Curadoria: junções em <destino>". Com PR aberto, continua por cima da branch (`curadoria/<destino>`) e não apaga as decisões já tomadas nele. O push e o PR usam um token fine-grained do repositório (`CURATION_BOT_TOKEN`, contents, pull requests e workflows: write; workflows porque juntar a `main` na branch do PR leva as mudanças de `.github/workflows/`): com o `GITHUB_TOKEN`, a CI não rodaria no PR, e a `main` exige CI verde. O token vence e precisa ser renovado.

**Decisões de junção** (ADR-0029). Ficam em `data/curadoria/<destino>/_juncoes.yaml`, uma lista de pares com `decisao: pendente | juntar | separar`, assinados com `por` e `em`. Cada lado é a fonte e o id na fonte, não ids do banco, para o mesmo arquivo valer no staging, na produção e para registros que ainda vão ser importados. Os pendentes ficam na `main`: o PR pode entrar com só parte decidida. O sync grava as decisões em `merge_decision` e roda o casamento:
- `juntar` junta com a regra `manual`, mesmo par desfeito, com curadoria nos dois lados ou da mesma fonte;
- `separar` impede a junção automática e a proposta do par;
- a proposta do par fica `accepted` ou `rejected`;
- `import:undo-merge` recusa desfazer uma junção que um `juntar` em vigor cobre.

**Sync no merge.** A Action `.github/workflows/curation-sync.yml` roda depois da CI verde na `main` (`workflow_run`), com o `qe_worker` e `--existing`: criar um destino no banco faz o worker começar a coletar a cidade, e isso fica para a primeira importação, à mão. Se algo mudou, o sync pede a publicação (`destination.publish_requested_at`), e o `sweeper.reconcile` a põe na fila.

## Alternativas consideradas
Directus como painel; admin próprio; Google Sheets.

## Consequências
O dado vive no repo e no banco, sincronizado por SHA. Proprietários não enviam dados diretamente. A CI guarda dois acessos ao staging (`STAGING_READONLY_URL` e `STAGING_WORKER_URL`) e um token do repositório (`CURATION_BOT_TOKEN`). Uma queda do staging atrasa o PR e o sync, que voltam na rodada ou no merge seguinte. Os PRs do robô aparecem com o dono do token como autor.

## Revisitar quando
Ver arquitetura §5.12 (painel na fase 2).

Ver também: [arquitetura.md](../arquitetura.md).
