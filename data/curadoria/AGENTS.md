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

## O que acontece no merge

A Action roda `pnpm qe curation:sync <sha>`, que lê os arquivos desse commit (não a pasta local) e recusa um commit que não descende do último sincronizado. Cada fato vira uma observação da fonte `curadoria` com a revisão = SHA (ADR-0015). Fatos que sumiram do arquivo são encerrados. A hospedagem é resolvida pela precedência (`packages/domain/src/precedence.ts`). Um link com a mesma URL guarda a checagem mais recente (ex.: a coleta o marcou quebrado depois da curadoria). Hospedagem nova entra como rascunho e só vai ao ar depois dos portões, na próxima publicação do destino.

Prévia do que muda, sem gravar: `DATABASE_URL=… pnpm qe curation:sync <sha> <destino> --dry-run`.
