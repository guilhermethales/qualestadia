import { Logger } from "@nestjs/common";
import { runMigrations } from "@qe/db/migrate";

/**
 * Migrações no deploy do backend (§5.10), antes de o worker subir: o comando de pré-deploy do
 * Railway roda este arquivo na mesma imagem. Usa o `qe_migrate` (dono do banco), nunca o `qe_worker`.
 * Falha aqui cancela o deploy: o worker antigo continua no ar com o schema antigo.
 */
async function main() {
  const url = process.env.MIGRATE_DATABASE_URL;
  if (!url) throw new Error("migrate: MIGRATE_DATABASE_URL is required (qe_migrate user)");
  await runMigrations(url);
  new Logger("migrate").log("migrações aplicadas");
}

main().catch((e: unknown) => {
  new Logger("migrate").error(e instanceof Error ? e.message : String(e), e instanceof Error ? e.stack : undefined);
  process.exit(1);
});
