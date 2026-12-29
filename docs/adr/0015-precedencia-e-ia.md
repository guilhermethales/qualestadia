# ADR-0015 — Precedência por grupo de campo; a IA só sugere, exceto a descrição conferida

- **Status:** Aceita; tipo da hospedagem substituído pelo [ADR-0032](0032-tipo-da-hospedagem.md); descrição por IA substituída em parte pelo [ADR-0036](0036-descricao-por-ia.md); fontes da precedência substituídas em parte pelo [ADR-0045](0045-so-booking-e-airbnb-como-fontes.md)
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
Várias fontes podem discordar sobre o mesmo campo.

## Decisão
Ordem por grupo de campo em `packages/domain/src/precedence.ts`, fácil de mudar. Fonte de nível maior substitui e registra. Mesmo nível em desacordo, ou fonte automática contradizendo uma curadoria recente, gera proposta e mantém o valor publicado. Extração por IA fica em `suggested` e nunca publica sozinha. Fontes de coleta de OTAs publicam direto quartos, comodidades, notas e amostras de preço (ADR-0017, ADR-0027); os demais campos dessas fontes ficam em `suggested`.

**Exceção: descrição da hospedagem escrita por IA.** É o único texto de IA que publica sem revisão humana, e só depois de passar na conferência automática. Nenhuma descrição é escrita à mão por hospedagem.
- **Como escrever:** o guia de escrita `data/ia/descricao/guia.md` (estrutura, tom, tamanho, o que nunca entra) e os exemplos de `data/ia/descricao/exemplos/`, editados por PR; cada destino pode complementar em `data/destinos/<slug>/descricao.md`.
- **Entradas:** os textos de descrição do Booking, do Airbnb e do site oficial (lidos pela coleta, só no bruto, com o TTL da fonte) e os fatos aceitos da hospedagem (atributos, região, quartos, medições). Os fatos aceitos valem mais que o texto do anúncio.
- **Duas passadas:** a primeira extrai afirmações com o trecho de origem; a segunda escreve só com fatos aceitos e com o que o texto do anúncio diz sobre o lugar e o ambiente. A saída é estruturada: o texto e a lista de afirmações, cada uma com a origem.
- **O que o texto nunca traz:** preço, nota, "X min a pé" ou distância, comodidade que não esteja `yes`, "não tem" de algo `unknown`, frase copiada do anúncio. Números e tempos aparecem pelos componentes da ficha, não pelo texto.
- **Conferência automática:** regras fixas (tamanho, palavras proibidas, números, preço, tempo, 8 palavras seguidas iguais a uma entrada) e um avaliador por IA que usa o guia como critério. Reprovou: reescreve com o motivo, até 2 vezes. Reprovou de novo: a hospedagem fica sem descrição, com `job_event` e alerta; nunca vai ao ar um texto reprovado.
- **Versão:** cada descrição guarda o modelo, o hash do guia e dos exemplos e o hash das entradas. Mudou o guia ou os exemplos, todas são refeitas; mudaram as entradas de uma hospedagem, só a dela.
- **Precedência:** o texto da curadoria (`resumo` no YAML) vence o gerado: com ele, a descrição gerada não é publicada. Uma descrição que incomode ganha um `resumo` próprio ou uma instrução no YAML da hospedagem.

**Fatos como observações datadas.** Cada execução de uma fonte gera observações (`claim`) com a revisão da fonte: checksum do arquivo do Cadastur, release do Overture, id da coleta ou SHA do YAML.
- **Idempotência:** a chave é fonte + item + campo + revisão. Reaplicar a mesma revisão não faz nada; uma revisão nova sempre registra, mesmo com valor igual.
- **Valor atual de cada fonte:** a última observação vigente dela. O histórico fica completo, e A → B → A funciona.
- **Decisão e vigência são separadas:** decisão = `suggested | accepted | rejected`; vigência = `valid_from`/`valid_to`.
- **Campo que some da fonte:** encerra a observação daquela fonte e vale a próxima na precedência. Comodidade fora do anúncio volta a `unknown`; fato apagado do YAML devolve o campo à próxima fonte (ex.: Booking). Ausência nunca vira `no`.
- **Observação da curadoria = valor + evidências** (tipo, URL e data de cada uma). Um commit que não muda o fato nem as evidências citadas não gera observação nova; reconfirmar é citar evidência com data nova, mesmo que outra evidência da lista seja mais recente. Assim, editar um arquivo não "reconfirma" os outros fatos do destino.
- **Ordem das revisões da curadoria:** o sync lê os arquivos do próprio commit e só aceita um commit que descende do último sincronizado. Um commit antigo nunca volta a ser o estado vigente; voltar atrás é um commit novo.
- **Voltar atrás na curadoria:** desfazer o commit no git gera um SHA novo, que segue o mesmo caminho.

## Alternativas consideradas
Ordem global única; toda fonte automática só sugerir (exigia confirmação humana para cada comodidade). Deduplicar afirmações pelo valor (perde histórico e não distingue repetição de reconfirmação). Descrição escrita à mão por hospedagem (não escala) ou gerada e revisada uma a uma (trabalho manual recorrente).

## Consequências
Revisão humana para tudo o que vier de IA, menos a descrição, que troca a revisão por hospedagem pela calibração do guia: uma amostra gerada sem publicar (`pnpm qe describe <destino> --dry-run`) é lida antes de abrir cada destino, e o guia é ajustado até a amostra ficar boa. Depois, só leitura de amostras de vez em quando. Custo de IA por geração, pequeno no volume do MVP. Comodidades de OTA aparecem no site sem confirmação humana, com o anúncio como evidência; curadoria e proprietário continuam acima na precedência.

## Revisitar quando
Novas fontes entram editando a configuração e o adaptador. Descrição: taxa de reprovação na conferência alta, ou texto publicado com fato errado.

Ver também: [arquitetura.md](../arquitetura.md).
