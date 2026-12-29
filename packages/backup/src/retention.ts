/**
 * Nomes das cópias no bucket e prazo de guarda (ADR-0050). Só regra, sem I/O.
 *
 * Cada cópia são dois objetos, criados juntos e protegidos pela trava de retenção do bucket:
 * - `<ambiente>/<AAAAMMDDTHHMMSSZ>.dump`: a saída do `pg_dump`;
 * - `<ambiente>/<AAAAMMDDTHHMMSSZ>.json`: sha256, tamanho e o inventário da origem no mesmo snapshot.
 *
 * A marca `verified/<ambiente>/<AAAAMMDDTHHMMSSZ>.json` só existe depois que a cópia, baixada do
 * bucket, restaurou igual à origem. Fica em outra pasta, fora da trava: uma marca gravada dias depois
 * da cópia (`backup:verify`) ficaria presa além do prazo dela, e a limpeza falharia.
 */

/** Toda cópia fica por este prazo. */
export const DAILY_DAYS = 30;
/** A primeira cópia conferida de cada mês fica por este prazo. */
export const MONTHLY_DAYS = 365;
/** As conferidas mais novas nunca são apagadas, qualquer que seja a idade. */
export const ALWAYS_KEEP = 3;

const DAY_MS = 86_400_000;
const KEY = /^(verified\/)?([a-z]+)\/(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z\.(dump|json)$/;

export interface Copy {
  /** `20261229T183320Z`, o instante do snapshot em UTC. */
  id: string;
  takenAt: Date;
  verified: boolean;
  /** Tamanho do `.dump`; `undefined` se ele não está no bucket. */
  bytes?: number;
  /** Na ordem de apagar: o `.dump` por último, para a próxima rodada ainda achar a cópia se a limpeza parar no meio. */
  keys: string[];
}

export const copyId = (takenAt: Date) => takenAt.toISOString().replace(/[-:]|\.\d+/g, "");

export const copyKeys = (env: string, id: string) => ({
  dump: `${env}/${id}.dump`,
  manifest: `${env}/${id}.json`,
  verified: `verified/${env}/${id}.json`,
});

/** Pastas em que estão as cópias de um ambiente e as marcas delas. */
export const copyPrefixes = (env: string) => [`${env}/`, `verified/${env}/`];

/** Agrupa os objetos do bucket em cópias, da mais nova para a mais antiga. Objeto de outro nome e marca sem cópia são ignorados. */
export function groupCopies(env: string, objects: { key: string; size: number }[]): Copy[] {
  const copies = new Map<string, Copy>();
  const marks = new Map<string, string>();
  for (const { key, size } of objects) {
    const m = KEY.exec(key);
    if (!m || m[2] !== env) continue;
    const id = key.slice(key.lastIndexOf("/") + 1).split(".")[0]!;
    if (m[1]) {
      marks.set(id, key);
      continue;
    }
    const copy = copies.get(id) ?? { id, takenAt: new Date(`${m[3]}-${m[4]}-${m[5]}T${m[6]}:${m[7]}:${m[8]}Z`), verified: false, keys: [] };
    if (m[9] === "dump") {
      copy.bytes = size;
      copy.keys.push(key);
    } else copy.keys.unshift(key);
    copies.set(id, copy);
  }
  for (const copy of copies.values()) {
    const mark = marks.get(copy.id);
    if (!mark) continue;
    copy.verified = true;
    copy.keys.unshift(mark);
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
