# ADR-0036 — Descrição da hospedagem por IA, com conferência automática

- **Status:** Aceita — os dados do anúncio do [ADR-0039](0039-dados-do-anuncio.md) (tamanho, camas, vaga privativa perto, regras da casa) ficam fora das entradas
- **Data:** 2026-12-25
- **Substitui em parte:** [ADR-0015](0015-precedencia-e-ia.md) (entradas, escrita em uma passada, conferência, modelos, trava e exibição da descrição), [ADR-0018](0018-politica-de-uso-por-fonte.md) (trechos literais de anúncios nos exemplos e no guia de escrita no repositório público) e [ADR-0025](0025-ci-codeowners-ambientes.md) (só o worker de produção escreve as descrições).

## Contexto
O ADR-0015 previa extrair afirmações numa primeira passada e escrever numa segunda, com os textos do Booking, do Airbnb e do site oficial. A ficha precisa reunir o que distingue a hospedagem e o que ajuda a escolher um quarto, inclusive detalhes que só aparecem nas listas de comodidades. O guia também tem informação própria, como o tempo medido a pé.

Em dezembro de 2026, a equipe comparou cinco escritores e leu os textos às cegas. A calibração usou duas amostras de 20 hospedagens de Tiradentes. A [de referência](../../data/ia/descricao/comparacao/referencia.yaml) inclui os três casos dos exemplos. A [inédita](../../data/ia/descricao/comparacao/inedita.yaml) permite conferir o resultado em hospedagens que o modelo não viu nos exemplos.

## Decisão
- **Só quem está no ar.** O `describe.property` escreve apenas para as hospedagens publicadas. Um rascunho (estacionamento a confirmar, junção pendente, poucas fotos) espera entrar na versão no ar: a publicação que traz hospedagens novas pede as descrições delas, que chegam na publicação seguinte. Assim o custo não vai para fichas que talvez nunca entrem no site. Uma hospedagem pedida pelo nome (`--slug`, teste comparativo) entra mesmo em rascunho. A descrição já gravada de quem volta a rascunho continua guardada.
- **Precedência.** Continua a exceção do ADR-0015 para a descrição aprovada automaticamente. O `resumo` da curadoria (`summary`) tem prioridade sobre a IA tanto na geração quanto na publicação. O texto gerado não altera os fatos nem os filtros.
- **Entradas.** O `describe.property` usa o texto e a lista de comodidades de cada anúncio válido do Booking e do Airbnb vinculado à hospedagem ou ao quarto. O texto vem da última leitura disponível no bruto dentro do prazo da fonte. Só a lista, sem texto de ao menos um anúncio, não basta para gerar uma descrição. O site oficial fica fora da escrita. Da mesma montagem usada na publicação vêm nome, tipo, cidade, região, atributos, quartos, serviços e tempos a pé até os lugares de referência, com indicação do principal.
- **Fidelidade.** Os fatos chegam em duas listas, o que a hospedagem tem e o que ela não tem, com nome curto e alcance de cada atributo (`atributos.yaml`, campo `na_descricao`). Um detalhe do anúncio pode entrar mesmo sem atributo correspondente. Um fato `no` prevalece e uma divergência entre os anúncios fica de fora. Quando o anúncio contradiz a região urbana cadastrada, a ficha fica sem descrição até a curadoria conferir a região.
- **Uma passada de escrita.** O escritor devolve o texto e as afirmações com a origem de cada uma (texto de anúncio, comodidade ou fato) numa resposta estruturada. O [guia de escrita](../../data/ia/descricao/guia.md) e os [exemplos](../../data/ia/descricao/exemplos/README.md) definem a forma e o tom. Cada destino pode complementar o guia em `data/destinos/<slug>/descricao.md`.
- **Texto para ser encontrado e citado.** A primeira frase faz sentido sozinha numa busca ou citação. Apresenta o tipo de hospedagem, o traço que a distingue, a cidade e o tempo até o ponto principal, quando medido. A região entra uma vez, onde ajudar. O texto reúne detalhes dos vários anúncios e dados do guia, como o acesso aos quartos e o trajeto medido, com a nomenclatura da ficha.
- **Tempo a pé.** Só vale a medição do guia por rota ou no local ([ADR-0013](0013-medicoes-geograficas.md)). “Perto” e “próximo” exigem até dez minutos medidos. Tempos e distâncias dos anúncios ficam de fora. A ladeira aparece em “Caminhada” e não entra nas informações enviadas ao escritor.
- **Restrições.** Ficam fora preço, nota, plataforma, contato, trechos copiados, referências ao próprio anúncio e afirmações de ausência sem um fato `no`. Preço e nota aparecem nos componentes próprios da ficha. A lista completa está em “O que nunca entra”, no guia.
- **Exemplos no repositório público.** As entradas dos exemplos e os pares “errado → certo” do guia podem conter frases literais de anúncios. Essa exceção vale só para os materiais de escrita. Nunca mostramos esses trechos no site.

### Conferência automática
Primeiro o código aplica regras fixas, depois outro modelo confere o texto pelo “Antes de entregar” do guia. Reprovam invenções, contradições, omissões de ressalvas, conteúdo proibido e cópia. Atribuir uma comodidade a todos os quartos quando só um a oferece, ou ligar dois itens que a fonte lista separadamente, conta como invenção.

O código identifica ressalvas de uma lista fechada, como cobrança à parte, área fora da reserva, uso exclusivo por adultos e acesso só por escada. O avaliador confere cada uma. O guia pede que ele cite literalmente o trecho que motivou a reprovação. Se nenhuma citação se confirmar no texto ou na ressalva omitida, a crítica fica como observação. Uma reprovação sem citação ainda vale. Só o código decide se houve cópia de oito palavras seguidas do anúncio. Nomes e enumerações de itens têm exceção. Uma sequência de condições de uso não é uma enumeração.

Escolha, detalhes, fluidez, utilidade, texto próprio e forma recebem notas de 0 a 4. O resultado ponderado de 0 a 100 serve para comparar modelos e versões do guia. Nenhuma nota de qualidade reprova por si só.

O escritor recebe os motivos da reprovação e pode reescrever até duas vezes. Na terceira reprovação, o sistema registra um `job_event`, gera um alerta e deixa a ficha sem descrição. Falha do provedor preserva a descrição anterior.

### Modelos
O **Claude Haiku 5.5 escreve** e o **GPT-6 Luna confere**. No teste às cegas com 20 hospedagens, a equipe preferiu o Haiku em 11 e publicaria 19 dos seus textos. O Luna, de outra família, detectou erros de relação e de alcance que o Sonnet deixou passar, a cerca de um quarto do custo de avaliação.

Os modelos ficam em [config.yaml](../../data/ia/descricao/config.yaml). O `@qe/llm` usa o OpenRouter com fornecedores que não guardam os dados nem os usam para treino, ou a API da Maritaca sem guardar a resposta. O comando `pnpm qe describe:compare` usa as [configurações do teste](../../data/ia/descricao/comparacao/README.md) e separa os textos da chave de identificação dos modelos para permitir a leitura às cegas.

### Versão, publicação e acompanhamento
- **Versão.** Cada registro em `property_description` guarda os modelos, o hash das entradas e o hash do guia. Este último inclui o guia, os exemplos, o complemento do destino, o arquivo de configuração e a versão dos prompts. Mudou esse conjunto, o worker refaz as descrições afetadas. Mudou um anúncio, fato ou medição, refaz só a descrição daquela hospedagem. A mesma lista em outra ordem ou o mesmo texto com outros espaços não contam como mudança.
- **Gasto.** Cada registro guarda em `review.usageByPass` o gasto da escrita (com as reescritas) e o da conferência, com os tokens lidos do cache e os de raciocínio, quando o provedor informa. O log do worker e o `pnpm qe describe` mostram a mesma separação. Esses números orientam os próximos cortes de custo: o que o avaliador recebe do guia, o número de tentativas e o raciocínio da escrita.
- **Ambientes.** O worker só escreve com a coleta ligada. No staging, com `QE_COLLECT=off`, as descrições chegam pela cópia semanal do banco de produção. Para um teste manual sem gravar, use `pnpm qe describe <destino> --dry-run --out amostra.md`.
- **Trava por destino.** A equipe lê uma amostra antes de ligar `descricao.publicar: true` em `destino.yaml`. Até lá o worker não escreve as descrições do destino, para não pagar por texto que o site não mostra: o job confere a chave antes de chamar a IA e termina sem erro. A amostra sai do `pnpm qe describe`, que o operador roda à mão e não depende da chave. A publicação omite as descrições já gravadas. Só textos aprovados e sem resumo da equipe chegam ao catálogo.
- **Exibição.** A descrição abre a ficha logo abaixo dos destaques, em parágrafos. A ficha informa que a descrição se baseia nos anúncios da hospedagem. O link “Como fazemos” leva à seção de “Como medimos” que identifica o Booking e o Airbnb como fontes dos anúncios. O resumo da equipe tem a mesma prioridade no corpo, na meta description e no JSON-LD. Na falta dele, a meta description usa a abertura da descrição e o `LodgingBusiness` recebe o texto integral, com os parágrafos unidos por espaço.
- **Fim da calibração.** A rodada 26 (`PROMPT_VERSION` 17) encerra os ajustes. Depois da abertura, a equipe lê uma amostra das fichas publicadas uma vez por mês. Só altera o guia diante dos sinais abaixo, com base em casos do site. Não há limite numérico fixo nem novas rodadas de rotina.

## Alternativas consideradas
- **Outros escritores.** Maritaca S5 Nano, Qwen3.7 Flash, GPT-6 Luna e Claude Sonnet 5.5 participaram da comparação. Mesmo mais caro, o Sonnet errou mais o sentido que o Haiku.
- **Sonnet como avaliador.** Deixou passar erros importantes e custou mais que o Luna.
- **Cinco exemplos novos.** Nas rodadas 20 a 22, o avaliador aprovou mais textos com eles. Na leitura às cegas, os exemplos anteriores venceram por 20 a 14 nos pares comparáveis.
- **Escrita automática no staging.** Dobraria o custo para obter textos que já chegam na cópia semanal.
- **Continuar ajustando caso a caso.** Cada rodada corrigia parte dos casos e criava problemas em outros.

## Consequências
- Custo aproximado de US$ 0,01 por descrição aprovada. Na rodada 26, passaram 15 de 20 na amostra de referência e 18 de 20 na inédita. Na leitura às cegas, a equipe encontrou erros em 2 dos 33 textos aprovados e publicaria 3 dos reprovados. Essas três fichas ficam sem texto.
- Trechos dos anúncios ficam visíveis no repositório público. O staging só recebe automaticamente as descrições após a cópia do banco.
- Ainda há casos em que a instrução “No texto” esconde um detalhe útil, o escritor liga itens separados, usa o título do anúncio como nome próprio ou produz frases picadas. O avaliador às vezes recusa um texto publicável por excesso de rigor. A equipe aceita essas pendências na abertura.
- A Fazenda da amostra fica sem descrição até a curadoria conferir a região. O cadastro aponta o Centro Histórico, em conflito com o anúncio.

## Revisitar quando
- A taxa de reprovação na conferência estiver alta.
- O avaliador reprovar por excesso de rigor o que a equipe publicaria.
- Uma descrição publicada trouxer um fato errado.
- A descrição afirmar com frequência o que a ficha mostra como “a confirmar”. Nesse caso, extrair os fatos dos anúncios antes da escrita.

Ver também [arquitetura.md](../arquitetura.md) e [ADR-0033](0033-google-maps-coleta-e-resumo.md).
