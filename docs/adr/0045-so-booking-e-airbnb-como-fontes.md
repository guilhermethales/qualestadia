# ADR-0045 — Só Booking e Airbnb como fontes de hospedagens

- **Status:** Aceita
- **Data:** 2026-12-29
- **Substitui em parte:** [ADR-0016](0016-fontes-de-hospedagens.md) (saem Cadastur, Overture e site oficial), [ADR-0015](0015-precedencia-e-ia.md) e [ADR-0032](0032-tipo-da-hospedagem.md) (as três saem da ordem de precedência), [ADR-0018](0018-politica-de-uso-por-fonte.md) (políticas das três), [ADR-0019](0019-portoes-de-publicacao.md) (sai o conflito de localização), [ADR-0020](0020-urls-e-indexacao.md) (encerramento só pela curadoria) e [ADR-0029](0029-identidade-e-juncao.md) (junção só entre anúncios)

## Contexto
O Cadastur e o Overture entraram para trazer candidatas fora do Booking e do Airbnb, dar identidade formal e acusar pino errado. O site oficial entraria com detalhes por quarto.

Em Tiradentes, na produção, em 2026-12-29:
- nenhuma das 824 fichas no ar dependia dessas fontes: sem anúncio no Booking ou no Airbnb, a hospedagem não passa no portão (ADR-0028);
- elas mantinham 260 rascunhos que nunca iriam ao ar e 84 das 113 propostas de junção, decididas uma a uma pela curadoria;
- o conflito de localização e o encerramento por dois sinais nunca chegaram a ser gravados, e o site oficial não publicou nenhum fato;
- a licença ODbL do Cadastur esperava parecer jurídico.

## Decisão
1. **Booking e Airbnb são as únicas fontes de hospedagens.** Os adaptadores, as políticas, a fila `datasets` e os comandos das outras três saem do código. Curadoria, proprietário e Google Maps (ADR-0033) continuam.
2. **O que já estava no banco é limpo por `pnpm qe sources:retire <destino>`**, numa transação e sem apagar nada:
   - os registros são soltos das hospedagens e as observações, encerradas;
   - as propostas abertas com um lado nessas fontes viram `superseded`. Decisão já tomada não muda;
   - o rascunho que só existia por causa delas fica oculto (`hidden`). A linha continua segurando o endereço, e nenhuma ficha no ar muda de URL;
   - os ids ficam em `job_event`, e `--undo` devolve tudo (o CNPJ, que nenhuma página mostra, só volta com o código antigo).
3. **Anúncio que só essas propostas seguravam espera revisão.** É rascunho do Airbnb, sem coordenada exata, que iria ao ar sozinho. Fica oculto até alguém conferir se é duplicata:
   - não é: `--release <slug>` o devolve ao portão;
   - é: a curadoria junta os dois anúncios em `_juncoes.yaml`. Quem está no ar sobrevive à junção.
4. **Oculta conta na régua do nível de preço**, como o rascunho já contava. Sem isso, a limpeza mudaria o nível de fichas vizinhas.
5. **Conflito de localização sai do portão, sem substituto.** Vale o pino do Booking; o errado é corrigido na curadoria.
6. **Encerramento só pela curadoria.** Os dois sinais automáticos dependiam do Cadastur e do Overture e nunca foram implementados. Quem perde os anúncios continua no ar sem botão e com `noindex` (ADR-0020). O 410 continua para o que for marcado como encerrado.
7. **Site oficial sai como fonte.** O canal de reserva `site`, cadastrável e desligado, é outra coisa e não muda (ADR-0028).

## Alternativas consideradas
- **Deixar as fontes desligadas por configuração:** código sem uso e propostas que continuariam pedindo decisão.
- **Apagar as linhas:** não dá para desfazer e solta os endereços. Dezoito fichas no ar têm sufixo (`hotel-serra-vista-2`) porque um rascunho dessas fontes tem o endereço sem número. Todas mudariam de URL, com 301.
- **Um tipo novo de proposta para segurar os anúncios em revisão:** pede migração, e o código antigo os publicaria num rollback. `hidden` já é respeitado pelas duas versões.
- **Publicar os anúncios em revisão:** alguns parecem duplicata de ficha no ar.

## Consequências
- A curadoria só decide pares entre Booking e Airbnb.
- Hospedagem que só existe no Cadastur ou no Overture deixa de ser conhecida. Também não se acompanha mais a porcentagem do Cadastur publicada.
- Os anúncios em revisão não são relidos pelo `ota.verify`. A descoberta semanal ainda os atualiza.
- Pino errado do Booking só aparece quando alguém nota.
- Some a obrigação de ODbL do Cadastur. A do OpenStreetMap (lugares e rotas) continua.
- As regras de junção por domínio, telefone, CNPJ e link do site ficam em `matching.ts` até a limpeza rodar na produção: antes disso, são elas que mantêm as propostas que seguram os rascunhos. Saem num PR seguinte.
- O histórico (`raw.record`, `import_run`, `claim`) fica no banco, sem uso.

## Revisitar quando
Uma cidade nova tiver muitas hospedagens fora do Booking e do Airbnb e houver canal de reserva para elas, ou pinos errados do Booking virarem reclamação frequente.

Ver também: [arquitetura.md](../arquitetura.md) e [runbook de produção](../runbooks/producao.md).
