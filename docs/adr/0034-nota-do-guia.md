# ADR-0034 — Nota do guia, com régua por cidade

- **Status:** Aceita
- **Data:** 2026-12-24

## Contexto
A ficha mostra notas, preço e comodidades separados, e o leitor precisa juntar tudo sozinho. Uma nota de plataforma também diz pouco sem contexto: 8,5 no Booking é bom numa cidade e comum em outra, e não ter piscina pesa diferente onde 90% têm e onde 10% têm.

## Decisão
- **A nota é uma posição na cidade.** Cada parte é o lugar da hospedagem entre as comparáveis publicadas no mesmo destino. A média ponderada vai para a escala de 5 a 10, e 7,5 é o meio da cidade.
- **Partes e pesos** (`data/nota.yaml`, iguais para toda cidade): nota do Booking ou, sem ela, do Airbnb (25), nota do Google Maps (20), conteúdo dos comentários (20), comodidades (15), custo-benefício (15) e preço (5).
- **Com quem se compara:** pousadas, hotéis e hostels entre si; casas e chalés entre si. Em Tiradentes, 83% das casas têm cozinha e 40% das pousadas têm; numa régua só, um grupo puniria o outro. Grupo com menos de 20 se compara com a cidade inteira.
- **Comodidades:** o peso de cada uma é 0,25 + 0,75 × a fração das comparáveis que a têm. Faltar o que quase todas têm custa mais. Conta como ter a comodidade o atributo da hospedagem ou do quarto ou a expressão na lista de comodidades do anúncio; num atributo de lista, só as opções em `valores` (a vaga conta estacionamento na propriedade, privativo perto ou pago perto, não "na rua"). A vaga conta só pelo atributo `estacionamento`, que os adaptadores leem da frase de estacionamento do Booking e das comodidades do Airbnb ("na rua", "fora da propriedade", "público" e "não há" não viram vaga): a nota não lê a lista de novo, para não discordar da coleta. Só entra nas comodidades quem tem a lista do anúncio lida; o atributo sozinho não basta, porque sem a lista não se sabe o que mais falta, e a parte sai da conta (o peso vai para as outras).
- **Custo-benefício:** posição em qualidade (notas, comentários e comodidades) menos a posição em preço de fim de semana.
- **Poucas avaliações pesam menos:** a nota é puxada para a média da cidade como se houvesse 20 avaliações médias a mais.
- **Sem dado não é zero:** a parte sai da conta e o peso vai para as outras. Sem nota de hóspedes em nenhuma fonte, ou com menos da metade do peso, não há nota.
- **Regra 2 (`unknown` nunca vira "não"):** comodidade não listada perde pontos, porque a comparação é entre anúncios. Na ficha, o texto é "o anúncio não informa", nunca "não tem".
- **Exibição:** na ficha, com cada parte, o peso, a colocação e com quantas se comparou. Não muda a ordem das listas existentes, não considera patrocínio e não vai para o `schema.org`.
- **Ranking (`/ranking`):** uma página por cidade, com uma lista para cada grupo, da maior nota para a menor. A colocação usa a nota sem arredondar. Grupo com menos de 10 notas não tem ranking.
- **Data da ficha:** a nota não conta como mudança da ficha, porque muda quando as outras hospedagens da cidade mudam.
- **Alcance:** `nota_do_guia.alcance: todas` dá nota a toda hospedagem com dados suficientes (Tiradentes, porque o ranking precisa da cidade inteira); `avaliacoes` mostra só as já procuradas no Google Maps. A régua usa a cidade inteira nos dois casos. Quem ainda não tem Google Maps é avaliada pelas outras partes.

## Alternativas consideradas
- **Média das notas das plataformas:** mistura escalas e públicos diferentes, o que o ADR-0017 recusa.
- **Nota dada pela IA:** não se repete nem se explica.
- **Escala de 0 a 10:** a última da cidade teria 0, e uma pousada boa no meio da tabela pareceria reprovada.

## Consequências
- A nota de uma hospedagem muda quando a cidade muda, mesmo sem nada mudar nela.
- Não dá para comparar a nota entre cidades; o texto da ficha diz com quem a comparação foi feita.
- Mudar um peso muda todas as notas na publicação seguinte.

## Revisitar quando
O piloto for aprovado, ou se a nota passar a ordenar outras listas (decisão nova).

Ver também: [ADR-0033](0033-google-maps-coleta-e-resumo.md) e [arquitetura.md](../arquitetura.md).
