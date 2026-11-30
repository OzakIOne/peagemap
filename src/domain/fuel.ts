import { z } from "zod";
import { buildCumulativeDistancesKm, projectPointToRoute, type RouteProjection } from "./geo";
import { VEHICLE_CLASS_META, type VehicleClass } from "./toll-types";

export const FuelKindSchema = z.enum(["gazole", "sp95", "e10", "sp98", "e85", "gplc"]);
export type FuelKind = z.infer<typeof FuelKindSchema>;

export const FUEL_KIND_META: Record<FuelKind, { label: string; shortLabel: string }> = {
  gazole: { label: "Gazole (B7)", shortLabel: "Gazole" },
  sp95: { label: "SP95 (E5)", shortLabel: "SP95" },
  e10: { label: "SP95-E10", shortLabel: "E10" },
  sp98: { label: "SP98", shortLabel: "SP98" },
  e85: { label: "E85", shortLabel: "E85" },
  gplc: { label: "GPLc", shortLabel: "GPLc" },
};

export const FUEL_KIND_ORDER: FuelKind[] = ["gazole", "e10", "sp95", "sp98", "e85", "gplc"];

export const FuelSortSchema = z.enum(["value", "price", "detour"]);
export type FuelSort = z.infer<typeof FuelSortSchema>;

export const FUEL_SORT_META: Record<FuelSort, { label: string; description: string }> = {
  value: {
    label: "Compromis",
    description: "Prix du plein plus coût du détour et du temps perdu",
  },
  price: { label: "Prix mini", description: "Prix au litre le plus bas, détour ignoré" },
  detour: { label: "Au plus près", description: "Station la plus proche de l’itinéraire" },
};

export interface FuelStation {
  id: string;
  city: string;
  postcode: string;
  address: string;
  lat: number;
  lon: number;
  pricesEur: Partial<Record<FuelKind, number>>;
  updatedAt: Partial<Record<FuelKind, string>>;
}

export interface RankedFuelStation {
  station: FuelStation;
  fuel: FuelKind;
  priceEurPerLitre: number;
  distanceFromRouteKm: number;
  distanceAlongRouteKm: number;
  detourKm: number;
  detourMinutes: number;
  fuelCostEur: number;
  detourCostEur: number;
  totalCostEur: number;
  effectivePriceEurPerLitre: number;
}

export interface FuelRankingInput {
  stations: FuelStation[];
  coordinates: Array<[number, number]>;
  fuel: FuelKind;
  sort: FuelSort;
  litersTarget: number;
  consumptionLitresPer100Km: number;
}

export interface FuelPlanSummary {
  stationCount: number;
  averagePriceEurPerLitre: number;
  cheapestPriceEurPerLitre: number;
  cheapestStationId: string;
  savingsVsAverageEur: number;
  bestValueStationId: string;
}

export const FUEL_MAX_DISTANCE_FROM_ROUTE_KM = 8;
export const DEFAULT_FUEL_LITERS = 45;
const DETOUR_SPEED_KM_H = 55;
const TIME_VALUE_EUR_PER_HOUR = 12;

const scoreStation = (input: {
  station: FuelStation;
  fuel: FuelKind;
  priceEurPerLitre: number;
  projection: RouteProjection;
  litersTarget: number;
  consumptionLitresPer100Km: number;
}): RankedFuelStation => {
  const { station, fuel, priceEurPerLitre, projection } = input;
  const detourKm = projection.distanceFromRouteKm * 2;
  const detourMinutes = (detourKm / DETOUR_SPEED_KM_H) * 60;
  const fuelCostEur = input.litersTarget * priceEurPerLitre;
  const detourCostEur =
    ((detourKm * input.consumptionLitresPer100Km) / 100) * priceEurPerLitre +
    (detourMinutes / 60) * TIME_VALUE_EUR_PER_HOUR;
  const totalCostEur = fuelCostEur + detourCostEur;

  return {
    station,
    fuel,
    priceEurPerLitre,
    distanceFromRouteKm: projection.distanceFromRouteKm,
    distanceAlongRouteKm: projection.distanceAlongRouteKm,
    detourKm,
    detourMinutes,
    fuelCostEur,
    detourCostEur,
    totalCostEur,
    effectivePriceEurPerLitre:
      input.litersTarget > 0 ? totalCostEur / input.litersTarget : priceEurPerLitre,
  };
};

const byValue = (a: RankedFuelStation, b: RankedFuelStation): number =>
  a.totalCostEur - b.totalCostEur || a.distanceFromRouteKm - b.distanceFromRouteKm;

const byPrice = (a: RankedFuelStation, b: RankedFuelStation): number =>
  a.priceEurPerLitre - b.priceEurPerLitre || a.distanceFromRouteKm - b.distanceFromRouteKm;

const byDetour = (a: RankedFuelStation, b: RankedFuelStation): number =>
  a.distanceFromRouteKm - b.distanceFromRouteKm || a.priceEurPerLitre - b.priceEurPerLitre;

const COMPARATORS: Record<FuelSort, (a: RankedFuelStation, b: RankedFuelStation) => number> = {
  value: byValue,
  price: byPrice,
  detour: byDetour,
};

export const rankFuelStations = (input: FuelRankingInput): RankedFuelStation[] => {
  if (input.coordinates.length < 2) return [];
  const cumulativeDistancesKm = buildCumulativeDistancesKm(input.coordinates);
  const ranked: RankedFuelStation[] = [];

  for (const station of input.stations) {
    const priceEurPerLitre = station.pricesEur[input.fuel];
    if (priceEurPerLitre === undefined) continue;

    const projection = projectPointToRoute({
      lat: station.lat,
      lon: station.lon,
      coordinates: input.coordinates,
      cumulativeDistancesKm,
    });
    if (projection.distanceFromRouteKm > FUEL_MAX_DISTANCE_FROM_ROUTE_KM) continue;

    ranked.push(
      scoreStation({
        station,
        fuel: input.fuel,
        priceEurPerLitre,
        projection,
        litersTarget: input.litersTarget,
        consumptionLitresPer100Km: input.consumptionLitresPer100Km,
      }),
    );
  }

  return ranked.toSorted(COMPARATORS[input.sort]);
};

export const summarizeFuelPlan = (input: {
  ranked: RankedFuelStation[];
  litersTarget: number;
}): FuelPlanSummary | null => {
  const [first] = input.ranked;
  if (!first) return null;

  let priceSum = 0;
  let cheapest = first;
  let bestValue = first;
  for (const candidate of input.ranked) {
    priceSum += candidate.priceEurPerLitre;
    if (candidate.priceEurPerLitre < cheapest.priceEurPerLitre) cheapest = candidate;
    if (candidate.totalCostEur < bestValue.totalCostEur) bestValue = candidate;
  }

  const averagePriceEurPerLitre = priceSum / input.ranked.length;

  return {
    stationCount: input.ranked.length,
    averagePriceEurPerLitre,
    cheapestPriceEurPerLitre: cheapest.priceEurPerLitre,
    cheapestStationId: cheapest.station.id,
    savingsVsAverageEur: (averagePriceEurPerLitre - cheapest.priceEurPerLitre) * input.litersTarget,
    bestValueStationId: bestValue.station.id,
  };
};

export const resolveFuelConsumption = (vehicleClass: VehicleClass): number =>
  VEHICLE_CLASS_META[vehicleClass].defaultLitersPer100Km;

export const countStationsWithFuel = (stations: FuelStation[], fuel: FuelKind): number =>
  stations.reduce(
    (count, station) => (station.pricesEur[fuel] === undefined ? count : count + 1),
    0,
  );
