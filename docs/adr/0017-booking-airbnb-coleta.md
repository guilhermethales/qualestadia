# ADR-0017 — Booking e Airbnb: coleta automatizada para achar anúncio, verificar link e publicar quartos, comodidades e notas

- **Status:** Aceita — ordem dos botões alterada pelo [ADR-0028](0028-saida-so-booking-e-airbnb.md); "não" do Booking (regras da casa) e dados publicados do anúncio (tamanho, camas por quarto, regras) substituídos em parte pelo [ADR-0039](0039-dados-do-anuncio.md); nota sem data no resumo do topo da ficha pelo [ADR-0041](0041-resumo-da-ficha-sem-datas.md)
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
O sistema precisa ser principalmente automatizado. Achar o anúncio certo de cada hospedagem, manter os links válidos e saber quais quartos e comodidades existem não pode depender de trabalho manual recorrente. Ainda não há API do Booking nem afiliado aprovado; a Booking Demand API deve chegar depois. O Airbnb não tem API nem programa aberto.

## Decisão
Booking e Airbnb entram como fontes de coleta (`booking_coleta`, `airbnb_coleta`), por API de terceiros ou scraping próprio, atrás do contrato de fontes (§4.3). Quando a Booking Demand API for aprovada, ela substitui a coleta do Booking sem mudar o resto do fluxo.

1. **Achar o anúncio.** Para cada candidata, a coleta busca anúncios pelo nome, endereço e coordenada.
   - **Booking:** nome normalizado com similaridade ≥ 0,85 e distância < 150 m → vínculo automático. Abaixo disso, com score ≥ 0,6 → proposta.
   - **Airbnb:** a coordenada do anúncio é aproximada e o título raramente traz o nome da pousada, então o vínculo é proposta por padrão. Vira automático só com sinal inequívoco (ex.: link para o Airbnb no site oficial da pousada).
   - O anúncio vira `external_ref` e `booking_link`. Links por quarto são aceitos.
2. **Verificar o link.** Toda semana, cada link é conferido: anúncio ativo, mesma hospedagem (nome, endereço, coordenada) e, se for link de quarto, o quarto ainda existe.
   - **Passou:** `verificado_em` é atualizado.
   - **Falhou:** o link fica `broken` e sai do site na próxima publicação. O portão reavalia a hospedagem.
   - **Ambíguo** (ex.: nome mudou): o link continua publicado e vira proposta.
   - **Coleta indisponível** (erro, bloqueio): nada muda. Um link só é válido se a última verificação bem-sucedida tiver até **14 dias**; passado isso, sai do site até ser verificado de novo. `/ir/` aplica a mesma regra no momento do clique.
3. **Quartos e comodidades.** A coleta traz categorias de quarto e comodidades do anúncio e **publica direto** (ADR-0015), com o anúncio e a data da coleta como evidência.
   - Comodidade listada no anúncio → `yes`. Comodidade **ausente** do anúncio continua `unknown`, nunca `no` (o anúncio não é uma lista completa).
   - **Exceção do Airbnb:** o anúncio lista à parte o que **não** é oferecido. Comodidade dessa lista → `no`, só em atributo sim/não da hospedagem ou do entorno e só em anúncio da hospedagem inteira: o anúncio de um quarto sem ar-condicionado não diz nada da pousada toda. O Booking nunca gera `no`.
   - O mapa `data/fontes/comodidades.yaml` cobre todo o vocabulário útil das duas plataformas, levantado do cache da coleta com `pnpm qe amenities:survey <destino>`. Comodidade sem atributo não vira filtro. A ficha mostra uma lista só, somando os anúncios da hospedagem, sem repetir item e nos grupos do guia (os títulos do Booking e do Airbnb não batem, e leitura antiga do Airbnb vem sem grupo), sem tratá-la como fato verificado e sem a data da leitura. Item que não está em todos os quartos diz em quais está; entre Booking e Airbnb, não (as duas escrevem a mesma comodidade de jeitos diferentes, e "só no Booking" seria quase sempre só redação); a lista sai do site com o link ou com a leitura vencida (14 dias).
   - Curadoria e proprietário estão acima na precedência e substituem o valor da coleta.
   - Booking e Airbnb em desacordo sobre o mesmo campo → proposta, e o valor publicado é mantido.
   - Se a comodidade some do anúncio numa verificação posterior, o fato volta a `unknown`.
   - "Só no quarto X" continua exigindo estado conhecido em todas as categorias; como a coleta não produz `no` por quarto, esse texto só aparece com confirmação da curadoria ou do proprietário.
4. **Notas.** A mesma leitura do anúncio traz a nota, o número de avaliações e, no Booking, as notas por tema (limpeza, localização etc.). Cada fonte vira um fato datado próprio; as notas **não** se juntam numa só nem passam por precedência.
   - Exibição: as duas lado a lado, com escala, número de avaliações e fonte ("Booking 9,2 · 312 avaliações", "Airbnb 4,93 · 87 avaliações").
   - Só aparece com pelo menos 5 avaliações e com leitura bem-sucedida do anúncio há até 14 dias (a mesma regra dos links).
   - Nota não muda a ordem padrão das listas.
   - Sem `AggregateRating` no schema.org: as regras do Google não aceitam avaliação vinda de outro site.
5. **Texto da descrição.** A leitura do anúncio guarda o texto de descrição no bruto (`raw.record`, TTL de 30 dias). Ele não é publicado: só serve de entrada para a descrição escrita por IA e conferida (ADR-0036).
6. **Preço e quartos com datas.** A busca com datas traz preço e, no Booking, as categorias de quarto. No Airbnb ela funciona com requisição comum; no Booking, só num Chrome com janela (no headless, as datas caem em silêncio; teste de 22/12/2026), e o cartão traz só a opção mais barata, sem as categorias de quarto. Regras no [ADR-0027](0027-preco.md).

Não publicamos textos copiados dos anúncios. Fotos entram pelo fluxo de mídia ([ADR-0009](0009-midia-r2-next-image.md)), que aceita anúncios como origem. O bruto fica em `raw.record` com TTL de 30 dias.

## Alternativas consideradas
Reverificação manual a cada 90 dias, via PR com checklist (não escala e depende de trabalho manual recorrente); esperar a API do Booking (deixa o Airbnb sem solução e atrasa o lançamento).

## Consequências
- Os termos do Booking (A15.2) e do Airbnb (11.1) proíbem acesso automatizado. Riscos: bloqueio de IP ou conta e atrito com o futuro programa de afiliados do Booking. Um serviço de terceiros reduz o risco operacional para a equipe.
- Custo recorrente do serviço de coleta, proporcional ao número de links × frequência.
- Sem comissão no início; clique registrado para uso futuro.

## Revisitar quando
Booking Demand API ou afiliado aprovados; taxa de bloqueio ou de falha da coleta acima do aceitável; custo do serviço relevante; muitos `no` do Airbnb contestados pela curadoria.

Ver também: [arquitetura.md](../arquitetura.md), [ADR-0018](0018-politica-de-uso-por-fonte.md).
