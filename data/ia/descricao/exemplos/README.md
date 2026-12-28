# Exemplos de descrição

A IA lê todos os arquivos desta pasta, menos este, junto com o `guia.md`. Cada exemplo mostra as entradas de uma hospedagem e a descrição que a equipe considera certa para elas. Os exemplos ensinam mais que as regras: escolha casos diferentes entre si.

**Quantos:** de 3 a 5, além dos três do guia (pousada com muito material, apartamento com pouco, o mesmo chalé em três versões). Sugestão de casos:

1. pousada com lista de comodidades longa (o texto escolhe o que ajuda a escolher);
2. casa inteira só no Airbnb, com texto de anúncio longo e exagerado;
3. hospedagem com pouca entrada: um anúncio curto e genérico (texto de 40 a 80 palavras). Só com a lista de comodidades, sem texto de anúncio, não há descrição;
4. hospedagem com algo a considerar (escada, barulho, quartos pequenos);
5. hospedagem no Booking e no Airbnb com anúncios que discordam, ou anúncio que contradiz um fato `no` (o texto deixa de fora).
6. hospedagem com anúncios de quartos diferentes (o que é de um quarto não vira de todos).

**Os de agora** (hospedagens reais de Tiradentes, a partir dos melhores textos da leitura às cegas, editados à mão; cada "Por quê" traz pares "errado → certo" com a frase que um modelo escreveu):

- `tiradentes-pousada-ramalhete.md`: pousada do Booking com lista longa, tempo a pé medido, escada e o anúncio que diz mais que o fato (casos 1 e 4);
- `tiradentes-casa-tapera-veia.md`: casa só no Airbnb, com emoji, distâncias em metros e condição para animais, sem medição (caso 2);
- `tiradentes-terraco-lareiras-vista.md`: casa na zona rural com parte da propriedade fora da reserva e itens da lista que o anúncio não diz onde ficam (casos 2 e 4);

As três estão na amostra de referência (`../comparacao/referencia.yaml`): nelas, a rodada de referência mede pouco, porque o modelo já viu o texto certo. Leia as outras dezessete para medir o efeito dos exemplos, ou use a amostra inédita (`../comparacao/inedita.yaml`), que não tem nenhuma delas. Faltam os casos 3, 5 e 6.

Em todos, a primeira frase se entende sozinha e abre pelo que a hospedagem é (o tipo, o traço que a distingue, a cidade e o tempo até o lugar de referência principal, quando medido); a região entra uma vez, onde ajudar. O "Por quê" diz qual dado do texto o anúncio não tinha.

**O que já foi testado** (rodadas 20 a 22, dezembro de 2026): cinco exemplos novos, com as entradas no formato exato do prompt, um "Por quê" curto e descrições de 44 a 134 palavras, no lugar destes três e das reescritas do guia. O avaliador aprovou mais, mas a leitura às cegas preferiu os textos escritos com estes exemplos: 20 a 14 nos pares comparáveis das duas amostras. Os textos novos listavam mais itens triviais (marcas, eletrodomésticos), deixavam de fora o que decide a escolha (capacidade, suítes, quartos para famílias) e tinham mais frases soltas. Sem os pares "errado → certo", os primeiros rascunhos pioraram muito. Ponha como errada só uma frase que o modelo escreveu de fato, nunca uma que copia as próprias entradas: o modelo repete a frase errada.

Na rodada 23, de volta a estes exemplos e com as correções dos fatos, a leitura às cegas preferiu os textos dela aos da 22 por 25 a 12, com 2 empates (22 a 12 sem a Ramalhete, a Tapera e o Terraço, que estão nesta pasta e na amostra de referência), e publicaria 28 dos 39 contra 21. O que sobrou de erro foi sobretudo ligar dois itens que a lista dá separados ("a sala de TV tem lareira e sofá-cama").

Na rodada 26, a conferência aprovou 15 de 20 textos da amostra de referência e 18 de 20 da inédita. Na leitura às cegas, a equipe encontrou erros em 2 dos 33 aprovados e publicaria 3 dos reprovados. A calibração ficou congelada nessa rodada (`PROMPT_VERSION` 17, [ADR-0036](../../../../docs/adr/0036-descricao-por-ia.md)).

**Nome do arquivo:** `<destino>-<hospedagem>.md`, por exemplo `tiradentes-pousada-do-largo.md`. Pode ser hospedagem real: as entradas são as do momento em que o exemplo foi escrito.

**Formato:** copie o modelo abaixo. As entradas podem ser resumidas, mas mantenha as frases do anúncio e os itens da lista que a descrição aproveitou ou deixou de fora de propósito.

```markdown
# <Nome da hospedagem>

## Entradas

**Fatos:** <nome> · <tipo> · região <região> · <cidade> · <atributo> (yes) · <atributo> (no) · <quartos: quantos, onde ficam, acesso>

**Medições:** <lugar> (principal), <n> min a pé · <lugar>, …

**Anúncio do Booking:**
> <texto do anúncio>

**Comodidades do Booking:** <itens da lista, resumidos>

**Anúncio do Airbnb:**
> <texto do anúncio>

**Comodidades do Airbnb:** <itens da lista, resumidos>

## Descrição

<a descrição que a equipe escreveria>

## Por quê

- <o que ficou de fora e por quê: "a piscina não entrou: o fato está `no`"; "toalhas e Wi-Fi não entraram: não ajudam a escolher">
- <o que foi reescrito e por quê>
```

Mudou um exemplo, todas as descrições são escritas de novo (o hash do guia e dos exemplos entra na versão de cada uma).
