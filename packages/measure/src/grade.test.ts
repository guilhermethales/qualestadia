import { describe, expect, it } from "vitest";
import { maxGradePct } from "./grade";

const M_PER_DEG = (6371000 * Math.PI) / 180;

/** Trajeto para o norte: `[metros desde o início, elevação]` → `[lng, lat, elevação]`. */
const path = (...pts: [number, number][]) => pts.map(([m, ele]) => [-44.17, -21.11 + m / M_PER_DEG, ele]);

describe("maxGradePct", () => {
  it("plano é 0; rampa uniforme dá a própria inclinação", () => {
    expect(maxGradePct(path([0, 900], [100, 900], [200, 900]))).toBe(0);
    expect(maxGradePct(path([0, 900], [100, 910], [200, 920]))).toBe(10);
  });

  it("descida conta igual à subida", () => {
    expect(maxGradePct(path([0, 920], [100, 910], [200, 900]))).toBe(10);
  });

  it("pega o trecho mais íngreme de pelo menos 100 m, sem o ruído de pontos muito próximos", () => {
    // Plano, um trecho de 120 m que sobe 18 m (15%), plano de novo.
    expect(maxGradePct(path([0, 900], [100, 900], [220, 918], [400, 918]))).toBe(15);
    // Um degrau de 2 m em 5 m (40%) dentro de 200 m planos não vira "ladeira de 40%".
    const stepped = maxGradePct(path([0, 900], [100, 900], [105, 902], [200, 902]));
    expect(stepped).toBeLessThan(5);
    // Uma subida de 8 m em 50 m (16%) conta diluída em pelo menos 100 m: não vira "ladeira forte" (> 10%).
    const bump = maxGradePct(path([0, 900], [100, 900], [150, 908], [300, 908]));
    expect(bump).toBeGreaterThan(3);
    expect(bump).toBeLessThanOrEqual(10);
  });

  it("rota mais curta que o trecho usa o desnível total; abaixo de 10 m é plana", () => {
    expect(maxGradePct(path([0, 900], [30, 903]))).toBe(10);
    expect(maxGradePct(path([0, 900], [80, 904]))).toBe(5);
    expect(maxGradePct(path([0, 900], [5, 902]))).toBe(0);
    expect(maxGradePct(path([0, 900]))).toBe(0);
  });

  it("sem elevação em algum ponto não inventa inclinação", () => {
    expect(maxGradePct([[-44.17, -21.11, 900], [-44.17, -21.1]])).toBeUndefined();
    expect(maxGradePct([])).toBeUndefined();
  });
});
