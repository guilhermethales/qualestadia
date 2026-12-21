import { distanceM } from "@qe/domain";

/**
 * Trecho mínimo, em metros na horizontal, sobre o qual a inclinação é medida. A elevação do
 * roteador vem de um modelo de terreno com células de dezenas de metros: entre dois pontos muito
 * próximos o desnível é ruído, e a "inclinação máxima" seria o maior erro do modelo. Com 50 m,
 * 58 de 126 hospedagens de Tiradentes saíram "ladeira forte" até o Largo, com valores que se
 * repetiam em muitas rotas; 100 m é mais ou menos o tamanho de uma célula do modelo.
 */
export const GRADE_WINDOW_M = 100;

/** Rota mais curta que isso (hospedagem no próprio ponto) não tem inclinação: conta como plana. */
const MIN_ROUTE_M = 10;

/**
 * Inclinação máxima (%) de uma rota, a partir das coordenadas com elevação (`[lng, lat, elevação]`):
 * o maior |desnível| ÷ distância horizontal entre um ponto da rota e o primeiro ponto a pelo menos
 * `GRADE_WINDOW_M` dele. Subida e descida contam igual (a volta é o mesmo caminho). Rota mais curta
 * que o trecho: desnível total ÷ comprimento. Arredonda para uma casa decimal.
 *
 * Algum ponto sem elevação: `undefined` (a medição fica sem ladeira, nunca "plano").
 */
export function maxGradePct(coordinates: readonly (readonly number[])[], windowM = GRADE_WINDOW_M): number | undefined {
  const pts: { lng: number; lat: number; ele: number }[] = [];
  for (const c of coordinates) {
    const [lng, lat, ele] = c;
    if (lng === undefined || lat === undefined || ele === undefined || !Number.isFinite(ele)) return undefined;
    pts.push({ lng, lat, ele });
  }
  if (pts.length < 2) return pts.length ? 0 : undefined;

  const along = [0];
  for (let i = 1; i < pts.length; i++) along.push(along[i - 1]! + distanceM(pts[i - 1]!, pts[i]!));
  const total = along[along.length - 1]!;

  let max = 0;
  if (total < windowM) {
    if (total >= MIN_ROUTE_M) max = Math.abs(pts[pts.length - 1]!.ele - pts[0]!.ele) / total;
  } else {
    let j = 0;
    for (let i = 0; i < pts.length; i++) {
      while (j < pts.length && along[j]! - along[i]! < windowM) j++;
      if (j >= pts.length) break;
      max = Math.max(max, Math.abs(pts[j]!.ele - pts[i]!.ele) / (along[j]! - along[i]!));
    }
  }
  return Math.min(100, Math.round(max * 1000) / 10);
}
