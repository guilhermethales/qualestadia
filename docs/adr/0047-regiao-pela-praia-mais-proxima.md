# ADR-0047 — Em destino de praia, a região é a praia mais próxima

- **Status:** Aceita
- **Data:** 2026-12-29
- **Complementa:** [ADR-0003](0003-destino-e-area-turistica.md) (contorno pelos bairros do OSM, que continua valendo nas outras cidades)

## Contexto
Em São Miguel dos Milagres, a pergunta de quem escolhe é "em qual praia ficar". O contorno por bairros do OSM não responde: só quatro das vilas têm ponto de bairro. Toque, Riacho, Marceneiro e Patacho caíam em "Sede e outras praias".

A malha do IBGE também corta a areia. Quatro pontos de praia ficavam fora de qualquer região, e a coleta descarta o anúncio cujo ponto cai fora da malha: perderíamos hospedagens de beira-mar.

## Decisão
1. **Cada região aponta para um lugar** (`regioes › lugar` no `geografia.yaml`), na ordem da costa. Se uma região tem `lugar`, todas têm, sem `bairros_osm` nem `resto`.
2. **A região da hospedagem é a do ponto mais próximo**, também no interior dos municípios. Não há "entre X e Y" nem região para o que sobra. Uma região pode ter um segundo ponto (`segundo_ponto`), que só entra nesta conta e nos contornos: move a divisa com a vizinha sem mudar o ponto da praia, a linha nem as distâncias. Ele fica entre as duas praias vizinhas; fora disso, o `pnpm validate` e o `geo:regions` dão erro.
3. **A linha das praias** liga esses pontos. Uma faixa de 1.500 m de cada lado dela (`BEACH_STRIP_M`) entra no destino mesmo fora da malha do IBGE, nos contornos e na coleta. Município de fora do destino não entra, nem dentro da faixa: do outro lado do rio Manguaba é Japaratinga.
4. **A distância é até a linha, em linha reta** (`nearestBeach`, em `@qe/domain`). A mais de 1.500 m, o texto traz a distância, de 0,5 em 0,5 km. Ela nunca vira minutos nem "pé na areia". Nenhum texto diz que a hospedagem fica "na praia": é "Praia mais próxima: Patacho". Na vila, "Perto da vila de Porto de Pedras" até 1.500 m e, acima disso, "Vila mais próxima: Porto de Pedras, a cerca de 22 km".
5. **Contorno e conta usam a mesma projeção.** O banco decide pelo contorno (`regioes.geojson`) e o site calcula a distância pela função; um teste percorre a costa e exige a mesma praia nos dois.
6. **A vila de Porto de Pedras entra como região**, embora não seja praia. Sem ela, quem fica na vila apareceria como Patacho, a cerca de 3 km.
7. **Passo de Camaragibe entra só pelo litoral** (recorte de 2 km). A sede fica a 12 km do mar.

## Alternativas consideradas
- Cadastrar os bairros que faltam no OSM: não resolve a areia fora da malha.
- Alargar o município em volta: o cálculo dos contornos falhava e entraria área de cidade vizinha.
- Distância até o ponto de cada praia: as praias têm até 5 km, e quem está na areia longe do ponto apareceria a quilômetros dela.

## Consequências
- O ponto de cada praia precisa ficar no meio da areia: perto de uma ponta, a outra ponta cai na praia vizinha. O de Tatuamunha é uma estimativa: o OpenStreetMap só tem um ponto, já perto da foz, e o guia usa o meio da costa entre o fim da Lage e a foz.
- A divisa entre Marceneiro e Barra de Camaragibe é estimada. O OpenStreetMap não diz onde uma acaba e a outra começa; o guia a põe perto de -9,3077, onde os anúncios de hospedagem passam de um nome para o outro, com um segundo ponto do Marceneiro. Só essa região usa o campo.
- Rio não conta: perto de uma foz, uma casa pode receber a praia da outra margem. Se isso importar para alguma hospedagem, corrige-se a coordenada na curadoria.
- No Airbnb, o ponto é aproximado. Na simulação com desvio de até 180 m, 3% a 4% das hospedagens a até 1 km do mar trocariam de praia, quase sempre pela vizinha.
- A Praia dos Morros fica do outro lado do rio Camaragibe e não é uma região: hospedagem de lá cai em Barra de Camaragibe.
- Mudou uma praia, a ordem ou o recorte: `pnpm qe geo:regions <destino>` (não consulta o OSM). O `pnpm validate` acusa contorno velho, e a área guardada da coleta é refeita sozinha.

## Revisitar quando
Outro destino de praia for aberto, ou a revisão mostrar erros por causa de rio.
