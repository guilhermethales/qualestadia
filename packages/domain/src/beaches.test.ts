import { describe, expect, it } from "vitest";
import { nearestBeach } from "./beaches";

// Costa sintética, de norte para sul: 0,01 grau de latitude = 1.112 m.
const line = [
  { slug: "norte", lat: 0, lng: 0 },
  { slug: "meio", lat: -0.02, lng: 0 },
  { slug: "sul", lat: -0.04, lng: 0 },
];
const at = (lat: number, lng: number) => nearestBeach({ lat, lng }, line)!;

describe("nearestBeach", () => {
  it("fica com a praia de ponto mais próximo, dos dois lados da divisa", () => {
    expect(at(-0.0099, 0).beach.slug).toBe("norte");
    expect(at(-0.0101, 0).beach.slug).toBe("meio");
    expect(at(-0.0301, 0.005).beach.slug).toBe("sul");
  });

  it("mede até a linha, não até o ponto da praia", () => {
    expect(at(-0.01, 0).distanceM).toBeCloseTo(0, 6); // entre duas praias, em cima da linha
    expect(at(-0.01, -0.01).distanceM).toBeCloseTo(1112, 0);
    expect(at(-0.01, 0.01).distanceM).toBeCloseTo(1112, 0); // no mar também
  });

  it("além das pontas, mede até a última praia", () => {
    expect(at(0.01, 0)).toMatchObject({ beach: { slug: "norte" } });
    expect(at(0.01, 0).distanceM).toBeCloseTo(1112, 0);
  });

  it("no empate, vale a que vem antes na linha; uma praia só funciona; nenhuma, undefined", () => {
    expect(at(-0.01, 0).beach.slug).toBe("norte");
    expect(nearestBeach({ lat: 0, lng: 0.01 }, [line[0]!])!.distanceM).toBeCloseTo(1112, 0);
    expect(nearestBeach({ lat: 0, lng: 0 }, [])).toBeUndefined();
  });

  it("o segundo ponto move só a divisa: a distância e as outras praias ficam iguais", () => {
    const moved = [line[0]!, { ...line[1]!, secondPoint: { lat: -0.034, lng: 0 } }, line[2]!];
    expect(nearestBeach({ lat: -0.0369, lng: 0.001 }, moved)!.beach.slug).toBe("meio"); // antes, "sul"
    expect(nearestBeach({ lat: -0.0371, lng: 0.001 }, moved)!.beach.slug).toBe("sul");
    for (let lat = 0.01; lat > -0.05; lat -= 0.0013)
      for (const lng of [-0.02, -0.003, 0, 0.004]) {
        const [a, b] = [nearestBeach({ lat, lng }, line)!, nearestBeach({ lat, lng }, moved)!];
        expect(b.distanceM).toBe(a.distanceM);
        if (lat > -0.03) expect(b.beach.slug).toBe(a.beach.slug);
      }
  });

  it("a posição segue a ordem da linha", () => {
    expect(at(-0.01, 0.002).position).toBeCloseTo(0.5, 6);
    expect(at(-0.034, 0).position).toBeCloseTo(1.7, 6);
    expect(at(0.01, 0).position).toBe(0);
    expect(at(-0.06, 0).position).toBe(2);
  });

  it("devolve o próprio objeto recebido, com os campos dele", () => {
    expect(at(-0.02, 0).beach).toBe(line[1]);
  });
});
