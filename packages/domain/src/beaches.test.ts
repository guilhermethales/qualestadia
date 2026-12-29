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

  it("devolve o próprio objeto recebido, com os campos dele", () => {
    expect(at(-0.02, 0).beach).toBe(line[1]);
  });
});
