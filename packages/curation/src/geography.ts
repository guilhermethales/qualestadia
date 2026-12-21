import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import { assignRegions, schema, toMultiPolygonEwkt, type AnyDatabase } from "@qe/db";
import { regionAreas, type DestinationGeography } from "@qe/content";
import type { DestinationConfig } from "@qe/domain";

type Tx = Parameters<Parameters<AnyDatabase["transaction"]>[0]>[0];

export interface GeographyInput {
  geography: DestinationGeography;
  config: Pick<DestinationConfig, "municipalities" | "slope" | "rules">;
}

/**
 * Geografia do destino no banco (ADR-0014): municípios, faixas de inclinação, regiões com contorno,
 * lugares e regras de "mais próximo", a partir do `geografia.yaml`, do `regioes.geojson` e do
 * `destino.yaml` do commit. Depois, põe cada hospedagem na região que contém a coordenada dela.
 *
 * Região que sai do YAML: as hospedagens dela ficam sem região até a próxima atribuição (que vem
 * logo em seguida). Lugar que sai do YAML e ainda tem medição ou serviço: o sync para, com o motivo.
 */
export async function syncGeography(tx: Tx, destinationId: string, input: GeographyInput, now: Date, log: (l: string) => void) {
  const { geography: geo, config } = input;
  const areas = regionAreas(geo);
  const missing = geo.regions.filter((r) => !areas.has(r.slug)).map((r) => r.slug);
  if (missing.length) throw new Error(`${geo.destination}: regioes.geojson sem contorno para ${missing.join(", ")} (rode pnpm qe geo:regions ${geo.destination})`);

  // Faixas de inclinação.
  const d = schema.destination;
  const slope = await tx
    .update(d)
    .set({ slopeFlatMaxPct: config.slope.flatMaxPct, slopeGentleMaxPct: config.slope.gentleMaxPct, updatedAt: now })
    .where(
      and(
        eq(d.id, destinationId),
        sql`(${d.slopeFlatMaxPct}, ${d.slopeGentleMaxPct}) IS DISTINCT FROM (${config.slope.flatMaxPct}, ${config.slope.gentleMaxPct})`,
      ),
    )
    .returning({ id: d.id });
  if (slope.length) log(`~ inclinação: plano até ${config.slope.flatMaxPct}%, leve até ${config.slope.gentleMaxPct}%`);

  // Municípios (filtro do Cadastur).
  const m = schema.destinationMunicipality;
  const curMun = await tx.select().from(m).where(eq(m.destinationId, destinationId));
  const key = (x: { uf: string; name: string }) => `${x.uf}|${x.name}`;
  const wantMun = new Map(config.municipalities.map((x) => [key(x), x]));
  for (const c of curMun)
    if (!wantMun.has(key(c))) {
      await tx.delete(m).where(and(eq(m.destinationId, destinationId), eq(m.uf, c.uf), eq(m.name, c.name)));
      log(`- município ${c.name}/${c.uf}`);
    }
  for (const w of wantMun.values()) {
    const c = curMun.find((x) => key(x) === key(w));
    if (!c) log(`+ município ${w.name}/${w.uf}`);
    if (!c || c.ibge !== (w.ibge ?? null))
      await tx
        .insert(m)
        .values({ destinationId, uf: w.uf, name: w.name, ibge: w.ibge ?? null })
        .onConflictDoUpdate({ target: [m.destinationId, m.uf, m.name], set: { ibge: w.ibge ?? null } });
  }

  // Regiões, com contorno.
  const r = schema.region;
  const curRegions = new Map((await tx.select({ id: r.id, slug: r.slug }).from(r).where(eq(r.destinationId, destinationId))).map((x) => [x.slug, x.id]));
  for (const reg of geo.regions) {
    const area = toMultiPolygonEwkt(areas.get(reg.slug)!);
    const row = { name: reg.name, kind: reg.kind, description: reg.description ?? null, updatedAt: now };
    const id = curRegions.get(reg.slug);
    if (!id) {
      await tx.insert(r).values({ destinationId, slug: reg.slug, ...row, area });
      log(`+ região ${reg.slug}`);
      continue;
    }
    const changed = await tx
      .update(r)
      .set({ ...row, area })
      .where(
        and(
          eq(r.id, id),
          sql`(${r.area} IS NULL OR (${r.name}, ${r.kind}::text, ${r.description}) IS DISTINCT FROM (${row.name}, ${row.kind}::text, ${row.description}) OR NOT ST_Equals(${r.area}::geometry, ${area}::geometry))`,
        ),
      )
      .returning({ id: r.id });
    if (changed.length) log(`~ região ${reg.slug}`);
  }
  const goneRegions = [...curRegions].filter(([slug]) => !geo.regions.some((x) => x.slug === slug));
  if (goneRegions.length) {
    const ids = goneRegions.map(([, id]) => id);
    await tx.update(schema.property).set({ regionId: null, updatedAt: now }).where(inArray(schema.property.regionId, ids));
    await tx.delete(r).where(inArray(r.id, ids));
    for (const [slug] of goneRegions) log(`- região ${slug}`);
  }

  // Lugares.
  const p = schema.place;
  const curPlaces = new Map((await tx.select().from(p).where(eq(p.destinationId, destinationId))).map((x) => [x.slug, x]));
  for (const pl of geo.places) {
    const row = {
      name: pl.name,
      kind: pl.kind,
      location: { lat: pl.lat, lng: pl.lng },
      precision: pl.precision,
      isAnchor: pl.isAnchor,
      osmRef: pl.osmRef ?? null,
      article: pl.article ?? null,
      description: pl.description ?? null,
    };
    const cur = curPlaces.get(pl.slug);
    if (!cur) {
      await tx.insert(p).values({ destinationId, slug: pl.slug, ...row, updatedAt: now });
      log(`+ lugar ${pl.slug}`);
      continue;
    }
    const same =
      cur.name === row.name &&
      cur.kind === row.kind &&
      cur.location.lat === row.location.lat &&
      cur.location.lng === row.location.lng &&
      cur.precision === row.precision &&
      cur.isAnchor === row.isAnchor &&
      cur.osmRef === row.osmRef &&
      cur.article === row.article &&
      cur.description === row.description;
    if (!same) {
      await tx.update(p).set({ ...row, updatedAt: now }).where(eq(p.id, cur.id));
      log(`~ lugar ${pl.slug}`);
    }
  }
  for (const [slug, cur] of curPlaces) {
    if (geo.places.some((x) => x.slug === slug)) continue;
    const [used] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.measurement)
      .where(eq(schema.measurement.targetPlaceId, cur.id));
    const [served] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.serviceOffering)
      .where(eq(schema.serviceOffering.placeId, cur.id));
    if ((used?.n ?? 0) + (served?.n ?? 0) > 0)
      throw new Error(`lugar "${slug}" saiu do geografia.yaml mas ainda tem ${used?.n ?? 0} medição(ões) e ${served?.n ?? 0} serviço(s); mantenha o lugar`);
    await tx.delete(p).where(eq(p.id, cur.id));
    log(`- lugar ${slug}`);
  }

  // Regras de "mais próximo elegível" (§3.9 c).
  const pr = schema.placeRule;
  const curRules = new Map((await tx.select().from(pr).where(eq(pr.destinationId, destinationId))).map((x) => [x.key, x]));
  for (const rule of config.rules) {
    const row = { label: rule.label, placeKind: rule.placeKind, conditions: rule.conditions, mode: rule.mode };
    const cur = curRules.get(rule.key);
    const pick = (x: typeof row) => JSON.stringify([x.label, x.placeKind, x.conditions, x.mode]);
    if (cur && pick(cur) === pick(row)) continue;
    await tx
      .insert(pr)
      .values({ destinationId, key: rule.key, ...row })
      .onConflictDoUpdate({ target: [pr.destinationId, pr.key], set: row });
    log(`${cur ? "~" : "+"} regra ${rule.key}`);
  }
  const ruleKeys = config.rules.map((x) => x.key);
  const goneRules = [...curRules.keys()].filter((k) => !ruleKeys.includes(k));
  if (goneRules.length) {
    await tx.delete(pr).where(and(eq(pr.destinationId, destinationId), ruleKeys.length ? notInArray(pr.key, ruleKeys) : undefined));
    for (const k of goneRules) log(`- regra ${k}`);
  }

  const moved = await assignRegions(tx, destinationId, now);
  if (moved) log(`~ ${moved} hospedagem(ns) com região nova`);
}
