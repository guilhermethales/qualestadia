export * from "./contract";
export { POLICIES, allowsField, useForField } from "./policies";
export { Meter, FetchError, GoneError, fetchChecked, fetchText, politePause, sleep, USER_AGENT, type FetchOptions, type MeterSummary } from "./http";
export { destinationArea, inArea, type DestinationArea } from "./area";
export { displayEnv } from "./display";
export { buildRegionAreas, osmNeighbourhoods, OVERPASS_ENDPOINTS, type Neighbourhood, type RegionAreasResult, type RegionSpec } from "./regions";
export { canonical, contentHash, htmlToText, isFresh, isoDay, kindFrom, readCache, sha256, tidyName, writeCache } from "./common";
export { kindFromLabel } from "./kind";
export { cadastur, quarterOf } from "./adapters/cadastur";
export { overture } from "./adapters/overture";
export { booking, bookingAmenityGroups, bookingCardPrice, bookingDescription, bookingPhotos, bookingRating, bookingRecord, bookingSlugOf, type HotelDetail } from "./adapters/booking";
export { airbnb, airbnbDescription, airbnbPhotos, airbnbRating, airbnbStayPrice, brlToCents, airbnbRecord, listingHit, parseListingDetail, type ListingDetail, type SearchHit } from "./adapters/airbnb";
export { site, siteRecord, readSite, jsonLdTypes, type SiteInput, type SiteProbe } from "./adapters/site";

import type { AdapterKey, SourceAdapter } from "./contract";
import { airbnb } from "./adapters/airbnb";
import { booking } from "./adapters/booking";
import { cadastur } from "./adapters/cadastur";
import { overture } from "./adapters/overture";

/** Adaptadores que coletam só com o destino (o site oficial precisa da lista de sites). */
export const ADAPTERS: Partial<Record<AdapterKey, SourceAdapter>> = {
  booking_coleta: booking,
  airbnb_coleta: airbnb,
  cadastur,
  overture,
};
