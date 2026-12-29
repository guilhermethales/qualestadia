# data/: fatos e configuração

Rode `pnpm validate` depois de mudar qualquer arquivo daqui.

- **Estados:** `yes | no | unknown | not_applicable`. Ausente = `unknown`. `value` só quando `state: yes`.
- **Medições:** `straight_line` serve só para triagem; o site mostra tempo apenas de `route_osm` ou `manual`.

## Atributos e filtros

- **Atributo novo:** entrada em `atributos.yaml` (chave snake_case, escopo, tipo). Código só muda com um **tipo** novo de valor. Nunca renomeie uma chave publicada: crie outra e migre.
- **Filtro novo num destino:** o atributo já existe em `atributos.yaml`; acrescente em `destinos/<slug>/destino.yaml › filtros`. Em destino de praia, o filtro `tipo: region` lista todas as regiões, sem `chave` nem `escopo`; o `rotulo` de cada opção é o nome da praia no site inteiro (ADR-0047).
- **Comodidade de anúncio → atributo:** `fontes/comodidades.yaml` (expressão regular → atributo). Listada vira `yes`; ausente não vira nada; "não oferecido" do Airbnb vira `no`, só em anúncio da hospedagem inteira. No Booking, comodidade ausente continua "a confirmar"; o único "não" vem das regras da casa: "Pets não permitidos" vira `aceita_pets: no` (ADR-0039). Para escolher o que mapear: `pnpm qe amenities:survey <destino>`.

## Destinos

- **Destino novo:** use a skill `novo-destino`.
- **`destinos/<slug>/destino.yaml`:** municípios (UF + nome, como no IBGE), âncoras, filtros, páginas de filtro (`landings`), mínimos e o que liga por destino:
  - `precos.ocupacoes` (ADR-0027; padrão: 2 adultos);
  - `avaliacoes_google` (ADR-0033; `limite` = piloto);
  - `nota_do_guia` (ADR-0034; `alcance: avaliacoes` ou `todas`);
  - `descricao.publicar` (ADR-0036; só depois de ler a amostra do destino): sem `true`, o worker não escreve as descrições e o site não as mostra (ADR-0054). Destino que já tem descrições gravadas: rode `pnpm qe describe <destino>` antes de ligar;
  - `noticias.buscas` (ADR-0038); `noticias.intervalo_dias` espaça mais (padrão 2, dia sim, dia não; 3 = uma a cada três dias). O worker não a escreve com `QE_COLLECT=off`;
  - `coleta: desligada` (ADR-0046) pausa a coleta da cidade, por PR e promoção; o worker só mantém a publicação. Com 14 dias sem releitura, as hospedagens perdem o botão de reserva e saem das listas.
- **Página da cidade no Booking:** a coleta e os preços abrem `booking.com/city/br/<nome-do-municipio>`. Se o endereço for outro (Porto de Pedras é `porto-de-pedras-br`), informe em `municipios › booking`.
- **`destinos/<slug>/geografia.yaml`:** cada região lista bairros do OSM; o contorno é gerado. Mudou bairro ou raio: `pnpm qe geo:regions <slug>` e suba o `regioes.geojson` junto. `na_frase` diz como a região entra numa frase ("na zona rural de Tiradentes") e é exigida quando o destino publica descrições.
- **Destino de praia (ADR-0047):** cada região leva `lugar` (um dos `lugares`, com coordenada exata), na ordem da costa, sem `bairros_osm` nem `resto`. A região da hospedagem é a praia mais próxima, e 1.500 m de cada lado da linha das praias entram na coleta mesmo fora da malha do IBGE.
  - A divisa fica no meio entre dois pontos; para movê-la sem mexer no ponto da praia, use `segundo_ponto` na região.
  - Região que não é praia leva `texto` e `texto_longe` na opção do filtro.
  - O site fala da praia, e não da caminhada, em destino sem âncora (`ancoras: []`) e com o filtro `tipo: region`.
  - Mudou praia, ordem ou recorte: `pnpm qe geo:regions <slug>`.
- **Quiz de viagem (ADR-0048):** copie `templates/quiz.yaml` para `destinos/<slug>/quiz.yaml`; `/quiz` só existe na cidade que tem o arquivo. Cartas, condições, paradas e perfis ficam nele. Ainda fora do menu, do sitemap e dos buscadores.
- **Vila de um município vizinho** (como Bichinho, em Prados): em `destino.yaml › municipios`, o município leva `regiao` e `recorte` (ponto e raio); em `geografia.yaml`, a região entra sem `bairros_osm`. Rode `pnpm qe geo:regions <slug>`. Ela tem página e fichas, mas fica fora das listas, dos números e da nota "em <cidade>" (ADR-0003). O tempo a pé não é publicado: ponha na `descricao` da região a distância de carro até a cidade, que é o que a ficha mostra.

## IA e nota

- **`ia/`:** guia e modelos de cada uso (descrição, avaliações, notícias). Mudar o guia, os exemplos ou a configuração da descrição faz o worker reescrever todas as dos destinos com `descricao.publicar: true`, com custo: leia `.agents/skills/operar-dados/references/descricao-ia.md` antes.
- **`nota.yaml`:** pesos e comodidades da nota do guia, iguais para toda cidade. Comodidade que vem de atributo de lista (como `estacionamento`) leva `valores` com as opções que contam. A régua sai dos dados de cada uma, na publicação, e a nota só ordena `/ranking`.

## Hospedagens

- **Real:** `curadoria/`, com evidência. Leia `curadoria/AGENTS.md`.
- **Fictícia:** `demo/<slug>.json`, no formato publicado (modelo em `templates/hospedagem.yaml`). Todo registro com `isDemo: true`, links para `example.com` e fotos com `license: demo`. Lugar real (OSM) pode; hospedagem real, não. Ids são uuid v5 de `property:<destino>/<slug>` e `link:<destino>/<slug>/<canal>[/<quarto>]` (`demoUuid` em `tools/cli`).
