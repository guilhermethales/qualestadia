# ADR-0016 — Descoberta: Cadastur, OSM e Google (só place_id)

- **Status:** Aceita (ODbL pendente de parecer)
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
Os termos do Google proíbem guardar nome e endereço. O Cadastur é aberto (ODbL) e traz CNPJ.

## Decisão
Cadastur como base (trimestral, filtrado pelos municípios do destino, CNPJ como identidade); OSM como complemento (mensal); Google Text Search só para encontrar quem falta, guardando apenas o `place_id` (trimestral). Junção automática só quando há certeza.

## Alternativas consideradas
Google como fonte de conteúdo; só manual.

## Consequências
Atribuição ODbL obrigatória; a obrigação de compartilhar a base derivada **precisa de parecer jurídico** antes do lançamento. A proveniência por campo mantém a parte derivada separável.

## Revisitar quando
Parecer jurídico desfavorável.

Ver também: [arquitetura.md](../arquitetura.md).
