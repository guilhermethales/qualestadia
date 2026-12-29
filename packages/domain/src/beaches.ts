/**
 * Praia mais próxima de um ponto (ADR-0047). A linha das praias é uma sequência de pontos na ordem
 * da costa. A praia é a de ponto mais próximo (uma praia pode ter um segundo ponto); a distância é até a linha, em linha reta: serve para
 * dizer "a cerca de 2 km", nunca para minutos nem para "pé na areia".
 */

type Coordinate = { lat: number; lng: number };

/**
 * Praia da linha. O segundo ponto é opcional e serve para mover a divisa com a vizinha: a praia fica
 * também com o que está mais perto dele. Não faz parte da linha, então não muda distância nenhuma.
 */
export type BeachPoint = Coordinate & { secondPoint?: Coordinate };

/** Pontos que contam para a praia mais próxima: a mesma lista em `nearestBeach` e nos contornos gerados. */
export const beachPoints = (b: BeachPoint): Coordinate[] => (b.secondPoint ? [b, b.secondPoint] : [b]);

export interface NearestBeach<T> {
  beach: T;
  /** Metros, em linha reta, até a linha que liga as praias. */
  distanceM: number;
  /** Onde o ponto cai na linha: 0 é a primeira praia, 1 a segunda, 1,5 o meio do caminho até a terceira. */
  position: number;
}

/** Até esta distância da linha das praias, o texto não traz a distância. */
export const BEACH_STRIP_M = 1500;

const M_PER_DEG = 111_195;

/**
 * Projeção plana em metros, a mesma para toda a linha: os contornos gerados (`regioes.geojson`) e
 * `nearestBeach` usam a mesma conta e nunca discordam na divisa.
 */
export function beachProjection(line: readonly Coordinate[]) {
  const lat0 = line.reduce((sum, p) => sum + p.lat, 0) / line.length;
  const kx = M_PER_DEG * Math.cos((lat0 * Math.PI) / 180);
  return {
    project: (p: Coordinate): [number, number] => [p.lng * kx, p.lat * M_PER_DEG],
    unproject: ([x, y]: readonly [number, number]): Coordinate => ({ lat: y / M_PER_DEG, lng: x / kx }),
  };
}

/** Praia mais próxima e distância até a linha. `line` na ordem da costa; vazia devolve `undefined`. */
export function nearestBeach<T extends BeachPoint>(point: Coordinate, line: readonly T[]): NearestBeach<T> | undefined {
  if (!line.length) return undefined;
  const { project } = beachProjection(line);
  const [px, py] = project(point);
  let beach = line[0]!;
  let toBeach = Infinity;
  let toLine = Infinity;
  let position = 0;
  line.forEach((b, i) => {
    const [bx, by] = project(b);
    for (const q of beachPoints(b)) {
      const [qx, qy] = project(q);
      const d = Math.hypot(qx - px, qy - py);
      if (d < toBeach) [toBeach, beach] = [d, b];
    }
    const [ax, ay] = project(line[i - 1] ?? b);
    const [dx, dy] = [bx - ax, by - ay];
    const t = Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
    const d = Math.hypot(ax + t * dx - px, ay + t * dy - py);
    if (d < toLine) [toLine, position] = [d, Math.max(0, i - 1) + t];
  });
  return { beach, distanceM: toLine, position };
}
