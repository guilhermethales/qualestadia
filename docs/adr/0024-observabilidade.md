# ADR-0024 — Observabilidade sem painel próprio

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
Duas pessoas precisam saber quando importação, publicação ou revalidação falham. A equipe não usa Slack.

## Decisão
Sentry (web e backend), Bull Board, tabelas `import_run`/`job_event`, views `ops_*` (cobertura, frescor, matching, falhas, portões), resumo diário e alertas imediatos num grupo do Telegram, por um bot. Metabase só se necessário.

O alerta é gravado no banco antes do envio: se o Telegram falhar, o envio é repetido e nada se perde. O envio fica atrás de uma interface própria, para trocar de canal sem mexer em quem gera o alerta.

## Alternativas consideradas
- Grafana ou Metabase desde o início.
- Slack: a equipe não usa.
- Discord (webhook): equivalente ao Telegram para este uso; ficou o Telegram.
- E-mail: alerta se perde na caixa de entrada, e exige domínio verificado.
- Issues no GitHub: bom para o que exige ação, ruim para alerta imediato e para o resumo.
- WhatsApp (Cloud API): verificação de empresa na Meta e modelos aprovados; desproporcional para duas pessoas.

## Consequências
Um bot do Telegram (`TELEGRAM_BOT_TOKEN`) e o id do grupo (`TELEGRAM_CHAT_ID`) passam a ser configuração do backend. Mensagens têm até 4.096 caracteres: o resumo diário precisa caber nisso ou ser dividido.

## Revisitar quando
O resumo no Telegram não bastar, ou a equipe adotar outra ferramenta de conversa.

Ver também: [arquitetura.md](../arquitetura.md).
