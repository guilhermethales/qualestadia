# data/curadoria/ — fatos curados com evidência

Um arquivo por hospedagem: `data/curadoria/<destino>/<hospedagem>.yaml`. O nome do arquivo é o slug da hospedagem. Copie `templates/curadoria.yaml`. Formato e regras em `packages/content/src/curation.ts`; decisão no ADR-0011.

## Regras

- **Todo fato cita evidência** (`evidencia: ev-…` ou uma lista), declarada em `evidencias` no mesmo arquivo. Vale para identidade, coordenada, quartos e atributos. Sem evidência, o `pnpm validate` falha.
- **Estados:** `yes`, `no`, `not_applicable`. Não existe `unknown`: para voltar a "a confirmar", **apague o fato**. O campo volta para a próxima fonte (ex.: o anúncio do Booking). Ausência nunca vira "não".
- **Atributo enum:** basta `valor` (implica `yes`). Atributo sim/não não tem valor.
- **"Só no quarto X"** exige que todas as categorias de quarto tenham o atributo com estado conhecido. Registre também os `no`.
- **Coordenada:** só `entrance` (portão) ou `rooftop` (telhado), confirmada no local ou no mapa. Ela prevalece sobre o pino do Booking.
- **Links:** `booking`, `airbnb`, `site` ou `motor`, com `verificado_em`. Site oficial e motor ficam guardados e desligados (ADR-0028). Um link por canal (ou por canal e quarto), e a mesma URL não se repete no canal. Booking e Airbnb só com `https` e domínio do canal (`booking.com`, `airbnb.com`, `airbnb.com.br`…).
- **Datas** no formato AAAA-MM-DD e que existam no calendário; nada no futuro.
- **Reconfirmar** um fato é citar uma evidência com data nova (ou trocar a data de uma das evidências da lista). Mudar só o texto de uma evidência, com a mesma data, não gera observação nova.
- **Tipos de evidência:** `url` e `listing` exigem `url`. `owner_message` exige `resumo`, uma frase pública curta. Prints e PDFs vão para o bucket privado (`arquivo`), nunca para o repo.
- **Não copie texto de anúncio** (Booking, Airbnb) no `resumo` nem nas evidências.

## Decisões de junção (`_juncoes.yaml`)

Quando a importação acha dois registros que parecem a mesma hospedagem, mas sem os dois sinais independentes da junção automática (ADR-0029), ela grava uma proposta. Todo dia o robô (Action `curation-pr.yml`, `pnpm qe proposals:render <destino>`) escreve as propostas abertas em `data/curadoria/<destino>/_juncoes.yaml` e abre ou atualiza o PR "Curadoria: junções em <destino>". Modelo em `templates/juncoes.yaml`; formato em `packages/content/src/merge-decisions.ts`.

- **Como decidir:** abra os dois lados (link do anúncio, mapa e endereço, que estão na tabela do PR) e compare nome, endereço, fotos e localização. Troque `decisao: pendente` por:
  - `juntar`: é a mesma hospedagem. Os dois registros viram uma ficha só (regra `manual`), com os links, fotos e fatos dos dois;
  - `separar`: não é a mesma hospedagem (homônimas, mesmo dono com casas diferentes, quarto de outra pousada). As duas nunca juntam sozinhas e o par não volta como proposta.
- **Assine** com `por` (quem decidiu) e `em` (AAAA-MM-DD). Sem os dois, o `pnpm validate` falha. `nota` é livre e não é publicada.
- **Na dúvida, deixe `pendente`.** Juntar errado mistura fotos e fatos de duas hospedagens e vai ao ar. Separar errado só duplica a ficha.
- **Pode fazer o merge com só parte decidida.** O robô continua por cima do PR aberto: mantém o que você decidiu e só acrescenta ou tira pendentes. Proposta que deixou de estar aberta (o par juntou por outro caminho) sai do arquivo.
- **Cada lado é a fonte e o id na fonte** (`fonte`, `id`). Não mexa neles; `nome`, `url`, `regra`, `score` e `distancia_m` são só informativos.
- **Par que o robô não propôs:** dá para acrescentar à mão, com a fonte (`booking_coleta` ou `airbnb_coleta`) e o id dos dois anúncios. O id do Airbnb é o número em `/rooms/<id>`; o do Booking, o que vem depois de `/hotel/br/`, sem `.html`. É assim que se junta um anúncio em revisão (ADR-0045) que é duplicata de uma ficha no ar.
- **Mudar de ideia:** trocar `separar` por `juntar` junta. Apagar uma decisão não desfaz a junção nem reabre a proposta. Para separar o que já foi juntado, troque para `separar` e rode `pnpm qe import:undo-merge <id>`, que recusa enquanto houver `juntar` para o par.
- O `pnpm validate` também recusa par repetido e `separar` entre dois registros que as decisões `juntar` do arquivo põem na mesma hospedagem.

## O que acontece no merge

Depois da CI verde na `main`, a Action `curation-sync.yml` roda `pnpm qe curation:sync <sha> --existing` no staging; na promoção, roda também na produção. Ele lê os arquivos desse commit (não a pasta local) e recusa um commit que não descende do último sincronizado. Cada fato vira uma observação da fonte `curadoria` com a revisão = SHA (ADR-0015). Fatos que sumiram do arquivo são encerrados. A hospedagem é resolvida pela precedência (`packages/domain/src/precedence.ts`). Um link com a mesma URL guarda a checagem mais recente (ex.: a coleta o marcou quebrado depois da curadoria). Hospedagem nova entra como rascunho e só vai ao ar depois dos portões, na próxima publicação do destino. As decisões de junção vão para `merge_decision` e o casamento as aplica na hora; elas também valem para registros importados depois. Se algo mudou, o sync pede a publicação do destino, e o worker publica em até 15 min.

Prévia do que muda, sem gravar: `DATABASE_URL=… pnpm qe curation:sync <sha> <destino> --dry-run`.
