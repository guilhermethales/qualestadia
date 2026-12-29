/**
 * Nomes das cópias no bucket e prazo de guarda (ADR-0050). Só regra, sem I/O.
 *
 * Cada cópia são três objetos com o mesmo começo, `<ambiente>/<AAAAMMDDTHHMMSSZ>`:
 * - `.dump`: a saída do `pg_dump`;
 * - `.json`: sha256, tamanho e o inventário da origem no mesmo snapshot;
 * - `.verified.json`: só existe depois que a cópia, baixada do bucket, restaurou igual à origem.
 */

/** Toda cópia fica por este prazo. */
export const DAILY_DAYS = 30;
/** A primeira cópia conferida de cada mês fica por este prazo. */
export const MONTHLY_DAYS = 365;
/** As conferidas mais novas nunca são apagadas, qualquer que seja a idade. */
export const ALWAYS_KEEP = 3;

const DAY_MS = 86_400_000;
const KEY = /^([a-z]+)\/(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z\.(dump|json|verified\.json)$/;

export interface Copy {
  /** `20261229T183320Z`, o instante do snapshot em UTC. */
  id: string;
  takenAt: Date;
  verified: boolean;
  /** Tamanho do `.dump`; `undefined` se ele não está no bucket. */
  bytes?: number;
  keys: string[];
}

export const copyId = (takenAt: Date) => takenAt.toISOString().replace(/[-:]|\.\d+/g, "");

export const copyKeys = (env: string, id: string) => ({
  dump: `${env}/${id}.dump`,
  manifest: `${env}/${id}.json`,
  verified: `${env}/${id}.verified.json`,
});

/** Agrupa os objetos do bucket em cópias, da mais nova para a mais antiga. Objeto de outro nome é ignorado. */
export function groupCopies(env: string, objects: { key: string; size: number }[]): Copy[] {
  const copies = new Map<string, Copy>();
  for (const { key, size } of objects) {
    const m = KEY.exec(key);
    if (!m || m[1] !== env) continue;
    const id = key.slice(env.length + 1).split(".")[0]!;
    const copy = copies.get(id) ?? { id, takenAt: new Date(`${m[2]}-${m[3]}-${m[4]}T${m[5]}:${m[6]}:${m[7]}Z`), verified: false, keys: [] };
    copy.keys.push(key);
    if (m[8] === "dump") copy.bytes = size;
    if (m[8] === "verified.json") copy.verified = true;
    copies.set(id, copy);
  }
  return [...copies.values()].sort((a, b) => b.takenAt.getTime() - a.takenAt.getTime());
}

/** Cópias fora do prazo. A que não foi conferida nunca vale como a do mês. */
export function expiredCopies(copies: Copy[], now: Date): Copy[] {
  const newestFirst = [...copies].sort((a, b) => b.takenAt.getTime() - a.takenAt.getTime());
  const verified = newestFirst.filter((c) => c.verified && c.bytes !== undefined);
  const keep = new Set(verified.slice(0, ALWAYS_KEEP));
  const monthly = new Map<string, Copy>();
  for (const c of verified) monthly.set(c.id.slice(0, 6), c); // a última gravada é a mais antiga do mês
  const age = (c: Copy) => (now.getTime() - c.takenAt.getTime()) / DAY_MS;
  for (const c of monthly.values()) if (age(c) <= MONTHLY_DAYS) keep.add(c);
  return newestFirst.filter((c) => age(c) > DAILY_DAYS && !keep.has(c));
}
