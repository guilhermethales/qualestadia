# Comodidades dos anúncios: Tiradentes

Gerado por `pnpm qe amenities:survey tiradentes --md` a partir do cache da coleta. Mapa: `data/fontes/comodidades.yaml` (ADR-0017). Grupo: onde a comodidade aparece na página do Booking.

## Booking

157 anúncios com a página lida (157 da hospedagem inteira), do lote `booking_coleta.2026-12-21T14-24-27-452Z.batch.json`. 284 comodidades distintas; abaixo, as que aparecem em 3 anúncios ou mais.

### Cobertura dos atributos

Pelas mesmas regras do importador: listada → sim; "não oferecido" do Airbnb em anúncio da hospedagem inteira → não. O estacionamento sai do texto de estacionamento do anúncio, não do mapa: por isso as comodidades de estacionamento aparecem sem atributo na tabela.

| Atributo | Sim | Não |
|---|---:|---:|
| estacionamento | 126 | 0 |
| jardim | 99 | 0 |
| ar_condicionado | 86 | 0 |
| aceita_pets | 72 | 0 |
| cozinha | 66 | 0 |
| piscina | 56 | 0 |
| churrasqueira | 38 | 0 |
| acessivel_cadeirantes | 17 | 0 |
| sauna | 16 | 0 |
| lareira | 8 | 0 |
| piscina_aquecida | 5 | 0 |

### Comodidades

| Comodidade | Grupo | Anúncios | % | Atributo |
|---|---|---:|---:|---|
| Português | Idiomas falados | 154 | 98% | — |
| Papel higiênico | Banheiro | 136 | 87% | — |
| Banheiro privativo | Banheiro | 134 | 85% | — |
| Chuveiro | Banheiro | 133 | 85% | — |
| TV de tela plana | Mídia / Tecnologia | 132 | 84% | — |
| Toalhas | Banheiro | 124 | 79% | — |
| Acesso Wi-Fi disponível em todas as áreas, gratuitamente. | Internet | 120 | 76% | — |
| Roupa de cama | Quarto | 119 | 76% | — |
| Quartos para famílias | Geral | 118 | 75% | — |
| Quartos para não fumantes | Geral | 112 | 71% | — |
| Tomada perto da cama | Comodidades do quarto | 107 | 68% | — |
| Jardim | Área ao ar livre | 99 | 63% | jardim |
| Ar-condicionado | Geral | 86 | 55% | ar_condicionado |
| Frigobar | Alimentos e bebidas | 83 | 53% | — |
| Cabideiro | Comodidades do quarto | 75 | 48% | — |
| Guarda-roupa ou armário | Quarto | 74 | 47% | — |
| Móveis na área externa | Área ao ar livre | 74 | 47% | — |
| Produtos de banho grátis | Banheiro | 72 | 46% | — |
| Ventilador | Comodidades do quarto | 68 | 43% | — |
| Proibido fumar em todas as áreas | Geral | 66 | 42% | — |
| Utensílios de cozinha | Cozinha | 60 | 38% | — |
| Varanda | Área ao ar livre | 59 | 38% | — |
| Secador de cabelo | Banheiro | 57 | 36% | — |
| Mesa de jantar | Cozinha | 55 | 35% | — |
| Área para refeições | Área de estar | 52 | 33% | — |
| Geladeira | Cozinha | 51 | 32% | — |
| Cooktop | Cozinha | 50 | 32% | cozinha |
| Mesa | Área de estar | 50 | 32% | — |
| Extintores de incêndio | Segurança | 49 | 31% | — |
| Aberta o ano todo | Piscina | 48 | 31% | — |
| Piscina ao ar livre | Piscina | 48 | 31% | piscina |
| Aquecimento | Geral | 47 | 30% | — |
| Ferro de passar roupa | Comodidades do quarto | 47 | 30% | — |
| Micro-ondas | Cozinha | 47 | 30% | — |
| Serviço de limpeza diário | Serviços | 47 | 30% | — |
| Vista do jardim | Vista | 47 | 30% | — |
| Recepção 24 horas | Serviços | 46 | 29% | — |
| Piso de azulejo/mármore | Comodidades do quarto | 44 | 28% | — |
| Vista das montanhas | Vista | 42 | 27% | — |
| Banheira ou chuveiro | Banheiro | 41 | 26% | — |
| Independente | Características da propriedade | 41 | 26% | — |
| Inglês | Idiomas falados | 40 | 25% | — |
| Para todas as idades | Piscina | 40 | 25% | — |
| Área específica para fumantes | Geral | 39 | 25% | — |
| Churrasqueira | Área ao ar livre | 38 | 24% | churrasqueira |
| Entrada privativa | Comodidades do quarto | 38 | 24% | — |
| Cafeteira/chaleira | Alimentos e bebidas | 37 | 24% | — |
| Canais a cabo | Mídia / Tecnologia | 37 | 24% | — |
| Estacionamento acessível | Estacionamento | 36 | 23% | — |
| Serviço de quarto | Serviços | 36 | 23% | — |
| Canais via satélite | Mídia / Tecnologia | 35 | 22% | — |
| Cadeiras / espreguiçadeiras de praia | Piscina | 34 | 22% | — |
| Varal de chão | Comodidades do quarto | 33 | 21% | — |
| Vinho / champanhe | Alimentos e bebidas | 33 | 21% | — |
| Fatura mediante pedido | Serviços de recepção | 32 | 20% | — |
| Produtos de limpeza | Cozinha | 32 | 20% | — |
| Sem estacionamento disponível. | Estacionamento | 31 | 20% | — |
| Sofá | Área de estar | 31 | 20% | — |
| Forno | Cozinha | 30 | 19% | — |
| Serviço de streaming (como Netflix) | Mídia / Tecnologia | 30 | 19% | — |
| Área para refeições ao ar livre | Área ao ar livre | 29 | 18% | — |
| Check-in / Check-out privativos | Serviços de recepção | 29 | 18% | — |
| Lounge compartilhado / Sala de TV | Serviços | 29 | 18% | — |
| Segurança 24 horas | Segurança | 29 | 18% | — |
| Guarda-sóis | Piscina | 28 | 18% | — |
| Varanda térrea | Área ao ar livre | 28 | 18% | — |
| Área para piquenique | Área ao ar livre | 27 | 17% | — |
| Toalhas de praia / piscina | Piscina | 27 | 17% | — |
| Unidade inteira localizada no térreo | Acessibilidade | 27 | 17% | — |
| Garagem | Estacionamento | 26 | 17% | — |
| Piso de madeira ou parquet | Geral | 26 | 17% | — |
| Pets permitidos. Sem custos adicionais. | Pets | 24 | 15% | aceita_pets |
| Chave de acesso | Segurança | 22 | 14% | — |
| Pets permitidos mediante pedido. Custos adicionais podem ser aplicados. | Pets | 22 | 14% | aceita_pets |
| Cozinha compacta | Cozinha | 21 | 13% | cozinha |
| Terraço coberto | Área ao ar livre | 21 | 13% | — |
| Vista da cidade | Vista | 21 | 13% | — |
| Vista de um ponto de interesse | Vista | 21 | 13% | — |
| Vista do pátio interno | Vista | 21 | 13% | — |
| Instalações para passar roupa | Comodidades do quarto | 20 | 13% | — |
| Trilhas a pé | Atividades | 20 | 13% | — |
| Andares superiores com acesso somente por escadas | Acessibilidade | 19 | 12% | — |
| Cafeteira | Cozinha | 19 | 12% | — |
| Espanhol | Idiomas falados | 19 | 12% | — |
| Terraço ao ar livre | Área ao ar livre | 19 | 12% | — |
| Acesso Wi-Fi disponível nas áreas públicas, gratuitamente. | Internet | 17 | 11% | — |
| CCTV nas áreas comuns | Segurança | 17 | 11% | — |
| Máquina de lavar roupa | Cozinha | 17 | 11% | — |
| Pets permitidos. Custos adicionais podem ser aplicados. | Pets | 17 | 11% | aceita_pets |
| Torradeira | Cozinha | 17 | 11% | — |
| CCTV fora da acomodação | Segurança | 16 | 10% | — |
| Lavanderia | Serviços | 16 | 10% | — |
| Piscina com vista | Piscina | 16 | 10% | piscina |
| Sauna | Bem-estar | 16 | 10% | sauna |
| Frutas | Alimentos e bebidas | 15 | 10% | — |
| Armários individuais | Serviços de recepção | 14 | 9% | — |
| Bar | Alimentos e bebidas | 14 | 9% | — |
| Jacuzzi | Bem-estar | 14 | 9% | — |
| Salão de jogos | Atividades | 14 | 9% | — |
| Bilhar | Atividades | 13 | 8% | — |
| Check-in / Check-out expressos | Serviços de recepção | 13 | 8% | — |
| Depósito de bagagens | Serviços | 13 | 8% | — |
| Jogos de tabuleiro / quebra-cabeças | Entretenimento e serviços para famílias | 13 | 8% | — |
| Lado raso | Piscina | 13 | 8% | — |
| Quarto antialérgico | Geral | 13 | 8% | — |
| Restaurante | Alimentos e bebidas | 13 | 8% | — |
| Sofá-cama | Comodidades do quarto | 13 | 8% | — |
| Apenas para adultos | Piscina | 12 | 8% | — |
| Balcão de turismo | Serviços | 12 | 8% | — |
| Entrega de compras | Alimentos e bebidas | 12 | 8% | — |
| Lounge / área para relaxar | Bem-estar | 12 | 8% | — |
| Cafeteria no local | Alimentos e bebidas | 11 | 7% | — |
| Cofre | Segurança | 11 | 7% | — |
| Cozinha compartilhada | Cozinha | 11 | 7% | cozinha |
| Passeios a pé | Atividades | 11 | 7% | — |
| Telefone | Mídia / Tecnologia | 11 | 7% | — |
| Toalhas/lençóis (taxa extra) | Banheiro | 11 | 7% | — |
| Todas as unidades são acessíveis para cadeiras de rodas | Acessibilidade | 11 | 7% | acessivel_cadeirantes |
| Vista da piscina | Vista | 11 | 7% | — |
| Alarme de segurança | Segurança | 10 | 6% | — |
| Banheiro compartilhado | Banheiro | 10 | 6% | — |
| Estação de carga para veículos elétricos | Estacionamento | 10 | 6% | — |
| Hipoalergênico | Geral | 10 | 6% | — |
| Instalações para pessoas com deficiência | Geral | 10 | 6% | — |
| Piscina de imersão | Piscina | 10 | 6% | — |
| Tênis de mesa / Pingue-pongue | Atividades | 10 | 6% | — |
| Acessível para cadeiras de rodas | Acessibilidade | 9 | 6% | acessivel_cadeirantes |
| Algumas unidades são acessíveis para cadeiras de rodas | Acessibilidade | 9 | 6% | — |
| Grades de segurança para bebês | Entretenimento e serviços para famílias | 9 | 6% | — |
| Italiano | Idiomas falados | 9 | 6% | — |
| Lareira ao ar livre | Área ao ar livre | 9 | 6% | — |
| Parquinho infantil | Atividades | 9 | 6% | — |
| Passeios de bicicleta | Atividades | 9 | 6% | — |
| Pets permitidos mediante pedido. Sem custos adicionais. | Pets | 9 | 6% | aceita_pets |
| Serviço de concierge | Serviços de recepção | 9 | 6% | — |
| Serviço de despertar | Serviços | 9 | 6% | — |
| Banheiro adicional | Banheiro | 8 | 5% | — |
| Café da manhã no quarto | Alimentos e bebidas | 8 | 5% | — |
| Lareira | Área de estar | 8 | 5% | lareira |
| Serviço de manobrista | Estacionamento | 8 | 5% | — |
| Terraço | Área ao ar livre | 8 | 5% | — |
| 2 piscinas | Piscina | 7 | 4% | piscina |
| Aluguel de bicicleta | Atividades | 7 | 4% | — |
| Camarim | Quarto | 7 | 4% | — |
| Espaço kids | Atividades | 7 | 4% | — |
| Geminado | Características da propriedade | 7 | 4% | — |
| Passeios ou aulas sobre a cultura local | Atividades | 7 | 4% | — |
| Rádio | Mídia / Tecnologia | 7 | 4% | — |
| Roupão de banho | Banheiro | 7 | 4% | — |
| Acesso Wi-Fi disponível nos quartos do hotel, gratuitamente. | Internet | 6 | 4% | — |
| Audição acessível | Acessibilidade | 6 | 4% | — |
| Bidê | Banheiro | 6 | 4% | — |
| Cardápios para dietas especiais (mediante pedido) | Alimentos e bebidas | 6 | 4% | — |
| Comodidades para reuniões / banquetes | Instalações e Serviços para negócios | 6 | 4% | — |
| Estacionamento gratuito e privativo disponível no local (necessita de reserva). | Estacionamento | 6 | 4% | — |
| Fax / Fotocópia | Instalações e Serviços para negócios | 6 | 4% | — |
| Isolamento acústico | Comodidades do quarto | 6 | 4% | — |
| Jogos de tabuleiro/quebra-cabeças | Entretenimento e serviços para famílias | 6 | 4% | — |
| Não há acesso à internet disponível. | Internet | 6 | 4% | — |
| Piscina 2 - Ao ar livre | Piscina | 6 | 4% | piscina |
| Piscina com bar | Piscina | 6 | 4% | piscina |
| Piscina de borda infinita | Piscina | 6 | 4% | piscina |
| Piscina infantil | Bem-estar | 6 | 4% | piscina |
| Piscina privativa | Área ao ar livre | 6 | 4% | piscina |
| Quarto(s) conjugado(s) disponível(is) | Comodidades do quarto | 6 | 4% | — |
| Refeições para crianças | Alimentos e bebidas | 6 | 4% | — |
| Serviço de passar roupas | Serviços | 6 | 4% | — |
| Serviço de transfer | Geral | 6 | 4% | — |
| Academia | Bem-estar | 5 | 3% | — |
| Área de recreação interna | Entretenimento e serviços para famílias | 5 | 3% | — |
| Banheira | Banheiro | 5 | 3% | — |
| Buffet com opções para crianças | Alimentos e bebidas | 5 | 3% | — |
| Cadeirão para crianças | Cozinha | 5 | 3% | — |
| Camas extra longas (> 2 metros) | Quarto | 5 | 3% | — |
| Canais pay-per-view | Mídia / Tecnologia | 5 | 3% | — |
| Capela / Santuário | Áreas comuns | 5 | 3% | — |
| Chaleira elétrica | Cozinha | 5 | 3% | — |
| Ciclismo | Atividades | 5 | 3% | — |
| Equitação | Atividades | 5 | 3% | — |
| Exposições temporárias de arte | Atividades | 5 | 3% | — |
| Flat particular em prédio | Características da propriedade | 5 | 3% | — |
| Passeio por bares | Atividades | 5 | 3% | — |
| Piscina climatizada | Piscina | 5 | 3% | piscina, piscina_aquecida |
| Quartos com isolamento acústico | Diversos | 5 | 3% | — |
| Spa e centro de bem-estar | Bem-estar | 5 | 3% | — |
| Vaso sanitário com barras de apoio | Acessibilidade | 5 | 3% | — |
| Babá / Serviços para crianças | Serviços | 4 | 3% | — |
| Banheira de hidromassagem | Banheiro | 4 | 3% | — |
| Fitness | Bem-estar | 4 | 3% | — |
| Happy hour | Atividades | 4 | 3% | — |
| Instalações do spa | Bem-estar | 4 | 3% | — |
| Mosquiteiro | Comodidades do quarto | 4 | 3% | — |
| Opções de transporte | Atividades | 4 | 3% | — |
| Pesca | Atividades | 4 | 3% | — |
| Pia do banheiro mais baixa | Acessibilidade | 4 | 3% | — |
| Piscina 1 - Ao ar livre | Piscina | 4 | 3% | piscina |
| Piscina 1 - Coberta | Piscina | 4 | 3% | piscina |
| Serviço de despertador/Relógio despertador | Geral | 4 | 3% | — |
| Serviços de massagem | Bem-estar | 4 | 3% | — |
| Solário | Bem-estar | 4 | 3% | — |
| Tobogã | Piscina | 4 | 3% | — |
| Vagas na rua | Estacionamento | 4 | 3% | — |
| Vaso sanitário elevado | Acessibilidade | 4 | 3% | — |
| Aluguel de carros | Atividades | 3 | 2% | — |
| Banheira ao ar livre | Bem-estar | 3 | 2% | — |
| Banho turco / Sauna a vapor | Bem-estar | 3 | 2% | sauna |
| Business center | Instalações e Serviços para negócios | 3 | 2% | — |
| Detector de fumaça | Segurança | 3 | 2% | — |
| Entretenimento à noite | Atividades | 3 | 2% | — |
| Equipamentos para recreação ao ar livre | Entretenimento e serviços para famílias | 3 | 2% | — |
| Francês | Idiomas falados | 3 | 2% | — |
| Lanchonete | Alimentos e bebidas | 3 | 2% | — |
| Piscina na cobertura | Piscina | 3 | 2% | piscina |
| Secadora de roupas | Cozinha | 3 | 2% | — |
| Serviços de beleza | Bem-estar | 3 | 2% | — |
| Serviços de maquiagem | Bem-estar | 3 | 2% | — |
| Transfer (aeroporto) | Geral | 3 | 2% | — |

## Airbnb

751 anúncios com a página lida (592 da hospedagem inteira), do lote `airbnb_coleta.2026-12-21T14-31-35-359Z.batch.json`. 468 comodidades distintas; abaixo, as que aparecem em 3 anúncios ou mais.

### Cobertura dos atributos

Pelas mesmas regras do importador: listada → sim; "não oferecido" do Airbnb em anúncio da hospedagem inteira → não. O estacionamento sai do texto de estacionamento do anúncio, não do mapa: por isso as comodidades de estacionamento aparecem sem atributo na tabela.

| Atributo | Sim | Não |
|---|---:|---:|
| cozinha | 634 | 40 |
| estacionamento | 656 | 0 |
| ar_condicionado | 182 | 440 |
| aceita_pets | 347 | 0 |
| churrasqueira | 233 | 0 |
| piscina | 130 | 0 |
| lareira | 105 | 0 |
| sauna | 7 | 0 |
| piscina_aquecida | 1 | 0 |

### Comodidades

| Comodidade | Anúncios | % | Atributo |
|---|---:|---:|---|
| Wi-Fi | 722 | 96% | — |
| Cozinha | 631 | 84% | cozinha |
| TV | 532 | 71% | — |
| Estacionamento gratuito no local | 503 | 67% | — |
| Roupas de cama | 477 | 64% | — |
| Água quente | 474 | 63% | — |
| Pratos e talheres | 464 | 62% | — |
| Itens básicos de cozinha | 463 | 62% | — |
| Itens básicos | 396 | 53% | — |
| Cabides | 394 | 52% | — |
| Refrigerador | 379 | 50% | — |
| Ferro de passar | 366 | 49% | — |
| Micro-ondas | 355 | 47% | — |
| Permitido animais | 347 | 46% | aceita_pets |
| Cafeteira | 333 | 44% | — |
| Cobertores e travesseiros extras | 328 | 44% | — |
| Taças de vinho | 304 | 40% | — |
| Local para guardar as roupas | 298 | 40% | — |
| Mesa de jantar | 295 | 39% | — |
| Secador de cabelo | 289 | 38% | — |
| Liquidificador | 266 | 35% | — |
| Cortinas blackout | 246 | 33% | — |
| O anfitrião recebe você | 239 | 32% | — |
| Produtos de limpeza | 234 | 31% | — |
| Permitido fumar | 225 | 30% | — |
| Câmeras de segurança na parte externa da propriedade | 224 | 30% | — |
| Varal para secar roupas | 211 | 28% | — |
| Entrada privada | 210 | 28% | — |
| Fogão | 208 | 28% | — |
| Forno | 206 | 27% | — |
| Sabonete para o corpo | 206 | 27% | — |
| Churrasqueira | 204 | 27% | churrasqueira |
| Ventiladores portáteis | 204 | 27% | — |
| Espaço de trabalho exclusivo | 203 | 27% | — |
| Estadias de longa duração permitidas | 200 | 27% | — |
| Café | 196 | 26% | — |
| Estacionamento gratuito na rua | 196 | 26% | — |
| Área de jantar externa | 188 | 25% | — |
| Móveis na área externa | 182 | 24% | — |
| É permitido deixar as bagagens | 181 | 24% | — |
| Chuveiro externo | 148 | 20% | — |
| Self check-in | 147 | 20% | — |
| Pátio ou varanda (Privativa) | 146 | 19% | — |
| Pátio ou varanda | 142 | 19% | — |
| Vista para as montanhas | 136 | 18% | — |
| Assadeira | 132 | 18% | — |
| Freezer | 132 | 18% | — |
| Frigobar | 131 | 17% | — |
| Ar-condicionado | 130 | 17% | ar_condicionado |
| Utensílios para churrasco | 129 | 17% | — |
| Casa de um piso | 123 | 16% | — |
| Quintal | 123 | 16% | — |
| Rede | 111 | 15% | — |
| Chaleira elétrica | 108 | 14% | — |
| Lareira interna | 105 | 14% | lareira |
| Máquina de lavar | 105 | 14% | — |
| Xampu | 104 | 14% | — |
| Detector de monóxido de carbono | 102 | 14% | — |
| Quintal privado — totalmente cercado | 98 | 13% | — |
| Tranca na porta do quarto | 97 | 13% | — |
| Livros e material de leitura | 96 | 13% | — |
| Torradeira | 93 | 12% | — |
| Conexão Ethernet | 88 | 12% | — |
| Detector de fumaça | 85 | 11% | — |
| Lavanderia nas proximidades | 84 | 11% | — |
| Fogão a gás Other | 82 | 11% | — |
| Extintor de incêndio | 80 | 11% | — |
| Piscina | 80 | 11% | piscina |
| Minicofre para chaves | 79 | 11% | — |
| Kit de primeiros socorros | 76 | 10% | — |
| Condicionador | 72 | 10% | — |
| Ventilador de teto | 65 | 9% | — |
| Vista para o jardim | 65 | 9% | — |
| Cadeira espreguiçadeira | 62 | 8% | — |
| Aquecedor | 61 | 8% | — |
| Lareira externa | 57 | 8% | — |
| Vista para o horizonte da cidade | 53 | 7% | — |
| Jogos de tabuleiro | 49 | 7% | — |
| Fogão a gás | 46 | 6% | — |
| Ar-condicionado split | 45 | 6% | ar_condicionado |
| Café da manhã | 41 | 5% | — |
| Berço | 40 | 5% | — |
| Estacionamento gratuito em garagem na propriedade | 40 | 5% | — |
| Máquina de lavar na acomodação (Gratuito) | 40 | 5% | — |
| Pátio ou varanda compartilhada | 40 | 5% | — |
| Talheres para crianças | 40 | 5% | — |
| Bidê de banheiro | 36 | 5% | — |
| Teclado numérico | 36 | 5% | — |
| Lixeira compactadora | 33 | 4% | — |
| Serviço de limpeza | 33 | 4% | — |
| Forno Normal | 32 | 4% | — |
| Livros e brinquedos infantis | 30 | 4% | — |
| Panela de arroz elétrica | 30 | 4% | — |
| Garagem residencial gratuita na propriedade | 27 | 4% | — |
| Máquina de pão | 26 | 3% | — |
| Quintal compartilhado — totalmente cercado | 26 | 3% | — |
| Banheira de hidromassagem | 25 | 3% | — |
| Gel de banho | 25 | 3% | — |
| Vista para o pátio | 25 | 3% | — |
| Banheira | 24 | 3% | — |
| Churrasqueira privativa | 24 | 3% | churrasqueira |
| Aquecedor split | 23 | 3% | — |
| Vista para a piscina | 21 | 3% | — |
| Aquecedor portátil | 20 | 3% | — |
| Cozinha ao ar livre | 20 | 3% | — |
| Funcionário do prédio | 20 | 3% | — |
| Cercadinho portátil | 19 | 3% | — |
| Quintal privado | 18 | 2% | — |
| TV com TV a cabo | 18 | 2% | — |
| Banheira infantil | 16 | 2% | — |
| Fogão elétrico Other | 16 | 2% | — |
| Recomendações de babá | 16 | 2% | — |
| Cadeira alta | 14 | 2% | — |
| Estacionamento pago fora da propriedade | 14 | 2% | — |
| Sistema de som | 14 | 2% | — |
| Mesa de bilhar | 13 | 2% | — |
| Protetores de lareira | 13 | 2% | — |
| Fechadura inteligente | 12 | 2% | — |
| Forno de aço inoxidável | 12 | 2% | — |
| Forno normal de aço inoxidável | 12 | 2% | — |
| Piscina privativa | 12 | 2% | piscina |
| Portões de segurança para bebês | 12 | 2% | — |
| Proteção de janela | 12 | 2% | — |
| Bicicletas | 11 | 1% | — |
| Equipamento para exercícios | 11 | 1% | — |
| Estacionamento gratuito na propriedade | 11 | 1% | — |
| Fogão Other | 11 | 1% | — |
| Fogão por indução Other | 11 | 1% | — |
| Geladeira Eletrolux | 11 | 1% | — |
| Máquina de lavar louça | 11 | 1% | — |
| Mosquiteiro | 11 | 1% | — |
| Piscina compartilhada | 11 | 1% | piscina |
| Acesso ao lago | 10 | 1% | — |
| Protetores de tomada | 10 | 1% | — |
| Quintal compartilhado | 10 | 1% | — |
| Sala de estar privativa | 10 | 1% | — |
| Vista para o vale | 10 | 1% | — |
| Jacuzzi privativa | 9 | 1% | — |
| Secadora | 9 | 1% | — |
| TV de 32 polegadas | 9 | 1% | — |
| Wi-Fi portátil | 9 | 1% | — |
| Cozinha externa privativa | 8 | 1% | — |
| Fogão elétrico | 8 | 1% | — |
| Parque infantil ao ar livre | 8 | 1% | — |
| Carregador de veículos elétricos | 7 | 1% | — |
| Fogão a gás Brastemp | 7 | 1% | — |
| Fogão a gás de aço inoxidável | 7 | 1% | — |
| HDTV | 7 | 1% | — |
| Máquina de lavar Gratuito | 7 | 1% | — |
| Estacionamento gratuito na entrada da propriedade | 6 | 1% | — |
| Jogos em tamanho real | 6 | 1% | — |
| Livros e brinquedos infantis para crianças de 5 a 10 anos de idade e Mais de 10 anos de idade | 6 | 1% | — |
| Piano | 6 | 1% | — |
| Quintal (totalmente cercado) | 6 | 1% | — |
| TV de alta definição de 32 polegadas | 6 | 1% | — |
| Ar-condicionado central | 5 | 1% | ar_condicionado |
| Churrasqueira compartilhada | 5 | 1% | churrasqueira |
| Cozinha ao ar livre com pia | 5 | 1% | — |
| Fogão a gás Other de aço inoxidável | 5 | 1% | — |
| Geladeira Brastemp | 5 | 1% | — |
| HDTV com Netflix | 5 | 1% | — |
| HDTV com TV a cabo | 5 | 1% | — |
| Piscina interna privativa - disponível o ano todo, disponível 24 horas | 5 | 1% | piscina |
| Quintal privado — não é totalmente cercado | 5 | 1% | — |
| Sala de jogos para crianças | 5 | 1% | — |
| Serviço de limpeza (disponível a um custo extra) | 5 | 1% | — |
| Toca-discos | 5 | 1% | — |
| Berço pago | 4 | 1% | — |
| Fogão por indução | 4 | 1% | — |
| Geladeira consul | 4 | 1% | — |
| Geladeira Midea | 4 | 1% | — |
| Itens básicos de praia | 4 | 1% | — |
| Piscina externa compartilhada - disponível o ano todo, disponível 24 horas | 4 | 1% | piscina |
| Piscina externa privativa - disponível o ano todo, disponível 24 horas | 4 | 1% | piscina |
| Quintal compartilhado — não é totalmente cercado | 4 | 1% | — |
| Sabonete Riquezas da Terra para o corpo | 4 | 1% | — |
| Sauna privativa | 4 | 1% | sauna |
| Sistema de som com Bluetooth | 4 | 1% | — |
| Ar-condicionado de janela/parede | 3 | 0% | ar_condicionado |
| Cadeira alta com assento de elevação | 3 | 0% | — |
| Cadeira alta independente | 3 | 0% | — |
| Compostagem | 3 | 0% | — |
| Condicionador Riquezas da Terra | 3 | 0% | — |
| Condomínio fechado | 3 | 0% | — |
| Cozinha compartilhada ao ar livre | 3 | 0% | — |
| Cozinha pequena | 3 | 0% | cozinha |
| Estacionamento pago em garagem na propriedade | 3 | 0% | — |
| Estacionamento pago no local | 3 | 0% | — |
| Fogão elétrico de aço inoxidável | 3 | 0% | — |
| Geladeira Cônsul | 3 | 0% | — |
| Geladeira Frigobar | 3 | 0% | — |
| Livros e brinquedos infantis para crianças de 2 a 5 anos de idade, 5 a 10 anos de idade e Mais de 10 anos de idade | 3 | 0% | — |
| Livros e brinquedos infantis para crianças de 5 a 10 anos de idade | 3 | 0% | — |
| Máquina de lavar na acomodação (Pago) | 3 | 0% | — |
| Máquina de lavar no prédio por Gratuito | 3 | 0% | — |
| Monitores de ruído na propriedade | 3 | 0% | — |
| Na beira da água | 3 | 0% | — |
| Sabonete Dove para o corpo | 3 | 0% | — |
| Secadora na acomodação (Gratuito) | 3 | 0% | — |
| Trocador de bebê | 3 | 0% | — |
| TV de alta definição de 32 polegadas com Netflix | 3 | 0% | — |
| TV de alta definição de 42 polegadas com TV a cabo | 3 | 0% | — |
| TV de alta definição de 50 polegadas | 3 | 0% | — |
| Vista para o lago | 3 | 0% | — |
| Xampu Riquezas da Terra | 3 | 0% | — |

### Não oferecidas

Contagem de todos os anúncios; só os da hospedagem inteira geram "não".

| Comodidade | Anúncios | % | Atributo |
|---|---:|---:|---|
| Secadora | 672 | 89% | — |
| Detector de fumaça | 629 | 84% | — |
| Aquecedor | 618 | 82% | — |
| Detector de monóxido de carbono | 612 | 81% | — |
| Máquina de lavar | 551 | 73% | — |
| Ar-condicionado | 548 | 73% | ar_condicionado |
| Câmeras de segurança na parte externa da propriedade | 429 | 57% | — |
| Itens básicos | 329 | 44% | — |
| Água quente | 238 | 32% | — |
| Cozinha | 97 | 13% | cozinha |
| TV | 59 | 8% | — |
| Entrada privada | 23 | 3% | — |
| Tranca na porta do quarto | 22 | 3% | — |
| Xampu | 22 | 3% | — |
| Secador de cabelo | 18 | 2% | — |
| Wi-Fi | 9 | 1% | — |
| Máquina de lavar na acomodação (Gratuito) | 5 | 1% | — |
| Secadora na acomodação (Gratuito) | 3 | 0% | — |
| Aquecedor portátil | 1 | 0% | — |
| Máquina de lavar (no prédio) | 1 | 0% | — |
| Máquina de lavar Gratuito | 1 | 0% | — |
| TV de 50 polegadas | 1 | 0% | — |
| TV de alta definição de 32 polegadas com Roku | 1 | 0% | — |
