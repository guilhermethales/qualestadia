# ADR-0042 — PostHog em produção: consentimento, endereço próprio e só eventos definidos

- **Status:** Aceita
- **Data:** 2026-12-28
- **Substitui em parte:** [ADR-0023](0023-analytics-posthog.md), só em como os dados são enviados (o projeto único, os eventos e a métrica central continuam valendo)

## Contexto
O ADR-0023 escolheu o PostHog, sem cookies até o consentimento. O código existia, mas sem chave em nenhum ambiente, e não dizia o que muda com o aceite, o que acontece com quem recusa nem o que o SDK pode coletar sozinho. O aviso de cookies do ADR-0035 falava só do Google.

A saída para a reserva é registrada no servidor e a visita, no navegador. Um bloqueador de anúncios derruba a visita e não a saída, e a taxa de saídas parece maior do que é.

## Decisão
- **Toda visita é contada, sem gravar nada no navegador.** Sem escolha ou com recusa, o id do visitante fica só na memória da página.
- **Com o aceite, o id fica no `localStorage`** do domínio, e a pessoa é reconhecida entre visitas. Não usa cookie. Ao retirar o aceite, o que foi guardado é apagado e o id muda.
- **O aviso e a página Sobre** dizem as duas coisas: o que o Google recebe e o que o PostHog recebe, com e sem o aceite.
- **Só os eventos do `arquitetura.md §5.5`.** Captura automática de cliques, gravação de sessão, mapas de calor, pesquisas e feature flags ficam desligados no código.
- **Só na produção.** O staging fica sem chave e não envia nada. O plano gratuito tem um projeto só.
- **Navegador pelo proxy gerenciado do PostHog**, num subdomínio de `qualestadia.com.br` que serve a todos os guias. O servidor envia direto.
- **A sessão vai no `/ir/`** (`?s=`), para ligar a saída à origem da visita.

## Alternativas consideradas
- **Medir só depois do aceite:** a métrica central cobriria só quem aceitou.
- **`cookieless_mode` do SDK:** o PostHog calcula o visitante no servidor dele. No navegador, todos têm o mesmo id, que iria no `/ir/` e juntaria pessoas diferentes na conta de saídas.
- **Rewrite no Next:** cada evento passaria pela Vercel e gastaria a cota do plano Hobby.
- **Um projeto para staging e produção:** todo gráfico precisaria filtrar o ambiente.

## Consequências
- Sem o aceite, recarregar a página ou abrir outra aba conta como visitante e visita novos. O total de visitas fica acima do real e a taxa de saídas, abaixo. Serve para comparar páginas e períodos.
- Quem usa bloqueador que barre também o subdomínio continua fora das visitas.
- O PostHog recebe o endereço IP de toda visita. Descartá-lo é uma opção do projeto, ao custo da região do visitante.
- O fluxo dos eventos só é conferido com dados reais na produção; no staging, confere-se o site.

## Revisitar quando
O volume passar do 1 milhão de eventos grátis por mês, ou se um segundo projeto (staging) valer o plano pago por uso.

Ver também: [ADR-0022](0022-clique-de-saida.md), [ADR-0035](0035-ga4-com-consentimento.md) e [arquitetura.md](../arquitetura.md).
