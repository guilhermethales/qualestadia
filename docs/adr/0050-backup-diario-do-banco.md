# ADR-0050 — Backup diário do banco, com restauração conferida

- **Status:** Aceita
- **Data:** 2026-12-29
- **Substitui em parte:** [ADR-0025](0025-ci-codeowners-ambientes.md), só no teste de restauração: passa a ser a conferência de cada backup, e não a cópia semanal para o staging

## Contexto
O banco da produção não tinha cópia automática: o Railway só agenda backup no plano Pro. A cópia semanal para o staging, que serviria de teste de restauração, ainda não existe.

Em 2026-12-29, uma cópia manual restaurou igual à origem e mostrou o que a rotina precisa respeitar:
- o banco tem 156 MB, e a cópia compactada, 29 MB;
- a produção usa Postgres 18 com PostGIS 3.7;
- o `qe_readonly` não lê `raw`, `drizzle` nem as sequências;
- papéis e senhas não vêm no `pg_dump`.

O repositório é público, então os logs e os artefatos das Actions também são.

## Decisão
1. **Uma Action diária (`backup.yml`)** roda `pnpm qe backup:run`, do pacote `@qe/backup`. O runner tem Docker para restaurar a cópia e não depende do Railway, que é o que o backup protege. O agendamento pede 05:23, mas o GitHub atrasa: a cópia deve sair entre 11h e 16h de Brasília.
2. **A cópia só vale depois de restaurada.** O `pg_dump` e a leitura da origem usam o mesmo snapshot. O arquivo é baixado de volta do bucket, restaurado num Postgres descartável e comparado:
   - linhas e conteúdo de cada tabela;
   - sequências, índices, restrições e as demais definições;
   - donos e permissões.
3. **Bucket privado só para isso, com token próprio** (`BACKUP_R2_*`), separado do das fotos. O código recusa bucket sem “backup” no nome. A trava de retenção do R2 (28 dias, em `production/`) impede apagar ou sobrescrever as cópias recentes, mesmo com o token. A marca de “conferida” fica em `verified/`, fora da trava: gravada dias depois da cópia, ela ficaria presa além do prazo e a limpeza falharia.
4. **Prazo:** todas as cópias por 30 dias e a primeira conferida de cada mês por um ano. As 3 conferidas mais novas nunca vencem. A limpeza só roda depois de uma cópia nova conferida, então rotina quebrada não apaga nada. Se só a limpeza falha, o aviso diz que a cópia está boa.
5. **Usuário `qe_backup`:** lê tudo (`pg_read_all_data`) e não grava. Nasce sem login no `provision.sql`, porque só superusuário concede essa leitura.
6. **Quem avisa é o Healthchecks.io**, no grupo do Telegram, como no worker (ADR-0024), com um monitor próprio de 1 dia e 12 h de folga. Falha ou rodada travada avisa na hora; rodada que não aconteceu, depois da folga.
7. **Nenhum dado do banco sai no log nem no aviso.** O erro do Postgres cita linhas inteiras, então o texto dele nunca é repassado, nem cortado. A mensagem é montada com uma lista fechada: etapa, motivo, código do erro e nome de tabela ou objeto do catálogo. O que não está na lista vira “unexpected error”. Credencial, endereço e contagem de linhas também não saem, e a cópia nunca vira artefato nem cache.
8. **A imagem do Postgres é fixada por digest.** A tag muda de conteúdo: uma versão nova do PostGIS faria a conferência falhar sem nada errado na produção, e a imagem recebe a senha do `qe_backup` e a cópia.

## Alternativas consideradas
- **Job no worker:** cairia junto com o Railway, e a imagem teria de levar um Postgres com PostGIS só para a conferência.
- **Plano Pro do Railway:** a cópia ficaria no mesmo fornecedor do banco, e nada conferiria a restauração. Pode somar depois.
- **Regra de expiração do R2 (lifecycle):** apagaria as cópias pela idade mesmo com a rotina parada, até não sobrar nenhuma.
- **Alerta pelo nosso bot do Telegram:** exigiria o token do bot no GitHub e não perceberia a rodada que nunca começou.
- **Usar o `postgres` na Action:** superusuário da produção num secret do GitHub, sem necessidade.
- **Cifrar a cópia antes do envio:** o R2 já cifra em repouso, e uma chave perdida inutilizaria todas as cópias. Rever se o banco passar a guardar dado pessoal de hóspede.
- **Recuperação para qualquer instante (WAL):** desproporcional para o volume de hoje.

## Consequências
- Perde-se até um dia de dados, mais a variação do atraso: em 12 rodadas agendadas dos outros workflows, de 24 a 29/12/2026, o GitHub atrasou de 5h45 a 10h40, e o maior intervalo entre duas foi de 28 h. Antes de uma mudança grande na produção, rode a Action à mão, que começa na hora.
- As fotos do R2, as filas do Redis, os papéis e as senhas ficam fora da cópia. O runbook diz como refazer cada um.
- A restauração conferida é num contêiner. No Railway, ela ainda não foi ensaiada.
- O `pg_dump` segura uma trava de leitura por cerca de 1 minuto. Coleta, preços e publicação leem e gravam normalmente. Migração que altere uma tabela espera, e as consultas a essa tabela esperam atrás dela: não promova com o backup rodando.
- No horário real, nenhuma rotina pesada do worker está marcada (vão das 02:00 às 07:20). Uma coleta que se estenda ou uma promoção podem coincidir; a cópia só acrescenta leitura.
- O dump sai pela rede pública do Railway, que cobra a saída. Com 178 MB por dia, dá cerca de US$ 0,27 por mês. As cópias somam perto de 1,2 GB, dentro dos 10 GB grátis do R2 se as fotos deixarem espaço.
- Se a produção mudar de versão do Postgres ou do PostGIS, a conferência falha até alguém trocar a imagem (runbook, seção 2). A cópia desse dia continua no bucket sem a marca, e o `backup:verify` a marca depois da troca. Se o `pg_dump` for de versão maior mais antiga que o servidor, nem a cópia é feita.
- Mensagem de erro curta: para ver o texto completo do Postgres, restaure a cópia à mão, no próprio computador.
- O arquivo inteiro passa pela memória da Action. Acima de 1 GB compactado, trocar por envio em partes.

## Riscos conhecidos
- **Certificado do banco não conferido.** A conexão do GitHub ao Railway é cifrada, mas não confirma quem está do outro lado. Quem interceptar o caminho pode se passar pelo servidor e ler o que o `qe_backup` lê. Fixar o certificado exigiria tirar a autoridade certificadora do servidor de produção, guardá-la num secret e trocá-la a cada renovação, sob pena de parar o backup. As outras Actions e o site já conectam assim.
- **O `qe_backup` lê os hashes das senhas.** O `pg_read_all_data` inclui `pg_authid`, com o hash SCRAM de todos os papéis, inclusive o do `postgres`. O hash não vai na cópia, e com senha longa e aleatória não é viável descobri-la. Por isso, nenhum papel pode ter senha curta ou reaproveitada.
- **Os secrets são do repositório.** Quem tem escrita nele pode usá-los num workflow de outra branch. Um environment do GitHub restrito à `main` fecharia isso, também para os `PROD_*` que já existem.

## Revisitar quando
Perder um dia de dados passar a custar caro (reservas, pagamentos, contas), ou o banco crescer a ponto de a rodada não caber em 30 minutos.

Ver também: [runbook de recuperação](../runbooks/recuperacao-do-banco.md) e [arquitetura.md](../arquitetura.md).
