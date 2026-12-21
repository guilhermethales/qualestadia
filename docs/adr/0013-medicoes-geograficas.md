# ADR-0013 — Medições: linha reta, rota e manual

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
Tempo a pé e inclinação são o diferencial do produto. O Google proíbe guardar durações.

## Decisão
Tabela `measurement` com método (`straight_line`, `route_osm`, `manual`) e modo. Linha reta para todos os pares, só como pré-filtro. Rota ORS com elevação para âncoras e regras de "mais próximo elegível". Manual sobrepõe a rota. Só rota e manual viram "X min". Recálculo por evento e varredura mensal.

Regras (detalhe em `arquitetura.md §3.8–3.9`):

1. **Manual é exceção, sem vencimento por calendário.** Serve para corrigir o OSM e marcar acesso só por barco. Vale enquanto as coordenadas da hospedagem e do lugar não mudarem; não há revisão periódica.
2. **Coordenada mudou invalida na hora.** Cada medição guarda as coordenadas de origem e destino usadas. Se uma delas mudar mais de 25 m, a medição deixa de valer e a página mostra "a confirmar" até o recálculo, sem fallback para outra medição do mesmo alvo. Uma manual invalidada gera alerta no painel. Falha do ORS não invalida nada: a medição anterior continua certa.
3. **"Mais próximo" sem chute.** Começa pelas 5 candidatas mais próximas em linha reta; depois roteia toda candidata cuja linha reta ainda permite vencer a melhor rota encontrada. Lugar que entra numa regra recalcula só as hospedagens que ele pode afetar.
4. **Sem raio fixo.** Âncoras são medidas para todas as hospedagens; raio de pré-filtro, quando houver, vem do critério.
5. **Só com localização exata.** Mede hospedagens `entrance`, `rooftop` ou `listing` (ADR-0019). Em `approx` (só no Airbnb) não há medição, nem manual: o tempo a pé aparece "a confirmar". A medição começa quando a precisão melhora.
6. **Bordas.** Sem medição = sem linha (estado só `yes` ou `not_applicable`). Duração 0 é válida e aparece como "1 min a pé". Empate: duração, distância, `slug`. Rota mais curta que a linha reta menos 30 m é descartada e registrada.
7. **Duração e ladeira são nossas.** A duração é a distância da rota a 4,5 km/h, a velocidade que o site informa; a do ORS não é usada. A inclinação máxima é medida em trechos de pelo menos 100 m do perfil de elevação da rota, porque o modelo de terreno é grosseiro para trechos menores.

## Alternativas consideradas
Google Routes; calcular na leitura; KNN fixo de 5 (pode errar em Paraty, com rio e morro entre a hospedagem e a praia); manter a medição antiga quando a coordenada muda (mostraria tempo errado); manual com revisão a cada 12 meses (rotina manual).

## Consequências
Dependência das cotas do ORS (a conferir); atribuição a ORS e OSM. Após mudança de coordenada, a hospedagem fica alguns minutos sem tempo a pé. Uma manual invalidada fica "a confirmar" até ser refeita ou removida.

## Revisitar quando
Cotas insuficientes: hospedar Valhalla ou ORS próprio.

Ver também: [arquitetura.md](../arquitetura.md).
