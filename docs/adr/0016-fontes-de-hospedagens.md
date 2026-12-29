# ADR-0016 — Fontes de hospedagens: Booking, Airbnb, Cadastur, Overture e site oficial

- **Status:** Aceita; Cadastur, Overture e site oficial substituídos pelo [ADR-0045](0045-so-booking-e-airbnb-como-fontes.md), que mantém só Booking e Airbnb
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
O foco inicial é uma cidade (Tiradentes), depois três. O sistema deve ser automatizado, com poucas fontes que cubram tudo o que o portão de publicação exige: hospedagem identificada, localização confirmada, link de reserva válido, fotos e atributos obrigatórios. O portão exige link do Booking ou do Airbnb (ADR-0028), então as hospedagens publicáveis são, na prática, as que estão nessas plataformas. O levantamento completo de fontes está em `docs/research/`.

## Decisão
Cinco fontes de hospedagens:

| Fonte | Acesso | Papel |
|---|---|---|
| **Booking** | Coleta (API de terceiros ou scraping, ADR-0017); Demand API quando aprovada | Descoberta por cidade, link, quartos, comodidades, fotos; o pino do anúncio é a coordenada publicada (ADR-0019) |
| **Airbnb** | Coleta (ADR-0017) | Descoberta de casas, chalés e pousadas só no Airbnb; quartos, comodidades, fotos, link. Coordenada aproximada: quem só está no Airbnb publica com a região, sem tempo a pé (ADR-0019) |
| **Cadastur** | Arquivo oficial trimestral, download automático, filtrado pelos municípios do destino | Identidade formal (CNPJ, nome, endereço, site); candidatas fora das OTAs |
| **Overture Places** | Arquivo aberto (GeoParquet), recortado pelo polígono do destino, a cada release | Candidatas que faltam nas outras fontes; detecção de conflito de localização (ADR-0019) |
| **Site oficial** | Scraping próprio + extração por IA (JSON-LD, páginas de quartos) | Detalhes por quarto e de estrutura (extração por IA entra como sugestão, ADR-0015), fotos, confirmação de identidade |

Universo de candidatas = Booking ∪ Airbnb ∪ Cadastur ∪ Overture, deduplicado pelas regras de casamento (§4.5). Só é publicada quem passa no portão.

Fora das fontes de hospedagens, mas parte do sistema: **OpenStreetMap + OpenRouteService** para rotas, tempos a pé, ladeira e pontos de referência (ADR-0013); **malha municipal do IBGE** para recortar o destino.

**Sob demanda:**
- **Google Places** — desempata conflito de localização: outra fonte põe o mesmo nome a mais de 150 m do pino do Booking (ADR-0019). Foram 15 consultas em Tiradentes. Os termos permitem guardar só o `place_id` (coordenada por até 30 dias); uso restrito à comparação de localização e ao casamento de registros.

**Reserva (entra só com gatilho medido):**
- **Receita Federal via BrasilAPI** — sinal de CNPJ baixado. Gatilho: hospedagens fechadas com anúncio ainda ativo.

## Alternativas consideradas
OpenStreetMap como fonte de hospedagens (40 pontos nomeados em Tiradentes, contra 313 do Overture; segue como base de rotas); Google Places como fonte ativa de descoberta (termos impedem guardar nome, endereço e fotos); formulário do proprietário e guias locais (manuais); APIs de distribuição e preço (o preço vem da busca com datas do Airbnb, e do Booking se a busca dele destravar, ADR-0027; saída só Booking/Airbnb); bases de avaliações (as notas vêm do Booking e do Airbnb, ADR-0017) e de inteligência de mercado (fora do produto).

## Consequências
Atribuição ODbL do Cadastur e avisos de licença do Overture; a obrigação de compartilhar base derivada do Cadastur **precisa de parecer jurídico** antes do lançamento. Booking e Airbnb concentram descoberta e conteúdo: falha ou bloqueio da coleta afeta mais de uma etapa (ver ADR-0017). Overture traz muitos pontos duplicados e fora de escopo; ele alimenta a fila de candidatas, não a publicação direta.

## Revisitar quando
O piloto mostrar baixa cobertura de alguma fonte, muitos conflitos de localização ou parecer jurídico desfavorável. Ao abrir um destino com perfil diferente (ex.: Milagres, com mais aluguel de temporada), reavaliar o peso do Airbnb e de fontes locais.

Ver também: [arquitetura.md](../arquitetura.md), [ADR-0017](0017-booking-airbnb-coleta.md), [ADR-0019](0019-portoes-de-publicacao.md), [levantamento de fontes](../research/fontes-de-hospedagens.md), [piloto em Tiradentes](../research/piloto-de-fontes-tiradentes.md).
