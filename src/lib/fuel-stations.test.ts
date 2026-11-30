import { describe, expect, it } from "vitest";
import { mapFuelRecords, type FuelRecordsPayload } from "./fuel-stations";

const emptyPrices = {
  gazole_prix: null,
  gazole_maj: null,
  sp95_prix: null,
  sp95_maj: null,
  e10_prix: null,
  e10_maj: null,
  sp98_prix: null,
  sp98_maj: null,
  e85_prix: null,
  e85_maj: null,
  gplc_prix: null,
  gplc_maj: null,
};

const payload = (records: FuelRecordsPayload["results"]): FuelRecordsPayload => ({
  results: records,
});

describe("fuel stations mapping", () => {
  it("keeps the published price and its update date per fuel", () => {
    const [station] = mapFuelRecords(
      payload([
        {
          ...emptyPrices,
          id: 13013014,
          ville: "Marseille",
          cp: "13013",
          adresse: "59 Avenue de Saint-Just",
          geom: { lon: 5.404, lat: 43.317 },
          gazole_prix: 1.929,
          gazole_maj: "2026-12-03T06:00:00+00:00",
          e10_prix: "1.819",
          e10_maj: "2026-12-03T00:01:00+00:00",
        },
      ]),
    );

    expect(station).toBeDefined();
    if (!station) return;
    expect(station.id).toBe("13013014");
    expect(station.city).toBe("Marseille");
    expect(station.pricesEur.gazole).toBe(1.929);
    expect(station.pricesEur.e10).toBe(1.819);
    expect(station.pricesEur.sp98).toBeUndefined();
    expect(station.updatedAt.gazole).toBe("2026-12-03T06:00:00+00:00");
  });

  it("drops a record that publishes no usable price", () => {
    const stations = mapFuelRecords(
      payload([
        {
          ...emptyPrices,
          id: 1,
          ville: "Nulle part",
          cp: "00000",
          adresse: "Rue vide",
          geom: { lon: 2, lat: 48 },
        },
      ]),
    );

    expect(stations).toEqual([]);
  });

  it("ignores a price outside the plausible range", () => {
    const stations = mapFuelRecords(
      payload([
        {
          ...emptyPrices,
          id: 2,
          ville: "Brest",
          cp: "29200",
          adresse: "Rue du Port",
          geom: { lon: -4.48, lat: 48.39 },
          gazole_prix: 0,
          sp95_prix: 42,
          e85_prix: 0.95,
        },
      ]),
    );

    expect(stations[0]?.pricesEur.gazole).toBeUndefined();
    expect(stations[0]?.pricesEur.sp95).toBeUndefined();
    expect(stations[0]?.pricesEur.e85).toBe(0.95);
  });
});
