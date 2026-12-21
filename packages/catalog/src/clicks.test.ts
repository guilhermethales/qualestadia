/** Gravação do clique de saída como `qe_web`: insere sem poder ler a tabela (ADR-0022). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadDemoCatalog } from "@qe/content";
import { publishDemoCatalog } from "@qe/db";
import { createTestDb } from "@qe/db/testing";
import { DbClickRecorder, type OutboundClick } from "./clicks";

let client: Awaited<ReturnType<typeof createTestDb>>["client"];
let recorder: DbClickRecorder;
const demo = loadDemoCatalog("tiradentes");
const property = demo.properties.find((p) => p.status === "published")!;

const click = (over: Partial<OutboundClick> = {}): OutboundClick => ({
  clickId: crypto.randomUUID(),
  destination: "tiradentes",
  propertyId: property.id,
  bookingLinkId: property.links[0]!.id,
  channel: "booking",
  pageType: "property",
  pageSlug: property.slug,
  position: 1,
  distinctId: "visitante-1",
  uaHash: "abc",
  isBot: false,
  isDemo: true,
  ...over,
});

beforeAll(async () => {
  let db;
  ({ db, client } = await createTestDb());
  await publishDemoCatalog(db, demo, "Tiradentes");
  recorder = new DbClickRecorder(db);
}, 60_000);
afterAll(() => client.close());

async function asWeb<T>(fn: () => Promise<T>) {
  await client.exec("SET ROLE qe_web");
  try {
    return await fn();
  } finally {
    await client.exec("RESET ROLE");
  }
}

describe("DbClickRecorder", () => {
  it("grava o clique com o id do destino resolvido pelo slug", async () => {
    const c = click({ pageType: "unknown", position: null, pageSlug: null });
    await asWeb(() => recorder.record(c));
    const { rows } = await client.query<Record<string, unknown>>(
      `SELECT c.page_type, c.position, c.booking_link_id, c.is_demo, d.slug
       FROM outbound_click c JOIN destination d ON d.id = c.destination_id WHERE c.click_id = $1`,
      [c.clickId],
    );
    expect(rows).toEqual([
      { page_type: "unknown", position: null, booking_link_id: c.bookingLinkId, is_demo: true, slug: "tiradentes" },
    ]);
  });

  it("destino inexistente é erro (o /ir/ só registra no log)", async () => {
    await expect(asWeb(() => recorder.record(click({ destination: "nao-existe" })))).rejects.toThrow();
  });

  it("o mesmo click_id não é gravado duas vezes", async () => {
    const c = click();
    await asWeb(() => recorder.record(c));
    await expect(asWeb(() => recorder.record(c))).rejects.toThrow();
  });
});
