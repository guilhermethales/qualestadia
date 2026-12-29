# Qual Estadia: instruções para agentes (e humanos)

Portal e guias locais de hospedagem. Um app Next.js lê a versão publicada de cada destino; um worker NestJS coleta, mede e publica.

## Antes de mexer

Leia só o que a tarefa pede. Não leia `docs/arquitetura.md` inteiro (1.600 linhas): use o sumário e abra a seção.

| Vai mexer em | Leia antes |
|---|---|
| `apps/web/` | `apps/web/AGENTS.md` |
| `apps/backend/`, filas, horários, variáveis do worker | `apps/backend/README.md` |
| `content/` | `content/AGENTS.md` e o modelo em `templates/` |
| `data/` | `data/AGENTS.md` |
| `data/curadoria/`, junções | `data/curadoria/AGENTS.md` |
| `packages/db/`, migração, regra de resolução | `packages/db/AGENTS.md` |
| `sites/`, menu, equipe, Google Analytics | `sites/AGENTS.md` |
| Uma decisão já tomada | `docs/adr/README.md` e o ADR do assunto |
| Staging, produção, credenciais, alertas | `docs/runbooks/ambientes.md` |

Procedimentos em skills (`.agents/skills/`): `novo-destino`, `integrar-main`, `operar-dados` e `promover-producao`. As duas últimas só rodam quando o usuário chamar.

## Ambiente

- Node da `.nvmrc`. Se o `pnpm` disser "requires at least Node.js", rode `. ~/.nvm/nvm.sh && nvm use`.
- Local usa dados fictícios (`CATALOG_SOURCE=json`), sem banco nem credenciais.
- Os testes usam banco efêmero (PGlite): não precisam de Docker nem de `DATABASE_URL`.

## Validar o trabalho

Rode o menor comando que prova a mudança; antes do PR, `pnpm check`.

```bash
pnpm --filter @qe/publish exec vitest run src/publish.test.ts  # um arquivo de teste
pnpm --filter @qe/publish typecheck   # um pacote
pnpm --filter web lint                # só o web tem lint
pnpm validate                         # conteúdo, dados e referências
pnpm --filter web build               # rotas, cache ou next.config
pnpm check                            # typecheck, testes, validate e lint
pnpm dev                              # http://localhost:3000 (portal) · http://tiradentes.localhost:3000 (guia)
pnpm qe                               # lista os comandos da CLI
```

O `pnpm validate` termina com avisos por causa dos dados fictícios. Só erro reprova.

## Regras que não se negociam

1. **Fato sem evidência não vira texto.** No MDX, fato de hospedagem só por componente (`<ListaSelecao />`, `<Hospedagem slug="…" />`, `<Resposta />`). Não escreva à mão "tem hidro", "fica a 5 min" etc.
2. **`unknown` nunca vira "não".** Aparece como "a confirmar" e nunca satisfaz um filtro.
3. **"X min a pé" só com medição de rota ou manual.** Linha reta nunca é exibida como tempo.
4. **Dados fictícios não vão para produção.** O web lê só o publicado; `@qe/catalog/diagnostics` é proibido no `apps/web`.
5. **Saída para reserva só por Booking e Airbnb** (ADR-0028). WhatsApp e telefone não são destino; site oficial pode ser cadastrado, mas está desligado (`ENABLED_CHANNELS`).
6. **Preço e nota** só vêm da coleta e aparecem pelos componentes, com fonte e data (no resumo do topo da ficha, só a fonte: ADR-0041); nunca em texto escrito à mão ou gerado por IA. Preço é faixa por noite, com ocupação, quantidade de datas e período (ADR-0027). Notas do Booking, do Airbnb e do Google Maps ficam lado a lado, nunca numa média (ADR-0017, ADR-0033); a nota do guia é a posição da hospedagem na cidade, calculada na publicação (ADR-0034). Única exceção de texto: em `quando-ir.mdx`, a tendência das diárias no mês (baixas, médias ou altas), com fonte e sem valor, porcentagem ou "x vezes mais caro".
7. **Patrocínio** é sempre sinalizado e nunca muda a ordem de uma seleção editorial.

## Limites entre as partes

- `packages/domain` tem só tipos e regras puras, sem I/O.
- O worker e a CLI (`tools/cli`) chamam as mesmas funções dos pacotes. Regra nova vai no pacote, não neles.
- Todo uso de IA passa pelo `@qe/llm`, com guia e modelos em `data/ia/`.
- Arquivo gerado não se edita: `regioes.geojson`, `packages/db/migrations/meta/` e `pnpm-lock.yaml`. Migração que já está na `main` também não.

## Git e entrega

- **Commit e push só quando o pedido disser isso.** Concordar com uma proposta autoriza implementar, não commitar.
- **Nada vai direto na `main`:** branch, `pnpm check` e PR com a CI verde. A `main` é o staging.
- **A `production` só avança pela Action `promote.yml`** (ADR-0025, ADR-0037). Nunca publique pela CLI da Vercel.
- Trabalho relacionado vai num PR só, sem dividir por camada.
- Adicione arquivos pelo nome, nunca com `git add -A`.
- Ao trazer a `main`, use a skill `integrar-main`: número de ADR e de migração colide sem conflito no git.

## Banco e serviços externos

- Comando com `DATABASE_URL` de staging ou produção só quando o pedido citar o ambiente, com `--dry-run` antes. Gravar na produção pede confirmação a cada comando.
- Não mostre o conteúdo de `.env*.local`; cite só o nome da variável.

## Decisões e documentos

- A produção está no ar: **mudar uma decisão** exige um ADR novo que substitua o anterior, com a linha no índice. Correção ou detalhe que não muda a decisão pode ser editado no próprio ADR.
- Prefira automação; trabalho manual só para exceção ou decisão. Em ajuste iterativo, combine um critério de parada e siga com a melhor versão.
- Documentos não atribuem tarefas a pessoas.
- Instrução nova vai para o arquivo da pasta ou para uma skill. Aqui, só o que vale para toda tarefa.

## Idioma

- **Código em inglês:** identificadores, arquivos e pastas, tipos, campos internos, mensagens de log e de erro técnico.
- **Português do Brasil** em documentação, comentários, texto do site e arquivos da curadoria (`content/`, `data/*.yaml`). Tom direto, sem superlativos.
