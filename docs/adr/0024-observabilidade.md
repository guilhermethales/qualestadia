# ADR-0024 — Observabilidade sem painel próprio

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
Duas pessoas precisam saber quando importação, publicação ou revalidação falham. A equipe não usa Slack.

## Decisão
Sentry (web e backend), Bull Board, tabelas `import_run`/`job_event`, views `ops_*` (cobertura, frescor, matching, falhas, portões), resumo diário e alertas imediatos num grupo do Telegram, por um bot. Metabase só se necessário.

O alerta é gravado no banco antes do envio: se o Telegram falhar, o envio é repetido e nada se perde. O envio fica atrás de uma interface própria, para trocar de canal sem mexer em quem gera o alerta.

Dois tipos de alerta:
- **Evento:** job que esgota as tentativas. O mesmo problema soma ocorrências e é reavisado depois de 24 h, se continuou acontecendo.
- **Estado:** problema que não é falha de job, porque o job terminou bem (lote retido, link que não consegue ser relido, revalidação sem confirmação, publicação parada depois de um desfazer, listas abaixo do mínimo, fila parada). O `sweeper.reconcile` confere a cada 15 min, abre o alerta enquanto a condição existe e o resolve quando ela acaba. Avisa uma vez cada vez que abre.

**Vigia externo (Healthchecks.io).** Os alertas saem de dentro do worker e param junto com ele. Ao fim de cada rodada do sweeper, o worker manda um sinal de vida ao Healthchecks.io (`HEALTHCHECK_PING_URL`); se os sinais param por 30 min, o Healthchecks.io avisa no mesmo grupo, pelo bot dele. Rodada que falha manda `/fail` e o aviso sai na hora. Só a URL e um resumo da rodada saem do sistema.

## Alternativas consideradas
- Grafana ou Metabase desde o início.
- Slack: a equipe não usa.
- Discord (webhook): equivalente ao Telegram para este uso; ficou o Telegram.
- E-mail: alerta se perde na caixa de entrada, e exige domínio verificado.
- Issues no GitHub: bom para o que exige ação, ruim para alerta imediato e para o resumo.
- WhatsApp (Cloud API): verificação de empresa na Meta e modelos aprovados; desproporcional para duas pessoas.
- Vigia: Cronitor e Better Stack (o plano grátis não avisa no Telegram), UptimeRobot (heartbeat só pago), Sentry Crons (avisa por e-mail), Uptime Kuma no Railway (cai junto se o Railway cair) e GitHub Actions lendo um `/health` (depende da API e o agendamento do GitHub atrasa).

## Consequências
Um bot do Telegram (`TELEGRAM_BOT_TOKEN`) e o id do grupo (`TELEGRAM_CHAT_ID`) passam a ser configuração do backend. Mensagens têm até 4.096 caracteres: o resumo diário precisa caber nisso ou ser dividido. Uma conta no Healthchecks.io (plano grátis: 20 monitores), com um monitor por ambiente (período de 15 min e 15 min de folga); a URL de cada um é credencial.

## Revisitar quando
O resumo no Telegram não bastar, ou a equipe adotar outra ferramenta de conversa.

Ver também: [arquitetura.md](../arquitetura.md).
