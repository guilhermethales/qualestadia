# ADRs — Qual Estadia

| # | Decisão | Status |
|---|---|---|
| [0001](0001-guias-em-dominios-proprios.md) | Guias em domínios próprios | Aceita |
| [0002](0002-portal-e-guia-sem-duplicacao.md) | Portal escolhe destino, guia escolhe hospedagem | Aceita |
| [0003](0003-destino-e-area-turistica.md) | Destino é área turística com regiões internas | Aceita |
| [0004](0004-uma-app-multi-dominio.md) | Uma aplicação Next multi-domínio | Aceita |
| [0005](0005-next-le-views-publicadas.md) | O Next lê a versão publicada de cada destino; o Nest escreve | Aceita; primeira publicação manual pelo [0046](0046-primeira-publicacao-manual.md) |
| [0006](0006-backend-nest-api-worker.md) | Backend de escrita em NestJS com duas entradas | Aceita |
| [0007](0007-redis-bullmq.md) | Fila em Redis com BullMQ | Aceita |
| [0008](0008-postgres-postgis-drizzle.md) | Postgres + PostGIS no Railway, com Drizzle | Aceita |
| [0009](0009-midia-r2-next-image.md) | Mídia no R2 com next/image | Aceita; entrega substituída pelo [0031](0031-fotos-do-r2-sem-otimizador.md); teto de fotos substituído pelo [0039](0039-dados-do-anuncio.md) |
| [0010](0010-editorial-em-mdx.md) | Conteúdo editorial em MDX no repositório | Aceita |
| [0011](0011-curadoria-yaml-robo-pr.md) | Fatos curados em YAML e robô de PR | Aceita |
| [0012](0012-modelo-de-atributos.md) | Modelo de atributos em três camadas | Aceita |
| [0013](0013-medicoes-geograficas.md) | Medições: linha reta, rota e manual | Aceita |
| [0014](0014-lugares-caracteristicas-condicoes.md) | Lugares: características, sazonalidade e observações | Aceita |
| [0015](0015-precedencia-e-ia.md) | Precedência por grupo de campo; a IA só sugere, exceto a descrição conferida; coleta de OTA publica comodidades | Aceita; tipo da hospedagem substituído pelo [0032](0032-tipo-da-hospedagem.md); descrição por IA substituída em parte pelo [0036](0036-descricao-por-ia.md); fontes da precedência substituídas em parte pelo [0045](0045-so-booking-e-airbnb-como-fontes.md) |
| [0016](0016-fontes-de-hospedagens.md) | Fontes de hospedagens: Booking, Airbnb, Cadastur, Overture e site oficial; Google de reserva | Aceita; só Booking e Airbnb continuam, pelo [0045](0045-so-booking-e-airbnb-como-fontes.md) |
| [0017](0017-booking-airbnb-coleta.md) | Booking e Airbnb: coleta para achar anúncio, verificar link e publicar quartos, comodidades e notas | Aceita; "não" do Booking e dados publicados do anúncio substituídos em parte pelo [0039](0039-dados-do-anuncio.md) |
| [0018](0018-politica-de-uso-por-fonte.md) | Política de uso por fonte; coleta ligada para Booking e Airbnb | Aceita; regra sobre trechos de anúncios substituída em parte pelo [0036](0036-descricao-por-ia.md); políticas de três fontes removidas pelo [0045](0045-so-booking-e-airbnb-como-fontes.md) |
| [0019](0019-portoes-de-publicacao.md) | Três portões de publicação | Aceita; conflito de localização removido pelo [0045](0045-so-booking-e-airbnb-como-fontes.md) |
| [0020](0020-urls-e-indexacao.md) | Padrão de URLs e indexação de filtros | Aceita; encerramento automático removido pelo [0045](0045-so-booking-e-airbnb-como-fontes.md); filtros no `robots.txt` substituído pelo [0052](0052-robos-fora-dos-filtros.md) |
| [0021](0021-renderizacao-isr-tags.md) | ISR com revalidação do destino inteiro | Aceita |
| [0022](0022-clique-de-saida.md) | Clique de saída registrado no servidor | Aceita |
| [0023](0023-analytics-posthog.md) | Analytics no PostHog | Aceita; substituída em parte pelo [0042](0042-posthog-em-producao.md) (envio) e pelo [0043](0043-saida-exige-id-do-visitante.md) (saída válida) |
| [0024](0024-observabilidade.md) | Observabilidade sem painel próprio | Aceita |
| [0025](0025-ci-codeowners-ambientes.md) | CI por tipo de PR, CODEOWNERS e ambientes | Aceita; regra de coleta por ambiente substituída em parte pelo [0036](0036-descricao-por-ia.md); build de produção substituído pelo [0037](0037-build-de-producao-no-actions.md); coleta também se desliga por cidade ([0046](0046-primeira-publicacao-manual.md)) |
| [0026](0026-dados-ficticios-json.md) | Dados fictícios em JSON atrás do CatalogReader | Aceita |
| [0027](0027-preco.md) | Preço: faixa por noite a partir de datas coletadas, sempre com fonte e período | Aceita |
| [0028](0028-saida-so-booking-e-airbnb.md) | Saída para reserva: só Booking e Airbnb no lançamento | Aceita |
| [0029](0029-identidade-e-juncao.md) | Identidade da hospedagem e junção automática com desfazer | Aceita; junção com três fontes removida pelo [0045](0045-so-booking-e-airbnb-como-fontes.md) |
| [0030](0030-tipografia.md) | Tipografia: DM Sans no texto, Newsreader nos títulos | Aceita |
| [0031](0031-fotos-do-r2-sem-otimizador.md) | Fotos do R2 direto do domínio de mídia, sem o otimizador da Vercel | Aceita; fotos editoriais substituídas pelo [0051](0051-fotos-editoriais-em-versoes.md) |
| [0032](0032-tipo-da-hospedagem.md) | Tipo da hospedagem: o nome publicado antes das fontes, e rótulo genérico não informa | Aceita; Cadastur e Overture removidos pelo [0045](0045-so-booking-e-airbnb-como-fontes.md) |
| [0033](0033-google-maps-coleta-e-resumo.md) | Google Maps: nota, contagem e resumo dos comentários por IA | Aceita |
| [0034](0034-nota-do-guia.md) | Nota do guia, com régua por cidade | Aceita |
| [0035](0035-ga4-com-consentimento.md) | Google Analytics 4, só com consentimento | Aceita |
| [0036](0036-descricao-por-ia.md) | Descrição da hospedagem por IA, com conferência automática | Aceita; escrita só nos destinos que mostram a descrição, pelo [0054](0054-descricao-so-onde-aparece.md) |
| [0037](0037-build-de-producao-no-actions.md) | Build de produção no GitHub Actions e prévias só quando o site muda | Aceita; abertura das fichas depois do deploy removida pelo [0053](0053-deploy-sem-abrir-fichas.md) |
| [0038](0038-noticias-do-dia.md) | Notícia do dia, escrita por IA e publicada sem aprovação | Aceita |
| [0039](0039-dados-do-anuncio.md) | Dados do anúncio: vaga perto, tamanho da unidade, regras da casa e até 30 fotos | Aceita |
| [0041](0041-resumo-da-ficha-sem-datas.md) | Resumo do topo da ficha sem datas | Aceita |
| [0042](0042-posthog-em-producao.md) | PostHog em produção: consentimento, endereço próprio e só eventos definidos | Aceita |
| [0043](0043-saida-exige-id-do-visitante.md) | Saída só conta com o id do visitante | Aceita |
| [0048](0048-quiz-de-viagem.md) | Quiz de viagem, com roteiro e hospedagens pelas respostas | Aceita |
| [0045](0045-so-booking-e-airbnb-como-fontes.md) | Só Booking e Airbnb como fontes de hospedagens | Aceita |
| [0046](0046-primeira-publicacao-manual.md) | Primeira publicação manual, retirada do ar e coleta por cidade | Aceita |
| [0047](0047-regiao-pela-praia-mais-proxima.md) | Em destino de praia, a região é a praia mais próxima | Aceita |
| [0051](0051-fotos-editoriais-em-versoes.md) | Fotos editoriais em versões prontas, geradas no build, sem o otimizador da Vercel | Aceita |
| [0052](0052-robos-fora-dos-filtros.md) | Robôs fora das combinações de filtro | Aceita |
| [0053](0053-deploy-sem-abrir-fichas.md) | O deploy não abre mais as fichas | Aceita |
| [0054](0054-descricao-so-onde-aparece.md) | Descrição por IA só nos destinos que a mostram | Aceita |
