# Teste comparativo dos escritores (rodada 1)

**Resultado:** o Claude Haiku 5.5 escreve e o GPT-6 Luna confere, como está no `config.yaml`
(`claude-haiku-5.5-avaliador-luna.yaml` aqui). Motivos e números no ADR-0036, "Modelos".

Uma configuração por escritor, no formato do `config.yaml`. O avaliador é o mesmo em todas (Claude
Sonnet 5.5), para comparar só quem escreve. Estes arquivos não entram no hash do guia: só o
`config.yaml` vale para o worker.

```bash
set -a && source .env.staging.local && set +a
DATABASE_URL=$STAGING_WORKER_URL pnpm qe describe:compare tiradentes \
  --configs data/ia/descricao/comparacao/maritaca-s5-nano.yaml,data/ia/descricao/comparacao/qwen-3.7-flash.yaml,data/ia/descricao/comparacao/gpt-6-luna.yaml,data/ia/descricao/comparacao/claude-haiku-5.5.yaml,data/ia/descricao/comparacao/claude-sonnet-5.5.yaml \
  --limit 20 --out /tmp/comparacao
```

**Amostra de referência:** `referencia.yaml` fixa 20 hospedagens com texto de anúncio (semente 20; 18 da rodada 8 e duas que substituíram as que só tinham a lista) e, para
cada uma, o que o texto precisa acertar e os problemas conhecidos nas entradas, tirados da leitura às
cegas. Com `--referencia data/ia/descricao/comparacao/referencia.yaml` no lugar de `--limit`/`--slugs`,
o compare roda essas hospedagens e a `leitura.md` mostra a lista ao lado das entradas. Use-a para medir
cada mudança do guia antes de reescrever o catálogo; acrescente um ponto quando a leitura achar um erro
novo que se repete.

Exige `OPENROUTER_API_KEY` e `MARITACA_API_KEY`. Nada é gravado no banco. Leia `leitura.md` às
cegas antes de abrir `chave.md`.

Cada texto sai com a nota de qualidade do avaliador (0 a 100, itens 5 a 10 do "Antes de entregar")
e a melhoria que ele sugere; o `resumo.md` traz a média das aprovadas por configuração. A nota ajuda a
triar, mas a leitura às cegas decide: o avaliador é um modelo e pode puxar para o próprio estilo.

**Ao ajustar o guia:** compare versões com as mesmas hospedagens e o mesmo avaliador, de preferência às
cegas. Anote os erros que se repetem e corrija a regra ou o exemplo que os causa; não acrescente uma
proibição para um caso isolado quando uma orientação geral resolve. O complemento de um destino
(`data/destinos/<slug>/descricao.md`) pode dizer o que pesa mais ali, sem afrouxar fidelidade, escopo
ou cópia.
