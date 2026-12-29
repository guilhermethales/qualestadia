import type postgres from "postgres";

/**
 * O que identifica um banco para a conferência (ADR-0050): linhas e soma do conteúdo de cada tabela e
 * a definição de tudo que a cópia leva. As mesmas consultas rodam na origem, no snapshot do
 * `pg_dump`, e no banco restaurado.
 */
export interface Inventory {
  /** `esquema.tabela` → linhas e soma do hash de cada linha (não depende da ordem). */
  tables: Record<string, { rows: number; hash: string }>;
  /** Extensões, colunas, índices, restrições, views, enums, gatilhos, funções, donos e permissões. */
  structure: string[];
}

export type Sequences = Record<string, string | null>;

type Sql = postgres.Sql | postgres.TransactionSql;

const USER_SCHEMA = "n.nspname !~ '^pg_' and n.nspname <> 'information_schema'";
/** Lista de permissões em ordem fixa: a do catálogo depende da ordem dos GRANTs. */
const acl = (column: string) => `(select string_agg(item::text, ',' order by item::text collate "C") from unnest(${column}) item)`;

const TABLES = `
  select name, (xpath('/row/c/text()', x))[1]::text as rows, (xpath('/row/h/text()', x))[1]::text as hash from (
    select n.nspname || '.' || c.relname as name,
      query_to_xml(format('select count(*) c, coalesce(sum(hashtextextended(t::text, 0)), 0) h from %I.%I t', n.nspname, c.relname), false, true, '') x
    from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('r', 'p', 'm') and ${USER_SCHEMA}) q
  order by name collate "C"`;

const STRUCTURE = [
  `select 'extension', extname, extversion, extnamespace::regnamespace::text from pg_extension`,
  `select 'column', n.nspname, c.relname, a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull, pg_get_expr(d.adbin, d.adrelid), a.attidentity, a.attgenerated
     from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace left join pg_attrdef d on d.adrelid = c.oid and d.adnum = a.attnum
     where c.relkind in ('r', 'p', 'v', 'm', 'c') and a.attnum > 0 and not a.attisdropped and ${USER_SCHEMA}`,
  `select 'index', n.nspname, c.relname, i.indisvalid, pg_get_indexdef(c.oid) from pg_index i join pg_class c on c.oid = i.indexrelid join pg_namespace n on n.oid = c.relnamespace where ${USER_SCHEMA}`,
  `select 'constraint', n.nspname, c.relname, k.conname, k.convalidated, pg_get_constraintdef(k.oid) from pg_constraint k join pg_namespace n on n.oid = k.connamespace left join pg_class c on c.oid = k.conrelid where ${USER_SCHEMA}`,
  `select 'view', n.nspname, c.relname, pg_get_viewdef(c.oid), c.reloptions::text from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('v', 'm') and ${USER_SCHEMA}`,
  `select 'enum', n.nspname, t.typname, string_agg(e.enumlabel, ',' order by e.enumsortorder) from pg_type t join pg_enum e on e.enumtypid = t.oid join pg_namespace n on n.oid = t.typnamespace where ${USER_SCHEMA} group by 2, 3`,
  `select 'trigger', tgrelid::regclass::text, tgname, tgenabled, pg_get_triggerdef(oid) from pg_trigger where not tgisinternal`,
  `select 'function', p.oid::regprocedure::text, md5(p.prosrc) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where ${USER_SCHEMA} and not exists (select 1 from pg_depend x where x.classid = 'pg_proc'::regclass and x.objid = p.oid and x.deptype = 'e')`,
  `select 'owner', 'schema', n.nspname, n.nspowner::regrole::text, ${acl("n.nspacl")} from pg_namespace n where ${USER_SCHEMA}`,
  `select 'owner', c.relkind, n.nspname, c.relname, c.relowner::regrole::text, ${acl("c.relacl")} from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('r', 'p', 'v', 'm', 'S') and ${USER_SCHEMA}`,
  `select 'grant', n.nspname, c.relname, a.attname, ${acl("a.attacl")} from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace where a.attacl is not null and ${USER_SCHEMA}`,
  `select 'default grant', d.defaclrole::regrole::text, d.defaclnamespace::regnamespace::text, d.defaclobjtype, ${acl("d.defaclacl")} from pg_default_acl d`,
];

/** Rode dentro de uma transação: fixa o que muda a forma de escrever datas, números e nomes. */
export async function readInventory(tx: Sql): Promise<Inventory> {
  await tx.unsafe("set local timezone = 'UTC'; set local datestyle = 'ISO, MDY'; set local intervalstyle = 'postgres'; set local extra_float_digits = 1; set local bytea_output = 'hex'; set local search_path = public");
  const tables: Inventory["tables"] = {};
  for (const r of await tx.unsafe(TABLES)) tables[r.name as string] = { rows: Number(r.rows), hash: r.hash as string };
  const structure: string[] = [];
  for (const query of STRUCTURE) {
    for (const row of await tx.unsafe(query).values()) structure.push(row.map((v) => String(v ?? "")).join(" | "));
  }
  return { tables, structure: structure.sort() };
}

/** Papéis que donos e permissões citam. Não vêm no `pg_dump`: precisam existir antes da restauração. */
export async function readRoles(tx: Sql): Promise<string[]> {
  return (await tx.unsafe("select rolname from pg_roles where rolname !~ '^pg_' and rolname <> 'postgres' order by 1")).map((r) => r.rolname as string);
}

export async function readSequences(tx: Sql): Promise<Sequences> {
  const rows = await tx.unsafe("select schemaname || '.' || sequencename as name, last_value::text as value from pg_sequences order by 1");
  return Object.fromEntries(rows.map((r) => [r.name as string, r.value as string | null]));
}

/** Diferenças entre a origem e o banco restaurado, uma por linha. Vazio: iguais. */
export function diffInventory(source: Inventory, restored: Inventory): string[] {
  const diffs: string[] = [];
  for (const name of [...new Set([...Object.keys(source.tables), ...Object.keys(restored.tables)])].sort()) {
    const a = source.tables[name];
    const b = restored.tables[name];
    if (!a || !b) diffs.push(`table ${name}: only in the ${a ? "source" : "restored copy"}`);
    else if (a.rows !== b.rows) diffs.push(`table ${name}: row count differs`);
    else if (a.hash !== b.hash) diffs.push(`table ${name}: same row count, different content`);
  }
  const inSource = new Set(source.structure);
  const inRestored = new Set(restored.structure);
  for (const line of source.structure) if (!inRestored.has(line)) diffs.push(`missing or changed after restore: ${line}`);
  for (const line of restored.structure) if (!inSource.has(line)) diffs.push(`only after restore: ${line}`);
  return diffs;
}

/**
 * Sequência não obedece ao snapshot: se a produção grava durante a cópia, o `pg_dump` leva um valor
 * entre o lido antes e o lido depois dele.
 */
export function diffSequences(before: Sequences, after: Sequences, restored: Sequences): string[] {
  const value = (v: string | null | undefined) => BigInt(v ?? 0);
  return Object.keys({ ...before, ...restored })
    .filter((name) => !(name in before) || !(name in restored) || value(restored[name]) < value(before[name]) || value(restored[name]) > value(after[name]))
    .map((name) => `sequence ${name}: position differs`);
}
