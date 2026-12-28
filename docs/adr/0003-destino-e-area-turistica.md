# ADR-0003 — Destino é área turística com regiões internas

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
Destinos turísticos nem sempre coincidem com municípios (Rota dos Milagres, Gramado + Canela).

## Decisão
`destination` tem polígono e slug comerciais e lista seus municípios (IBGE). Slugs: `tiradentes`, `sao-miguel-dos-milagres` (Porto de Pedras e Passo de Camaragibe como regiões), `gramado` (Canela como região até merecer guia próprio) e `paraty`.

**Regiões** (`data/destinos/<slug>/geografia.yaml`): cada região lista bairros e localidades do OpenStreetMap (`place=suburb|neighbourhood|quarter|hamlet|village`). O contorno não é desenhado à mão: `pnpm qe geo:regions <slug>` dá a cada bairro a área mais próxima do ponto dele no OSM (Voronoi), até um raio (`contorno_raio_m`, 600 m em Tiradentes), dentro do município (malha do IBGE), e grava `regioes.geojson`. Uma região marcada `resto` fica com o que sobra. Sem sobreposição: na divisa, vence a região que vem antes no YAML. Cada hospedagem cai na região que contém a coordenada dela (`ST_Covers`); fora de todas, fica sem região e não publica. Regiões têm tamanho de grupo de bairros, não de bairro: para quem só está no Airbnb (coordenada aproximada), a região é a única informação de localização, e uma região pequena erraria mais.

**Município vizinho** (revisão de 2026-12-28): uma vila de outro município pode entrar como uma região só. No `destino.yaml`, o município leva `regiao` (a região do `geografia.yaml`, sem `bairros_osm`) e, se for só um pedaço dele, `recorte` (ponto e raio). O contorno da região é esse recorte. A primeira é Bichinho, distrito de Prados a 8,5 km de Tiradentes, com cerca de 58 hospedagens no levantamento de 2026-12-28. As hospedagens dela têm ficha e página da região, mas ficam fora das listas, dos números, das seleções e da nota "em Tiradentes": o título seria falso. O tempo a pé até as âncoras não é publicado (seriam quase 2 horas); a ficha e a página da região dizem a distância de carro pelo texto da região. O preço é comparado com o da cidade, e a frase diz isso: "na comparação com Tiradentes". Critério que cita a região pelo nome vale como escrito. São João del-Rei não entra assim: tem demanda própria e, se abrir, é outro guia.

## Alternativas consideradas
Destino = município. Contornos desenhados à mão (exatos, mas exigem trabalho manual a cada destino). Raio em volta das âncoras (não acompanha o traçado das ruas).

## Consequências
Importação do Cadastur por lista de municípios; regiões por polígono gerado do OSM (ODbL: entra no parecer de atribuição). Perto de uma divisa, uma hospedagem só no Airbnb pode cair na região vizinha. Bairro que o OSM não tem precisa ser cadastrado lá antes de entrar numa região.

## Revisitar quando
Canela atingir volume e demanda para um guia próprio.

Ver também: [arquitetura.md](../arquitetura.md).
