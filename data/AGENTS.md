# data/ — fatos e configuração

- `atributos.yaml`: catálogo global de atributos. Chave em snake_case, nunca renomeie uma chave publicada (crie outra e migre).
- `destinos/<slug>/destino.yaml`: municípios (UF + nome, como no Cadastur), âncoras, filtros, filtros de tempo, landings, regras de "mais próximo", mínimo para publicar.
- `demo/<slug>.json`: catálogo **fictício** no formato publicado (o mesmo das views `pub.*` da F1). Todo registro com `isDemo: true`. Links para `example.com`, fotos ilustrativas com `license: demo`. Lugares reais (OSM) podem ser usados; hospedagens reais, não.
- Estados: `yes | no | unknown | not_applicable`. Ausente = `unknown`. `value` só quando `state: yes`.
- Medições: `straight_line` serve só para triagem; o site mostra tempo apenas de `route_osm` ou `manual`.
