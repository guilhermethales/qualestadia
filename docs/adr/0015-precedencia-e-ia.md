# ADR-0015 — Precedência por grupo de campo; a IA só sugere

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
Várias fontes podem discordar sobre o mesmo campo.

## Decisão
Ordem por grupo de campo em `packages/domain/src/precedence.ts`, fácil de mudar. Fonte de nível maior substitui e registra. Mesmo nível em desacordo, ou fonte automática contradizendo uma curadoria recente, gera proposta e mantém o valor publicado. Extração por IA fica em `suggested` e nunca publica sozinha. Fontes de coleta de OTAs publicam direto quartos e comodidades (ADR-0017); os demais campos dessas fontes ficam em `suggested`.

**Fatos como observações datadas.** Cada execução de uma fonte gera observações (`claim`) com a revisão da fonte: checksum do arquivo do Cadastur, release do Overture, id da coleta ou SHA do YAML.
- **Idempotência:** a chave é fonte + item + campo + revisão. Reaplicar a mesma revisão não faz nada; uma revisão nova sempre registra, mesmo com valor igual.
- **Valor atual de cada fonte:** a última observação vigente dela. O histórico fica completo, e A → B → A funciona.
- **Decisão e vigência são separadas:** decisão = `suggested | accepted | rejected`; vigência = `valid_from`/`valid_to`.
- **Campo que some da fonte:** encerra a observação daquela fonte e vale a próxima na precedência. Comodidade fora do anúncio volta a `unknown`; fato apagado do YAML devolve o campo à próxima fonte (ex.: Booking). Ausência nunca vira `no`.
- **Observação da curadoria = valor + evidências** (tipo, URL e data de cada uma). Um commit que não muda o fato nem as evidências citadas não gera observação nova; reconfirmar é citar evidência com data nova, mesmo que outra evidência da lista seja mais recente. Assim, editar um arquivo não "reconfirma" os outros fatos do destino.
- **Ordem das revisões da curadoria:** o sync lê os arquivos do próprio commit e só aceita um commit que descende do último sincronizado. Um commit antigo nunca volta a ser o estado vigente; voltar atrás é um commit novo.
- **Voltar atrás na curadoria:** desfazer o commit no git gera um SHA novo, que segue o mesmo caminho.

## Alternativas consideradas
Ordem global única; toda fonte automática só sugerir (exigia confirmação humana para cada comodidade). Deduplicar afirmações pelo valor (perde histórico e não distingue repetição de reconfirmação).

## Consequências
Revisão humana para tudo o que vier de IA. Comodidades de OTA aparecem no site sem confirmação humana, com o anúncio como evidência; curadoria e proprietário continuam acima na precedência.

## Revisitar quando
Novas fontes entram editando a configuração e o adaptador.

Ver também: [arquitetura.md](../arquitetura.md).
