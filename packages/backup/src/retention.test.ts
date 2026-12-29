import { describe, expect, it } from "vitest";
import { copyId, copyKeys, expiredCopies, groupCopies, type Copy } from "./retention";

const DAY = 86_400_000;
const now = new Date("2026-12-29T08:23:00Z");
const daily = (days: number, verified: (age: number) => boolean = () => true): Copy[] =>
  Array.from({ length: days }, (_, age) => {
    const takenAt = new Date(now.getTime() - age * DAY);
    return { id: copyId(takenAt), takenAt, verified: verified(age), bytes: 1, keys: [] };
  });
const kept = (copies: Copy[]) => copies.filter((c) => !expiredCopies(copies, now).includes(c)).map((c) => c.id.slice(0, 8));

describe("nomes", () => {
  it("agrupa os objetos de cada cópia, da mais nova para a mais antiga, e ignora o que não é cópia", () => {
    const old = copyKeys("production", "20261228T082300Z");
    const recent = copyKeys("production", copyId(now));
    const copies = groupCopies("production", [
      { key: old.dump, size: 10 },
      { key: old.manifest, size: 1 },
      { key: recent.dump, size: 20 },
      { key: recent.manifest, size: 1 },
      { key: recent.verified, size: 1 },
      { key: "production/leia-me.txt", size: 1 },
      { key: "staging/20261228T082300Z.dump", size: 1 },
      { key: "verified/staging/20261228T082300Z.json", size: 1 },
      { key: "verified/production/20260101T082300Z.json", size: 1 },
    ]);
    expect(copies).toMatchObject([
      { id: "20261229T082300Z", takenAt: now, verified: true, bytes: 20 },
      { id: "20261228T082300Z", verified: false, bytes: 10 },
    ]);
    // Ordem de apagar: a marca, o manifesto e, por último, o .dump.
    expect(copies[0]!.keys).toEqual([recent.verified, recent.manifest, recent.dump]);
  });
});

describe("prazo de guarda", () => {
  it("guarda 30 dias inteiros e a primeira de cada mês por um ano", () => {
    const ids = kept(daily(500));
    expect(ids.slice(0, 31)).toEqual(daily(31).map((c) => c.id.slice(0, 8)));
    // Novembro já saiu da janela diária no dia 29; os anteriores também. O mais antigo cabe em 365 dias.
    expect(ids.slice(31)).toEqual(["20261101", "20261001", "20260901", "20260801", "20260701", "20260601", "20260501", "20260401", "20260301", "20260201", "20260101"]);
  });

  it("a cópia do mês é a primeira conferida, nunca uma que não restaurou", () => {
    const bad = (age: number) => copyId(new Date(now.getTime() - age * DAY)).startsWith("20261001");
    const ids = kept(daily(120, (age) => !bad(age)));
    expect(ids).not.toContain("20261001");
    expect(ids).toContain("20261002");
  });

  it("rodada parada há meses não faz as últimas cópias boas vencerem", () => {
    const copies = daily(500).filter((c) => now.getTime() - c.takenAt.getTime() > 400 * DAY);
    expect(kept(copies)).toEqual(copies.slice(0, 3).map((c) => c.id.slice(0, 8)));
  });
});
