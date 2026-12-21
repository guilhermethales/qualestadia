import { describe, expect, it } from "vitest";
import { inWaves } from "./concurrent";

describe("inWaves", () => {
  it("devolve na ordem dos itens e respeita a largura da onda", async () => {
    let running = 0;
    let peak = 0;
    const out = await inWaves(
      [1, 2, 3, 4, 5, 6, 7],
      async (n) => {
        peak = Math.max(peak, ++running);
        await new Promise((r) => setTimeout(r, 10 - n));
        running--;
        return n * 10;
      },
      3,
    );
    expect(out).toEqual([10, 20, 30, 40, 50, 60, 70]);
    expect(peak).toBe(3);
  });

  it("devolve a causa, não o erro de transação abortada", async () => {
    const aborted = Object.assign(new Error("current transaction is aborted"), { code: "25P02" });
    await expect(
      inWaves([1, 2, 3], async (n) => {
        if (n === 2) throw aborted;
        if (n === 3) throw new Error("causa");
        return n;
      }),
    ).rejects.toThrow("causa");
  });
});
