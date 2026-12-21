import { customType, timestamp, uuid } from "drizzle-orm/pg-core";

/**
 * Tipos de coluna compartilhados. Coordenadas ficam em `geography` com SRID 4326 (PostGIS):
 * distância em metros sem projeção, `ST_DWithin` e KNN com índice GiST (docs/arquitetura.md §3.9).
 */

export interface LatLng {
  lat: number;
  lng: number;
}

/** Ponto em WGS 84. Escrito como EWKT; o Postgres devolve EWKB em hexadecimal. */
export const geoPoint = customType<{ data: LatLng; driverData: string }>({
  dataType() {
    return "geography(Point,4326)";
  },
  toDriver(value) {
    return toPointEwkt(value);
  },
  fromDriver(value) {
    return parsePointEwkb(value);
  },
});

/** Polígono (área de destino, região, lugar). Lido e escrito como EWKT/EWKB, sem conversão. */
export const geoMultiPolygon = customType<{ data: string; driverData: string }>({
  dataType() {
    return "geography(MultiPolygon,4326)";
  },
});

/** Trajeto (rota turística, geometria da rota medida). */
export const geoLineString = customType<{ data: string; driverData: string }>({
  dataType() {
    return "geography(LineString,4326)";
  },
});

export function toPointEwkt({ lat, lng }: LatLng): string {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180)
    throw new Error(`invalid coordinate: ${lat},${lng}`);
  return `SRID=4326;POINT(${lng} ${lat})`;
}

/** MultiPolygon do GeoJSON (polígonos → anéis → [lng, lat]) em EWKT, para colunas `geoMultiPolygon`. */
export function toMultiPolygonEwkt(polygons: number[][][][]): string {
  if (!polygons.length) throw new Error("empty multipolygon");
  const ring = (r: number[][]) => {
    if (r.length < 4) throw new Error("polygon ring needs at least 4 positions");
    return `(${r
      .map(([x, y]) => {
        if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(y!) > 90 || Math.abs(x!) > 180) throw new Error(`invalid coordinate: ${x},${y}`);
        return `${x} ${y}`;
      })
      .join(",")})`;
  };
  return `SRID=4326;MULTIPOLYGON(${polygons.map((rings) => `(${rings.map(ring).join(",")})`).join(",")})`;
}

/** EWKB de um ponto 2D: ordem dos bytes, tipo (com flag de SRID), SRID opcional, x (lng), y (lat). */
export function parsePointEwkb(hex: string): LatLng {
  const buf = Buffer.from(hex, "hex");
  const le = buf.readUInt8(0) === 1;
  const type = le ? buf.readUInt32LE(1) : buf.readUInt32BE(1);
  if ((type & 0xff) !== 1) throw new Error(`not a point (EWKB type ${type})`);
  const offset = type & 0x20000000 ? 9 : 5;
  const lng = le ? buf.readDoubleLE(offset) : buf.readDoubleBE(offset);
  const lat = le ? buf.readDoubleLE(offset + 8) : buf.readDoubleBE(offset + 8);
  return { lat, lng };
}

/** Chave primária: uuid gerado no banco (ADR-0029: ID interno imutável, o slug é só URL). */
export const id = () => uuid("id").primaryKey().defaultRandom();

export const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
export const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());
