import { and, desc, eq, inArray, ne, or, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  checkPublication,
  lockDestination,
  PublicationError,
  schema,
  writePublication,
  type AnyDatabase,
  type ClosedPropertyEntry,
  type PublicationInput,
} from "@qe/db";
import type { PublicationReason } from "@qe/db/schema";
import {
  applyCriteria,
  cityStays,
  DEFAULT_MIN_RESULTS,
  effectiveMeasurement,
  isBookable,
  slugify,
  slugMatchesName,
  tokenToCriterion,
  uniqueSlug,
  withCurrentListingData,
  type DestinationConfig,
  type Property,
} from "@qe/domain";
import { applyGuideScores, assembleDestination, curatedProperties, pendingMerges } from "./assemble";
import { documentProblems, propertyGate, type DraftReason } from "./gates";
import { canonical, sha256 } from "./hash";
import { computeRedirects } from "./redirects";

type Tx = Parameters<Parameters<AnyDatabase["transaction"]>[0]>[0];

const pubDestination = alias(schema.pubDestination, "pub_destination");

/**
 * `publish.destination` (ADR-0005, ADR-0021, docs/arquitetura.md §5.4): monta a versão publicada
 * de um destino a partir das tabelas internas e a põe no ar, numa transação com o destino bloqueado
 * (a mesma trava do importador e do `curation.sync`):
 *
 * 0. Destino sem versão no ar (nunca publicado ou retirado com `publish:withdraw`) só publica com
 *    `reason: "manual"`, nem com `force` (ADR-0046): a primeira publicação de uma cidade é decisão de
 *    uma pessoa. O pedido automático conta como atendido, para o sweeper não o repetir.
 * 1. Versão desfeita no ar (`publish:undo`) segura a publicação automática: só com `force`, depois
 *    de corrigir os dados. Sem isso, a próxima rodada publicaria de novo o que foi desfeito.
 * 2. Slug segue o nome (ADR-0029): hospedagem sem curadoria cujo nome mudou ganha o slug do nome
 *    novo; o antigo, se já esteve no ar, vira 301. Com curadoria, o slug é o nome do arquivo.
 * 3. Montagem (`assembleDestination`) e portão por hospedagem (`propertyGate`); o resultado volta
 *    para `property.status` (`published` ou `draft`).
 * 4. `updatedAt` de cada ficha = data da última mudança visível: igual à versão no ar, mantém a data.
 * 5. Histórico de slugs públicos, encerradas (410) e redirects (301) da versão.
 * 6. Portão por lista: seleções, facetas, pontos-âncora e regiões abaixo do mínimo vão para as
 *    contagens (o site os põe em `noindex` e fora do sitemap).
 * 7. Conteúdo igual ao da versão no ar não cria versão nova. Nenhuma hospedagem aprovada também não
 *    (um guia vazio nunca vai ao ar). Senão, grava `pub.*`, troca o ponteiro e registra a
 *    revalidação pendente (`writePublication`).
 *
 * Fora a prévia e a publicação recente demais (que volta para a fila), toda execução grava
 * `destination.publish_checked_at = now`: os pedidos de publicação anteriores estão atendidos.
 *
 * Qualquer erro desfaz tudo e a versão anterior continua no ar.
 */
export interface PublishDestinationInput {
  destination: string;
  config: DestinationConfig;
  /**
   * Obrigatório, sem padrão: só `manual` (uma pessoa, na CLI) faz a primeira publicação (ADR-0046).
   * Qualquer outro motivo é publicação automática.
   */
  reason: PublicationReason;
  now?: Date;
  /** `R2_MEDIA_PUBLIC_URL`: obrigatório quando há fotos aprovadas. */
  mediaBaseUrl?: string;
  /** Faz tudo e desfaz no fim: prévia do que mudaria. */
  dryRun?: boolean;
  /** Publica mesmo com versão desfeita no ar, conteúdo igual ou dentro do intervalo mínimo. */
  force?: boolean;
  /** Intervalo mínimo entre publicações do destino (o worker usa 15 min). */
  minIntervalMs?: number;
}

export type PublishStatus = "published" | "unchanged" | "empty" | "held_after_undo" | "awaiting_first" | "too_soon";

export interface ListBelowMinimum {
  /** `selecao:<slug>`, `faceta:<slug>`, `ancora:<slug>` ou `regiao:<slug>`. */
  list: string;
  count: number;
  min: number;
}

export interface PublicationCounts {
  published: number;
  /** Rascunhos por motivo (uma hospedagem pode ter mais de um). */
  drafts: Partial<Record<DraftReason, number>>;
  draftTotal: number;
  closed: number;
  redirects: number;
  /** `added` e `removed` trazem até 50 slugs; os totais ficam em `addedTotal` e `removedTotal`. */
  diff: { added: string[]; removed: string[]; addedTotal: number; removedTotal: number; changed: number; unchanged: number };
  /** `public`: o slug antigo já esteve no ar, então vira 301. */
  renamed: { from: string; to: string; public: boolean }[];
  belowMinimum: ListBelowMinimum[];
}

export interface PublishReport {
  status: PublishStatus;
  dryRun: boolean;
  /** Versão criada (null quando nada foi gravado ou na prévia). */
  publicationId: number | null;
  /** Versão no ar antes desta execução. */
  previousPublicationId: number | null;
  counts: PublicationCounts;
  drafts: { slug: string; reasons: DraftReason[] }[];
  invalid: { slug: string; problems: string[] }[];
  /**
   * Já estiveram no ar e ficaram em rascunho só por falta de link válido, sem versão no ar que as
   * segure (ADR-0020): o efeito de retirar a cidade e publicar de novo (ADR-0046).
   */
  lostWithoutLink: string[];
}

class DryRun extends Error {
  constructor(readonly report: PublishReport) {
    super("dry run");
  }
}

/** Lista curta no relatório e em `publication.counts`. */
const cap = <T>(xs: T[], n = 50) => xs.slice(0, n);

/**
 * Conteúdo visível de uma ficha, para decidir se ela mudou: a data de verificação do link e as datas
 * de leitura das notas (com a do Google), da lista de comodidades e das regras da casa não contam (mudam a cada releitura), nem a nota do guia,
 * que muda quando as outras hospedagens da cidade mudam; a hora da
 * coleta de uma cotação conta, porque a ficha a exibe.
 */
const visible = (p: Property) =>
  canonical({
    ...p,
    updatedAt: undefined,
    links: p.links.map((l) => ({ ...l, verifiedAt: undefined })),
    ratings: p.ratings?.map((r) => ({ ...r, observedAt: undefined })),
    listingAmenities: p.listingAmenities?.map((a) => ({ ...a, observedAt: undefined })),
    listingRules: p.listingRules?.map((r) => ({ ...r, observedAt: undefined })),
    google: p.google && { ...p.google, observedAt: undefined },
    guideScore: undefined,
  });

export async function publishDestination(db: AnyDatabase, input: PublishDestinationInput): Promise<PublishReport> {
  const now = input.now ?? new Date();
  const { reason } = input;
  if (!reason) throw new PublicationError(`${input.destination}: publicação sem motivo`);
  try {
    return await db.transaction(async (tx) => {
      const dest = await lockDestination(tx, input.destination);
      // `generated_at` é o relógio de quem publicou (o mesmo `now` daqui); `created_at` é o do banco.
      const [latest] = await tx
        .select({ id: schema.publication.id, generatedAt: pubDestination.generatedAt })
        .from(schema.publication)
        .innerJoin(pubDestination, eq(pubDestination.publicationId, schema.publication.id))
        .where(eq(schema.publication.destinationId, dest.id))
        .orderBy(desc(schema.publication.id))
        .limit(1);
      const empty = (status: PublishStatus): PublishReport => ({
        status,
        dryRun: !!input.dryRun,
        publicationId: null,
        previousPublicationId: dest.currentPublicationId,
        counts: emptyCounts(),
        drafts: [],
        invalid: [],
        lostWithoutLink: [],
      });
      if (!input.force && input.minIntervalMs && latest && dest.currentPublicationId === latest.id && now.getTime() - latest.generatedAt.getTime() < input.minIntervalMs)
        return empty("too_soon");
      // Daqui em diante, o pedido de publicação feito antes de `now` está atendido (ver `requestPublication`).
      if (!input.dryRun) await tx.update(schema.destination).set({ publishCheckedAt: now }).where(eq(schema.destination.id, dest.id));
      if (dest.currentPublicationId === null && reason !== "manual") return empty("awaiting_first");
      // Sem versão no ar (retirada), a publicação manual já é a decisão: não precisa de `force`.
      if (!input.force && latest && dest.currentPublicationId !== null && dest.currentPublicationId !== latest.id) return empty("held_after_undo");

      const live = dest.currentPublicationId ? await liveVersion(tx, dest.currentPublicationId) : null;
      const liveDocs = live && !live.isDemo ? live.docs : new Map<string, Property>();

      // 2. Slug segue o nome.
      const curated = await curatedProperties(tx, dest.id);
      const renamed = await renameSlugs(tx, dest.id, curated);

      // 3. Montagem e portão por hospedagem.
      const asm = await assembleDestination(tx, { destinationId: dest.id, config: input.config, now, mediaBaseUrl: input.mediaBaseUrl });
      const pending = await pendingMerges(tx, dest.id);
      const published: Property[] = [];
      const drafts: PublishReport["drafts"] = [];
      const invalid: PublishReport["invalid"] = [];
      const draftCounts: Partial<Record<DraftReason, number>> = {};
      for (const prop of asm.properties) {
        if ((prop.status !== "draft" && prop.status !== "published") || prop.isDemo) continue;
        const doc = asm.docs.get(prop.id);
        let reasons: DraftReason[];
        if (!doc) reasons = ["location_unknown"];
        else {
          const gateDoc = prop.regionSlug ? doc : { ...doc, region: "sem-regiao" };
          reasons = propertyGate(gateDoc, {
            config: input.config,
            wasPublished: liveDocs.has(prop.id),
            pendingMerge: pending.has(prop.id),
          });
          if (!prop.regionSlug) reasons.unshift("region_unknown");
          if (reasons.includes("invalid_document")) invalid.push({ slug: prop.slug, problems: documentProblems(gateDoc) });
        }
        if (reasons.length) {
          drafts.push({ slug: prop.slug, reasons });
          for (const r of reasons) draftCounts[r] = (draftCounts[r] ?? 0) + 1;
          continue;
        }
        published.push(doc!);
      }
      applyGuideScores(published, input.config, asm.reviews);
      // 4. Data da última mudança visível.
      for (const doc of published) {
        const prev = liveDocs.get(doc.id);
        if (prev && visible(prev) === visible(doc)) doc.updatedAt = prev.updatedAt;
      }
      published.sort((a, b) => a.id.localeCompare(b.id));

      const publishedIds = published.map((p) => p.id);
      const draftIds = asm.properties.filter((p) => drafts.some((d) => d.slug === p.slug)).map((p) => p.id);
      if (publishedIds.length)
        await tx
          .update(schema.property)
          .set({ status: "published", publishedAt: sql`coalesce(${schema.property.publishedAt}, ${now.toISOString()}::timestamptz)` })
          .where(and(inArray(schema.property.id, publishedIds), or(ne(schema.property.status, "published"), isNull(schema.property.publishedAt))));
      if (draftIds.length)
        await tx
          .update(schema.property)
          .set({ status: "draft" })
          .where(and(inArray(schema.property.id, draftIds), eq(schema.property.status, "published")));

      // 5. Histórico de slugs públicos, encerradas e redirects.
      const ps = schema.propertyPublicSlug;
      for (let i = 0; i < published.length; i += 500)
        await tx
          .insert(ps)
          .values(published.slice(i, i + 500).map((p) => ({ destinationId: dest.id, slug: p.slug, propertyId: p.id, firstPublishedAt: now, lastPublishedAt: now })))
          .onConflictDoUpdate({ target: [ps.destinationId, ps.slug], set: { propertyId: sql`excluded.property_id`, lastPublishedAt: now } });
      const history = await tx.select({ slug: ps.slug, propertyId: ps.propertyId }).from(ps).where(eq(ps.destinationId, dest.id));
      const everPublic = new Set(history.map((h) => h.propertyId));
      const idBySlug = new Map(asm.properties.map((p) => [p.slug, p.id]));
      const lostWithoutLink = live ? [] : drafts.filter((d) => d.reasons.every((r) => r === "few_channels") && everPublic.has(idBySlug.get(d.slug)!)).map((d) => d.slug).sort();
      const closed: ClosedPropertyEntry[] = asm.properties
        .filter((p) => p.status === "closed" && everPublic.has(p.id))
        .map((p) => ({
          id: p.id,
          slug: p.slug,
          name: p.name,
          closedAt: p.closedAt!,
          ...(p.location ? { location: p.location } : {}),
          ...(p.regionSlug ? { regionSlug: p.regionSlug } : {}),
        }))
        .sort((a, b) => a.id.localeCompare(b.id));
      const redirects = computeRedirects({
        history,
        live: new Map(published.map((p) => [p.id, p.slug])),
        closed: new Map(closed.map((c) => [c.id, c.slug])),
        mergedInto: new Map(asm.properties.filter((p) => p.mergedIntoId).map((p) => [p.id, p.mergedIntoId!])),
      });

      // 6. Portão por lista.
      const belowMinimum = await listGate(tx, dest.id, input.config, published, asm.regions.map((r) => r.slug), now);

      const liveSlugs = new Map([...liveDocs.values()].map((p) => [p.id, p.slug]));
      const added = published.filter((p) => !liveSlugs.has(p.id)).map((p) => p.slug);
      const removedIds = [...liveSlugs.keys()].filter((id) => !publishedIds.includes(id));
      const changed = published.filter((p) => liveDocs.has(p.id) && visible(liveDocs.get(p.id)!) !== visible(p)).length;
      const counts: PublicationCounts = {
        published: published.length,
        drafts: draftCounts,
        draftTotal: drafts.length,
        closed: closed.length,
        redirects: redirects.length,
        diff: {
          added: cap(added),
          removed: cap(removedIds.map((id) => liveSlugs.get(id)!)),
          addedTotal: added.length,
          removedTotal: removedIds.length,
          changed,
          unchanged: published.length - added.length - changed,
        },
        renamed: cap(renamed),
        belowMinimum,
      };

      const pubInput: PublicationInput = {
        destination: input.destination,
        isDemo: false,
        generatedAt: now,
        regions: asm.regions,
        places: asm.places,
        properties: published,
        closed,
        redirects,
        reason,
        counts: counts as unknown as Record<string, unknown>,
      };
      pubInput.contentHash = sha256({
        regions: pubInput.regions,
        places: pubInput.places,
        properties: pubInput.properties,
        closed: closed.map((c) => ({ ...c, closedAt: c.closedAt.toISOString() })),
        redirects,
      });

      let status: PublishStatus = "published";
      if (!published.length) status = "empty";
      else if (!input.force && live && !live.isDemo && live.contentHash === pubInput.contentHash) status = "unchanged";
      const report: PublishReport = {
        status,
        dryRun: !!input.dryRun,
        publicationId: null,
        previousPublicationId: dest.currentPublicationId,
        counts,
        drafts: drafts.sort((a, b) => a.slug.localeCompare(b.slug)),
        invalid,
        lostWithoutLink,
      };
      if (status === "published") checkPublication(pubInput);
      if (input.dryRun) throw new DryRun(report);
      if (status !== "published") return report;
      const { publicationId } = await writePublication(tx, dest.id, pubInput);
      return { ...report, publicationId };
    });
  } catch (e) {
    if (e instanceof DryRun) return e.report;
    throw e;
  }
}

function emptyCounts(): PublicationCounts {
  return {
    published: 0,
    drafts: {},
    draftTotal: 0,
    closed: 0,
    redirects: 0,
    diff: { added: [], removed: [], addedTotal: 0, removedTotal: 0, changed: 0, unchanged: 0 },
    renamed: [],
    belowMinimum: [],
  };
}

/** Versão no ar: documentos por id (para a data de mudança e as diferenças) e o hash do conteúdo. */
async function liveVersion(tx: Tx, publicationId: number) {
  const [[meta], rows] = await Promise.all([
    tx
      .select({ isDemo: pubDestination.isDemo, contentHash: schema.publication.contentHash })
      .from(schema.publication)
      .innerJoin(pubDestination, eq(pubDestination.publicationId, schema.publication.id))
      .where(eq(schema.publication.id, publicationId)),
    tx.select({ id: schema.pubProperty.id, data: schema.pubProperty.data }).from(schema.pubProperty).where(eq(schema.pubProperty.publicationId, publicationId)),
  ]);
  return { isDemo: meta?.isDemo ?? false, contentHash: meta?.contentHash ?? null, docs: new Map(rows.map((r) => [r.id, r.data])) };
}

/**
 * Slug segue o nome (ADR-0029). Só hospedagens em rascunho ou publicadas e sem curadoria. O slug
 * novo não repete o de outra hospedagem do destino nem um slug que outra já usou no ar; um slug que
 * esta mesma já usou pode voltar (o nome voltou ao anterior).
 *
 * O sufixo de colisão (`pousada-do-beco-2`) dura só enquanto há colisão: quando o slug sem número
 * fica livre, a hospedagem volta para ele, e o antigo vira 301. O caso comum é a junção: a mesma
 * pousada entrou por duas fontes, a segunda ganhou `-2` e foi ela que sobreviveu. A absorvida não é
 * página e libera o slug (fica com `merged-<id>`); o histórico público dela continua levando à
 * sobrevivente. Absorvida com curadoria mantém o slug, que é o nome do arquivo.
 */
async function renameSlugs(tx: Tx, destinationId: string, curated: Set<string>): Promise<PublicationCounts["renamed"]> {
  const p = schema.property;
  const [all, history] = await Promise.all([
    tx
      .select({ id: p.id, slug: p.slug, name: p.name, status: p.status, isDemo: p.isDemo, mergedIntoId: p.mergedIntoId })
      .from(p)
      .where(eq(p.destinationId, destinationId))
      .orderBy(p.id),
    tx
      .select({ slug: schema.propertyPublicSlug.slug, propertyId: schema.propertyPublicSlug.propertyId })
      .from(schema.propertyPublicSlug)
      .where(eq(schema.propertyPublicSlug.destinationId, destinationId)),
  ]);
  const holder = new Map(all.map((x) => [x.slug, x]));
  const publicOwner = new Map(history.map((h) => [h.slug, h.propertyId]));
  const mergedInto = new Map(all.flatMap((x) => (x.mergedIntoId ? [[x.id, x.mergedIntoId] as const] : [])));
  const survivorOf = (id: string) => {
    const seen = new Set<string>();
    let cur = id;
    while (mergedInto.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      cur = mergedInto.get(cur)!;
    }
    return cur;
  };
  const releasable = (h: (typeof all)[number]) => h.status === "merged" && !curated.has(h.id);
  /** O slug está livre para `id`: nenhuma outra o usa (absorvida sem curadoria não conta) e, se já foi público, foi desta ou de uma absorvida por ela. */
  const freeFor = (s: string, id: string) => {
    const h = holder.get(s);
    if (h && h.id !== id && !releasable(h)) return false;
    const owner = publicOwner.get(s);
    return !owner || survivorOf(owner) === id;
  };
  const renamed: PublicationCounts["renamed"] = [];
  for (const x of all) {
    if ((x.status !== "draft" && x.status !== "published") || x.isDemo || curated.has(x.id)) continue;
    const base = slugify(x.name);
    let next: string;
    if (slugMatchesName(x.slug, x.name)) {
      // Sem sufixo, ou com sufixo e o slug sem número ainda ocupado: fica como está.
      if (x.slug === base || !freeFor(base, x.id)) continue;
      next = base;
    } else {
      next = uniqueSlug(x.name, { has: (s: string) => !freeFor(s, x.id) } as ReadonlySet<string>);
      if (next === x.slug) continue;
    }
    const absorbed = holder.get(next);
    if (absorbed && absorbed.id !== x.id) {
      const released = `merged-${absorbed.id}`;
      await tx.update(p).set({ slug: released }).where(eq(p.id, absorbed.id));
      holder.set(released, { ...absorbed, slug: released });
    }
    await tx.update(p).set({ slug: next }).where(eq(p.id, x.id));
    holder.delete(x.slug);
    holder.set(next, { ...x, slug: next });
    renamed.push({ from: x.slug, to: next, public: publicOwner.get(x.slug) === x.id });
  }
  return renamed;
}

/**
 * Portão por lista (§4.7) sobre as reserváveis agora: seleções (`collection_def`), facetas do
 * destino, pontos-âncora (com tempo a pé medido) e regiões abaixo do mínimo.
 */
async function listGate(tx: Tx, destinationId: string, config: DestinationConfig, published: Property[], regions: string[], now: Date): Promise<ListBelowMinimum[]> {
  const bookable = published.map((p) => withCurrentListingData(p, now)).filter(isBookable);
  const out: ListBelowMinimum[] = [];
  const collections = await tx.select().from(schema.collectionDef).where(eq(schema.collectionDef.destinationId, destinationId));
  for (const c of collections.sort((a, b) => a.slug.localeCompare(b.slug))) {
    if (!c.criteria) continue;
    const n = applyCriteria(cityStays(bookable, config, c.criteria), c.criteria, c.sort ?? undefined).length;
    if (n < c.minResults) out.push({ list: `selecao:${c.slug}`, count: n, min: c.minResults });
  }
  for (const l of config.landings) {
    const criterion = tokenToCriterion(config, l.filter);
    const n = criterion ? applyCriteria(cityStays(bookable, config, criterion), criterion).length : 0;
    if (n < l.minResults) out.push({ list: `faceta:${l.slug}`, count: n, min: l.minResults });
  }
  for (const a of config.anchors) {
    const n = bookable.filter((p) => effectiveMeasurement(p, { place: a }, "walk")).length;
    if (n < DEFAULT_MIN_RESULTS) out.push({ list: `ancora:${a}`, count: n, min: DEFAULT_MIN_RESULTS });
  }
  for (const r of regions) {
    const n = bookable.filter((p) => p.region === r).length;
    if (n < DEFAULT_MIN_RESULTS) out.push({ list: `regiao:${r}`, count: n, min: DEFAULT_MIN_RESULTS });
  }
  return out;
}
