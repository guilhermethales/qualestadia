import { and, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { airbnbRoomGroups, matchPair, type MatchRule, type MatchSignals } from "@qe/domain";
import { lockPropertyMedia, resolveProperty, schema, type AnyDatabase } from "@qe/db";

/**
 * Casamento no banco (ADR-0029, §4.5): junção automática com desfazer (`property_merge`) e
 * propostas para a curadoria. As regras são as de `@qe/domain` (`matchPair`, `airbnbRoomGroups`).
 */

type Tx = Parameters<Parameters<AnyDatabase["transaction"]>[0]>[0];

export interface MatchContext {
  tx: Tx;
  destinationId: string;
  now: Date;
  log: (line: string) => void;
  bump: (key: string, n?: number) => void;
}

type Moved = Record<"external_ref" | "claim" | "room_type" | "booking_link" | "media_asset" | "media_hidden" | "service_offering" | "redirect", string[]>;

/**
 * Junta `absorbedId` em `survivorId`: vínculos externos, observações, quartos, links, fotos e
 * serviços passam para a sobrevivente; a absorvida fica `merged` (nunca é apagada). Tudo o que
 * mudou de dono fica em `property_merge.moved`, para desfazer.
 */
export async function mergeProperties(ctx: MatchContext, survivorId: string, absorbedId: string, rule: MatchRule, score: number | null): Promise<string> {
  const { tx, now } = ctx;
  const ids = <T extends { id: string }>(rows: T[]) => rows.map((r) => r.id);
  // Espera a rodada de fotos que estiver gravando numa das duas (mesma trava do media.ingest).
  await lockPropertyMedia(tx, [survivorId, absorbedId]);
  // A mesma foto aprovada nas duas: a da absorvida fica oculta, com hash e origem (a aprovada é
  // única por hospedagem). Desfazer a aprova de novo.
  const twins = await tx
    .update(schema.mediaAsset)
    .set({ status: "hidden", statusReason: "merge_duplicate", updatedAt: now })
    .where(
      and(
        eq(schema.mediaAsset.propertyId, absorbedId),
        eq(schema.mediaAsset.status, "approved"),
        sql`${schema.mediaAsset.contentHash} in (select s.content_hash from ${schema.mediaAsset} s where s.property_id = ${survivorId} and s.status = 'approved')`,
      ),
    )
    .returning({ id: schema.mediaAsset.id });
  // Tudo independente: vai junto numa ida só (consultas concorrentes na mesma conexão).
  const [refs, claims, links, media, services, redirects, taken, absorbedRooms] = await Promise.all([
    tx.update(schema.externalRef).set({ propertyId: survivorId }).where(eq(schema.externalRef.propertyId, absorbedId)).returning({ id: schema.externalRef.id }),
    tx
      .update(schema.claim)
      .set({ subjectId: survivorId })
      .where(and(eq(schema.claim.subjectType, "property"), eq(schema.claim.subjectId, absorbedId)))
      .returning({ id: schema.claim.id }),
    tx.update(schema.bookingLink).set({ propertyId: survivorId, updatedAt: now }).where(eq(schema.bookingLink.propertyId, absorbedId)).returning({ id: schema.bookingLink.id }),
    tx.update(schema.mediaAsset).set({ propertyId: survivorId, updatedAt: now }).where(eq(schema.mediaAsset.propertyId, absorbedId)).returning({ id: schema.mediaAsset.id }),
    tx
      .update(schema.serviceOffering)
      .set({ propertyId: survivorId, updatedAt: now })
      .where(eq(schema.serviceOffering.propertyId, absorbedId))
      .returning({ id: schema.serviceOffering.id }),
    // Absorvidas antes pela que agora é absorvida passam a apontar para a sobrevivente.
    tx.update(schema.property).set({ mergedIntoId: survivorId }).where(eq(schema.property.mergedIntoId, absorbedId)).returning({ id: schema.property.id }),
    tx.select({ slug: schema.roomType.slug }).from(schema.roomType).where(eq(schema.roomType.propertyId, survivorId)),
    tx.select().from(schema.roomType).where(eq(schema.roomType.propertyId, absorbedId)),
    // Valores resolvidos da absorvida saem; a sobrevivente é resolvida de novo com tudo junto.
    tx.delete(schema.attributeValue).where(eq(schema.attributeValue.propertyId, absorbedId)),
    tx.update(schema.property).set({ status: "merged", mergedIntoId: survivorId, updatedAt: now }).where(eq(schema.property.id, absorbedId)),
  ]);
  const moved: Moved = {
    external_ref: ids(refs),
    claim: ids(claims),
    room_type: [],
    booking_link: ids(links),
    media_asset: ids(media),
    media_hidden: ids(twins),
    service_offering: ids(services),
    redirect: ids(redirects),
  };
  // Quartos: slug único por hospedagem; em colisão, o quarto que chega ganha sufixo.
  const slugs = new Set(taken.map((r) => r.slug));
  const roomMoves = absorbedRooms.map((r) => {
    let slug = r.slug;
    for (let i = 2; slugs.has(slug); i++) slug = `${r.slug}-${i}`;
    slugs.add(slug);
    moved.room_type.push(r.id);
    return tx.update(schema.roomType).set({ propertyId: survivorId, slug, updatedAt: now }).where(eq(schema.roomType.id, r.id));
  });
  await Promise.all(roomMoves);
  // Chegaram anúncios: a sobrevivente volta à próxima rodada de fotos, sem esperar os 7 dias.
  if (refs.length) await tx.update(schema.property).set({ mediaCheckedAt: null }).where(eq(schema.property.id, survivorId));
  const [m] = await tx
    .insert(schema.propertyMerge)
    .values({ survivorId, absorbedId, rule, score: score === null ? null : String(score), moved, mergedAt: now })
    .returning({ id: schema.propertyMerge.id });
  ctx.bump("merges");
  return m!.id;
}

export class UndoMergeError extends Error {}

/**
 * Desfaz uma junção (ADR-0029): cada lado volta a ter seus vínculos externos e o que veio com eles,
 * inclusive observações, quartos e links criados depois da junção para esses vínculos. Os cliques
 * continuam válidos (apontam para o id do link). O par não volta a ser juntado automaticamente.
 */
export async function undoMerge(db: AnyDatabase, mergeId: string, opts: { now?: Date } = {}): Promise<{ survivorId: string; absorbedId: string }> {
  const now = opts.now ?? new Date();
  return db.transaction(async (tx) => {
    const [m] = await tx.select().from(schema.propertyMerge).where(eq(schema.propertyMerge.id, mergeId)).for("update");
    if (!m) throw new UndoMergeError(`junção ${mergeId} não existe`);
    if (m.undoneAt) throw new UndoMergeError(`junção ${mergeId} já foi desfeita`);
    const [survivor] = await tx.select().from(schema.property).where(eq(schema.property.id, m.survivorId));
    if (survivor!.status === "merged") {
      const [later] = await tx
        .select({ id: schema.propertyMerge.id })
        .from(schema.propertyMerge)
        .where(and(eq(schema.propertyMerge.absorbedId, m.survivorId), isNull(schema.propertyMerge.undoneAt)));
      throw new UndoMergeError(`a sobrevivente foi juntada depois a outra hospedagem; desfaça antes a junção ${later?.id ?? "?"}`);
    }
    const moved = m.moved as Partial<Moved>;
    const refs = moved.external_ref ?? [];
    // Junção coberta por uma decisão `juntar` da curadoria voltaria na próxima importação.
    const covering = await mergeDecisionBetween(tx, m.survivorId, refs);
    if (covering)
      throw new UndoMergeError(`a curadoria decidiu juntar ${covering} (_juncoes.yaml): troque a decisão para separar ou apague-a antes de desfazer`);
    const back = { propertyId: m.absorbedId };
    if (refs.length) await tx.update(schema.externalRef).set(back).where(and(inArray(schema.externalRef.id, refs), eq(schema.externalRef.propertyId, m.survivorId)));
    // Observações: as movidas e as gravadas depois para os mesmos vínculos.
    const claimWhere = [
      moved.claim?.length ? inArray(schema.claim.id, moved.claim) : undefined,
      refs.length ? inArray(schema.claim.externalRefId, refs) : undefined,
    ].filter(Boolean);
    if (claimWhere.length)
      await tx
        .update(schema.claim)
        .set({ subjectId: m.absorbedId })
        .where(and(eq(schema.claim.subjectType, "property"), eq(schema.claim.subjectId, m.survivorId), or(...claimWhere)));
    const refRooms = refs.length
      ? (await tx.select({ id: schema.externalRef.roomTypeId }).from(schema.externalRef).where(and(inArray(schema.externalRef.id, refs), isNotNull(schema.externalRef.roomTypeId)))).map((r) => r.id!)
      : [];
    const rooms = [...new Set([...(moved.room_type ?? []), ...refRooms])];
    if (rooms.length) await tx.update(schema.roomType).set({ ...back, updatedAt: now }).where(and(inArray(schema.roomType.id, rooms), eq(schema.roomType.propertyId, m.survivorId)));
    const linkWhere = [
      moved.booking_link?.length ? inArray(schema.bookingLink.id, moved.booking_link) : undefined,
      refs.length ? inArray(schema.bookingLink.externalRefId, refs) : undefined,
    ].filter(Boolean);
    if (linkWhere.length)
      await tx.update(schema.bookingLink).set({ ...back, updatedAt: now }).where(and(eq(schema.bookingLink.propertyId, m.survivorId), or(...linkWhere)));
    // Fotos: as movidas e as coletadas depois para os mesmos anúncios.
    await lockPropertyMedia(tx, [m.survivorId, m.absorbedId]);
    const mediaWhere = [
      moved.media_asset?.length ? inArray(schema.mediaAsset.id, moved.media_asset) : undefined,
      refs.length ? inArray(schema.mediaAsset.externalRefId, refs) : undefined,
    ].filter(Boolean);
    if (mediaWhere.length)
      await tx.update(schema.mediaAsset).set({ ...back, updatedAt: now }).where(and(eq(schema.mediaAsset.propertyId, m.survivorId), or(...mediaWhere)));
    // A foto que a junção ocultou por repetida volta a ser aprovada, se a absorvida não tiver outra igual aprovada.
    if (moved.media_hidden?.length)
      await tx
        .update(schema.mediaAsset)
        .set({ status: "approved", statusReason: null, updatedAt: now })
        .where(
          and(
            inArray(schema.mediaAsset.id, moved.media_hidden),
            eq(schema.mediaAsset.propertyId, m.absorbedId),
            eq(schema.mediaAsset.statusReason, "merge_duplicate"),
            sql`not exists (select 1 from ${schema.mediaAsset} o where o.property_id = ${m.absorbedId} and o.status = 'approved' and o.content_hash = ${schema.mediaAsset.contentHash})`,
          ),
        );
    if (moved.service_offering?.length)
      await tx.update(schema.serviceOffering).set({ ...back, updatedAt: now }).where(and(inArray(schema.serviceOffering.id, moved.service_offering), eq(schema.serviceOffering.propertyId, m.survivorId)));
    if (moved.redirect?.length)
      await tx.update(schema.property).set({ mergedIntoId: m.absorbedId }).where(and(inArray(schema.property.id, moved.redirect), eq(schema.property.mergedIntoId, m.survivorId)));
    // Valores resolvidos dos quartos que voltaram são refeitos pelo resolvedor; os da hospedagem também.
    await tx.update(schema.property).set({ status: "draft", mergedIntoId: null, updatedAt: now }).where(eq(schema.property.id, m.absorbedId));
    await tx.update(schema.propertyMerge).set({ undoneAt: now }).where(eq(schema.propertyMerge.id, mergeId));
    await resolveProperty(tx, m.survivorId, { now });
    await resolveProperty(tx, m.absorbedId, { now });
    return { survivorId: m.survivorId, absorbedId: m.absorbedId };
  });
}

/**
 * Decisão `merge` da curadoria com um lado entre os vínculos que a junção trouxe (`movedRefs`) e o
 * outro entre os que a sobrevivente já tinha. Devolve o par (`fonte:id + fonte:id`) ou null.
 */
async function mergeDecisionBetween(tx: Tx, survivorId: string, movedRefs: string[]): Promise<string | null> {
  if (!movedRefs.length) return null;
  const rows = await tx
    .select({ id: schema.externalRef.id, externalId: schema.externalRef.externalId, source: schema.source.key, destinationId: schema.property.destinationId })
    .from(schema.externalRef)
    .innerJoin(schema.source, eq(schema.source.id, schema.externalRef.sourceId))
    .innerJoin(schema.property, eq(schema.property.id, schema.externalRef.propertyId))
    .where(eq(schema.externalRef.propertyId, survivorId));
  if (!rows.length) return null;
  const moved = new Set(movedRefs);
  const came = new Set(rows.filter((r) => moved.has(r.id)).map((r) => `${r.source}:${r.externalId}`));
  const had = new Set(rows.filter((r) => !moved.has(r.id)).map((r) => `${r.source}:${r.externalId}`));
  const d = schema.mergeDecision;
  const decisions = await tx
    .select({ a: sql<string>`${d.sourceA} || ':' || ${d.externalIdA}`, b: sql<string>`${d.sourceB} || ':' || ${d.externalIdB}` })
    .from(d)
    .where(and(eq(d.destinationId, rows[0]!.destinationId), eq(d.decision, "merge")));
  const hit = decisions.find((x) => (came.has(x.a) && had.has(x.b)) || (came.has(x.b) && had.has(x.a)));
  return hit ? `${hit.a} + ${hit.b}` : null;
}

const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/**
 * Casa os vínculos externos de todas as hospedagens ativas do destino. Junção automática entre
 * hospedagens diferentes, salvo:
 * - par já desfeito antes (não volta a juntar sozinho);
 * - as duas com fatos da curadoria (a curadoria decide: vira proposta);
 * - as duas com vínculo da mesma fonte (dois anúncios do Booking são duas hospedagens). Exceção:
 *   quartos do mesmo anfitrião no Airbnb.
 * O resto que parece a mesma hospedagem vira proposta (`proposal`, tipo `merge`).
 *
 * As decisões da curadoria (`merge_decision`, de `_juncoes.yaml`) vêm antes de tudo: `merge` junta
 * com a regra `manual`, mesmo par desfeito, com fatos da curadoria nos dois lados ou da mesma fonte
 * (quem decidiu foi uma pessoa); `separate` impede que as duas hospedagens juntem e que o par vire
 * proposta. A proposta aberta do par decidido fica `accepted` ou `rejected`. Devolve as hospedagens
 * que mudaram.
 */
export async function matchDestination(ctx: MatchContext): Promise<Set<string>> {
  const { tx, destinationId } = ctx;
  const refs = await tx
    .select({
      id: schema.externalRef.id,
      externalId: schema.externalRef.externalId,
      signals: schema.externalRef.signals,
      propertyId: schema.externalRef.propertyId,
      source: schema.source.key,
    })
    .from(schema.externalRef)
    .innerJoin(schema.source, eq(schema.source.id, schema.externalRef.sourceId))
    .innerJoin(schema.property, eq(schema.property.id, schema.externalRef.propertyId))
    .where(and(eq(schema.property.destinationId, destinationId), ne(schema.property.status, "merged")));
  const touched = new Set<string>();
  if (refs.length < 2) return touched;

  const propOf = new Map(refs.map((r) => [r.id, r.propertyId!]));
  const sourcesOf = new Map<string, Set<string>>();
  for (const r of refs) sourcesOf.set(r.propertyId!, (sourcesOf.get(r.propertyId!) ?? new Set()).add(r.source));
  const signals: MatchSignals[] = refs.map((r) => ({ key: r.id, source: r.source, externalId: r.externalId, ...(r.signals ?? {}) }));
  const info = new Map(refs.map((r) => [r.id, r]));

  const curadoria = await tx.select({ id: schema.source.id }).from(schema.source).where(eq(schema.source.key, "curadoria"));
  const curated = new Set(
    curadoria.length
      ? (
          await tx
            .selectDistinct({ id: schema.claim.subjectId })
            .from(schema.claim)
            .where(and(eq(schema.claim.subjectType, "property"), eq(schema.claim.sourceId, curadoria[0]!.id), isNull(schema.claim.validTo)))
        ).map((r) => r.id)
      : [],
  );
  const undone = new Set(
    (
      await tx
        .select({ a: schema.propertyMerge.survivorId, b: schema.propertyMerge.absorbedId })
        .from(schema.propertyMerge)
        .where(isNotNull(schema.propertyMerge.undoneAt))
    ).map((m) => pairKey(m.a, m.b)),
  );
  const created = await tx
    .select({ id: schema.property.id, createdAt: schema.property.createdAt, status: schema.property.status })
    .from(schema.property)
    .where(inArray(schema.property.id, [...new Set(refs.map((r) => r.propertyId!))]));
  const createdAt = new Map(created.map((p) => [p.id, p.createdAt.getTime()]));
  const hidden = new Set(created.filter((p) => p.status === "hidden").map((p) => p.id));

  // Decisões da curadoria: cada lado é a fonte e o id na fonte; só valem com os dois registros aqui.
  const refByKey = new Map(refs.map((r) => [`${r.source}:${r.externalId}`, r.id]));
  const decisions = (await tx.select().from(schema.mergeDecision).where(eq(schema.mergeDecision.destinationId, destinationId)))
    .map((d) => ({ ...d, refA: refByKey.get(`${d.sourceA}:${d.externalIdA}`), refB: refByKey.get(`${d.sourceB}:${d.externalIdB}`) }))
    .filter((d): d is typeof d & { refA: string; refB: string } => !!d.refA && !!d.refB);
  const separated = decisions.filter((d) => d.decision === "separate");
  /** Uma decisão `separate` tem um lado em cada hospedagem: as duas nunca juntam. */
  const isSeparated = (pa: string, pb: string) =>
    separated.some((d) => {
      const x = propOf.get(d.refA);
      const y = propOf.get(d.refB);
      return (x === pa && y === pb) || (x === pb && y === pa);
    });

  /** Junta as duas hospedagens. Sobrevivente: a curada; senão a que não está oculta (a oculta tiraria a outra do ar); senão a que tem anúncio do Booking (pino); senão a mais antiga. */
  const join = async (pa: string, pb: string, rule: MatchRule, score: number | null, a: string, b: string) => {
    const rank = (id: string) => [curated.has(id) ? 0 : 1, hidden.has(id) ? 1 : 0, sourcesOf.get(id)!.has("booking_coleta") ? 0 : 1, createdAt.get(id) ?? 0];
    const [ra, rb] = [rank(pa), rank(pb)];
    const aFirst = ra[0]! - rb[0]! || ra[1]! - rb[1]! || ra[2]! - rb[2]! || ra[3]! - rb[3]! || (pa < pb ? -1 : 1);
    const [survivor, absorbed] = aFirst <= 0 ? [pa, pb] : [pb, pa];
    await mergeProperties(ctx, survivor, absorbed, rule, score);
    const ia = info.get(a)!;
    const ib = info.get(b)!;
    ctx.log(`= junção ${rule}${score === null ? "" : ` (${score})`}: ${ia.source}:${ia.externalId} + ${ib.source}:${ib.externalId}`);
    for (const [ref, prop] of propOf) if (prop === absorbed) propOf.set(ref, survivor);
    for (const s of sourcesOf.get(absorbed)!) sourcesOf.get(survivor)!.add(s);
    sourcesOf.delete(absorbed);
    if (curated.has(absorbed)) curated.add(survivor);
    touched.add(survivor);
    touched.delete(absorbed);
  };

  for (const d of decisions) {
    if (d.decision !== "merge") continue;
    const pa = propOf.get(d.refA)!;
    const pb = propOf.get(d.refB)!;
    if (pa === pb) continue;
    if (isSeparated(pa, pb)) {
      ctx.log(`! junção manual barrada por separar: ${d.sourceA}:${d.externalIdA} + ${d.sourceB}:${d.externalIdB}`);
      ctx.bump("merges_manual_blocked");
      continue;
    }
    await join(pa, pb, "manual", null, d.refA, d.refB);
    ctx.bump("merges_manual");
  }

  type Pair = { a: string; b: string; rule: string; score: number; distanceM?: number; auto: boolean; roomGroup?: boolean };
  const pairs: Pair[] = [];
  const rooms = airbnbRoomGroups(signals.filter((s) => s.source === "airbnb_coleta"));
  for (const e of rooms.merges) pairs.push({ ...e, rule: "airbnb_same_host_rooms+name", auto: true, roomGroup: true });
  for (const e of rooms.proposals) pairs.push({ ...e, rule: "airbnb_same_host_rooms+name:group_over_max", auto: false });
  for (let i = 0; i < signals.length; i++)
    for (let j = i + 1; j < signals.length; j++) {
      if (propOf.get(signals[i]!.key) === propOf.get(signals[j]!.key)) continue;
      const v = matchPair(signals[i]!, signals[j]!);
      if (v) pairs.push({ a: signals[i]!.key, b: signals[j]!.key, rule: v.rule, score: v.score, distanceM: v.distanceM, auto: v.kind === "auto" });
    }
  // Mais forte primeiro: quartos do mesmo anfitrião, depois por score.
  pairs.sort((x, y) => Number(y.auto) - Number(x.auto) || Number(!!y.roomGroup) - Number(!!x.roomGroup) || y.score - x.score);

  const propose: Pair[] = [];
  for (const p of pairs) {
    const pa = propOf.get(p.a)!;
    const pb = propOf.get(p.b)!;
    if (pa === pb) continue;
    if (isSeparated(pa, pb)) {
      ctx.bump("pairs_separated");
      continue;
    }
    if (!p.auto) {
      propose.push(p);
      continue;
    }
    if (undone.has(pairKey(pa, pb))) {
      ctx.bump("merges_blocked_undone");
      continue;
    }
    if (curated.has(pa) && curated.has(pb)) {
      propose.push({ ...p, rule: `${p.rule}:both_curated` });
      continue;
    }
    const sa = sourcesOf.get(pa)!;
    const sb = sourcesOf.get(pb)!;
    const shared = [...sa].filter((s) => sb.has(s) && !(p.roomGroup && s === "airbnb_coleta"));
    if (shared.length) {
      ctx.bump("merges_blocked_same_source");
      continue;
    }
    await join(pa, pb, p.rule as MatchRule, p.score, p.a, p.b);
  }

  // Proposta aberta de par decidido pela curadoria: aceita (juntar) ou recusada (separar).
  for (const [decision, status] of [
    ["merge", "accepted"],
    ["separate", "rejected"],
  ] as const) {
    const keys = decisions.filter((d) => d.decision === decision).map((d) => `merge:${pairKey(d.refA, d.refB)}`);
    if (!keys.length) continue;
    const closed = await tx
      .update(schema.proposal)
      .set({ status, decidedAt: ctx.now })
      .where(
        and(
          eq(schema.proposal.destinationId, destinationId),
          eq(schema.proposal.kind, "merge"),
          eq(schema.proposal.status, "open"),
          inArray(schema.proposal.dedupeKey, keys),
        ),
      )
      .returning({ id: schema.proposal.id });
    if (closed.length) ctx.bump(`proposals_${status}`, closed.length);
  }

  // Propostas: uma por par de vínculos; decidida uma vez (aceita ou recusada), não reabre.
  const decided = new Set(
    (
      await tx
        .select({ key: schema.proposal.dedupeKey })
        .from(schema.proposal)
        .where(and(eq(schema.proposal.destinationId, destinationId), eq(schema.proposal.kind, "merge"), ne(schema.proposal.status, "open")))
    ).map((r) => r.key),
  );
  const openKeys = new Set<string>();
  const inserts: Promise<unknown[]>[] = [];
  for (const p of propose) {
    const pa = propOf.get(p.a)!;
    const pb = propOf.get(p.b)!;
    if (pa === pb || isSeparated(pa, pb)) continue;
    const key = `merge:${pairKey(p.a, p.b)}`;
    if (openKeys.has(key)) continue;
    openKeys.add(key);
    if (decided.has(key)) continue;
    const side = (ref: string) => {
      const r = info.get(ref)!;
      return { externalRefId: ref, source: r.source, externalId: r.externalId, name: r.signals?.name ?? null, propertyId: propOf.get(ref)! };
    };
    inserts.push(
      tx
        .insert(schema.proposal)
        .values({
          destinationId,
          kind: "merge",
          dedupeKey: key,
          propertyId: pa,
          payload: { rule: p.rule, score: p.score, distanceM: p.distanceM ?? null, a: side(p.a), b: side(p.b) },
          createdAt: ctx.now,
        })
        .onConflictDoNothing()
        .returning({ id: schema.proposal.id }),
    );
  }
  const opened = (await Promise.all(inserts)).filter((r) => r.length).length;
  if (opened) ctx.bump("proposals_opened", opened);
  // Proposta aberta cujo par já está na mesma hospedagem (ou deixou de parecer igual) é superada.
  const stale = await tx
    .update(schema.proposal)
    .set({ status: "superseded", decidedAt: ctx.now })
    .where(
      and(
        eq(schema.proposal.destinationId, destinationId),
        eq(schema.proposal.kind, "merge"),
        eq(schema.proposal.status, "open"),
        openKeys.size ? sql`${schema.proposal.dedupeKey} NOT IN (${sql.join([...openKeys].map((k) => sql`${k}`), sql`, `)})` : undefined,
      ),
    )
    .returning({ id: schema.proposal.id });
  if (stale.length) ctx.bump("proposals_superseded", stale.length);
  return touched;
}
