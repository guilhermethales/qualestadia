import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { pickWinner, resolveKind, type PropertyKind } from "@qe/domain";
import type { AnyDatabase } from "./publish";
import * as schema from "./schema";
import { toPointEwkt } from "./schema/columns";

type Tx = Parameters<Parameters<AnyDatabase["transaction"]>[0]>[0];

const day = (d: string) => new Date(`${d}T12:00:00Z`);

/**
 * Revisão das regras de resolução e de leitura dos rótulos das fontes. Suba quando uma regra mudar o
 * resultado sem que as fontes mudem (revisão 1: tipo pelo nome publicado e rótulos genéricos que não
 * informam, ADR-0032). O `sweeper.reconcile` refaz as afirmações pelo bruto e resolve de novo as
 * hospedagens com revisão menor (`property.resolver_revision`, `reprocessDestination` no `@qe/ingest`),
 * com ou sem coleta. Hospedagem criada depois já nasce na revisão atual. Revisão 2: um link por
 * anúncio, para as casas juntadas numa ficha (ADR-0029).
 */
export const RESOLVER_REVISION = 2;

/**
 * Resolve uma hospedagem a partir das observações vigentes e aceitas de todas as fontes: a fonte
 * mais forte de cada campo vence (ADR-0015, `pickWinner`). Campo sem vencedora volta a "a
 * confirmar". Usado pelo `curation.sync` (`@qe/curation`) e pelo importador (`@qe/ingest`).
 *
 * Não publica: a versão publicada é montada pelo `publish.destination` (passo 9 da §6.3).
 */
export async function resolveProperty(
  tx: Tx | AnyDatabase,
  propertyId: string,
  opts: { now: Date; bump?: (key: string, n?: number) => void },
): Promise<void> {
  const { now } = opts;
  const bump = opts.bump ?? (() => {});
  const c = schema.claim;
  // Quartos e observações vigentes numa ida só (as consultas concorrentes vão juntas pela conexão).
  const roomsOfProperty = tx.select({ id: schema.roomType.id }).from(schema.roomType).where(eq(schema.roomType.propertyId, propertyId));
  const [rooms, claims, [current]] = await Promise.all([
    tx.select().from(schema.roomType).where(eq(schema.roomType.propertyId, propertyId)),
    tx
      .select({
        id: c.id,
        subjectType: c.subjectType,
        subjectId: c.subjectId,
        fieldKey: c.fieldKey,
        value: c.value,
        observedAt: c.observedAt,
        externalRefId: c.externalRefId,
        sourceKey: schema.source.key,
      })
      .from(c)
      .innerJoin(schema.source, eq(schema.source.id, c.sourceId))
      .where(
        and(
          isNull(c.validTo),
          eq(c.decision, "accepted"),
          or(
            and(eq(c.subjectType, "property"), eq(c.subjectId, propertyId)),
            and(eq(c.subjectType, "room_type"), inArray(c.subjectId, roomsOfProperty)),
          ),
        ),
      ),
    tx.select({ name: schema.property.name }).from(schema.property).where(eq(schema.property.id, propertyId)),
  ]);
  const roomIds = rooms.map((r) => r.id);
  const groups = new Map<string, typeof claims>();
  for (const cl of claims) {
    const k = `${cl.subjectId}/${cl.fieldKey}`;
    groups.set(k, [...(groups.get(k) ?? []), cl]);
  }
  const winner = (subjectId: string, fieldKey: string) => pickWinner(groups.get(`${subjectId}/${fieldKey}`) ?? []);
  const val = <T>(w: { value: unknown } | null) => (w?.value ?? null) as T | null;

  // Núcleo: sem vencedora, nome e tipo ficam como estão (não há "a confirmar" para nome). O tipo
  // passa pelo nome publicado depois da curadoria e do proprietário (`resolveKind`, ADR-0015).
  const name = winner(propertyId, "core:name");
  const resolvedName = name ? val<{ name: string }>(name)!.name : current?.name;
  const kind = resolveKind(
    (groups.get(`${propertyId}/core:kind`) ?? []).map((k) => ({ ...k, kind: val<{ kind: PropertyKind }>(k)!.kind })),
    resolvedName,
  );
  const loc = winner(propertyId, "core:location");
  const summary = winner(propertyId, "core:summary");
  const cnpj = winner(propertyId, "core:cnpj");
  const l = val<{ lat: number; lng: number; precision: "entrance" | "rooftop" | "listing" | "approx" }>(loc);
  const av = schema.attributeValue;
  const bl = schema.bookingLink;
  const attrKeys = [...new Set(claims.filter((x) => x.fieldKey.startsWith("attr:")).map((x) => x.fieldKey.slice(5)))];
  const [defs, existing, links] = await Promise.all([
    attrKeys.length
      ? tx
          .select({ id: schema.attributeDefinition.id, key: schema.attributeDefinition.key, valueType: schema.attributeDefinition.valueType })
          .from(schema.attributeDefinition)
          .where(inArray(schema.attributeDefinition.key, attrKeys))
      : Promise.resolve([]),
    tx
      .select({ id: av.id, attributeId: av.attributeId, propertyId: av.propertyId, roomTypeId: av.roomTypeId, key: schema.attributeDefinition.key })
      .from(av)
      .innerJoin(schema.attributeDefinition, eq(schema.attributeDefinition.id, av.attributeId))
      .where(or(eq(av.propertyId, propertyId), roomIds.length ? inArray(av.roomTypeId, roomIds) : undefined)),
    tx.select().from(bl).where(eq(bl.propertyId, propertyId)),
    tx
      .update(schema.property)
      .set({
        ...(name ? { name: val<{ name: string }>(name)!.name, nameClaimId: name.id } : {}),
        ...(kind ? { kind: kind.kind } : {}),
        location: l ? { lat: l.lat, lng: l.lng } : null,
        locationPrecision: l?.precision ?? "unknown",
        // Região = a que contém a coordenada nova (mesma regra do `assignRegions`).
        regionId: l ? regionAtSql(sql`${schema.property.destinationId}`, sql`${toPointEwkt(l)}::geography`) : null,
        locationClaimId: loc?.id ?? null,
        summary: val<{ text: string }>(summary)?.text ?? null,
        cnpj: val<{ cnpj: string }>(cnpj)?.cnpj ?? null,
        updatedAt: now,
      })
      .where(eq(schema.property.id, propertyId)),
    // Quartos: sem vencedora, a categoria sai (fica guardada com removed_at).
    ...rooms.map((r) => {
      const w = val<{ name: string; capacityAdults?: number; beds?: string; access?: string }>(winner(r.id, "room"));
      return tx
        .update(schema.roomType)
        .set(
          w
            ? { name: w.name, capacityAdults: w.capacityAdults ?? null, beds: w.beds ?? null, access: w.access ?? null, removedAt: null, updatedAt: now }
            : { removedAt: r.removedAt ?? now, updatedAt: now },
        )
        .where(eq(schema.roomType.id, r.id));
    }),
  ]);

  // Atributos da hospedagem e dos quartos: uma linha por (atributo, sujeito) com vencedora.
  const defsByKey = new Map(defs.map((d) => [d.key, d]));
  const kept = new Set<string>();
  const writes: Promise<unknown>[] = [];
  for (const [k, list] of groups) {
    const fieldKey = list[0]!.fieldKey;
    if (!fieldKey.startsWith("attr:")) continue;
    const w = pickWinner(list);
    if (!w) continue;
    const key = fieldKey.slice(5);
    const def = defsByKey.get(key);
    if (!def) throw new Error(`atributo ${key} citado numa observação vigente não está no catálogo (data/atributos.yaml)`);
    const v = w.value as { state: "yes" | "no" | "not_applicable"; value?: string | number };
    const subject = w.subjectType === "property" ? { propertyId } : { roomTypeId: w.subjectId };
    const row = {
      state: v.state,
      valueEnum: v.state === "yes" && def.valueType === "enum" ? String(v.value) : null,
      valueNum: v.state === "yes" && def.valueType === "number" ? String(v.value) : null,
      claimId: w.id,
      updatedAt: now,
    };
    const cur = existing.find((e) => e.attributeId === def.id && (w.subjectType === "property" ? e.propertyId === propertyId : e.roomTypeId === w.subjectId));
    writes.push(cur ? tx.update(av).set(row).where(eq(av.id, cur.id)) : tx.insert(av).values({ attributeId: def.id, ...subject, ...row }));
    kept.add(k);
  }
  for (const e of existing) {
    if (!kept.has(`${e.propertyId ?? e.roomTypeId!}/attr:${e.key}`)) {
      writes.push(tx.delete(av).where(eq(av.id, e.id)));
      bump("attribute_values_removed");
    }
  }
  await Promise.all(writes);

  // Links: um por anúncio em cada (canal, quarto). Com várias casas juntadas numa ficha, cada uma fica
  // com o seu (ADR-0029). Mantém o id quando só a URL muda (analytics e /ir/ usam o id).
  const roomBySlug = new Map(rooms.map((r) => [r.slug, r.id]));
  const linkFields = [...groups.values()].filter((g) => g[0]!.fieldKey.startsWith("link:") && g[0]!.subjectType === "property");
  const keptLinks = new Set<string>();
  for (const g of linkFields) {
    const wanted = linkClaims(g);
    if (!wanted.length) continue;
    const [, channel, roomSlug] = wanted[0]!.fieldKey.split(":") as [string, "booking", string | undefined];
    const roomTypeId = roomSlug ? (roomBySlug.get(roomSlug) ?? null) : null;
    const same = links.filter((x) => x.channel === channel && x.roomTypeId === roomTypeId);
    // Primeiro quem já tem link (pela URL ou pelo anúncio), para ninguém ficar com o link de outro.
    const own = new Map<string, (typeof links)[number]>();
    for (const w of wanted) {
      const url = (w.value as { url: string }).url;
      const hit = same.find((x) => x.url === url) ?? (w.externalRefId ? same.find((x) => x.externalRefId === w.externalRefId) : undefined);
      if (hit && ![...own.values()].includes(hit)) own.set(w.id, hit);
    }
    for (const w of wanted) {
      const v = w.value as { url: string; verifiedAt: string; utm?: boolean };
      const verified = day(v.verifiedAt);
      const restoredId = !own.has(w.id) && w.externalRefId ? await removedLinkId(tx, propertyId, w.externalRefId) : undefined;
      // Um anúncio só: a URL nova fica no link que já existe.
      const cur = own.get(w.id) ?? (wanted.length === 1 && !restoredId ? same[0] : undefined);
      // Mesma URL com checagem mais recente (ex.: ota.verify marcou quebrado depois): vale a checagem
      // mais recente, não a data da observação (ADR-0017). URL nova: vale a verificação da observação.
      const newer = cur && cur.url === v.url && cur.checkedAt && cur.checkedAt >= verified;
      const row = {
        url: v.url,
        utm: v.utm ?? false,
        claimId: w.id,
        externalRefId: w.externalRefId,
        updatedAt: now,
        ...(newer
          ? {}
          : {
              status: "ok" as const,
              verifiedAt: cur?.url === v.url && cur.verifiedAt && cur.verifiedAt > verified ? cur.verifiedAt : verified,
              checkedAt: verified,
            }),
      };
      // O anúncio (external_ref) é de um link só: se ele estava noutro link desta hospedagem, solta lá.
      if (w.externalRefId)
        for (const other of links)
          if (other.externalRefId === w.externalRefId && other.id !== cur?.id) {
            await tx.update(bl).set({ externalRefId: null }).where(eq(bl.id, other.id));
            other.externalRefId = null;
          }
      if (cur) {
        await tx.update(bl).set(row).where(eq(bl.id, cur.id));
        keptLinks.add(cur.id);
      } else {
        const [ins] = await tx
          .insert(bl)
          .values({ ...(restoredId ? { id: restoredId } : {}), propertyId, channel, roomTypeId, status: "ok", verifiedAt: verified, checkedAt: verified, ...row })
          .returning({ id: bl.id });
        keptLinks.add(ins!.id);
        bump(restoredId ? "links_restored" : "links_added");
      }
    }
  }
  for (const x of links)
    if (!keptLinks.has(x.id) && x.claimId) {
      await tx.delete(bl).where(eq(bl.id, x.id));
      bump("links_removed");
    }
}

/**
 * Observações que viram link num (canal, quarto): a de cada anúncio, uma por URL. A curadoria (sem
 * `external_ref`) vence como nos outros campos: no lugar do anúncio, se há um só; ao lado, se há vários,
 * porque ela não diz qual deles substitui.
 */
function linkClaims<T extends { sourceKey: string; fieldKey: string; observedAt: Date; externalRefId: string | null; value: unknown }>(claims: T[]): T[] {
  const first = pickWinner(claims);
  if (!first) return [];
  const listings = claims.filter((x) => x.externalRefId && pickWinner([x]));
  if (!first.externalRefId && listings.length < 2) return [first];
  const byUrl = new Map<string, T>();
  for (const x of [first, ...listings]) {
    const { url } = x.value as { url: string };
    if (!byUrl.has(url)) byUrl.set(url, x);
  }
  return [...byUrl.values()];
}

/**
 * Id do link que uma rodada anterior apagou, para o anúncio voltar com ele: a junção guarda os ids que
 * moveu (`property_merge.moved`). Vale a menor junção que trouxe o anúncio, e só se falta um link nela
 * (com mais de um, não dá para saber qual era o dele).
 */
async function removedLinkId(tx: Tx | AnyDatabase, propertyId: string, externalRefId: string): Promise<string | undefined> {
  const m = schema.propertyMerge;
  const merges = await tx
    .select({ moved: m.moved })
    .from(m)
    .where(and(or(eq(m.survivorId, propertyId), eq(m.absorbedId, propertyId)), sql`${m.moved}->'external_ref' @> ${JSON.stringify([externalRefId])}::jsonb`));
  const ids = merges.map((x) => (x.moved as { booking_link?: string[] }).booking_link ?? []).sort((a, b) => a.length - b.length)[0];
  if (!ids?.length) return undefined;
  const alive = new Set((await tx.select({ id: schema.bookingLink.id }).from(schema.bookingLink).where(inArray(schema.bookingLink.id, ids))).map((x) => x.id));
  const missing = ids.filter((id) => !alive.has(id));
  return missing.length === 1 ? missing[0] : undefined;
}

/**
 * Subconsulta: região do destino que contém o ponto (a primeira por slug, se a divisa encostar).
 * Sem região (fora do município ou destino sem `regioes.geojson`) → null.
 */
function regionAtSql(destinationId: ReturnType<typeof sql>, pointExpr: ReturnType<typeof sql>) {
  return sql<string | null>`(SELECT r.id FROM region r WHERE r.destination_id = ${destinationId} AND r.area IS NOT NULL AND ST_Covers(r.area, ${pointExpr}) ORDER BY r.slug LIMIT 1)`;
}

/**
 * Põe cada hospedagem do destino na região que contém a coordenada dela (ADR-0014): uma instrução
 * só, para depois de mudar os contornos. Hospedagem sem coordenada ou fora de todas as regiões fica
 * sem região (não publica: o portão confere). Devolve quantas mudaram.
 */
export async function assignRegions(tx: Tx | AnyDatabase, destinationId: string, now: Date): Promise<number> {
  const rows = await tx.execute<{ id: string }>(sql`
    UPDATE property p SET region_id = x.region_id, updated_at = ${now.toISOString()}::timestamptz
    FROM (
      SELECT q.id, CASE WHEN q.location IS NULL THEN NULL ELSE ${regionAtSql(sql`q.destination_id`, sql`q.location`)} END AS region_id
      FROM property q WHERE q.destination_id = ${destinationId}
    ) x
    WHERE p.id = x.id AND p.region_id IS DISTINCT FROM x.region_id
    RETURNING p.id`);
  return (Array.isArray(rows) ? rows : (rows as { rows: unknown[] }).rows).length;
}
