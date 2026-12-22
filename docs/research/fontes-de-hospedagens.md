# Fontes de dados para hospedagens

Resumo das fontes em uso, 18 de dezembro de 2026. A decisão está no [ADR-0016](../adr/0016-fontes-de-hospedagens.md). O levantamento completo, com cerca de 40 fontes, licenças, ranking e contagens, está em [levantamento completo](fontes-de-hospedagens-levantamento-completo.md).

Foco inicial: **Tiradentes**, depois três destinos. Critério de escolha: poucas fontes, coleta automática, e cobertura de tudo o que o portão de publicação exige (hospedagem identificada, localização confirmada, link de reserva válido, 3 fotos e atributos obrigatórios).

O portão exige link do Booking ou do Airbnb (ADR-0028). Por isso, a coleta dessas duas plataformas é a principal fonte de **descoberta** e de **conteúdo**, e as demais completam identidade, localização e detalhes.

## As cinco fontes

| # | Fonte | Acesso | Papel | Tiradentes |
|---|---|---|---|---|
| 1 | **Booking** | Coleta por serviço de terceiros (ex.: atores do Apify) ou scraper próprio; Demand API se aprovada ([ADR-0017](../adr/0017-booking-airbnb-coleta.md)) | Hospedagens da cidade, link, quartos, comodidades, fotos, coordenada | Medir no piloto |
| 2 | **Airbnb** | Coleta por serviço de terceiros ou scraper próprio (ADR-0017) | Casas, chalés e pousadas só no Airbnb; quartos, comodidades, fotos, link. Coordenada aproximada | Medir no piloto |
| 3 | **Cadastur** | Arquivo oficial trimestral ([dados.turismo.gov.br](https://dados.turismo.gov.br/pt_BR/dataset/meios-de-hospedagem)), licença ODbL | Identidade formal: CNPJ, nome, endereço, site | 92 registros, 91 regulares, 56 com site |
| 4 | **Overture Places** | Arquivo aberto GeoParquet ([docs](https://docs.overturemaps.org/guides/places/)), CDLA Permissive 2.0 / Apache 2.0 | Coordenada independente para corroborar a localização; candidatas que faltam | 313 pontos nomeados de hospedagem, com duplicatas e ruído; 61 com nome igual ao do Cadastur |
| 5 | **Site oficial** | Scraping próprio + IA (JSON-LD `Hotel`/`LodgingBusiness`, páginas de quartos) | Detalhes por quarto e de estrutura, fotos, confirmação de identidade | 56 sites no Cadastur |

**Rotas e tempos a pé** vêm do OpenRouteService sobre o OpenStreetMap ([ADR-0013](../adr/0013-medicoes-geograficas.md)). O OSM também dá os pontos de referência (Largo das Forras etc.), mas não é fonte de hospedagens: tem só 40 pontos nomeados em Tiradentes.

## De onde vem cada dado da ficha

| Dado | Fonte principal | Confirmação |
|---|---|---|
| Quais hospedagens existem | Booking + Airbnb | Cadastur e Overture acham quem falta |
| Identidade formal (CNPJ, nome) | Cadastur | Site oficial |
| Localização confirmada | Overture | Booking, a até 50 m ([ADR-0019](../adr/0019-portoes-de-publicacao.md)) |
| Link de reserva | Booking / Airbnb | Verificação semanal; vale 14 dias |
| Quartos e comodidades | Booking / Airbnb (publicam direto) | Site oficial (sugestão) |
| Estacionamento (obrigatório em Tiradentes) | Booking | Site oficial |
| Fotos | Booking / site oficial | Airbnb |
| Tempo a pé e ladeira | OpenRouteService | — |

Nenhuma fonte diz o que **não** existe: "hidro só no quarto Luxo" e qualquer "não" continuam dependendo de confirmação.

## Reserva

Entram só se o piloto mostrar necessidade.

| Fonte | Para quê | Gatilho |
|---|---|---|
| **Google Places** | Terceira coordenada quando o Overture não tem a hospedagem. Os termos só permitem guardar o `place_id` (coordenada por até 30 dias) | Muitas fichas presas em localização aproximada |
| **Receita Federal via BrasilAPI** | Sinal de CNPJ baixado | Hospedagens fechadas com anúncio ainda ativo |

## Fora das fontes, mas necessário

- **Programa de afiliados do Booking** (CJ/Awin): receita do clique. Pedir a adesão já. A coleta automatizada do Booking pode atrapalhar a aprovação ou levar a descredenciamento.
- **Fornecedor da coleta** (Apify, Bright Data ou scraper próprio): escolha por custo e taxa de acerto no piloto.
- **Malha municipal do IBGE**: recorte do destino para Cadastur e Overture.

## Descartadas por ora

| Grupo | Motivo |
|---|---|
| OpenStreetMap como fonte de hospedagens, Foursquare, Geoapify, HERE, TomTom, Amazon Location | Repetem Overture ou OSM |
| Expedia (Rapid, Travel Redirect), trivago, KAYAK, Hotelbeds, Nuitée, Duffel, Agoda, Amadeus, Omnibees, Decolar | Preço e distribuição: preço vem da busca com datas do Booking e do Airbnb (ADR-0027), saída só Booking/Airbnb |
| Tripadvisor Terra | Avaliações: o produto exibe só as notas do Booking e do Airbnb, lidas pela coleta (ADR-0017) |
| GIATA, Vervotech | Só fazem sentido com vários catálogos contratados |
| SerpApi, DataForSEO | Dependem de datas e preço; a coleta direta já casa pousada e anúncio |
| Inside Airbnb, AirDNA, Lighthouse | Inteligência de mercado; Inside Airbnb não cobre Tiradentes |
| PMS, channel manager, iCal | Exigem autorização de cada pousada; disponibilidade adiada |
| Formulário do proprietário, guias e inventários locais, associações | Trabalho manual |
| Cadastur de campings, pesquisas do IBGE, Wikidata, Common Crawl | Fora do escopo ou sem ganho para fichas |

## O que medir no piloto de Tiradentes

1. Quantas hospedagens a busca por cidade traz no Booking e no Airbnb, e quantas casam com Cadastur e Overture.
2. Custo da coleta por hospedagem e taxa de falha ou bloqueio.
3. Quantas fichas passam no portão só com as cinco fontes, e o motivo de quem fica em rascunho (localização, fotos, estacionamento).
4. Quantas ficam presas em localização aproximada: é o gatilho do Google Places.
