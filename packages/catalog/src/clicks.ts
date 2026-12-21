import { sql } from "drizzle-orm";
import { schema, type AnyDatabase } from "@qe/db";
import type { BookingChannel, PageType } from "@qe/domain";

/** Clique de saída como o `/ir/` o registra (ADR-0022, §5.5). IDs internos, nunca slugs de hospedagem. */
export interface OutboundClick {
  clickId: string;
  /** Slug do destino; o gravador resolve o id. */
  destination: string;
  propertyId: string;
  bookingLinkId: string;
  channel: BookingChannel;
  pageType: PageType;
  pageSlug: string | null;
  position: number | null;
  distinctId: string | null;
  uaHash: string | null;
  isBot: boolean;
  isDemo: boolean;
}

export interface ClickRecorder {
  record(click: OutboundClick): Promise<void>;
}

/**
 * Grava em `outbound_click` como `qe_web`, que insere mas não lê a tabela: por isso, sem
 * `RETURNING`. O id do destino sai do slug na mesma instrução (`qe_web` lê `destination.id` e
 * `slug`); destino inexistente viola o NOT NULL e vira erro, que o `/ir/` só registra no log.
 */
export class DbClickRecorder implements ClickRecorder {
  constructor(private readonly db: AnyDatabase) {}

  async record(c: OutboundClick): Promise<void> {
    await this.db.insert(schema.outboundClick).values({
      clickId: c.clickId,
      bookingLinkId: c.bookingLinkId,
      propertyId: c.propertyId,
      destinationId: sql`(SELECT id FROM ${schema.destination} WHERE ${schema.destination.slug} = ${c.destination})`,
      channel: c.channel,
      pageType: c.pageType,
      pageSlug: c.pageSlug,
      position: c.position,
      distinctId: c.distinctId,
      uaHash: c.uaHash,
      isBot: c.isBot,
      isDemo: c.isDemo,
    });
  }
}
