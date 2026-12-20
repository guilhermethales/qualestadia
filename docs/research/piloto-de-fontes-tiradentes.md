# Piloto de fontes — Tiradentes/MG

Gerado em 2026-12-20 por `pnpm --filter @qe/source-pilot pilot report tiradentes`. Passo 1 da F1 (`docs/arquitetura.md §6.3`): as cinco fontes do ADR-0016 rodadas para a cidade, sem banco. Os dados brutos ficam em `tools/source-pilot/.data/` (fora do git).

## 1. O que cada fonte trouxe e quanto custou

| Fonte | Revisão | Registros | No município | Requisições | Falhas | Bloqueios | Erros de leitura | MB | Minutos |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Booking | 2026-12-19 | 176 | 152 | 16 | 4 (25%) | 1 | 0 | 8.89 | 1.4 |
| Airbnb | 2026-12-19 | 895 | 753 | 873 | 0 (0%) | 0 | 0 | 507.96 | 42.7 |
| Cadastur | Terceiro Trimestre 2026 | 92 | 92 | 2 | 0 (0%) | 0 | 0 | 3.56 | 0 |
| Overture | 2026-12-16.0 | 247 | 220 | 2 | 0 (0%) | 0 | 0 | 0 | 0.2 |
| Site oficial | 2026-12-19 | 118 | 118 | 118 | 44 (37%) | 0 | 0 | 14.59 | 2.8 |

- **Booking:** Discovery: 176 properties across 15 city landing pages.
- **Booking:** Dated search silently blocked ("0 propriedade tem disponibilidade neste destino e arredores").
- **Airbnb:** Search: 120 pages; 895 unique listings in the bounding box, 753 inside the municipality polygon.
- **Airbnb:** Details: 753 listing pages parsed (embedded JSON).
- **Cadastur:** File: https://dados.turismo.gov.br/dataset/d2333d1b-db1e-438b-955a-028db80a031e/resource/fc27e819-6196-47c3-8929-07eac196f3e2/download/meio-de-hospedagem.xlsx
- **Cadastur:** No coordinates: only the Receita Federal address.
- **Overture:** Release 2026-12-16.0; query took 10 s straight from the public S3 bucket (DuckDB).
- **Overture:** Filtered by the municipality bounding box; `inMunicipality` applies the IBGE polygon.
- **Site oficial:** 118 distinct domains from Cadastur and Overture (platform domains excluded).

## 2. Universo de hospedagens depois do casamento

- **1.108 candidatas** depois de juntar as fontes (132 junções automáticas; 132 pares ficariam como proposta).
- 870 com anúncio descoberto no Booking ou no Airbnb (busca, página temática ou rodada anterior).
- **870 com anúncio verificado** (página do anúncio lida até 14 dias antes de 2026-12-20). É o denominador da meta da F2 (§6.4): 60% = **522 fichas**.
- 20 grupos de anúncios por quarto do mesmo anfitrião, com o mesmo nome de hospedagem e a até 1.000 m, viraram uma hospedagem só no Airbnb; 37 anúncios de quarto de anfitriões com vários quartos ficaram separados (sem nome em comum ou longe demais); 0 grupos com nome em comum passavam de 1.000 m entre os anúncios mais distantes e ficaram como proposta.

| Combinação de fontes | Candidatas |
|---|---:|
| Airbnb | 719 |
| Overture | 158 |
| Booking | 114 |
| Cadastur | 57 |
| Booking + Overture | 25 |
| Cadastur + Overture | 23 |
| Booking + Cadastur + Overture | 12 |

Do Cadastur: 92 registros; 12 (13%) casaram com um anúncio do Booking ou do Airbnb.

Regras de junção usadas:

| Regra | Junções |
|---|---:|
| `airbnb_same_host_rooms+name` | 56 |
| `name+distance` | 38 |
| `cadastur:name+phone` | 18 |
| `cadastur:name+domain` | 18 |
| `site_links_booking+domain` | 2 |

## 3. Portão de publicação

Passariam no portão **709 de 870** hospedagens com anúncio verificado (81%), sem nenhuma intervenção humana. Critérios (ADR-0019): localização sem conflito (pino do Booking, ou aproximada para quem só está no Airbnb), sem junção pendente (só para quem não tem pino do Booking, ADR-0029), ≥ 1 canal, ≥ 3 fotos e estacionamento conhecido.

Motivos de quem tem anúncio e não passa (uma hospedagem pode ter mais de um):

| Motivo | Hospedagens |
|---|---:|
| estacionamento desconhecido | 95 (11%) |
| junção pendente (proposta) | 71 (8%) |
| conflito de localização (mesmo nome a mais de 150 m do pino) | 15 (2%) |
| menos de 3 fotos | 2 (0%) |

| Estacionamento (hospedagens com anúncio) | Hospedagens |
|---|---:|
| `on_site` | 665 |
| `unknown` | 95 |
| `street_or_nearby` | 80 |
| `none` | 30 |

## 4. Localização

| Localização (hospedagens com anúncio) | Hospedagens | Passam no portão |
|---|---:|---:|
| só Airbnb (`approx`): região, tempo a pé "a confirmar" | 719 | 573 |
| pino do Booking (`listing`): mede tempo a pé | 136 | 136 |
| conflito: retida, Google Places desempata | 15 | 0 |

Consultas ao Google Places para desempatar conflitos: **15** por rodada completa (só quando o conflito é novo).

| Distância do registro de mesmo nome | Conflitos |
|---|---:|
| > 1 km | 7 |
| 150–300 m | 4 |
| 500 m–1 km | 2 |
| 300–500 m | 2 |

## 5. Formato real dos dados (orienta o schema da F1)

- **Booking:** 176 páginas de hotel lidas. Coordenada exata em 176; mediana de 50 fotos; estacionamento por texto em 176. Quartos só aparecem com datas na busca (não coletados no piloto).
- **Airbnb:** 753 anúncios lidos. 156 são de quarto (não da hospedagem inteira); mediana de 28 fotos; estacionamento conhecido em 654. Comodidades vêm com a lista do que **não** é oferecido, ou seja, há "não" explícito.

  | Tipo de anúncio (Airbnb, no município) | Anúncios |
  |---|---:|
  | Espaço inteiro: casa | 438 |
  | Espaço inteiro: apartamento | 62 |
  | Quarto privativo em casa | 58 |
  | Quarto privativo em pousada | 53 |
  | Quarto privativo em apartamento | 29 |
  | Espaço inteiro: chalé | 20 |
  | Espaço inteiro: casa de hóspedes | 14 |
  | Microcasa | 11 |
  | Espaço inteiro: loft | 11 |
  | Espaço inteiro: cabana | 9 |

- **Site oficial:** 118 domínios; 74 respondem; 12 têm JSON-LD de hospedagem; 6 apontam para o Booking; 38 têm WhatsApp.
- **Cadastur:** sem coordenada; nome fantasia, CNPJ, endereço da Receita, telefone, site, tipo e número de UHs.
- **Overture:** coordenada exata, taxonomia (`hotel`, `bed_and_breakfast`, `inn`…), site e telefone; `operating_status` vazio.

## Conclusões

Escritas à mão em 19/12/2026 (preservadas quando o relatório é gerado de novo).

### Coleta e custo

| Fonte | Rodada completa | Bloqueio |
|---|---|---|
| Airbnb | 873 requisições, 508 MB, 43 min (busca + 753 anúncios) | Nenhum. Busca e página do anúncio por `fetch` simples, sem navegador |
| Booking | 158 requisições, 222 MB, 28 min (15 páginas temáticas + 176 hotéis) | A **busca por data** bloqueia em silêncio já na primeira consulta (redireciona ou mostra "0 propriedades"). Páginas temáticas e páginas de hotel abrem sem bloqueio. Exige Chrome headless |
| Cadastur | 1 arquivo, 2 s | — |
| Overture | 1 consulta no S3, 10 s | — |
| Site oficial | 118 domínios, 3 min | 37% fora do ar ou com erro de conexão |

- **Coleta própria basta para começar.** Nenhum fornecedor é necessário para o Airbnb. Para o Booking, as páginas temáticas da cidade descobriram 176 hospedagens (152 no município); o Booking anuncia 358 para "Tiradentes e arredores", então a cobertura do município está entre 152/358 (piso) e algo próximo de 100% (a diferença inclui cidades vizinhas). Medir essa diferença é o próximo passo antes de contratar fornecedor.
- **As páginas temáticas variam entre rodadas** (171 a 176 hotéis). O universo é a união das rodadas, como já previsto na meta da F2.
- **O worker precisa de Chrome** para o Booking. Uma rodada semanal completa das duas plataformas leva ~70 min e ~730 MB.

### Portão

**Com a regra antiga, só 28 de 870 passariam.** O gargalo era a localização corroborada (Booking + Overture a ≤ 50 m), que barrava 842 de 870:

1. **719 hospedagens só existem no Airbnb**, quase todas casas e apartamentos inteiros. O Airbnb nunca dá a coordenada exata antes da reserva (`isExactLocation: false`).
2. **123 hotéis do Booking não têm ponto do Overture a ≤ 50 m.** O Overture não tem 82 deles com nome parecido, e em 39 o mesmo nome aparece a mais de 50 m (até 1,8 km). A coordenada do Overture vem quase toda do Meta/Facebook e diverge da do Booking, que é o pino colocado pela própria hospedagem.

**Regras novas (decididas em 19/12/2026, ADR-0019 e ADR-0029):** o pino do Booking basta; quem só está no Airbnb publica com localização aproximada, sem tempo a pé; proposta pendente segura só o lado sem pino do Booking. Com elas, **709 de 870 passam** (seções 3 e 4):

- as 136 com pino do Booking sem conflito;
- 15 conflitos de localização, que o Google Places desempata;
- 573 das 719 só no Airbnb; as outras 146 esbarram em proposta pendente (61), estacionamento desconhecido (95) ou poucas fotos (2), às vezes em mais de um.

Fora isso, o portão vai bem: **estacionamento conhecido em 89%** (Booking escreve por extenso; Airbnb lista inclusive o que não oferece) e **fotos suficientes em quase todas** (medianas de 50 no Booking e 28 no Airbnb).

### Casamento

- **Cadastur casa mal com as plataformas** (12 de 92) porque o Booking e o Airbnb não trazem telefone nem site; só nome e coordenada, e o Cadastur não tem coordenada. O Cadastur serve para identidade formal, não para descoberta.
- **Airbnb × Booking** só casam por proposta (coordenada aproximada): 42 pares (e 15 Airbnb × Overture). O denominador de 870 conta parte das pousadas duas vezes; o número real está entre ~830 e 870.
- **Anúncios por quarto do mesmo anfitrião** só viram uma hospedagem quando o título traz o mesmo nome de hospedagem e os pinos estão a até 1 km: o anfitrião sozinho juntava imóveis diferentes (pinos a até 2,1 km, com nomes como "Recanto das Águas 1, 2, 3"). O limite de 1 km cobre o deslocamento proposital do pino do Airbnb (a Candonga da Serra, um imóvel só, tem pinos a 875 m). Com as duas condições, 20 grupos se formam e 37 anúncios ficam separados; parte deles é do mesmo imóvel com título genérico ("Suíte Standard", "Quarto 3"), então o total de hospedagens pode estar um pouco inflado.
- **Canal conta só com verificação recente:** o denominador usa anúncios cuja página foi lida nos últimos 14 dias (mesma janela dos links publicados), não os só descobertos. Nesta rodada, todas as páginas foram lidas, então descobertos e verificados coincidem (870).
- **158 candidatas só do Overture** não têm anúncio no Booking nem no Airbnb: não são publicáveis (ADR-0028) e servem para detectar conflito de localização.

### O que muda no schema da F1

- **Quartos do Booking só aparecem com datas.** `ota.rooms` precisa consultar a página do hotel com uma data de referência.
- **O Airbnb informa "não oferecido" explicitamente.** Hoje a regra é "ausente = unknown, nunca no"; um "não oferecido" explícito da plataforma é uma afirmação de "não" com fonte. Decidir se vira `no`.
- **Estacionamento precisa de quatro valores** na prática: no local, na rua ou nas proximidades, não tem, desconhecido.
- **O tipo do anúncio do Airbnb** (`ENTIRE_HOME` × `PRIVATE_ROOM` + "em pousada", "em casa") é o que separa pousada de casa de temporada.

### Decisões que o piloto pediu (todas tomadas em 19/12/2026)

1. **Regra de localização** (ADR-0019): o pino do Booking basta; conflito de mesmo nome a mais de 150 m → Google Places desempata.
2. **Hospedagens só no Airbnb** (ADR-0019): publicam com a região e o tempo a pé "a confirmar", fora dos filtros e no fim da ordenação por tempo a pé.
3. **Proposta pendente** (ADR-0029): segura só o lado sem pino do Booking.
4. **Meta da F2** (§6.4): mantém ≥ 40 publicadas e ≥ 60% das hospedagens com anúncio (no piloto, 81%) e acrescenta ≥ 80% das hospedagens do Booking com tempo a pé medido (no piloto, 136 de 151 = 90%, antes do desempate pelo Google).
