import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  SPLIT_EXTRA_MINUTES,
  computeBypassExtraMinutes,
  computeEffectiveRouteMetrics,
  computeHighwaySpanMinutes,
  computeProfileOptimization,
  computeSectionHourlyRateEur,
  estimateFuelCostEur,
  evaluateIntermediateSplitCandidates,
  evaluateRouteTolls,
  getFreeFlowPaymentUrl,
  getSplitExtraMinutes,
  isBypassDetourDistinct,
  isFreeFlowPlaza,
  matchRouteTollUnits,
  optimizeTollSplits,
  resolveSectionTiming,
} from "./toll-calculator";
import { TollDatasetSchema, type BypassDetourState, type TollDataset } from "./toll-types";

const sampleDataset: TollDataset = {
  version: "test-2026",
  updatedAt: "2026-02-01",
  sources: [],
  plazas: [
    {
      id: "aprr:fleury",
      name: "Fleury-en-Bière",
      highway: "A6",
      concessionaire: "APRR",
      networkId: "aprr-area",
      system: "closed",
      lat: 48.445,
      lon: 2.55,
    },
    {
      id: "aprr:auxerre-sud",
      name: "Auxerre-Sud",
      exitNumber: "20",
      highway: "A6",
      concessionaire: "APRR",
      networkId: "aprr-area",
      system: "closed",
      lat: 47.75,
      lon: 3.63,
    },
    {
      id: "aprr:beaune",
      name: "Beaune",
      exitNumber: "24",
      highway: "A6",
      concessionaire: "APRR",
      networkId: "aprr-area",
      system: "closed",
      lat: 47.02,
      lon: 4.86,
    },
    {
      id: "aprr:villefranche",
      name: "Villefranche-Limas",
      highway: "A6",
      concessionaire: "APRR",
      networkId: "aprr-area",
      system: "closed",
      lat: 45.97,
      lon: 4.74,
    },
    {
      id: "asf:vienne",
      name: "Vienne",
      highway: "A7",
      concessionaire: "ASF",
      networkId: "asf-open",
      system: "open",
      lat: 45.52,
      lon: 4.87,
    },
  ],
  tariffs: {
    "aprr:fleury|aprr:villefranche": [37.9, 58.6, 22.7],
    "aprr:fleury|aprr:auxerre-sud": [12.8, 19.8, 7.7],
    "aprr:auxerre-sud|aprr:villefranche": [22.4, 34.6, 13.4],
    "aprr:fleury|aprr:beaune": [23.6, 36.5, 14.2],
    "aprr:beaune|aprr:villefranche": [11.9, 18.4, 7.1],
    "aprr:auxerre-sud|aprr:beaune": [10.1, 15.6, 6.0],
    "asf:vienne|asf:vienne": [3.4, 5.2, 2.0],
  },
};

const sampleRoute: Array<[number, number]> = [
  [2.55, 48.45],
  [3.63, 47.75],
  [4.86, 47.02],
  [4.74, 45.97],
  [4.87, 45.52],
];

describe("toll-calculator", () => {
  it("computes direct toll for closed run + open barrier", () => {
    const result = evaluateRouteTolls({
      dataset: sampleDataset,
      coordinates: sampleRoute,
      vehicleClass: "c1",
      splitPlazaIds: new Set(),
      bypassedSectionIds: new Set(),
    });

    expect(result.units).toHaveLength(2);
    expect(result.sections).toHaveLength(2);
    expect(result.directTollEur).toBe(41.3);
    expect(result.currentTollEur).toBe(41.3);
    expect(result.savingsEur).toBe(0);
  });

  it("recalculates each section price live when user splits at Auxerre-Sud", () => {
    const result = evaluateRouteTolls({
      dataset: sampleDataset,
      coordinates: sampleRoute,
      vehicleClass: "c1",
      splitPlazaIds: new Set(["aprr:auxerre-sud"]),
      bypassedSectionIds: new Set(),
    });

    expect(result.sections).toHaveLength(3);
    expect(result.sections[0]?.effectivePriceEur).toBe(12.8);
    expect(result.sections[1]?.effectivePriceEur).toBe(22.4);
    expect(result.sections[2]?.effectivePriceEur).toBe(3.4);
    expect(result.currentTollEur).toBe(38.6);
    expect(result.savingsEur).toBe(2.7);
    expect(result.addedMinutes).toBe(SPLIT_EXTRA_MINUTES);
  });

  it("supports bypassing a section and sets its toll to 0", () => {
    const direct = evaluateRouteTolls({
      dataset: sampleDataset,
      coordinates: sampleRoute,
      vehicleClass: "c1",
      splitPlazaIds: new Set(["aprr:auxerre-sud"]),
      bypassedSectionIds: new Set(),
    });

    const firstSectionId = direct.sections[0]?.id ?? "";
    const bypassed = evaluateRouteTolls({
      dataset: sampleDataset,
      coordinates: sampleRoute,
      vehicleClass: "c1",
      splitPlazaIds: new Set(["aprr:auxerre-sud"]),
      bypassedSectionIds: new Set([firstSectionId]),
    });

    expect(bypassed.sections[0]?.isBypassed).toBe(true);
    expect(bypassed.sections[0]?.effectivePriceEur).toBe(0);
    expect(bypassed.currentTollEur).toBe(25.8);
    expect(bypassed.bypassCount).toBe(1);
  });

  it("finds optimal split combination via DP under time budget", () => {
    const base = evaluateRouteTolls({
      dataset: sampleDataset,
      coordinates: sampleRoute,
      vehicleClass: "c1",
      splitPlazaIds: new Set(),
      bypassedSectionIds: new Set(),
    });

    const oneSplit = optimizeTollSplits({
      dataset: sampleDataset,
      units: base.units,
      vehicleClass: "c1",
      maxAddedMinutes: 5,
    });

    expect(oneSplit.splitPlazaIds).toEqual(["aprr:auxerre-sud"]);
    expect(oneSplit.optimizedTollEur).toBe(38.6);
    expect(oneSplit.savingsEur).toBe(2.7);

    const twoSplits = optimizeTollSplits({
      dataset: sampleDataset,
      units: base.units,
      vehicleClass: "c1",
      maxAddedMinutes: 10,
    });

    expect(twoSplits.splitPlazaIds).toEqual(["aprr:auxerre-sud", "aprr:beaune"]);
    expect(twoSplits.optimizedTollEur).toBe(38.2);
    expect(twoSplits.savingsEur).toBe(3.1);
  });

  it("switches pricing accurately for vehicle classes c2 and c5", () => {
    const moto = evaluateRouteTolls({
      dataset: sampleDataset,
      coordinates: sampleRoute,
      vehicleClass: "c5",
      splitPlazaIds: new Set(),
      bypassedSectionIds: new Set(),
    });

    expect(moto.directTollEur).toBe(24.7);
    expect(
      estimateFuelCostEur({
        distanceKm: 500,
        litersPer100Km: 6.5,
        fuelPricePerLiterEur: 1.8,
      }),
    ).toBe(58.5);
  });

  it("computes hourly toll rate per saved hour", () => {
    expect(computeSectionHourlyRateEur({ priceEur: 10, savedMinutes: 30 })).toBe(20);
    expect(computeSectionHourlyRateEur({ priceEur: 15, savedMinutes: 20 })).toBe(45);
    expect(computeSectionHourlyRateEur({ priceEur: null, savedMinutes: 30 })).toBeNull();
    expect(computeSectionHourlyRateEur({ priceEur: 10, savedMinutes: 0 })).toBeNull();
  });

  it("rejects a toll-free detour that copies the motorway it is meant to replace", () => {
    const detourAwayFromMotorway: Array<[number, number]> = sampleRoute.map(([lon, lat]) => [
      lon,
      lat - 0.02,
    ]);

    expect(
      isBypassDetourDistinct({
        detourCoordinates: detourAwayFromMotorway,
        replacedHighwayCoordinates: sampleRoute,
      }),
    ).toBe(true);
    expect(
      isBypassDetourDistinct({
        detourCoordinates: [...sampleRoute],
        replacedHighwayCoordinates: sampleRoute,
      }),
    ).toBe(false);
    expect(
      isBypassDetourDistinct({
        detourCoordinates: [[2.55, 48.45]],
        replacedHighwayCoordinates: sampleRoute,
      }),
    ).toBe(false);
  });

  it("computes the highway span and bypass detour minutes from a real Lyon-Grenoble trip", () => {
    const lyonGrenobleRoute = {
      replacedHighwayKm: 63.66,
      routeDistanceKm: 108.243,
      routeDurationMinutes: 4974.5 / 60,
    };

    const highwaySpanMinutes = computeHighwaySpanMinutes(lyonGrenobleRoute);
    expect(highwaySpanMinutes).toBeCloseTo(48.76, 2);

    const bypassExtraMinutes = computeBypassExtraMinutes({
      ...lyonGrenobleRoute,
      detourDurationSeconds: 6915.503,
    });
    expect(bypassExtraMinutes).toBe(66);
    expect(computeSectionHourlyRateEur({ priceEur: 11, savedMinutes: bypassExtraMinutes })).toBe(
      10,
    );
  });

  it("returns no bypass extra minutes when the toll-free route is not slower", () => {
    const bypassExtraMinutes = computeBypassExtraMinutes({
      detourDurationSeconds: 2900,
      replacedHighwayKm: 63.66,
      routeDistanceKm: 108.243,
      routeDurationMinutes: 4974.5 / 60,
    });

    expect(bypassExtraMinutes).toBe(0);
    expect(
      computeSectionHourlyRateEur({ priceEur: 11, savedMinutes: bypassExtraMinutes }),
    ).toBeNull();
  });

  it("resolves section timing from measured, estimated and loading bypass states", () => {
    const measuredState: BypassDetourState = {
      status: "ready",
      detour: {
        sectionId: "sec:measured",
        coordinates: [],
        distanceMeters: 12_400,
        durationSeconds: 3960,
        extraMinutes: 66,
        extraDistanceKm: 12.4,
      },
    };

    expect(resolveSectionTiming({ estimateMinutes: 23, bypassState: measuredState })).toEqual({
      savedMinutes: 66,
      isMeasured: true,
      isMeasuring: false,
    });
    expect(
      resolveSectionTiming({ estimateMinutes: 23, bypassState: { status: "loading" } }),
    ).toEqual({
      savedMinutes: 23,
      isMeasured: false,
      isMeasuring: true,
    });
    expect(resolveSectionTiming({ estimateMinutes: 23, bypassState: undefined })).toEqual({
      savedMinutes: 23,
      isMeasured: false,
      isMeasuring: false,
    });
    expect(
      resolveSectionTiming({
        estimateMinutes: 23,
        bypassState: { status: "error", message: "Détour indisponible" },
      }),
    ).toEqual({
      savedMinutes: 23,
      isMeasured: false,
      isMeasuring: false,
    });
  });

  it("adds detour metrics only for bypassed sections, ignoring prefetched detours", () => {
    const baseSummary = evaluateRouteTolls({
      dataset: sampleDataset,
      coordinates: sampleRoute,
      vehicleClass: "c1",
      splitPlazaIds: new Set(),
      bypassedSectionIds: new Set(),
    });
    const bypassedSectionId = baseSummary.sections[0]?.id ?? "";
    const bypassedSummary = evaluateRouteTolls({
      dataset: sampleDataset,
      coordinates: sampleRoute,
      vehicleClass: "c1",
      splitPlazaIds: new Set(),
      bypassedSectionIds: new Set([bypassedSectionId]),
    });
    const untouchedSectionId = bypassedSummary.sections[1]?.id ?? "";
    expect(bypassedSummary.splitCount).toBe(0);
    expect(bypassedSummary.sections[0]?.isBypassed).toBe(true);
    expect(bypassedSummary.sections[1]?.isBypassed).toBe(false);

    const metrics = computeEffectiveRouteMetrics({
      summary: bypassedSummary,
      bypassStates: {
        [bypassedSectionId]: {
          status: "ready",
          detour: {
            sectionId: bypassedSectionId,
            coordinates: [],
            distanceMeters: 12_400,
            durationSeconds: 3960,
            extraMinutes: 42,
            extraDistanceKm: 1.5,
          },
        },
        [untouchedSectionId]: {
          status: "ready",
          detour: {
            sectionId: untouchedSectionId,
            coordinates: [],
            distanceMeters: 99_000,
            durationSeconds: 7200,
            extraMinutes: 99,
            extraDistanceKm: 9.9,
          },
        },
      },
    });

    expect(metrics.addedMinutes).toBe(42);
    expect(metrics.addedDistanceKm).toBe(1.5);
  });

  it("evaluates exact marginal savings for intermediate split exits", () => {
    const base = evaluateRouteTolls({
      dataset: sampleDataset,
      coordinates: sampleRoute,
      vehicleClass: "c1",
      splitPlazaIds: new Set(),
      bypassedSectionIds: new Set(),
    });
    const closedRun = base.units.find((unit) => unit.kind === "closed");
    expect(closedRun).toBeDefined();
    if (!closedRun || closedRun.kind !== "closed") return;

    const insights = evaluateIntermediateSplitCandidates({
      dataset: sampleDataset,
      run: closedRun,
      vehicleClass: "c1",
      splitPlazaIds: new Set(),
    });

    expect(insights).toHaveLength(2);
    expect(insights[0]?.matched.plaza.id).toBe("aprr:auxerre-sud");
    expect(insights[0]?.savingsEur).toBe(2.7);
    expect(insights[0]?.savingsPerHourEur).toBe(40.5);
  });

  it("supports custom highway entry and exit overrides with automatic before/after bypasses", () => {
    const base = evaluateRouteTolls({
      dataset: sampleDataset,
      coordinates: sampleRoute,
      vehicleClass: "c1",
      splitPlazaIds: new Set(),
      bypassedSectionIds: new Set(),
    });
    const runId = base.units[0]?.id ?? "";

    const trimmed = evaluateRouteTolls({
      dataset: sampleDataset,
      coordinates: sampleRoute,
      vehicleClass: "c1",
      splitPlazaIds: new Set(),
      bypassedSectionIds: new Set(),
      runOverrides: {
        [runId]: {
          entryPlazaId: "aprr:auxerre-sud",
          exitPlazaId: "aprr:beaune",
        },
      },
    });

    const closedSections = trimmed.sections.filter((section) => section.runId === runId);
    expect(closedSections).toHaveLength(3);
    expect(closedSections[0]?.isBypassed).toBe(true);
    expect(closedSections[0]?.bypassRole).toBe("before-entry");
    expect(closedSections[1]?.isBypassed).toBe(false);
    expect(closedSections[1]?.fromPlaza.plaza.id).toBe("aprr:auxerre-sud");
    expect(closedSections[1]?.toPlaza.plaza.id).toBe("aprr:beaune");
    expect(closedSections[1]?.effectivePriceEur).toBe(10.1);
    expect(closedSections[2]?.isBypassed).toBe(true);
    expect(closedSections[2]?.bypassRole).toBe("after-exit");
    expect(trimmed.splitCount).toBe(0);
    expect(trimmed.currentTollEur).toBe(13.5);
  });

  it("detects Flux Libre plazas and skips them for intermediate split suggestions", () => {
    const a79Plaza = {
      id: "aliae:digoin",
      name: "Digoin",
      highway: "A79",
      concessionaire: "ALIAE",
      networkId: "aliae",
      system: "closed" as const,
      lat: 46.48,
      lon: 3.98,
    };
    expect(isFreeFlowPlaza(a79Plaza)).toBe(true);
    expect(getFreeFlowPaymentUrl(a79Plaza)).toBe("https://paiement.aliae.com");
    expect(getSplitExtraMinutes(false)).toBe(4);
    expect(getSplitExtraMinutes(true)).toBe(2);
  });

  it("does not fabricate fake savings when a split sub-section has a missing tariff", () => {
    const missingTariffDataset: TollDataset = {
      ...sampleDataset,
      tariffs: {
        "aprr:fleury|aprr:villefranche": [35.0, 52.0, 21.0],
        "aprr:fleury|aprr:auxerre-sud": [12.0, 18.0, 7.0],
      },
    };
    const result = evaluateRouteTolls({
      dataset: missingTariffDataset,
      coordinates: sampleRoute,
      vehicleClass: "c1",
      splitPlazaIds: new Set(["aprr:auxerre-sud"]),
      bypassedSectionIds: new Set(),
    });
    expect(result.unknownSectionCount).toBeGreaterThan(0);
    expect(result.savingsEur).toBe(0);
  });

  it("computes combined Rapide / Équilibré / Éco / Sans péage optimization profiles", () => {
    const units = matchRouteTollUnits({
      dataset: sampleDataset,
      coordinates: sampleRoute,
      vehicleClass: "c1",
    });

    const fast = computeProfileOptimization({
      dataset: sampleDataset,
      coordinates: sampleRoute,
      units,
      vehicleClass: "c1",
      profile: "fast",
    });
    expect(fast.splitPlazaIds).toEqual([]);
    expect(fast.showTollFree).toBe(false);

    const balanced = computeProfileOptimization({
      dataset: sampleDataset,
      coordinates: sampleRoute,
      units,
      vehicleClass: "c1",
      profile: "balanced",
    });
    expect(balanced.splitPlazaIds.length).toBeGreaterThan(0);
    expect(balanced.showTollFree).toBe(false);

    const free = computeProfileOptimization({
      dataset: sampleDataset,
      coordinates: sampleRoute,
      units,
      vehicleClass: "c1",
      profile: "free",
    });
    expect(free.showTollFree).toBe(true);
  });

  it("validates and evaluates the real tolls-fr-2026.json dataset on a Paris-Lyon corridor", () => {
    const raw = readFileSync(resolve(process.cwd(), "public/data/tolls-fr-2026.json"), "utf8");
    const realDataset = TollDatasetSchema.parse(JSON.parse(raw));
    expect(realDataset.plazas.length).toBeGreaterThan(500);

    const parisLyonApprox: Array<[number, number]> = [
      [2.578, 48.445],
      [2.595, 48.338],
      [3.57, 47.82],
      [4.309, 47.436],
      [4.792, 46.283],
      [4.718, 45.978],
    ];

    const evalResult = evaluateRouteTolls({
      dataset: realDataset,
      coordinates: parisLyonApprox,
      vehicleClass: "c1",
      splitPlazaIds: new Set(),
      bypassedSectionIds: new Set(),
    });
    expect(evalResult.units.length).toBeGreaterThan(0);
    expect(evalResult.directTollEur).toBeGreaterThan(20);
  });
});
