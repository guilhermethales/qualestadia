# ADR-0033 — Google Maps: nota, contagem e resumo dos comentários por IA

- **Status:** Aceita — o resumo do topo da ficha mostra a nota sem a data, pelo [ADR-0041](0041-resumo-da-ficha-sem-datas.md)
- **Data:** 2026-12-24
- **Substitui em parte:** [ADR-0016](0016-fontes-de-hospedagens.md) (o Google deixa de ser só reserva para conflito de localização), [ADR-0015](0015-precedencia-e-ia.md) (a IA passa a escrever também o resumo dos comentários) e [ADR-0017](0017-booking-airbnb-coleta.md) (a ficha ganha uma terceira nota, ao lado das outras duas)

## Contexto
Muita gente confere o Google Maps antes de reservar. Os comentários dizem o que a nota não diz: barulho, manutenção, café. A API oficial do Google não serve: devolve 5 comentários por lugar, proíbe guardar nota e texto e proíbe resumir com outra IA.

O teste de 24/12/2026 em Tiradentes procurou 30 hospedagens: 18 estavam no Maps (15 com o mesmo nome a até 150 m) e 12 não (casas de temporada, quase todas). Resumimos os comentários de 6 pousadas com quatro configurações de modelo.

## Decisão
- **Fonte:** DataForSEO (fonte `google_coleta`), que lê a página pública do Google Maps. Cobra por uso, sem assinatura.
- **Quem entra:** publicada, nos destinos com `avaliacoes_google` no `destino.yaml`: (1) com link válido do Booking e localização exata; (2) só no Airbnb, se for pousada, hotel ou hostel e o título trouxer o nome do negócio (`businessName`: “Pousada X, Quarto 2” entra como “Pousada X”; “Quarto Deluxe” não entra). Quarto de pousada que já está na lista não é procurado de novo. Casas só do Airbnb ficam fora: quase nunca estão no Maps. `limite` restringe a n hospedagens, para testar uma cidade.
- **Casamento:** com o ponto exato do Booking, entra sozinha com nome ≥ 0,85 parecido e a até 150 m (os limites do ADR-0029). O Airbnb desloca o ponto: aí o nome precisa ser ≥ 0,95 parecido, a até 500 m, e a ficha avisa que a nota é da hospedagem inteira. O resto fica pendente e uma pessoa decide (`pnpm qe reviews:match`). Quem não está no Maps é procurada de novo depois de 90 dias.
- **Frequência:** 15 dias. A leitura curta traz a nota, o total e os 10 comentários mais novos. A leitura completa (até 100) e o resumo só se repetem com 5 ou mais comentários novos, nota 0,1 diferente ou guia da IA mudado.
- **Resumo:** modelo e guia em `data/ia/avaliacoes/` (Claude Haiku 5.5, raciocínio baixo). Regras fixas conferem cada resposta: tema com 3 ou mais comentários reais, sem o mesmo tópico em elogio e crítica, sem preço, distância, nota, plataforma, acusação ou trecho copiado. Reprovou três vezes: a ficha fica sem resumo. Menos de 5 comentários com texto, ou nenhum dos últimos 2 anos: sem resumo.
- **Teto:** US$ 1 de IA por cidade e por rodada. Atingiu, para e avisa no Telegram.
- **Onde roda (nota de 2026-12-30):** só na produção ou num banco local, porque a leitura é paga e a produção pagaria de novo pelo que o staging já leu. Banco remoto exige `QE_ENV=production`; o do staging é recusado. Com as `STAGING_*_URL` carregadas, o localhost pode ser um túnel e exige `QE_ENV=development`. Vale para o `pnpm qe reviews`, menos com `--dry-run`, e para o worker, que sobe com o job desligado.
- **Exibição:** nota do Google ao lado das outras, com a contagem e a data, nunca somada a elas. O resumo leva o aviso de que foi feito por IA e quantos comentários foram lidos. Sai da ficha 35 dias depois da última leitura. Sem `AggregateRating` e sem link para o Google: a saída continua só por Booking e Airbnb.
- **Dados pessoais:** nome, foto e perfil de quem comentou são descartados na chegada. O texto fica no bruto por 30 dias e nunca é publicado.

## Alternativas consideradas
- **API oficial (Places):** proíbe o uso pretendido (acima).
- **Coleta própria do Google Maps:** sem custo por consulta, mas bloqueia com facilidade e quebra a cada mudança da página.
- **Claude Opus ou Sonnet no resumo:** texto um pouco melhor, acima do teto de US$ 1 por cidade.
- **Reler tudo a cada 15 dias:** custa várias vezes mais e quase nada muda entre as leituras.

## Consequências
- Custo por hospedagem: cerca de US$ 0,009 na primeira vez (busca, 100 comentários na fila normal) mais US$ 0,003 de IA; depois, menos de US$ 0,001 por quinzena quando nada muda.
- A leitura não segue os termos do Google, como já acontece com Booking e Airbnb (ADR-0017, ADR-0018). O risco fica com o fornecedor na coleta e conosco na exibição.
- A fila normal da DataForSEO leva até 45 minutos; por isso o job tem fila própria.
- As datas dos comentários são aproximadas ("há 2 meses"); os novos são reconhecidos pelo id.

## Revisitar quando
O Google ou a DataForSEO mudarem as condições, ou os resumos reprovados passarem de 10%.

Ver também: [ADR-0034](0034-nota-do-guia.md) e [arquitetura.md](../arquitetura.md).
