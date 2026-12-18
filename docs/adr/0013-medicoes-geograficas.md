# ADR-0013 — Medições: linha reta, rota e manual

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
Tempo a pé e inclinação são o diferencial do produto. O Google proíbe guardar durações.

## Decisão
Tabela `measurement` com método (`straight_line`, `route_osm`, `manual`) e modo. Linha reta para todos os pares, só como pré-filtro. Rota ORS com elevação para âncoras e regras de "mais próximo elegível". Manual sobrepõe a rota. Só rota e manual viram "X min". Recálculo por evento e varredura mensal.

## Alternativas consideradas
Google Routes; calcular na leitura.

## Consequências
Dependência das cotas do ORS (a conferir); atribuição a ORS e OSM.

## Revisitar quando
Cotas insuficientes: hospedar Valhalla ou ORS próprio.

Ver também: [arquitetura.md](../arquitetura.md).
