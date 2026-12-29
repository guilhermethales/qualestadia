# ADR-0048: Quiz de viagem

- **Status:** Aceita
- **Data:** 2026-12-29

## Contexto

Quem planeja a viagem quer um plano pronto, e o guia tem os dados para montá-lo: passeios com dia e horário, e hospedagens com atributos confirmados. Falta saber o que a pessoa quer.

## Decisão

1. **`/quiz`** mostra cartas de sim ou não. Cada resposta decide as próximas cartas. O conteúdo é de cada cidade (`data/destinos/<slug>/quiz.yaml`); a lógica é uma só (`apps/web/lib/quiz*.ts`), sem IA.
2. **O roteiro sai por regra:** cada parada declara dias, períodos e tamanho. O que não coube ou não abre nos dias da viagem aparece na página, com o motivo.
3. **As respostas ficam no endereço** (`/quiz/casal-3-sexta-trem-igreja`), sem nenhum dado da pessoa. É o link que se compartilha, e quem o recebe não passa pelo formulário.
4. **As 3 hospedagens** são as que confirmam mais pedidos, entre as que têm ao menos 10 avaliações e nota a partir de 8 no Booking e de 4,5 no Airbnb. As outras só completam a lista. No empate, vale a nota do guia: é a exceção à regra de que ela só ordena o `/ranking` (ADR-0034). Pagamento não muda a ordem. O que o anúncio não informa aparece como "a confirmar".
5. **E-mail e WhatsApp são pedidos antes do roteiro, mas não são enviados nem guardados.** A trava é só de tela.
6. Por enquanto, fora do menu, do sitemap e dos buscadores (`noindex`).

## Consequências

- Guardar o contato pede outra decisão: tabela, aviso de privacidade com a finalidade, prazo e como apagar.
- Horário que muda na ficha de um passeio precisa mudar também no `quiz.yaml`.
- Tirar ou trocar uma carta não quebra links antigos: o que não existe mais é ignorado.
- As fotos do quiz são as mesmas versões prontas das outras páginas, sem o otimizador da Vercel ([ADR-0051](0051-fotos-editoriais-em-versoes.md)).
