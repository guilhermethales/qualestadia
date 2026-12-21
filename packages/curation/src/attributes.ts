import { and, eq, notInArray, sql } from "drizzle-orm";
import { schema, type AnyDatabase } from "@qe/db";
import type { AttributeDefinition } from "@qe/domain";

export class CatalogConflictError extends Error {
  override name = "CatalogConflictError";
}

/**
 * Leva `data/atributos.yaml` para `attribute_definition` e `attribute_enum_value`. Devolve
 * chave → id. Mudar escopo ou tipo de um atributo que já existe é erro: os valores gravados
 * deixariam de fazer sentido (crie outra chave e migre). Atributo apagado do YAML fica no banco.
 * Valores de enum só são criados ou atualizados aqui; os apagados do YAML saem em
 * `pruneEnumValues`, depois da resolução, para a troca de valor no mesmo commit funcionar.
 */
export async function syncAttributeCatalog(
  db: AnyDatabase,
  defs: AttributeDefinition[],
  log: (line: string) => void = () => {},
): Promise<Map<string, string>> {
  const t = schema.attributeDefinition;
  const existing = new Map((await db.select().from(t)).map((r) => [r.key, r]));
  const ids = new Map<string, string>();
  for (const d of defs) {
    const row = {
      key: d.key,
      scope: d.scope,
      valueType: d.valueType,
      label: d.label,
      unit: d.unit ?? null,
      evidenceRequired: d.evidenceRequired,
      reverifyMonths: d.reverifyMonths,
    };
    const cur = existing.get(d.key);
    let id: string;
    if (!cur) {
      [{ id }] = (await db.insert(t).values(row).returning({ id: t.id })) as [{ id: string }];
      log(`+ atributo ${d.key}`);
    } else {
      if (cur.scope !== d.scope || cur.valueType !== d.valueType)
        throw new CatalogConflictError(
          `atributo ${d.key}: escopo/tipo ${cur.scope}/${cur.valueType} no banco ≠ ${d.scope}/${d.valueType} no YAML; crie outra chave e migre`,
        );
      id = cur.id;
      if (
        cur.label !== row.label ||
        cur.unit !== row.unit ||
        cur.evidenceRequired !== row.evidenceRequired ||
        cur.reverifyMonths !== row.reverifyMonths
      ) {
        await db.update(t).set({ ...row, updatedAt: new Date() }).where(eq(t.id, id));
        log(`~ atributo ${d.key}`);
      }
    }
    ids.set(d.key, id);

    const ev = schema.attributeEnumValue;
    const values = d.enumValues ?? [];
    for (const [position, v] of values.entries())
      await db
        .insert(ev)
        .values({ attributeId: id, value: v.value, label: v.label, position })
        .onConflictDoUpdate({ target: [ev.attributeId, ev.value], set: { label: v.label, position } });
  }
  return ids;
}

/**
 * Apaga os valores de enum que saíram do YAML e que nenhum valor resolvido usa mais, em nenhum
 * destino (o catálogo é global). Os ainda em uso ficam, com aviso: saem num sync posterior, quando
 * os fatos que os citam tiverem mudado.
 */
export async function pruneEnumValues(
  db: AnyDatabase,
  defs: AttributeDefinition[],
  ids: Map<string, string>,
  log: (line: string) => void = () => {},
) {
  const ev = schema.attributeEnumValue;
  const av = schema.attributeValue;
  for (const d of defs) {
    const id = ids.get(d.key)!;
    const keep = (d.enumValues ?? []).map((v) => v.value);
    const stale = and(eq(ev.attributeId, id), keep.length ? notInArray(ev.value, keep) : undefined);
    const unused = sql`NOT EXISTS (SELECT 1 FROM ${av} WHERE ${av.attributeId} = "attribute_enum_value"."attribute_id" AND ${av.valueEnum} = "attribute_enum_value"."value")`;
    const gone = await db.delete(ev).where(and(stale, unused)).returning({ value: ev.value });
    for (const g of gone) log(`- valor ${d.key}=${g.value}`);
    const inUse = await db.select({ value: ev.value }).from(ev).where(stale);
    for (const u of inUse) log(`! valor ${d.key}=${u.value} saiu do YAML, mas ainda é usado; fica até os fatos mudarem`);
  }
}
