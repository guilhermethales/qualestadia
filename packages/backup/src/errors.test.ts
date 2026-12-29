import postgres from "postgres";
import { describe, expect, it } from "vitest";
import { BackupError, inStage, publicMessage, toolError } from "./errors";

const tables = ["pub.property", "public.contato", "public.property", "raw.record"];
/** Dados fictícios que aparecem nos erros: nenhum pode sair. */
const DATA = /hospede|ficticio|example|99999|32/;

const failure = (output: string) => toolError("restore", "pg_restore", 1, output, tables).message;
const stageError = (e: unknown) => inStage("read the source", () => Promise.reject(e)).catch(publicMessage);

describe("saída do pg_dump e do pg_restore", () => {
  it("linha recusada: motivo e tabela, sem a linha", () => {
    const message = failure(
      'pg_restore: error: COPY failed for table "contato": ERROR:  new row for relation "contato" violates check constraint "aceita"\nDETAIL:  Failing row contains (1, hospede.ficticio@example.com, +5532999990000).\nCONTEXT:  COPY contato, line 1: "1\thospede.ficticio@example.com"',
    );
    expect(message).toBe("restore: pg_restore exited with 1 (check constraint violated, table public.contato)");
  });

  it("índice único duplicado: sem a chave", () => {
    const message = failure(
      'pg_restore: error: could not execute query: ERROR:  could not create unique index "contato_tel"\nDETAIL:  Key (tel)=(+5532999990000) is duplicated.\nCommand was: CREATE UNIQUE INDEX contato_tel ON public.contato USING btree (tel);',
    );
    expect(message).toBe("restore: pg_restore exited with 1 (duplicate key, table public.contato)");
  });

  it("erro desconhecido: nada do texto, nem palavra que se passe por tabela", () => {
    expect(failure("ERROR:  hospede.ficticio@example.com on table hospede_ficticio\nCONTEXT: relation \"tel_32999990000\"")).toBe("restore: pg_restore exited with 1 (unexpected error)");
  });

  it("nome sem esquema que existe em dois: cita os dois; com esquema, só ele", () => {
    expect(failure('COPY failed for table "property": ERROR:  x')).toContain("table pub.property or public.property");
    expect(failure("Command was: ALTER TABLE ONLY public.property ADD x")).toContain("table public.property)");
  });
});

describe("erros de biblioteca", () => {
  it("do Postgres sai só o código, mesmo com a linha no detalhe", async () => {
    const e = Object.assign(new postgres.PostgresError("" as never), { code: "23505", message: "hospede.ficticio@example.com", detail: "Key (tel)=(+5532999990000)", table_name: "contato" });
    expect(await stageError(e)).toBe("read the source: postgres error 23505");
    expect(await stageError(Object.assign(e, { code: "hospede.ficticio" }))).toBe("read the source: postgres error");
  });

  it("de rede e do R2, o código conhecido e o status HTTP", async () => {
    expect(await stageError(Object.assign(new Error("getaddrinfo ENOTFOUND banco.proxy.rlwy.net"), { code: "ENOTFOUND" }))).toBe("read the source: ENOTFOUND");
    expect(await stageError(Object.assign(new Error("hospede.ficticio"), { name: "AccessDenied", $metadata: { httpStatusCode: 403 } }))).toBe("read the source: AccessDenied, HTTP 403");
  });

  it("desconhecido em tudo: nem nome, nem código, nem texto", async () => {
    const e = Object.assign(new Error("hospede.ficticio@example.com"), { name: "hospede", code: "5532999990000", $metadata: { httpStatusCode: "+5532" } });
    for (const thrown of [e, "hospede.ficticio@example.com", { hospede: "ficticio" }, null, undefined]) {
      expect(await stageError(thrown)).toBe("read the source: unexpected error");
      expect(publicMessage(thrown)).toBe("unexpected error");
    }
    expect(await stageError(new SyntaxError('Unexpected token h in JSON: "hospede.ficticio@example.com"'))).not.toMatch(DATA);
  });

  it("a etapa de dentro prevalece", async () => {
    expect(await stageError(new BackupError("dump", "pg_dump exited with 1 (permission denied)"))).toBe("dump: pg_dump exited with 1 (permission denied)");
  });
});
