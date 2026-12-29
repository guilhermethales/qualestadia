import type postgres from "postgres";

/**
 * O que identifica um banco para a conferência (ADR-0050): linhas e soma do conteúdo de cada tabela e
 * a definição de tudo que a cópia leva. As mesmas consultas rodam na origem, no snapshot do
 * `pg_dump`, e no banco restaurado.
 */
export interface Inventory {
  /** `esquema.tabela` → linhas e soma do hash de cada linha (não depende da ordem). */
  tables: Record<string, { rows: number; hash: string }>;
  /**
   * Extensões, colunas, índices, restrições, views, enums, gatilhos, funções, donos e permissões: tipo
   * e nome → definição. As diferenças citam só o nome.
   */
  structure: Record<string, string>;
}

export type Sequences = Record<string, string | null>;

type Sql = postgres.Sql | postgres.TransactionSql;

const USER_SCHEMA = "n.nspname !~ '^pg_' and n.nspname <> 'information_schema'";
/**
 * Lista de permissões em ordem fixa: a do catálogo depende da ordem dos GRANTs. Vazia quer dizer o
 * padrão do Postgres para o dono, que depois de um REVOKE aparece por extenso na origem e continua
 * vazio na cópia restaurada: compara sempre por extenso.
 */
const acl = (column: string, fallback = "null::aclitem[]") => `(select string_agg(item::text, ',' order by item::text collate "C") from unnest(coalesce(${column}, ${fallback})) item)`;

const TABLES = `
  select name, (xpath('/row/c/text()', x))[1]::text as rows, (xpath('/row/h/text()', x))[1]::text as hash from (
    select n.nspname || '.' || c.relname as name,
      query_to_xml(format('select count(*) c, coalesce(sum(hashtextextended(t::text, 0)), 0) h from %I.%I t', n.nspname, c.relname), false, true, '') x
    from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('r', 'p', 'm') and ${USER_SCHEMA}) q
  order by name collate "C"`;

/** Cada consulta devolve o tipo e o nome do objeto (`id`) e a definição dele (`def`). */
const STRUCTURE = [
  `select format('extension %s', extname) as id, concat_ws(' | ', extversion, extnamespace::regnamespace) as def from pg_extension`,
  `select format('column %s.%s.%s', n.nspname, c.relname, a.attname) as id, concat_ws(' | ', format_type(a.atttypid, a.atttypmod), a.attnotnull, pg_get_expr(d.adbin, d.adrelid), a.attidentity::text, a.attgenerated::text) as def
     from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace left join pg_attrdef d on d.adrelid = c.oid and d.adnum = a.attnum
     where c.relkind in ('r', 'p', 'v', 'm', 'c') and a.attnum > 0 and not a.attisdropped and ${USER_SCHEMA}`,
  `select format('index %s.%s', n.nspname, c.relname) as id, concat_ws(' | ', i.indisvalid, pg_get_indexdef(c.oid)) as def from pg_index i join pg_class c on c.oid = i.indexrelid join pg_namespace n on n.oid = c.relnamespace where ${USER_SCHEMA}`,
  `select format('constraint %s.%s.%s', n.nspname, c.relname, k.conname) as id, concat_ws(' | ', k.convalidated, pg_get_constraintdef(k.oid)) as def from pg_constraint k join pg_namespace n on n.oid = k.connamespace left join pg_class c on c.oid = k.conrelid where ${USER_SCHEMA}`,
  `select format('view %s.%s', n.nspname, c.relname) as id, concat_ws(' | ', c.reloptions::text, pg_get_viewdef(c.oid)) as def from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('v', 'm') and ${USER_SCHEMA}`,
  `select format('enum %s.%s', n.nspname, t.typname) as id, string_agg(e.enumlabel, ',' order by e.enumsortorder) as def from pg_type t join pg_enum e on e.enumtypid = t.oid join pg_namespace n on n.oid = t.typnamespace where ${USER_SCHEMA} group by 1`,
  `select format('trigger %s.%s', tgrelid::regclass, tgname) as id, concat_ws(' | ', tgenabled, pg_get_triggerdef(oid)) as def from pg_trigger where not tgisinternal`,
  `select format('function %s', p.oid::regprocedure) as id, md5(p.prosrc) as def from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where ${USER_SCHEMA} and not exists (select 1 from pg_depend x where x.classid = 'pg_proc'::regclass and x.objid = p.oid and x.deptype = 'e')`,
  `select format('permissions of schema %s', n.nspname) as id, concat_ws(' | ', n.nspowner::regrole, ${acl("n.nspacl", "acldefault('n', n.nspowner)")}) as def from pg_namespace n where ${USER_SCHEMA}`,
  `select format('permissions of %s.%s', n.nspname, c.relname) as id, concat_ws(' | ', c.relkind, c.relowner::regrole, ${acl("c.relacl", `acldefault(case c.relkind when 'S' then 's' else 'r' end::"char", c.relowner)`)}) as def
     from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('r', 'p', 'v', 'm', 'S') and ${USER_SCHEMA}`,
  `select format('permissions of column %s.%s.%s', n.nspname, c.relname, a.attname) as id, ${acl("a.attacl")} as def from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace where cardinality(a.attacl) > 0 and ${USER_SCHEMA}`,
  `select format('default permissions of %s in %s for %s', d.defaclrole::regrole, d.defaclnamespace::regnamespace, d.defaclobjtype) as id, ${acl("d.defaclacl")} as def from pg_default_acl d`,
];

/** Rode dentro de uma transação: fixa o que muda a forma de escrever datas, números e nomes. */
export async function readInventory(tx: Sql): Promise<Inventory> {
  await tx.unsafe("set local timezone = 'UTC'; set local datestyle = 'ISO, MDY'; set local intervalstyle = 'postgres'; set local extra_float_digits = 1; set local bytea_output = 'hex'; set local search_path = public");
  const tables: Inventory["tables"] = {};
  for (const r of await tx.unsafe(TABLES)) tables[r.name as string] = { rows: Number(r.rows), hash: r.hash as string };
  const structure: Inventory["structure"] = {};
  for (const query of STRUCTURE) for (const r of await tx.unsafe(query)) structure[r.id as string] = (r.def as string | null) ?? "";
  return { tables, structure };
}

/** `esquema.tabela` de tudo que há no catálogo: os nomes que uma mensagem de erro pode citar. */
export async function readTableNames(tx: Sql): Promise<string[]> {
  return (await tx.unsafe(`select n.nspname || '.' || c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('r', 'p', 'm') and ${USER_SCHEMA} order by 1`)).map((r) => r.name as string);
}

/** Papéis que donos e permissões citam. Não vêm no `pg_dump`: precisam existir antes da restauração. */
export async function readRoles(tx: Sql): Promise<string[]> {
  return (await tx.unsafe("select rolname from pg_roles where rolname !~ '^pg_' and rolname <> 'postgres' order by 1")).map((r) => r.rolname as string);
}

export async function readSequences(tx: Sql): Promise<Sequences> {
  const rows = await tx.unsafe("select schemaname || '.' || sequencename as name, last_value::text as value from pg_sequences order by 1");
  return Object.fromEntries(rows.map((r) => [r.name as string, r.value as string | null]));
}

/** Diferenças entre a origem e o banco restaurado, uma por linha, só com nomes de objetos. Vazio: iguais. */
export function diffInventory(source: Inventory, restored: Inventory): string[] {
  const compare = <T>(a: Record<string, T>, b: Record<string, T>, label: (name: string) => string, difference: (x: T, y: T) => string | undefined) =>
    [...new Set([...Object.keys(a), ...Object.keys(b)])].sort().flatMap((name) => {
      const problem = !(name in b) ? "missing after restore" : !(name in a) ? "only after restore" : difference(a[name]!, b[name]!);
      return problem ? [`${label(name)}: ${problem}`] : [];
    });
  return [
    ...compare(source.tables, restored.tables, (name) => `table ${name}`, (x, y) => (x.rows !== y.rows ? "row count differs" : x.hash !== y.hash ? "same row count, different content" : undefined)),
    ...compare(source.structure, restored.structure, (name) => name, (x, y) => (x !== y ? "definition differs" : undefined)),
  ];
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
