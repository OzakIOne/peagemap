import { describe, expect, it } from "vitest";
import type { FuelStation } from "./fuel";
import { rankFuelStations, summarizeFuelPlan } from "./fuel";

const ROUTE: Array<[number, number]> = [
  [2.0, 48.0],
  [2.0, 48.1],
  [2.0, 48.2],
  [2.0, 48.3],
  [2.0, 48.4],
];

const station = (input: {
  id: string;
  lat: number;
  lon: number;
  prices: Partial<Record<"gazole" | "sp95" | "e10" | "sp98" | "e85" | "gplc", number>>;
}): FuelStation => ({
  id: input.id,
  city: `Ville ${input.id}`,
  postcode: "48000",
  address: `1 rue ${input.id}`,
  lat: input.lat,
  lon: input.lon,
  pricesEur: input.prices,
  updatedAt: {},
});

const baseInput = {
  coordinates: ROUTE,
  fuel: "gazole" as const,
  litersTarget: 45,
  consumptionLitresPer100Km: 6.5,
};

describe("fuel ranking", () => {
  it("drops stations beyond the detour budget of the route", () => {
    const ranked = rankFuelStations({
      ...baseInput,
      sort: "value",
      stations: [
        station({ id: "on-route", lat: 48.2, lon: 2.0, prices: { gazole: 1.9 } }),
        station({ id: "far-away", lat: 48.2, lon: 2.3, prices: { gazole: 1.6 } }),
      ],
    });

    expect(ranked.map((candidate) => candidate.station.id)).toEqual(["on-route"]);
  });

  it("drops stations that do not sell the selected fuel", () => {
    const ranked = rankFuelStations({
      ...baseInput,
      sort: "price",
      fuel: "e85",
      stations: [
        station({ id: "diesel-only", lat: 48.2, lon: 2.0, prices: { gazole: 1.79 } }),
        station({ id: "bioethanol", lat: 48.2, lon: 2.0, prices: { e85: 0.95 } }),
      ],
    });

    expect(ranked.map((candidate) => candidate.station.id)).toEqual(["bioethanol"]);
  });

  it("turns a detour into twice the distance to the route", () => {
    const [ranked] = rankFuelStations({
      ...baseInput,
      sort: "value",
      stations: [station({ id: "off-route", lat: 48.2, lon: 2.02, prices: { gazole: 1.8 } })],
    });

    expect(ranked).toBeDefined();
    if (!ranked) return;
    expect(ranked.distanceFromRouteKm).toBeGreaterThan(1);
    expect(ranked.detourKm).toBeCloseTo(ranked.distanceFromRouteKm * 2, 6);
    expect(ranked.detourMinutes).toBeCloseTo((ranked.detourKm / 55) * 60, 6);
  });

  it("prices the fill plus the detour into an effective cost per litre", () => {
    const [ranked] = rankFuelStations({
      ...baseInput,
      sort: "value",
      stations: [station({ id: "off-route", lat: 48.2, lon: 2.02, prices: { gazole: 1.8 } })],
    });

    expect(ranked).toBeDefined();
    if (!ranked) return;
    expect(ranked.fuelCostEur).toBeCloseTo(45 * 1.8, 6);
    expect(ranked.totalCostEur).toBeCloseTo(ranked.fuelCostEur + ranked.detourCostEur, 6);
    expect(ranked.effectivePriceEurPerLitre).toBeCloseTo(ranked.totalCostEur / 45, 6);
    expect(ranked.effectivePriceEurPerLitre).toBeGreaterThan(ranked.priceEurPerLitre);
  });

  it("prefers the closer station when the detour costs more than the price difference", () => {
    const ranked = rankFuelStations({
      ...baseInput,
      sort: "value",
      stations: [
        station({ id: "on-route", lat: 48.2, lon: 2.0, prices: { gazole: 1.9 } }),
        station({ id: "short-detour", lat: 48.2, lon: 2.05, prices: { gazole: 1.87 } }),
      ],
    });

    expect(ranked[0]?.station.id).toBe("on-route");
  });

  it("keeps the cheaper station first under the price sort even with a long detour", () => {
    const ranked = rankFuelStations({
      ...baseInput,
      sort: "price",
      stations: [
        station({ id: "on-route", lat: 48.2, lon: 2.0, prices: { gazole: 1.9 } }),
        station({ id: "short-detour", lat: 48.2, lon: 2.05, prices: { gazole: 1.87 } }),
      ],
    });

    expect(ranked[0]?.station.id).toBe("short-detour");
  });

  it("orders the detour sort by distance from the route", () => {
    const ranked = rankFuelStations({
      ...baseInput,
      sort: "detour",
      stations: [
        station({ id: "short-detour", lat: 48.2, lon: 2.05, prices: { gazole: 1.6 } }),
        station({ id: "on-route", lat: 48.1, lon: 2.0, prices: { gazole: 2.0 } }),
      ],
    });

    expect(ranked[0]?.station.id).toBe("on-route");
  });

  it("summarizes the cheapest station and the saving against the corridor average", () => {
    const ranked = rankFuelStations({
      ...baseInput,
      sort: "value",
      stations: [
        station({ id: "on-route", lat: 48.2, lon: 2.0, prices: { gazole: 1.9 } }),
        station({ id: "short-detour", lat: 48.3, lon: 2.0, prices: { gazole: 1.84 } }),
      ],
    });

    const summary = summarizeFuelPlan({ ranked, litersTarget: 45 });
    expect(summary).not.toBeNull();
    if (!summary) return;
    expect(summary.stationCount).toBe(2);
    expect(summary.cheapestStationId).toBe("short-detour");
    expect(summary.cheapestPriceEurPerLitre).toBeCloseTo(1.84, 6);
    expect(summary.averagePriceEurPerLitre).toBeCloseTo(1.87, 6);
    expect(summary.savingsVsAverageEur).toBeCloseTo((1.87 - 1.84) * 45, 6);
  });

  it("returns no summary without any candidate station", () => {
    expect(summarizeFuelPlan({ ranked: [], litersTarget: 45 })).toBeNull();
  });
});
