# Descrição por IA (ADR-0036)

- **Regras do texto** só em `data/ia/descricao/guia.md` e nos exemplos; **modelos** em `config.yaml`. Mudou qualquer um deles: o worker escreve todas de novo, com custo.
- **Quando o worker escreve:** só para hospedagens publicadas (rascunho espera entrar no ar), depois de cada mudança no destino, de cada publicação com hospedagens novas e todo dia. Exige `OPENROUTER_API_KEY` (`MARITACA_API_KEY` se uma passada usa `provedor: maritaca`). Com `QE_COLLECT=off` não escreve: no staging, as descrições chegam pela cópia do banco.
- **Ler uma amostra sem gravar:** `pnpm qe describe <destino> --dry-run --out amostra.md`. Chama a IA paga: antes, conte com `--plan`, que não gasta, e peça confirmação. `--limit` e `--slug` reduzem a amostra; `--all` reescreve todas.
- **Comparar modelos** (pago, cada configuração escreve a amostra inteira; peça confirmação): `pnpm qe describe:compare <destino> --configs a.yaml,b.yaml --out <pasta>`, com as configurações de `data/ia/descricao/comparacao/`. `--referencia data/ia/descricao/comparacao/referencia.yaml` usa a amostra com o que cada texto precisa acertar. A leitura às cegas sai em `leitura.md` e a chave em `chave.md`.
- **Critério de parada:** defina antes da rodada qual fração de textos com erro é aceitável. Atingiu, congele a versão; caso isolado vira pendência, não outra rodada.
- **Publicar:** o texto só vai ao site com `destino.yaml › descricao.publicar: true`, ligado depois de ler a amostra do destino.
- **Nunca escreva a descrição à mão.** Hospedagem com texto próprio usa `resumo` na curadoria.
