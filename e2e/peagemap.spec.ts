import { expect, test, type Page } from "@playwright/test";
import { z } from "zod";

const PARIS_LYON_COORDS: Array<[number, number]> = [
  [2.3522, 48.8566],
  [2.578, 48.445],
  [2.5954, 48.3386],
  [3.57, 47.82],
  [4.3095, 47.4366],
  [4.792, 46.283],
  [4.718, 45.978],
  [4.8357, 45.764],
];

const PARIS_LYON_TOLL_FREE_COORDS: Array<[number, number]> = [
  [2.3522, 48.8566],
  [2.7, 48.3],
  [3.3, 47.7],
  [4.1, 47.1],
  [4.6, 46.3],
  [4.8357, 45.764],
];

const encodePolyline6 = (coordinates: Array<[number, number]>): string => {
  let prevLat = 0;
  let prevLon = 0;
  let result = "";

  const encodeValue = (value: number) => {
    let v = value < 0 ? ~(value << 1) : value << 1;
    while (v >= 0x20) {
      result += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
      v >>= 5;
    }
    result += String.fromCharCode(v + 63);
  };

  for (const [lon, lat] of coordinates) {
    const scaledLat = Math.round(lat * 1e6);
    const scaledLon = Math.round(lon * 1e6);
    encodeValue(scaledLat - prevLat);
    encodeValue(scaledLon - prevLon);
    prevLat = scaledLat;
    prevLon = scaledLon;
  }

  return result;
};

const mockExternalRoutingApis = async (page: Page) => {
  const tollFreePolyline = encodePolyline6(PARIS_LYON_TOLL_FREE_COORDS);

  await page.route(
    /https:\/\/(router\.project-osrm\.org|routing\.openstreetmap\.de)\/.*/,
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          code: "Ok",
          routes: [
            {
              distance: 465_000,
              duration: 16_200,
              geometry: {
                coordinates: PARIS_LYON_COORDS,
              },
            },
          ],
        }),
      }),
  );

  await page.route("https://valhalla1.openstreetmap.de/route", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        trip: {
          summary: {
            length: 492,
            time: 27_180,
          },
          legs: [{ ["shape"]: tollFreePolyline }],
        },
      }),
    }),
  );

  await page.route("https://photon.komoot.io/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        features: [
          {
            geometry: { coordinates: [4.8357, 45.764] },
            properties: {
              osm_id: 1,
              name: "Lyon",
              city: "Lyon",
              postcode: "69000",
              state: "Auvergne-Rhône-Alpes",
              country: "France",
            },
          },
        ],
      }),
    }),
  );
};

const LYON_GRENOBLE_URL = "/?from=Lyon%7C45.75781%7C4.83201&to=Grenoble%7C45.18756%7C5.73578";

// Passes through the Chesnes open barrier and the AREA plazas of the St Quentin -> Voreppe run.
const LYON_GRENOBLE_HIGHWAY_COORDS: Array<[number, number]> = [
  [4.83201, 45.75781],
  [4.95, 45.64],
  [5.057222, 45.651278],
  [5.09793, 45.65556],
  [5.12006, 45.64837],
  [5.13417, 45.642044],
  [5.16447, 45.62846],
  [5.23447, 45.6051],
  [5.30024, 45.58226],
  [5.42884, 45.56187],
  [5.47302, 45.3841],
  [5.60283, 45.32349],
  [5.62169, 45.28319],
  [5.73578, 45.18756],
];

const LYON_GRENOBLE_TOLL_FREE_COORDS: Array<[number, number]> = [
  [4.83201, 45.75781],
  [5.05, 45.5],
  [5.4, 45.3],
  [5.73578, 45.18756],
];

const EMPTY_MAP_STYLE = { version: 8, name: "Playwright test style", sources: {}, layers: [] };

const ValhallaRequestBodySchema = z.object({
  locations: z.array(z.object({ lat: z.number(), lon: z.number() })),
});

const distanceKmBetween = (
  from: { lat: number; lon: number },
  to: { lat: number; lon: number },
): number => {
  const earthRadiusKm = 6371.0088;
  const toRadians = Math.PI / 180;
  const deltaLat = (to.lat - from.lat) * toRadians;
  const deltaLon = (to.lon - from.lon) * toRadians;
  const squaredChord =
    Math.sin(deltaLat / 2) ** 2 +
    Math.cos(from.lat * toRadians) * Math.cos(to.lat * toRadians) * Math.sin(deltaLon / 2) ** 2;
  return 2 * earthRadiusKm * Math.asin(Math.min(1, Math.sqrt(squaredChord)));
};

const mockMapStyleRequests = async (page: Page) => {
  await page.route(/https:\/\/(basemaps\.cartocdn\.com|tiles\.openfreemap\.org)\/.*/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(EMPTY_MAP_STYLE),
    }),
  );
};

const parseFuelQueryPoint = (requestUrl: string): { lon: number; lat: number } | null => {
  const match = /POINT\((-?[\d.]+) (-?[\d.]+)\)/.exec(requestUrl);
  if (!match) return null;
  const lon = Number(match[1]);
  const lat = Number(match[2]);
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
  return { lon, lat };
};

const fuelRecord = (input: {
  id: number;
  lon: number;
  lat: number;
  city: string;
  dieselPrice: number;
}) => ({
  id: input.id,
  ville: input.city,
  cp: "38100",
  adresse: `${input.id} avenue du Carburant`,
  geom: { lon: input.lon, lat: input.lat },
  gazole_prix: input.dieselPrice,
  gazole_maj: "2026-12-03T06:00:00+00:00",
  sp95_prix: null,
  sp95_maj: null,
  e10_prix: 1.739,
  e10_maj: "2026-12-03T06:00:00+00:00",
  sp98_prix: null,
  sp98_maj: null,
  e85_prix: null,
  e85_maj: null,
  gplc_prix: null,
  gplc_maj: null,
});

// Three stations around every sampled route point: on the route, a short detour, and one far
// enough to be filtered out by the corridor budget.
const mockFuelPriceApi = async (page: Page) => {
  await page.route("https://data.economie.gouv.fr/**", async (route) => {
    const point = parseFuelQueryPoint(route.request().url()) ?? { lon: 2.35, lat: 48.85 };
    const seed = Math.round(Math.abs(point.lon) * 1000 + Math.abs(point.lat) * 1000);

    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        total_count: 3,
        results: [
          fuelRecord({
            id: seed,
            lon: point.lon,
            lat: point.lat,
            city: "Station sur route",
            dieselPrice: 1.95,
          }),
          fuelRecord({
            id: seed + 1,
            lon: point.lon + 0.02,
            lat: point.lat,
            city: "Détour court",
            dieselPrice: 1.82,
          }),
          fuelRecord({
            id: seed + 2,
            lon: point.lon + 0.5,
            lat: point.lat,
            city: "Trop loin",
            dieselPrice: 1.6,
          }),
        ],
      }),
    });
  });
};

const mockLyonGrenobleRoutingApis = async (page: Page) => {
  await page.route(
    /https:\/\/(router\.project-osrm\.org|routing\.openstreetmap\.de)\/.*/,
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          code: "Ok",
          routes: [
            {
              distance: 108_392.5,
              duration: 4_974.5,
              geometry: { coordinates: LYON_GRENOBLE_HIGHWAY_COORDS },
            },
          ],
        }),
      }),
  );

  await page.route("https://valhalla1.openstreetmap.de/route", (route) => {
    const parsedBody = ValhallaRequestBodySchema.safeParse(route.request().postDataJSON());
    const locations = parsedBody.success ? parsedBody.data.locations : [];
    const from = locations[0];
    const to = locations[1];
    if (!from || !to) {
      return route.fulfill({
        status: 400,
        contentType: "application/json",
        body: JSON.stringify({ error: "missing locations" }),
      });
    }

    const segmentKm = distanceKmBetween(from, to);
    const segmentPolyline = encodePolyline6([
      [from.lon, from.lat],
      [to.lon, to.lat],
    ]);

    // Barrier detours stay under 15 km, the St Quentin -> Voreppe detour is ~63 km, the full toll-free route ~108 km.
    if (segmentKm < 15) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          trip: { summary: { length: 6.5, time: 246 }, legs: [{ ["shape"]: segmentPolyline }] },
        }),
      });
    }

    if (segmentKm < 80) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          trip: {
            summary: { length: 92.16, time: 6_915.503 },
            legs: [{ ["shape"]: segmentPolyline }],
          },
        }),
      });
    }

    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        trip: {
          summary: { length: 122.8, time: 8_430 },
          legs: [{ ["shape"]: encodePolyline6(LYON_GRENOBLE_TOLL_FREE_COORDS) }],
        },
      }),
    });
  });

  await page.route("https://photon.komoot.io/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ features: [] }),
    }),
  );
};

const nearestHighwayIndex = (point: { lat: number; lon: number }): number => {
  let bestIndex = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  LYON_GRENOBLE_HIGHWAY_COORDS.forEach(([lon, lat], index) => {
    const distance = distanceKmBetween(point, { lat, lon });
    if (distance < bestDistance) {
      bestDistance = distance;
      bestIndex = index;
    }
  });
  return bestIndex;
};

// Valhalla cannot always leave a toll road when both endpoints sit on it: it then returns the
// motorway itself. This mock reproduces that answer for every detour request.
const mockLyonGrenobleMotorwayDetours = async (page: Page) => {
  await page.route(
    /https:\/\/(router\.project-osrm\.org|routing\.openstreetmap\.de)\/.*/,
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          code: "Ok",
          routes: [
            {
              distance: 108_392.5,
              duration: 4_974.5,
              geometry: { coordinates: LYON_GRENOBLE_HIGHWAY_COORDS },
            },
          ],
        }),
      }),
  );

  await page.route("https://valhalla1.openstreetmap.de/route", (route) => {
    const parsedBody = ValhallaRequestBodySchema.safeParse(route.request().postDataJSON());
    const locations = parsedBody.success ? parsedBody.data.locations : [];
    const from = locations[0];
    const to = locations[1];
    if (!from || !to) {
      return route.fulfill({
        status: 400,
        contentType: "application/json",
        body: JSON.stringify({ error: "missing locations" }),
      });
    }

    const startIndex = nearestHighwayIndex(from);
    const endIndex = nearestHighwayIndex(to);
    const coordinates = LYON_GRENOBLE_HIGHWAY_COORDS.slice(
      Math.min(startIndex, endIndex),
      Math.max(startIndex, endIndex) + 1,
    );
    let lengthKm = 0;
    for (let index = 1; index < coordinates.length; index += 1) {
      const previous = coordinates[index - 1];
      const current = coordinates[index];
      if (!previous || !current) continue;
      lengthKm += distanceKmBetween(
        { lat: previous[1], lon: previous[0] },
        { lat: current[1], lon: current[0] },
      );
    }

    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        trip: {
          summary: { length: lengthKm, time: lengthKm * 40 },
          legs: [{ ["shape"]: encodePolyline6(coordinates) }],
        },
      }),
    });
  });

  await page.route("https://photon.komoot.io/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ features: [] }),
    }),
  );
};

test.describe("PeageMap E2E", () => {
  test.beforeEach(async ({ page }) => {
    await mockFuelPriceApi(page);
  });

  test("loads dataset, computes Paris -> Lyon tolls, and renders map markers", async ({ page }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await mockExternalRoutingApis(page);
    await page.goto("/");

    await expect(page.getByText(/579 gares · 16\s?624 tarifs/)).toBeVisible();
    await page.getByRole("button", { name: "Paris → Lyon" }).click();

    await expect(page.getByRole("button", { name: /Direct/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Votre trajet/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Sans péage/ })).toBeVisible();
    await expect(page.getByText("Erreur applicative")).toHaveCount(0);

    // MapLibre DOM markers (A / B / toll pills) must render on the map
    const mapRegion = page.locator(".maplibregl-map");
    await expect(mapRegion.locator(".maplibregl-marker").first()).toBeVisible({ timeout: 15_000 });
    expect(pageErrors).toEqual([]);
  });

  test("toggling Sans péage (tf=1) and Télépéage (tp=1) works and survives page reload", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await mockExternalRoutingApis(page);
    await page.goto("/");

    await page.getByRole("button", { name: "Paris → Lyon" }).click();
    await expect(page.getByRole("button", { name: /Sans péage/ })).toBeVisible();

    await page.getByRole("button", { name: /Sans péage/ }).click();
    await expect(page).toHaveURL(/tf=1/);
    await expect(page.getByText("Erreur applicative")).toHaveCount(0);

    await page.getByRole("button", { name: "0 €", exact: true }).click();
    await expect(page.getByText("Erreur applicative")).toHaveCount(0);

    await page.getByRole("button", { name: /Badge Télépéage/ }).click();
    await expect(page).toHaveURL(/tp=1/);
    await expect(page.getByText(/~2 min\/sortie/)).toBeVisible();

    // Reload directly on URL containing numeric tf=1 and tp=1 params
    await page.reload();
    await expect(page.getByText("Erreur applicative")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Sans péage/ })).toBeVisible();
    await expect(page.getByText(/~2 min\/sortie/)).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test("lists the cheapest fuel stations along the route and marks them on the map", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await mockExternalRoutingApis(page);
    await page.goto("/");

    await page.getByRole("button", { name: "Paris → Lyon" }).click();
    await page.getByRole("button", { name: /Carburant/ }).click();

    await expect(page.getByText(/\d+ stations proches/)).toBeVisible();
    await expect(page.getByText("Prix mini").first()).toBeVisible();

    // Opening a tab brings its panel to the top of the sidebar scroller.
    await expect
      .poll(() => page.locator(".app-scroller").evaluate((el) => el.scrollTop))
      .toBeGreaterThan(0);

    const firstStation = page
      .getByRole("button", { name: /Centrer la carte sur la station/ })
      .first();
    await expect(firstStation).toBeVisible();
    await expect(firstStation).toContainText("Détour court");
    await expect(firstStation).toContainText("1,820");
    await expect(firstStation).toContainText(/\+\d+ km/);
    await expect(firstStation).toContainText(/maj \d\d\/\d\d \d\d:\d\d/);

    await expect(page.getByText("Trop loin")).toHaveCount(0);
    const fuelMarker = page
      .locator(".maplibregl-marker button")
      .filter({ hasText: "1,820" })
      .first();
    await expect(fuelMarker).toBeVisible();

    await firstStation.click();
    const selectedCard = page.locator('[data-fuel-station-id][data-selected="true"]');
    await expect(selectedCard).toHaveCount(1);
    await expect(selectedCard).toContainText("Détour court");
    await expect(fuelMarker).toHaveClass(/ring-2/);

    await page.getByRole("button", { name: "E10", exact: true }).click();
    await expect(page).toHaveURL(/fuel=e10/);
    await expect(page.getByText("1,739 €").first()).toBeVisible();

    await page.reload();
    await page.getByRole("button", { name: /Carburant/ }).click();
    await expect(page.getByRole("button", { name: "E10", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    expect(pageErrors).toEqual([]);
  });

  test("supports profiles, entry/exit editing, Undo button, and Ctrl/Cmd+Z", async ({ page }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await mockExternalRoutingApis(page);
    await page.goto("/");

    await page.getByRole("button", { name: "Paris → Lyon" }).click();
    await expect(page.getByRole("button", { name: "Équilibré" })).toBeVisible();

    await page.getByRole("button", { name: "Équilibré" }).click();
    await expect(page).toHaveURL(/splits=/);

    const undoButtons = page.getByRole("button", { name: "Annuler" });
    await expect(undoButtons).toHaveCount(2);

    const entrySelect = page.getByLabel(/Entrer sur APRR/);
    const initialEntry = await entrySelect.inputValue();
    await entrySelect.selectOption({ index: 2 });
    const changedEntry = await entrySelect.inputValue();
    expect(changedEntry).not.toBe(initialEntry);

    // Undo via map/sidebar button restores the previous entry plaza
    await undoButtons.first().click();
    await expect(entrySelect).toHaveValue(initialEntry);

    // Undo via keyboard shortcut restores pre-Équilibré state (removes splits)
    await page.locator("header h1").click();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(page).not.toHaveURL(/splits=/);
    expect(pageErrors).toEqual([]);
  });

  test("handles malformed URL search params without crashing", async ({ page }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await mockExternalRoutingApis(page);
    await page.goto("/?tf=999&tp=invalid&vc=c99&from=bad");

    await expect(page.getByText("Erreur applicative")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "PeageMap" })).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test("Lyon -> Grenoble keeps the measured hourly cost stable through bypass toggles", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await mockLyonGrenobleRoutingApis(page);
    await mockMapStyleRequests(page);
    await page.goto(LYON_GRENOBLE_URL);

    const closedSectionCard = page.locator("[data-section-id]").filter({ hasText: "11,00 €" });
    await expect(closedSectionCard).toHaveCount(1);
    await expect(closedSectionCard).toContainText("Gain autoroute : +66 min");
    await expect(closedSectionCard).toContainText("10,00 €/h gagnée");
    await expect(closedSectionCard).not.toContainText("~10,00");
    await expect(closedSectionCard).not.toContainText("30,00");

    await closedSectionCard.getByRole("button", { name: "Éviter par nationale" }).click();
    await expect(closedSectionCard).toContainText("Détour réel : +66 min");
    await expect(closedSectionCard).toContainText("10,00 €/h gagnée");

    await closedSectionCard.getByRole("button", { name: "Reprendre l’autoroute" }).click();
    await expect(closedSectionCard).toContainText("Gain autoroute : +66 min");
    await expect(closedSectionCard).toContainText("10,00 €/h gagnée");

    const openBarrierCard = page.locator("[data-section-id]").filter({ hasText: "2,30 €" });
    await expect(openBarrierCard).toHaveCount(1);
    await expect(openBarrierCard).toContainText("Gain autoroute : 0 min");
    await expect(openBarrierCard).not.toContainText("€/h");
    expect(pageErrors).toEqual([]);
  });

  test("refuses a nationale detour that is the motorway itself", async ({ page }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await mockLyonGrenobleMotorwayDetours(page);
    await mockMapStyleRequests(page);
    await page.goto(LYON_GRENOBLE_URL);

    const openBarrierCard = page.locator("[data-section-id]").filter({ hasText: "2,30 €" });
    await expect(openBarrierCard).toHaveCount(1);

    await openBarrierCard.getByRole("button", { name: "Éviter par nationale" }).click();

    await expect(openBarrierCard).toContainText("Détour sans péage introuvable");
    await expect(openBarrierCard).toContainText("2,30 €");
    await expect(openBarrierCard).not.toContainText("0,00 €");
    await expect(
      openBarrierCard.getByRole("button", { name: "Reprendre l’autoroute" }),
    ).toBeVisible();

    const chesnesPill = page.locator('button[title*="Péage Chesnes"]');
    await expect(chesnesPill).toHaveCount(1);
    await expect(chesnesPill).toHaveText(/^2,30\s?€$/);

    expect(pageErrors).toEqual([]);
  });

  test("map interactions keep sidebar selection, popups, and style toggles consistent", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await mockLyonGrenobleRoutingApis(page);
    await mockMapStyleRequests(page);
    await page.goto(LYON_GRENOBLE_URL);

    const mapRegion = page.locator(".maplibregl-map");
    await expect(mapRegion.locator(".maplibregl-marker").first()).toBeVisible({ timeout: 15_000 });

    await page.getByRole("button", { name: /Sorties malines/ }).click();
    await expect(page.locator("[data-section-id]")).toHaveCount(0);

    await mapRegion.locator('button[title*="→ Voreppe"]').click();
    await expect(page.getByRole("button", { name: /Sections \(/ })).toHaveClass(
      /bg-slate-800 text-white/,
    );

    const closedSectionCard = page.locator("[data-section-id]").filter({ hasText: "11,00 €" });
    await expect(closedSectionCard).toHaveClass(/border-sky-400\/80/);

    await closedSectionCard.getByRole("button").first().click();
    await expect(mapRegion.locator('button[title*="→ Voreppe"]')).toHaveClass(/ring-2/);

    await page.getByRole("button", { name: "Classe 2" }).click();
    await expect(mapRegion.locator('button[title*="→ Voreppe"]')).toHaveClass(/ring-2/);

    const openBarrierDot = mapRegion.locator('button[title^="Barrière fixe :"]');
    await expect(openBarrierDot).toHaveCount(1);
    await openBarrierDot.click();
    const popup = page.locator(".maplibregl-popup");
    await expect(popup).toBeVisible();
    await expect(popup).toContainText("Chesnes");

    await page.getByRole("button", { name: "Carte claire" }).click();
    await expect(mapRegion.locator(".maplibregl-marker").first()).toBeVisible();
    await page.getByRole("button", { name: "Carte sombre" }).click();
    await expect(mapRegion.locator(".maplibregl-marker").first()).toBeVisible();

    expect(pageErrors).toEqual([]);
  });

  test("mobile layout keeps map controls and markers clear of the bottom sheet", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await page.setViewportSize({ width: 390, height: 844 });
    await mockLyonGrenobleRoutingApis(page);
    await mockMapStyleRequests(page);
    await page.goto(LYON_GRENOBLE_URL);

    const zoomIn = page.locator(".maplibregl-ctrl-zoom-in");
    await expect(zoomIn).toBeVisible({ timeout: 15_000 });

    const zoomControlHit = await zoomIn.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const target = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return target?.closest(".maplibregl-ctrl-zoom-in") === element;
    });
    expect(zoomControlHit).toBe(true);

    const sheet = page.locator("aside");
    await expect(sheet).toBeVisible();
    const markerOverSheet = await sheet.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const target = document.elementFromPoint(rect.x + rect.width / 2, rect.y + 40);
      return target !== null && target.closest(".maplibregl-marker") !== null;
    });
    expect(markerOverSheet).toBe(false);
    expect(pageErrors).toEqual([]);
  });
});
