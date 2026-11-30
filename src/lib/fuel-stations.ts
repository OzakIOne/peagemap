import { z } from "zod";
import type { FuelKind, FuelStation } from "~/domain/fuel";
import { buildCumulativeDistancesKm, samplePointsAlongPolyline } from "~/domain/geo";
import { BoundedTtlCache } from "~/lib/ttl-cache";

const RECORDS_URL =
  "https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/prix-des-carburants-en-france-flux-instantane-v2/records";

const REQUEST_TIMEOUT_MS = 9_000;
const CORRIDOR_RADIUS_KM = 12;
const SAMPLE_SPACING_KM = 20;
const MAX_SAMPLE_POINTS = 24;
const MAX_STATIONS_PER_QUERY = 100;
const CACHE_TTL_MS = 30 * 60 * 1000;
const CACHE_MAX_ENTRIES = 24;

const SELECTED_FIELDS = [
  "id",
  "ville",
  "cp",
  "adresse",
  "geom",
  "gazole_prix",
  "gazole_maj",
  "sp95_prix",
  "sp95_maj",
  "e10_prix",
  "e10_maj",
  "sp98_prix",
  "sp98_maj",
  "e85_prix",
  "e85_maj",
  "gplc_prix",
  "gplc_maj",
].join(",");

const PriceValueSchema = z.union([z.number(), z.string()]).nullish();
const UpdateValueSchema = z.string().nullish();

const FuelRecordSchema = z.object({
  id: z.number(),
  ville: z.string().nullish(),
  cp: z.string().nullish(),
  adresse: z.string().nullish(),
  geom: z.object({ lon: z.number(), lat: z.number() }),
  gazole_prix: PriceValueSchema,
  gazole_maj: UpdateValueSchema,
  sp95_prix: PriceValueSchema,
  sp95_maj: UpdateValueSchema,
  e10_prix: PriceValueSchema,
  e10_maj: UpdateValueSchema,
  sp98_prix: PriceValueSchema,
  sp98_maj: UpdateValueSchema,
  e85_prix: PriceValueSchema,
  e85_maj: UpdateValueSchema,
  gplc_prix: PriceValueSchema,
  gplc_maj: UpdateValueSchema,
});

export const FuelRecordsPayloadSchema = z.object({
  results: z.array(FuelRecordSchema),
});

export type FuelRecordsPayload = z.infer<typeof FuelRecordsPayloadSchema>;

const readPriceEur = (value: number | string | null | undefined): number | null => {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed >= 10) return null;
  return Math.round(parsed * 1000) / 1000;
};

const readUpdatedAt = (value: string | null | undefined): string | null => {
  if (!value) return null;
  return value;
};

export const mapFuelRecords = (payload: FuelRecordsPayload): FuelStation[] => {
  const stations: FuelStation[] = [];

  for (const record of payload.results) {
    const pricesEur: Partial<Record<FuelKind, number>> = {};
    const updatedAt: Partial<Record<FuelKind, string>> = {};

    const take = (
      fuel: FuelKind,
      priceValue: number | string | null | undefined,
      updateValue: string | null | undefined,
    ) => {
      const price = readPriceEur(priceValue);
      if (price === null) return;
      pricesEur[fuel] = price;
      const updated = readUpdatedAt(updateValue);
      if (updated) updatedAt[fuel] = updated;
    };

    take("gazole", record.gazole_prix, record.gazole_maj);
    take("sp95", record.sp95_prix, record.sp95_maj);
    take("e10", record.e10_prix, record.e10_maj);
    take("sp98", record.sp98_prix, record.sp98_maj);
    take("e85", record.e85_prix, record.e85_maj);
    take("gplc", record.gplc_prix, record.gplc_maj);

    if (Object.keys(pricesEur).length === 0) continue;

    stations.push({
      id: String(record.id),
      city: record.ville?.trim() || "Station",
      postcode: record.cp?.trim() || "",
      address: record.adresse?.trim() || "",
      lat: record.geom.lat,
      lon: record.geom.lon,
      pricesEur,
      updatedAt,
    });
  }

  return stations;
};

const sampleRoutePoints = (coordinates: Array<[number, number]>): Array<[number, number]> => {
  if (coordinates.length < 2) return [];
  const cumulativeDistancesKm = buildCumulativeDistancesKm(coordinates);
  const totalKm = cumulativeDistancesKm[cumulativeDistancesKm.length - 1] ?? 0;
  if (totalKm <= 0) {
    const only = coordinates[0];
    return only ? [only] : [];
  }

  const steps = Math.min(MAX_SAMPLE_POINTS, Math.max(2, Math.ceil(totalKm / SAMPLE_SPACING_KM)));
  const fractions = Array.from({ length: steps + 1 }, (_, index) => index / steps);
  return samplePointsAlongPolyline({ coordinates, fractions });
};

const buildRecordsUrl = (point: [number, number]): string => {
  const url = new URL(RECORDS_URL);
  url.searchParams.set("select", SELECTED_FIELDS);
  url.searchParams.set(
    "where",
    `within_distance(geom, geom'POINT(${point[0].toFixed(4)} ${point[1].toFixed(4)})', ${CORRIDOR_RADIUS_KM}km)`,
  );
  url.searchParams.set("limit", String(MAX_STATIONS_PER_QUERY));
  return url.toString();
};

const fetchStationsNearPoint = async (point: [number, number]): Promise<FuelStation[]> => {
  const response = await fetch(buildRecordsUrl(point), {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Prix carburants indisponibles (${response.status})`);
  }
  const payload: unknown = await response.json();
  const parsed = FuelRecordsPayloadSchema.safeParse(payload);
  if (!parsed.success) {
    throw new Error("Réponse des prix carburants illisible");
  }
  return mapFuelRecords(parsed.data);
};

const stationsCache = new BoundedTtlCache<FuelStation[]>({
  ttlMs: CACHE_TTL_MS,
  maxEntries: CACHE_MAX_ENTRIES,
});

const routeCacheKey = (points: Array<[number, number]>): string =>
  points.map((point) => `${point[0].toFixed(3)},${point[1].toFixed(3)}`).join(";");

export const fetchFuelStationsAlongRoute = async (input: {
  data: { coordinates: Array<[number, number]> };
}): Promise<FuelStation[]> => {
  const points = sampleRoutePoints(input.data.coordinates);
  if (points.length === 0) return [];

  const cacheKey = routeCacheKey(points);
  const cached = stationsCache.get(cacheKey);
  if (cached) return cached;

  const settled = await Promise.allSettled(points.map((point) => fetchStationsNearPoint(point)));
  const byId = new Map<string, FuelStation>();
  let failures = 0;

  for (const outcome of settled) {
    if (outcome.status === "rejected") {
      failures += 1;
      continue;
    }
    for (const station of outcome.value) {
      if (!byId.has(station.id)) byId.set(station.id, station);
    }
  }

  if (failures === settled.length) {
    throw new Error("Impossible de charger les prix carburants pour ce trajet.");
  }

  const stations = Array.from(byId.values());
  stationsCache.set(cacheKey, stations);
  return stations;
};
