# ADR-0053 — O deploy não abre mais as fichas

- **Status:** Aceita
- **Data:** 2026-12-29
- **Substitui em parte:** [ADR-0037](0037-build-de-producao-no-actions.md) (sai o último passo da promoção, "Fichas abertas depois do deploy")

## Contexto
Cada deploy começa sem nenhuma ficha pronta. O ADR-0037 fazia a promoção abrir todas, uma por uma, para o primeiro visitante não esperar.

O passo poupava essa espera até o deploy seguinte: depois de uma publicação, a ficha já aberta continua saindo na hora (ADR-0021). Mas gerava todas as fichas, inclusive as que ninguém visitaria, e o custo se repetia a cada promoção: de 3 a 5 minutos no fim da Action e, na última de 2026-12-29, 0,11 h de processamento na Vercel para 870 fichas. O plano grátis inclui 4 h por mês: umas 38 promoções gastariam tudo só com esse passo.

## Decisão
A promoção termina ao publicar o build. O comando `pnpm qe warm` sai junto, porque só servia a esse passo. A ficha é gerada na primeira visita depois do deploy e fica pronta para as seguintes.

## Alternativas consideradas
- **Abrir só as mais visitadas:** mantém o passo e a manutenção, e a lista das mais visitadas teria de vir de algum lugar.
- **Gerar todas no build:** ninguém espera, mas o build e o pacote enviado crescem. Fica como opção se a espera incomodar.

## Consequências
- O primeiro a abrir cada ficha depois de um deploy espera a página ser gerada: mediana de 1,8 a 2,0 s nas duas últimas promoções, com 8 pedidos por vez. Com a função fria, comum num site com pouca visita, medimos até 3,4 s. Recebe a página completa, com 200, inclusive os robôs de busca.
- Depois de uma publicação, a ficha já aberta desde o deploy sai na hora, com a página anterior, e a nova é gerada em segundo plano. A que ninguém abriu desde o deploy faz o primeiro visitante esperar, também depois da publicação.
- A promoção perde o aviso de ficha que não abre: o passo contava as que davam erro. Agora ela termina sem abrir nenhuma.

## Revisitar quando
O Search Console mostrar piora no tempo médio de resposta (estatísticas de rastreamento) ou, com dados suficientes, LCP acima de 2,5 s nas fichas (Core Web Vitals). O site não mede o LCP por conta própria.

Ver também: [arquitetura.md](../arquitetura.md) §5.4.
