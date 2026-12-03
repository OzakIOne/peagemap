import { Fuel, LoaderCircle, Plus, RefreshCw, TriangleAlert } from "lucide-solid";
import { For, Show } from "solid-js";
import {
  FUEL_KIND_META,
  FUEL_KIND_ORDER,
  type FuelKind,
  type FuelPlanSummary,
  type FuelSort,
  type FuelStation,
  type RankedFuelStation,
} from "~/domain/fuel";
import { formatDuration, formatKm, formatPricePerLitre, formatUpdatedAt } from "~/lib/format";

interface FuelTabProps {
  fuel: FuelKind;
  onChangeFuel: (fuel: FuelKind) => void;
  fuelCounts: Record<FuelKind, number>;
  sort: FuelSort;
  onChangeSort: (sort: FuelSort) => void;
  litersTarget: number;
  onChangeLitersTarget: (liters: number) => void;
  ranked: RankedFuelStation[];
  summary: FuelPlanSummary | null;
  isLoading: boolean;
  errorMessage: string | null;
  selectedStationId: string | null;
  onSelectStation: (stationId: string) => void;
  onAddStationAsStop: (station: FuelStation) => void;
  onRetry: () => void;
}

const SORT_OPTIONS: Array<{ id: FuelSort; label: string }> = [
  { id: "value", label: "Compromis" },
  { id: "price", label: "Prix mini" },
  { id: "detour", label: "Au plus près" },
];

const MAX_LISTED_STATIONS = 25;
const ON_ROUTE_KM = 0.6;

const detourLabel = (candidate: RankedFuelStation): string =>
  candidate.distanceFromRouteKm <= ON_ROUTE_KM
    ? "sur l’itinéraire"
    : `+${formatKm(candidate.detourKm)} · ${formatDuration(candidate.detourMinutes)}`;

const euros = (amount: number): string => amount.toFixed(2).replace(".", ",");

export const FuelTab = (props: FuelTabProps) => {
  const listed = () => props.ranked.slice(0, MAX_LISTED_STATIONS);

  return (
    <div class="space-y-2.5 pb-4">
      <div class="flex flex-wrap gap-1">
        <For each={FUEL_KIND_ORDER}>
          {(fuelKind) => {
            const meta = FUEL_KIND_META[fuelKind];
            const count = () => props.fuelCounts[fuelKind];
            const isActive = () => props.fuel === fuelKind;

            return (
              <button
                type="button"
                aria-pressed={isActive()}
                disabled={count() === 0}
                onClick={() => props.onChangeFuel(fuelKind)}
                title={
                  count() === 0
                    ? `Aucune station du trajet ne vend du ${meta.shortLabel}`
                    : `${count()} stations du trajet vendent du ${meta.shortLabel}`
                }
                class={`rounded-lg px-2 py-1 text-[11px] font-semibold transition-colors ${
                  isActive()
                    ? "bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/50"
                    : count() === 0
                      ? "cursor-not-allowed text-slate-600"
                      : "text-slate-400 hover:bg-slate-800/70 hover:text-slate-200"
                }`}
              >
                {meta.shortLabel}
              </button>
            );
          }}
        </For>
      </div>

      <Show when={props.summary}>
        {(summary) => (
          <div class="rounded-xl border border-slate-800/90 bg-slate-900/75 px-2.5 py-2 text-[11px]">
            <div class="flex items-baseline justify-between gap-2">
              <span class="flex items-center gap-1.5 font-semibold text-slate-200">
                <Fuel class="h-3.5 w-3.5 shrink-0 text-amber-400" />
                {summary().stationCount} stations proches
              </span>
              <span class="tabular-nums text-slate-400">
                moy. {formatPricePerLitre(summary().averagePriceEurPerLitre)}
              </span>
            </div>
            <div class="mt-1 flex items-baseline justify-between gap-2 tabular-nums">
              <span class="text-xs font-bold text-emerald-300">
                dès {formatPricePerLitre(summary().cheapestPriceEurPerLitre)}
              </span>
              <Show when={summary().savingsVsAverageEur >= 0.5}>
                <span class="text-[10px] text-slate-400">
                  {euros(summary().savingsVsAverageEur)} € sur {props.litersTarget} L
                </span>
              </Show>
            </div>
          </div>
        )}
      </Show>

      <div class="grid grid-cols-3 gap-1 rounded-xl border border-slate-800 bg-slate-900/80 p-1">
        <For each={SORT_OPTIONS}>
          {(option) => (
            <button
              type="button"
              onClick={() => props.onChangeSort(option.id)}
              class={`rounded-lg px-1.5 py-1.5 text-[11px] font-semibold transition-colors ${
                props.sort === option.id
                  ? "bg-slate-800 text-white shadow-sm"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {option.label}
            </button>
          )}
        </For>
      </div>

      <div class="flex items-center gap-2 px-0.5">
        <span class="shrink-0 text-[10px] text-slate-400">
          Plein{" "}
          <span class="font-semibold tabular-nums text-slate-200">{props.litersTarget} L</span>
        </span>
        <input
          type="range"
          aria-label="Plein de référence en litres"
          min="20"
          max="80"
          step="5"
          value={props.litersTarget}
          onInput={(event) => props.onChangeLitersTarget(Number(event.currentTarget.value))}
          class="h-1 w-full accent-amber-400"
        />
      </div>

      <Show when={props.isLoading}>
        <div class="flex items-center gap-2 rounded-xl border border-slate-800/90 bg-slate-900/60 p-3 text-[11px] text-slate-400">
          <LoaderCircle class="h-3.5 w-3.5 animate-spin text-amber-400" />
          Recherche des prix du carburant autour de l’itinéraire…
        </div>
      </Show>

      <Show when={props.errorMessage}>
        {(message) => (
          <div class="space-y-2 rounded-xl border border-rose-500/40 bg-rose-950/25 p-3 text-[11px] text-rose-200">
            <div class="flex items-start gap-1.5">
              <TriangleAlert class="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{message()}</span>
            </div>
            <button
              type="button"
              onClick={() => props.onRetry()}
              class="flex items-center gap-1.5 rounded-lg bg-rose-500/20 px-2 py-1 font-semibold text-rose-100 transition-colors hover:bg-rose-500/30"
            >
              <RefreshCw class="h-3 w-3" />
              Réessayer
            </button>
          </div>
        )}
      </Show>

      <Show when={!props.isLoading && !props.errorMessage && props.ranked.length === 0}>
        <p class="rounded-xl border border-slate-800/90 bg-slate-900/60 p-3 text-[11px] text-slate-400">
          Aucune station ne vend ce carburant à proximité de l’itinéraire. Change de carburant ou
          d’itinéraire.
        </p>
      </Show>

      <div class="space-y-2">
        <For each={listed()}>
          {(candidate, index) => {
            const isSelected = () => props.selectedStationId === candidate.station.id;
            const updatedLabel = () => formatUpdatedAt(candidate.station.updatedAt[candidate.fuel]);
            const isCheapest = () => props.summary?.cheapestStationId === candidate.station.id;
            const isBestValue = () => props.summary?.bestValueStationId === candidate.station.id;

            return (
              <div
                data-fuel-station-id={candidate.station.id}
                data-selected={isSelected() ? "true" : "false"}
                class={`rounded-xl border p-2.5 transition-[border-color,background-color] duration-150 ${
                  isSelected()
                    ? "border-amber-400/80 bg-amber-950/25"
                    : "border-slate-800/90 bg-slate-900/65 hover:border-slate-700"
                }`}
              >
                <div class="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => props.onSelectStation(candidate.station.id)}
                    aria-label={`Centrer la carte sur la station de ${candidate.station.city}`}
                    class="flex min-w-0 flex-1 items-start gap-2 text-left"
                  >
                    <span
                      class={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold tabular-nums ${
                        index() === 0
                          ? "bg-emerald-500/25 text-emerald-200 ring-1 ring-emerald-400/50"
                          : "bg-slate-800 text-slate-300"
                      }`}
                    >
                      {index() + 1}
                    </span>

                    <div class="min-w-0 flex-1">
                      <div class="flex flex-wrap items-center gap-1.5">
                        <span class="truncate text-xs font-semibold text-slate-100">
                          {candidate.station.city}
                        </span>
                        <Show when={isCheapest()}>
                          <span class="rounded bg-emerald-500/20 px-1.5 py-0.25 text-[10px] font-semibold text-emerald-300">
                            Prix mini
                          </span>
                        </Show>
                        <Show when={isBestValue()}>
                          <span class="rounded bg-amber-500/20 px-1.5 py-0.25 text-[10px] font-semibold text-amber-200">
                            Compromis
                          </span>
                        </Show>
                      </div>

                      <div class="truncate text-[10px] text-slate-400">
                        {candidate.station.address || candidate.station.postcode}
                      </div>

                      <div class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] tabular-nums text-slate-400">
                        <span title="Détour aller-retour depuis l’itinéraire">
                          {detourLabel(candidate)}
                        </span>
                        <span>· à {formatKm(candidate.distanceAlongRouteKm)} du départ</span>
                        <Show when={updatedLabel()}>
                          {(label) => (
                            <span title="Dernière mise à jour du prix par la station">
                              · maj {label()}
                            </span>
                          )}
                        </Show>
                      </div>
                    </div>

                    <div class="shrink-0 text-right tabular-nums">
                      <div class="text-sm font-bold text-amber-200">
                        {formatPricePerLitre(candidate.priceEurPerLitre)}
                        <span class="text-[10px] font-medium text-slate-500">/L</span>
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => props.onAddStationAsStop(candidate.station)}
                    title="Ajouter cette station comme étape de l’itinéraire"
                    class="mt-0.5 flex shrink-0 items-center gap-1 rounded-lg border border-slate-700/80 px-1.5 py-1 text-[10px] font-semibold text-slate-300 transition-[background-color,border-color,color,transform] duration-150 hover:border-sky-500/60 hover:bg-sky-500/15 hover:text-sky-200 active:scale-[0.97]"
                  >
                    <Plus class="h-3 w-3" />
                    Étape
                  </button>
                </div>
              </div>
            );
          }}
        </For>
      </div>

      <Show when={props.ranked.length > MAX_LISTED_STATIONS}>
        <p class="text-center text-[10px] text-slate-500">
          {props.ranked.length - MAX_LISTED_STATIONS} autres stations moins intéressantes
        </p>
      </Show>

      <p class="text-center text-[10px] leading-relaxed text-slate-500">
        Prix du flux instantané officiel prix-carburants.gouv.fr. Compromis = prix du plein +
        carburant brûlé par le détour + temps perdu (12 €/h).
      </p>
    </div>
  );
};
