# sites/: domínio, tema, menu e quem assina

Tudo em `sites/index.ts`, um registro por site.

- **Menu dos guias:** um só para todos (`guideNav`). "O que fazer" e "Comparações" aparecem sozinhas quando a cidade tem 3 páginas ou mais na seção; "Quando ir" e "Como chegar", quando têm o arquivo; "Hospedagens", quando há versão publicada; "Ranking", com 10 notas ou mais num grupo.
- **Contato público:** um só para todos os sites, `CONTACT_EMAIL` (Sobre, rodapé e `schema.org`).
- **Quem faz e quem assina:** `team` e `EDITOR`, iguais em todos os sites. O Sobre, a assinatura (`Byline`) e o autor no `schema.org` saem daí. Em `bio`, só o que a pessoa faz no Qual Estadia. A vivência num destino vai em `experience`, só com o que a própria pessoa confirmou, e aparece apenas no guia daquele destino.
- **Google Analytics (ADR-0035):** `googleTagId` (`GTM-…`), um por domínio. O aviso de cookies, o texto em Sobre e o botão do rodapé aparecem sozinhos. A tag só carrega em produção e depois do aceite. Não cole outra tag do Google na página.
- **Domínio de produção:** `hosts.production` vazio = guia fora do ar para o público. Ao ganhar domínio, o site entra sozinho no IndexNow.
