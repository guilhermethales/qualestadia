import { describe, expect, it } from "vitest";
import { listCopies, markVerified, removeExpired } from "./backup";
import { DAILY_DAYS, copyId, copyKeys } from "./retention";
import type { BackupStore } from "./store";

const DAY = 86_400_000;
const LOCK_DAYS = 28;
const env = "production";
const start = new Date("2026-01-01T15:00:00Z").getTime();

/** Bucket com a trava do runbook: `production/` não pode ser apagado nem sobrescrito por 28 dias. */
function lockedStore(clock: () => number) {
  const objects = new Map<string, { body: string; at: number }>();
  const locked = (key: string) => key.startsWith(`${env}/`) && objects.has(key) && clock() - objects.get(key)!.at < LOCK_DAYS * DAY;
  const denied = () => Object.assign(new Error("locked"), { name: "AccessDenied", $metadata: { httpStatusCode: 403 } });
  const store: BackupStore = {
    async put(key, body) {
      if (locked(key)) throw denied();
      objects.set(key, { body: String(body), at: clock() });
    },
    async get(key) {
      return Buffer.from(objects.get(key)!.body);
    },
    async list(prefix) {
      return [...objects].filter(([key]) => key.startsWith(prefix)).map(([key, o]) => ({ key, size: o.body.length }));
    },
    async delete(key) {
      if (locked(key)) throw denied();
      objects.delete(key);
    },
  };
  return { store, objects };
}

describe("limpeza com a trava do bucket", () => {
  it("marca gravada dias depois da cópia não fica presa nem impede a limpeza", async () => {
    let day = 0;
    const clock = () => start + day * DAY;
    const { store, objects } = lockedStore(clock);
    const add = async () => {
      const id = copyId(new Date(clock()));
      await store.put(copyKeys(env, id).dump, "x");
      await store.put(copyKeys(env, id).manifest, "{}");
      return id;
    };
    const ids: string[] = [];
    for (day = 0; day <= DAILY_DAYS + 5; day++) {
      ids.push(await add());
      // A do dia 5 falhou na conferência e só foi conferida à mão no dia 29; as outras, na hora.
      if (day !== 5) await markVerified(store, env, ids[day]!, new Date(clock()));
      if (day === 29) await markVerified(store, env, ids[5]!, new Date(clock()));
      expect(await removeExpired(store, env, new Date(clock()))).toMatchObject({ failed: [] });
    }
    const left = (await listCopies(store, env)).map((c) => c.id);
    // Sobram a primeira do mês e as dos últimos 30 dias; a do dia 5 venceu no fim do prazo dela.
    expect(left).toEqual([...ids.slice(5).reverse(), ids[0]]);
    expect((await removeExpired(store, env, new Date(clock()))).removed).toEqual([ids[5]]);
    expect([...objects.keys()].filter((k) => k.includes(ids[5]!))).toEqual([]);
  });

  it("conferir de novo mantém a data da primeira conferência", async () => {
    const { store, objects } = lockedStore(() => start);
    await markVerified(store, env, "20260101T150000Z", new Date(start));
    await markVerified(store, env, "20260101T150000Z", new Date(start + DAY));
    expect(objects.get("verified/production/20260101T150000Z.json")!.body).toContain("2026-01-01T15:00:00.000Z");
  });

  it("cópia que não sai não impede as outras, e o erro diz só o código", async () => {
    const { store } = lockedStore(() => start);
    const ids = [60, 50, 40].map((age) => copyId(new Date(start - age * DAY)));
    for (const id of ids) await store.put(copyKeys(env, id).dump, "x");
    const original = store.delete;
    store.delete = async (key) => {
      if (key.includes(ids[1]!)) throw Object.assign(new Error("hospede.ficticio@example.com"), { name: "AccessDenied", $metadata: { httpStatusCode: 403 } });
      return original(key).catch(() => {});
    };
    const report = await removeExpired(store, env, new Date(start));
    expect(report).toMatchObject({ failed: [ids[1]] });
    expect(report.removed.sort()).toEqual([ids[0], ids[2]].sort());
    expect(report.error!.message).toBe("clean up: AccessDenied, HTTP 403");
  });
});
