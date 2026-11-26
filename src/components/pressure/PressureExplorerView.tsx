import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDownUp,
  Code2,
  Database,
  Download,
  FileJson,
  FileSpreadsheet,
  Info,
  Loader2,
  MapPin,
  Search,
  SlidersHorizontal,
  Snowflake,
  Sun,
  X,
} from 'lucide-react';
import type {
  CitywidePressurePayload,
  EvaluatedNeighbourhoodPressure,
  LayerToggleState,
  ModelParameters,
  NeighbourhoodPressureDetailPayload,
  SeasonalSimulationMode,
  Three11SeverityFilter,
} from '../../types/pressureExplorer';
import {
  DEFAULT_LAYER_TOGGLES,
  DEFAULT_MODEL_PARAMETERS,
  QUICK_SELECT_NEIGHBOURHOODS,
} from '../../types/pressureExplorer';
import {
  METHODOLOGY_DISCLAIMER_TEXT,
  buildStructuredPressureExportJson,
  downloadCitywideMatrixCsv,
  downloadCombinedSpatialGeoJson,
  downloadSelectedNeighbourhoodStreetCsv,
  downloadStructuredPressureJson,
  evaluateCitywidePressureMatrix,
} from '../../lib/pressureModel';
import { PressureMapPanel } from './PressureMapPanel';
import { ModelWeightDrawer } from './ModelWeightDrawer';
import { JsonSchemaModal } from './JsonSchemaModal';

interface PressureExplorerViewProps {
  isDark: boolean;
  externalOpenWeightsTrigger?: number;
  externalOpenSchemaTrigger?: number;
}

type RankingSortKey =
  | 'composite'
  | 'cars_per_hh'
  | 'ungaraged_pct'
  | 'unreg_gap'
  | 'infill_100'
  | 'three11_100'
  | 'phase1_pct';

type MetricPopupKey =
  | 'kpi_cars'
  | 'kpi_ungaraged'
  | 'kpi_unreg_gap'
  | 'kpi_infill'
  | 'kpi_311'
  | 'kpi_winter_epark'
  | 'col_score'
  | 'col_cars_hh'
  | 'col_ungar_pct'
  | 'col_311_100';

const METRIC_POPUP_EXPLANATIONS: Record<
  MetricPopupKey,
  { title: string; line1: string; line2: string }
> = {
  kpi_cars: {
    title: 'Estimated Personal Cars',
    line1:
      'Estimates how many personal cars, trucks, and vans belong to residents here, along with the average per home and per adult.',
    line2:
      'Why it matters: When people own more vehicles than their driveways and garages can hold, the extra cars have to park on the street.',
  },
  kpi_ungaraged: {
    title: 'Ungaraged Legal Suites & Household/Garage',
    line1:
      'Counts approved basement or garden suites on lots without a garage, and shows how many households share each garage.',
    line2:
      'Why it matters: Renters in suites with no garage almost always park at the curb every night, which fills up street space faster.',
  },
  kpi_unreg_gap: {
    title: 'Estimated Unregistered Suite Gap',
    line1:
      'Shows how many more occupied homes appear in the Census than in City property and suite records, plus unfinished suite permits.',
    line2:
      'Why it matters: Unrecorded suites bring extra drivers and cars that official records miss, explaining why some blocks feel unexpectedly crowded.',
  },
  kpi_infill: {
    title: 'Post-2021 Infill Surge & Contractors',
    line1:
      'Counts new infill homes approved after Edmonton removed parking minimums in May 2021, along with home-based trade businesses.',
    line2:
      'Why it matters: New multi-unit homes with fewer off-street spots and work vans parked at home both add steady daily curb demand.',
  },
  kpi_311: {
    title: 'Weighted 311 Complaints per 100 Homes',
    line1:
      'Measures 311 parking complaints for every 100 homes, giving extra weight to snow-ban tickets and blocked driveways or alleys.',
    line2:
      'Why it matters: High complaint numbers point to streets where crowded parking is already causing headaches for neighbours and city crews.',
  },
  kpi_winter_epark: {
    title: 'Phase 1 Winter Ban & EPark 350m Zone',
    line1:
      'Shows the share of roads cleared first during snow bans and how much of the area sits within a short walk of paid EPark stalls.',
    line2:
      'Why it matters: Snow bans push cars onto side streets overnight, while nearby paid stalls bring daytime drivers looking for free street parking.',
  },
  col_score: {
    title: 'Overall Parking Pressure Score (0–100)',
    line1:
      'Combines vehicle ownership, suites, new infill, winter snow bans, and 311 complaints into one overall score from 0 to 100.',
    line2:
      'Why it matters: Higher scores show which Edmonton neighbourhoods face the tightest everyday competition for legal street parking.',
  },
  col_cars_hh: {
    title: 'Estimated Cars per Household (Cars/HH)',
    line1:
      'Shows the estimated average number of personal vehicles owned by each household in the neighbourhood.',
    line2:
      'Why it matters: Areas with more cars per home put heavier daily pressure on driveways, garages, and front curbs.',
  },
  col_ungar_pct: {
    title: 'Ungaraged Legal Suite Share (Ungar. %)',
    line1:
      'Shows the percentage of residential properties that have an approved secondary suite but no garage on the lot.',
    line2:
      'Why it matters: A higher percentage means more two-household properties depend directly on the street for overnight parking.',
  },
  col_311_100: {
    title: 'Weighted 311 Complaints per 100 Homes (311/100)',
    line1:
      'Shows the severity-weighted score of 311 parking complaints for every 100 residential lots in the neighbourhood.',
    line2:
      'Why it matters: Measuring per 100 homes lets you fairly compare where parking problems happen most often across small and large areas.',
  },
};

export const PressureExplorerView: React.FC<PressureExplorerViewProps> = ({
  isDark,
  externalOpenWeightsTrigger = 0,
  externalOpenSchemaTrigger = 0,
}) => {
  const [citywidePayload, setCitywidePayload] = useState<CitywidePressurePayload | null>(null);
  const [loadingCitywide, setLoadingCitywide] = useState<boolean>(true);
  const [citywideError, setCitywideError] = useState<string | null>(null);

  const [selectedNbhdId, setSelectedNbhdId] = useState<string>('');
  const [detail, setDetail] = useState<NeighbourhoodPressureDetailPayload | null>(null);
  const [loadingDetail, setLoadingDetail] = useState<boolean>(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [modelParams, setModelParams] = useState<ModelParameters>(DEFAULT_MODEL_PARAMETERS);
  const [seasonalMode, setSeasonalMode] =
    useState<SeasonalSimulationMode>('year_round_baseline');
  const [severityFilter, setSeverityFilter] = useState<Three11SeverityFilter>('all');
  const [layerToggles, setLayerToggles] = useState<LayerToggleState>(DEFAULT_LAYER_TOGGLES);

  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [schemaModalOpen, setSchemaModalOpen] = useState<boolean>(false);
  const [sourcesExpanded, setSourcesExpanded] = useState<boolean>(false);

  // Top autocomplete search state
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [searchDropdownOpen, setSearchDropdownOpen] = useState<boolean>(false);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);

  // Ranking table filter & sort state
  const [tableFilter, setTableFilter] = useState<string>('');
  const [sortKey, setSortKey] = useState<RankingSortKey>('composite');
  const [sortAsc, setSortAsc] = useState<boolean>(false);

  // Metric plain-language explanation pop-up state
  const [activePopup, setActivePopup] = useState<{
    key: MetricPopupKey;
    left: number;
    top: number;
    placeBelow: boolean;
    pinned: boolean;
  } | null>(null);

  const openMetricPopup = useCallback(
    (key: MetricPopupKey, el: HTMLElement, pin = false) => {
      const rect = el.getBoundingClientRect();
      const popupWidth = 304;
      const half = popupWidth / 2;
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const clampedCenter = Math.min(vw - half - 12, Math.max(half + 12, rect.left + rect.width / 2));
      const placeBelow = rect.top < 135;
      setActivePopup((prev) => {
        if (pin && prev?.key === key && prev.pinned) {
          return null;
        }
        return {
          key,
          left: clampedCenter,
          top: placeBelow ? rect.bottom + 8 : rect.top - 8,
          placeBelow,
          pinned: pin || Boolean(prev?.key === key && prev.pinned),
        };
      });
    },
    []
  );

  const closeMetricPopupIfUnpinned = useCallback((key: MetricPopupKey) => {
    setActivePopup((prev) => (prev && prev.key === key && !prev.pinned ? null : prev));
  }, []);

  useEffect(() => {
    if (!activePopup?.pinned) return;
    const onDocDown = () => setActivePopup(null);
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActivePopup(null);
    };
    document.addEventListener('mousedown', onDocDown);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      document.removeEventListener('keydown', onEsc);
    };
  }, [activePopup?.pinned]);

  useEffect(() => {
    if (externalOpenWeightsTrigger > 0) setDrawerOpen(true);
  }, [externalOpenWeightsTrigger]);

  useEffect(() => {
    if (externalOpenSchemaTrigger > 0) setSchemaModalOpen(true);
  }, [externalOpenSchemaTrigger]);

  // Close autocomplete dropdown on outside click
  useEffect(() => {
    const handleDocClick = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleDocClick);
    return () => document.removeEventListener('mousedown', handleDocClick);
  }, []);

  // 1. Fetch Citywide 12-Endpoint Matrix on startup
  useEffect(() => {
    let cancelled = false;
    setLoadingCitywide(true);
    setCitywideError(null);

    (async () => {
      try {
        const res = await fetch('/api/pressure/citywide');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data: CitywidePressurePayload = await res.json();
        if (cancelled) return;
        setCitywidePayload(data);

        // Default initial selection to Garneau (or Ritchie / first top-ranked neighbourhood)
        const garneau = data.neighbourhoods.find(
          (n) => n.neighbourhood_name.toUpperCase() === 'GARNEAU' || n.neighbourhood_id === '3200'
        );
        const ritchie = data.neighbourhoods.find(
          (n) => n.neighbourhood_name.toUpperCase() === 'RITCHIE'
        );
        const initial = garneau || ritchie || data.neighbourhoods[0];
        if (initial) {
          setSelectedNbhdId(initial.neighbourhood_id);
        }
      } catch (err) {
        if (!cancelled) {
          setCitywideError(
            `Unable to load live City of Edmonton open data (${(err as Error).message}).`
          );
        }
      } finally {
        if (!cancelled) setLoadingCitywide(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  // 2. Fetch Street-by-Street Parcels, Infill Permits & Geotagged 311 Points when neighbourhood changes
  useEffect(() => {
    if (!selectedNbhdId) return;
    let cancelled = false;
    setLoadingDetail(true);
    setDetailError(null);

    (async () => {
      try {
        const res = await fetch(
          `/api/pressure/neighbourhood/${encodeURIComponent(selectedNbhdId)}`
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const payload: NeighbourhoodPressureDetailPayload = await res.json();
        if (!cancelled) {
          setDetail(payload);
        }
      } catch (err) {
        if (!cancelled) {
          setDetailError(
            `Could not load street-level parcel & 311 markers (${(err as Error).message}).`
          );
        }
      } finally {
        if (!cancelled) setLoadingDetail(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [selectedNbhdId]);

  // 3. Dynamically evaluate Modules A, D & F in real time whenever sliders or Seasonal Mode change
  const evaluatedList: EvaluatedNeighbourhoodPressure[] = useMemo(() => {
    if (!citywidePayload) return [];
    return evaluateCitywidePressureMatrix(
      citywidePayload.neighbourhoods,
      modelParams,
      seasonalMode
    );
  }, [citywidePayload, modelParams, seasonalMode]);

  const selectedNbhd = useMemo(
    () =>
      evaluatedList.find((n) => n.neighbourhood_id === selectedNbhdId) ||
      evaluatedList[0] ||
      null,
    [evaluatedList, selectedNbhdId]
  );

  // Autocomplete search matches
  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return evaluatedList.slice(0, 10);
    return evaluatedList
      .filter(
        (n) =>
          n.descriptive_name.toLowerCase().includes(q) ||
          n.neighbourhood_name.toLowerCase().includes(q) ||
          n.ward_name.toLowerCase().includes(q) ||
          n.neighbourhood_id.toLowerCase().includes(q) ||
          (q.includes('oliver') && n.neighbourhood_id === '1151')
      )
      .slice(0, 12);
  }, [evaluatedList, searchQuery]);

  // Sorted & filtered Citywide Ranking Table rows
  const tableRows = useMemo(() => {
    const q = tableFilter.trim().toLowerCase();
    const filtered = q
      ? evaluatedList.filter(
          (n) =>
            n.descriptive_name.toLowerCase().includes(q) ||
            n.neighbourhood_name.toLowerCase().includes(q) ||
            n.ward_name.toLowerCase().includes(q) ||
            n.neighbourhood_category.toLowerCase().includes(q)
        )
      : [...evaluatedList];

    const getSortMetric = (n: EvaluatedNeighbourhoodPressure): number => {
      switch (sortKey) {
        case 'cars_per_hh':
          return n.est_cars_per_household;
        case 'ungaraged_pct':
          return n.ungaraged_suite_pct;
        case 'unreg_gap':
          return n.estimated_unregistered_suite_gap;
        case 'infill_100':
          return n.infill_units_per_100_homes;
        case 'three11_100':
          return n.weighted_311_per_100_homes;
        case 'phase1_pct':
          return n.phase_1_curb_loss_pct;
        case 'composite':
        default:
          return n.composite_parking_pressure_score;
      }
    };

    filtered.sort((a, b) => {
      const diff = getSortMetric(b) - getSortMetric(a);
      return sortAsc ? -diff : diff;
    });

    return filtered;
  }, [evaluatedList, tableFilter, sortKey, sortAsc]);

  const handleSortClick = (key: RankingSortKey) => {
    if (sortKey === key) {
      setSortAsc((prev) => !prev);
    } else {
      setSortKey(key);
      setSortAsc(false);
    }
  };

  const handleSelectNbhd = useCallback((id: string) => {
    setSelectedNbhdId(id);
    setSearchDropdownOpen(false);
    setSearchQuery('');
  }, []);

  const handleQuickSelect = (matchNames: string[], fallbackId?: string) => {
    const found = evaluatedList.find((n) => {
      const uName = n.neighbourhood_name.toUpperCase();
      const uDesc = n.descriptive_name.toUpperCase();
      return (
        matchNames.some((m) => uName.includes(m) || uDesc.includes(m)) ||
        (fallbackId && n.neighbourhood_id === fallbackId)
      );
    });
    if (found) {
      handleSelectNbhd(found.neighbourhood_id);
    }
  };

  const toggleLayer = (key: keyof LayerToggleState) => {
    setLayerToggles((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // Build live Structured Export JSON (Step 6 v1.1.0)
  const liveStructuredExport = useMemo(() => {
    if (!citywidePayload || evaluatedList.length === 0) return null;
    return buildStructuredPressureExportJson({
      citywidePayload,
      evaluatedList,
      selectedNbhd,
      selectedDetail:
        detail && selectedNbhd && detail.neighbourhood_id === selectedNbhd.neighbourhood_id
          ? detail
          : null,
      modelParams,
      seasonalMode,
    });
  }, [citywidePayload, evaluatedList, selectedNbhd, detail, modelParams, seasonalMode]);

  return (
    <div className="flex-1 flex flex-col">
      {/* Error Alert Banner */}
      {(citywideError || detailError) && (
        <div
          role="alert"
          className="bg-white dark:bg-[#193A5A] border-b border-[#DC2626] px-4 sm:px-6 py-2.5 text-xs sm:text-sm text-[#89231D] dark:text-[#F9D41B] flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0 text-[#DC2626] dark:text-[#F9D41B]" />
          <span className="font-medium">{citywideError || detailError}</span>
        </div>
      )}

      {/* STEP 5: Top Search, Quick-Select, Seasonal Mode, Severity Filter & Layer Toggles Bar */}
      <section
        aria-label="Neighbourhood search, simulation mode, and map layer controls"
        className="bg-white dark:bg-[#193A5A] border-b border-[#DDE3E6] dark:border-[#1F4480] px-4 sm:px-6 py-3 space-y-2.5"
      >
        {/* Row 1: Search + Quick-Select Presets + Seasonal Switch + Model Weights */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Instant Autocomplete Search */}
          <div ref={searchBoxRef} className="relative w-full sm:w-72 md:w-80">
            <div className="relative flex items-center">
              <Search
                className="w-4 h-4 text-[#4B636E] dark:text-[#94A3B8] absolute left-3 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchQuery}
                onFocus={() => setSearchDropdownOpen(true)}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchDropdownOpen(true);
                }}
                placeholder={
                  selectedNbhd
                    ? `Selected: ${selectedNbhd.descriptive_name} (Search…)`
                    : 'Search Edmonton neighbourhood…'
                }
                aria-label="Search Edmonton residential neighbourhoods"
                className="w-full min-h-[38px] pl-9 pr-8 py-1.5 text-xs font-medium rounded-md border border-[#C7D0D4] dark:border-[#1F4480] bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-white placeholder:text-[#4B636E] dark:placeholder:text-[#94A3B8]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search text"
                  className="absolute right-2 p-1 text-[#4B636E] dark:text-[#94A3B8] hover:text-[#0E2730] dark:hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {searchDropdownOpen && searchMatches.length > 0 && (
              <div className="absolute left-0 right-0 mt-1 max-h-72 overflow-y-auto bg-white dark:bg-[#193A5A] border border-[#C7D0D4] dark:border-[#0081BC] rounded-md shadow-lg z-[650] py-1 text-xs">
                {searchMatches.map((m) => (
                  <button
                    key={m.neighbourhood_id}
                    type="button"
                    onClick={() => handleSelectNbhd(m.neighbourhood_id)}
                    className="w-full px-3 py-2 text-left hover:bg-[#F4F2F1] dark:hover:bg-[#0E2730] flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-[#0E2730] dark:text-white truncate">
                        {m.descriptive_name}
                      </div>
                      <div className="text-[11px] text-[#4B636E] dark:text-[#94A3B8] truncate">
                        {m.ward_name} Ward · {m.neighbourhood_category}
                      </div>
                    </div>
                    <span className="font-mono tabular-nums font-bold text-[#005087] dark:text-[#7DD3FC] shrink-0">
                      #{m.rank} · {m.composite_parking_pressure_score.toFixed(1)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Quick-Select Neighbourhood Buttons */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold text-[#4B636E] dark:text-[#94A3B8] mr-0.5">
              Quick Focus:
            </span>
            {QUICK_SELECT_NEIGHBOURHOODS.map((preset) => {
              const isCurrent =
                selectedNbhd &&
                (preset.matchNames.some(
                  (m) =>
                    selectedNbhd.neighbourhood_name.toUpperCase().includes(m) ||
                    selectedNbhd.descriptive_name.toUpperCase().includes(m)
                ) ||
                  selectedNbhd.neighbourhood_id === preset.fallbackId);

              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => handleQuickSelect(preset.matchNames, preset.fallbackId)}
                  className={`min-h-[32px] px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                    isCurrent
                      ? 'bg-[#005087] border-[#005087] text-white'
                      : 'bg-[#F4F2F1] dark:bg-[#0E2730] border-[#C7D0D4] dark:border-[#1F4480] text-[#0E2730] dark:text-[#F4F2F1] hover:bg-[#ECEFF0] dark:hover:bg-[#1F4480]'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          {/* Right Controls: Seasonal Mode Switch + Model Weights Button */}
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Seasonal parking check mode"
              className="inline-flex items-center p-0.5 rounded-md border border-[#C7D0D4] dark:border-[#1F4480] bg-[#F4F2F1] dark:bg-[#0E2730] text-xs"
            >
              <button
                type="button"
                aria-pressed={seasonalMode === 'year_round_baseline'}
                onClick={() => setSeasonalMode('year_round_baseline')}
                className={`min-h-[32px] px-2.5 py-1 inline-flex items-center gap-1.5 font-semibold rounded transition-colors whitespace-nowrap cursor-pointer ${
                  seasonalMode === 'year_round_baseline'
                    ? 'bg-[#005087] text-white'
                    : 'text-[#0E2730] dark:text-[#F4F2F1]'
                }`}
              >
                <Sun className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Normal Days</span>
              </button>
              <button
                type="button"
                aria-pressed={seasonalMode === 'active_winter_snow_ban'}
                onClick={() => setSeasonalMode('active_winter_snow_ban')}
                className={`min-h-[32px] px-2.5 py-1 inline-flex items-center gap-1.5 font-semibold rounded transition-colors whitespace-nowrap cursor-pointer ${
                  seasonalMode === 'active_winter_snow_ban'
                    ? 'bg-[#DC2626] text-white'
                    : 'text-[#0E2730] dark:text-[#F4F2F1]'
                }`}
              >
                <Snowflake className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Snow Ban Day</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="min-h-[36px] px-3 py-1.5 inline-flex items-center gap-1.5 text-xs font-semibold rounded-md border border-[#C7D0D4] dark:border-[#0081BC] bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-white hover:bg-[#ECEFF0] dark:hover:bg-[#1F4480] whitespace-nowrap cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#0081BC]" aria-hidden="true" />
              <span>Adjust Weights</span>
            </button>
          </div>
        </div>

        {/* Row 2: 7 Layer Toggles + 311 Severity Filter */}
        <div className="pt-2 border-t border-[#ECEFF0] dark:border-[#1F4480] flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { key: 'heatMap', label: 'Heat Map' },
                { key: 'winterPhase1Ban', label: 'Main Road Snow Routes (Phase 1)' },
                { key: 'winterPhase2Ban', label: 'Side-Street Snow Routes (Phase 2)' },
                { key: 'three11Complaints', label: '311 Parking Calls' },
                { key: 'post2021InfillPermits', label: 'New Infill (Since 2021)' },
                { key: 'epark350mSpillover', label: 'Paid Parking Walk Zone (350m)' },
                { key: 'verifiedLegalSuites', label: 'Approved Legal Suites' },
              ] as const
            ).map((layer) => {
              const active =
                layer.key === 'winterPhase2Ban'
                  ? layerToggles.winterPhase2Ban || seasonalMode === 'active_winter_snow_ban'
                  : layerToggles[layer.key];

              return (
                <button
                  key={layer.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleLayer(layer.key)}
                  className={`min-h-[30px] px-2.5 py-1 text-[11px] font-semibold rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-[#193A5A] dark:bg-[#005087] border-[#193A5A] dark:border-[#0081BC] text-white'
                      : 'bg-white dark:bg-[#0E2730] border-[#C7D0D4] dark:border-[#1F4480] text-[#4B636E] dark:text-[#94A3B8] hover:text-[#0E2730] dark:hover:text-white'
                  }`}
                >
                  {layer.label}
                </button>
              );
            })}
          </div>

          {/* 311 Severity Filter */}
          <div className="flex items-center gap-1.5 text-xs">
            <label
              htmlFor="three11-severity-select"
              className="text-[11px] font-semibold text-[#4B636E] dark:text-[#94A3B8] whitespace-nowrap"
            >
              311 Calls:
            </label>
            <select
              id="three11-severity-select"
              value={severityFilter}
              onChange={(e) => setSeverityFilter(e.target.value as Three11SeverityFilter)}
              className="min-h-[30px] px-2.5 py-1 text-xs font-semibold rounded-md border border-[#C7D0D4] dark:border-[#1F4480] bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-white cursor-pointer"
            >
              <option value="all">All 311 Parking Calls</option>
              <option value="high_severity_only">
                Urgent Only: Snow Bans &amp; Blocked Driveways
              </option>
            </select>
          </div>
        </div>
      </section>

      {/* Initial Loading Skeleton */}
      {loadingCitywide ? (
        <div className="flex-1 flex flex-col items-center justify-center p-12 gap-3 text-center">
          <Loader2 className="w-7 h-7 animate-spin text-[#005087] dark:text-[#38BDF8]" />
          <div className="text-sm font-bold text-[#0E2730] dark:text-white">
            Loading Live City of Edmonton Open Data…
          </div>
          <p className="max-w-lg text-xs text-[#4B636E] dark:text-[#94A3B8]">
            Combining the 2021 Census, 356k+ home records, suite and infill permits, home-based
            trade licences, 291k+ 311 parking calls, paid parking walking zones, and winter snow routes.
          </p>
        </div>
      ) : (
        /* Main Split Analytical Workspace */
        <div className="flex-1 grid grid-cols-1 xl:grid-cols-12 gap-4 p-4 sm:px-6">
          {/* LEFT / MAIN PANEL: Interactive Leaflet Map + One-Click Download Suite */}
          <div className="xl:col-span-7 flex flex-col gap-3 min-w-0">
            <div className="flex-1 min-h-[540px]">
              <PressureMapPanel
                isDark={isDark}
                evaluatedList={evaluatedList}
                epark350mPolygons={citywidePayload?.epark350mPolygons || []}
                selectedNbhd={selectedNbhd}
                detail={detail}
                loadingDetail={loadingDetail}
                layerToggles={layerToggles}
                severityFilter={severityFilter}
                seasonalMode={seasonalMode}
                modelParams={modelParams}
                onSelectNeighbourhood={handleSelectNbhd}
              />
            </div>

            {/* One-Click Download Bar & JSON Schema Inspector */}
            <div className="bg-white dark:bg-[#193A5A] border border-[#DDE3E6] dark:border-[#1F4480] rounded-md p-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!liveStructuredExport}
                  onClick={() =>
                    liveStructuredExport && downloadStructuredPressureJson(liveStructuredExport)
                  }
                  className="min-h-[36px] px-3 py-1.5 inline-flex items-center gap-1.5 text-xs font-semibold rounded-md bg-[#005087] hover:bg-[#0071AD] disabled:opacity-50 text-white cursor-pointer"
                >
                  <FileJson className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Download Full Data (.JSON)</span>
                </button>

                <button
                  type="button"
                  disabled={evaluatedList.length === 0}
                  onClick={() => downloadCitywideMatrixCsv(evaluatedList)}
                  className="min-h-[36px] px-3 py-1.5 inline-flex items-center gap-1.5 text-xs font-semibold rounded-md border border-[#C7D0D4] dark:border-[#0081BC] bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-white hover:bg-[#ECEFF0] dark:hover:bg-[#1F4480] cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 shrink-0 text-[#005087] dark:text-[#7DD3FC]" />
                  <span>All Neighbourhoods Table (.CSV)</span>
                </button>

                <button
                  type="button"
                  disabled={!detail}
                  onClick={() =>
                    detail && downloadSelectedNeighbourhoodStreetCsv(detail, modelParams)
                  }
                  className="min-h-[36px] px-3 py-1.5 inline-flex items-center gap-1.5 text-xs font-semibold rounded-md border border-[#C7D0D4] dark:border-[#0081BC] bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-white hover:bg-[#ECEFF0] dark:hover:bg-[#1F4480] disabled:opacity-50 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 shrink-0 text-[#005087] dark:text-[#7DD3FC]" />
                  <span>Lots &amp; 311 Calls (.CSV)</span>
                </button>

                <button
                  type="button"
                  disabled={!detail || !selectedNbhd}
                  onClick={() =>
                    detail &&
                    selectedNbhd &&
                    downloadCombinedSpatialGeoJson(selectedNbhd, detail)
                  }
                  className="min-h-[36px] px-3 py-1.5 inline-flex items-center gap-1.5 text-xs font-semibold rounded-md border border-[#C7D0D4] dark:border-[#0081BC] bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-white hover:bg-[#ECEFF0] dark:hover:bg-[#1F4480] disabled:opacity-50 cursor-pointer"
                >
                  <MapPin className="w-3.5 h-3.5 shrink-0 text-[#027648] dark:text-[#6EE7B7]" />
                  <span>Map Shapes (.GeoJSON)</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => setSchemaModalOpen(true)}
                className="min-h-[36px] px-3 py-1.5 inline-flex items-center gap-1.5 text-xs font-semibold rounded-md border border-[#C7D0D4] dark:border-[#1F4480] bg-white dark:bg-[#0E2730] text-[#005087] dark:text-[#7DD3FC] hover:bg-[#F4F2F1] dark:hover:bg-[#1F4480] cursor-pointer"
              >
                <Code2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Data Format</span>
              </button>
            </div>
          </div>

          {/* RIGHT PANEL: Selected Neighbourhood KPI Cards + Citywide Ranking Table */}
          <div className="xl:col-span-5 flex flex-col gap-3 min-w-0">
            {/* Selected Neighbourhood Diagnostic Summary & 6 Module KPI Cards */}
            {selectedNbhd && (
              <section
                aria-label="Selected neighbourhood parking pressure KPIs"
                className="bg-white dark:bg-[#193A5A] border border-[#DDE3E6] dark:border-[#1F4480] rounded-md p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-3 border-b border-[#ECEFF0] dark:border-[#1F4480] pb-2.5">
                  <div>
                    <h2 className="text-base sm:text-lg font-bold text-[#0E2730] dark:text-white leading-tight">
                      {selectedNbhd.descriptive_name}
                    </h2>
                    <div className="text-xs text-[#4B636E] dark:text-[#94A3B8] mt-0.5">
                      {selectedNbhd.ward_name} Ward · {selectedNbhd.neighbourhood_category} · Pop.{' '}
                      <span className="font-mono tabular-nums">
                        {selectedNbhd.population_2021.toLocaleString()}
                      </span>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <div className="font-mono tabular-nums text-2xl font-bold text-[#005087] dark:text-[#38BDF8] leading-none">
                      {selectedNbhd.composite_parking_pressure_score.toFixed(1)}
                    </div>
                    <div className="font-mono tabular-nums text-[11px] font-semibold text-[#4B636E] dark:text-[#94A3B8] mt-1">
                      Rank #{selectedNbhd.rank} of {evaluatedList.length}
                    </div>
                  </div>
                </div>

                {/* 6 Module KPI Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                  {/* KPI 1: Module A Fleet */}
                  <div
                    tabIndex={0}
                    onMouseEnter={(e) => openMetricPopup('kpi_cars', e.currentTarget)}
                    onMouseLeave={() => closeMetricPopupIfUnpinned('kpi_cars')}
                    onFocus={(e) => openMetricPopup('kpi_cars', e.currentTarget)}
                    onBlur={() => closeMetricPopupIfUnpinned('kpi_cars')}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => openMetricPopup('kpi_cars', e.currentTarget, true)}
                    className="p-2.5 rounded border border-[#DDE3E6] dark:border-[#1F4480] hover:border-[#0081BC] dark:hover:border-[#38BDF8] bg-[#F4F2F1]/60 dark:bg-[#0E2730]/60 transition-colors cursor-help"
                  >
                    <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-[#4B636E] dark:text-[#94A3B8]">
                      <span>Est. Personal Cars</span>
                      <Info className="w-3 h-3 shrink-0 text-[#0081BC] opacity-80" aria-hidden="true" />
                    </div>
                    <div className="font-mono tabular-nums text-base font-bold text-[#0E2730] dark:text-white mt-0.5">
                      {selectedNbhd.est_total_personal_cars.toLocaleString()}
                    </div>
                    <div className="font-mono tabular-nums text-[11px] text-[#4B636E] dark:text-[#CBD5E1] mt-0.5">
                      {selectedNbhd.est_cars_per_household.toFixed(2)}/HH ·{' '}
                      {selectedNbhd.est_cars_per_adult.toFixed(2)}/adult
                    </div>
                  </div>

                  {/* KPI 2: Module B Ungaraged Suites & Household/Garage */}
                  <div
                    tabIndex={0}
                    onMouseEnter={(e) => openMetricPopup('kpi_ungaraged', e.currentTarget)}
                    onMouseLeave={() => closeMetricPopupIfUnpinned('kpi_ungaraged')}
                    onFocus={(e) => openMetricPopup('kpi_ungaraged', e.currentTarget)}
                    onBlur={() => closeMetricPopupIfUnpinned('kpi_ungaraged')}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => openMetricPopup('kpi_ungaraged', e.currentTarget, true)}
                    className="p-2.5 rounded border border-[#DDE3E6] dark:border-[#1F4480] hover:border-[#0081BC] dark:hover:border-[#38BDF8] bg-[#F4F2F1]/60 dark:bg-[#0E2730]/60 transition-colors cursor-help"
                  >
                    <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-[#4B636E] dark:text-[#94A3B8]">
                      <span>Ungaraged Legal Suites</span>
                      <Info className="w-3 h-3 shrink-0 text-[#0081BC] opacity-80" aria-hidden="true" />
                    </div>
                    <div className="font-mono tabular-nums text-base font-bold text-[#0E2730] dark:text-white mt-0.5">
                      {selectedNbhd.ungaraged_suites.toLocaleString()}{' '}
                      <span className="text-xs font-semibold text-[#EA580C]">
                        ({selectedNbhd.ungaraged_suite_pct.toFixed(1)}%)
                      </span>
                    </div>
                    <div className="font-mono tabular-nums text-[11px] text-[#4B636E] dark:text-[#CBD5E1] mt-0.5">
                      Household/Garage: {selectedNbhd.households_per_garage.toFixed(2)}
                    </div>
                  </div>

                  {/* KPI 3: Module B Unregistered Suite Gap */}
                  <div
                    tabIndex={0}
                    onMouseEnter={(e) => openMetricPopup('kpi_unreg_gap', e.currentTarget)}
                    onMouseLeave={() => closeMetricPopupIfUnpinned('kpi_unreg_gap')}
                    onFocus={(e) => openMetricPopup('kpi_unreg_gap', e.currentTarget)}
                    onBlur={() => closeMetricPopupIfUnpinned('kpi_unreg_gap')}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => openMetricPopup('kpi_unreg_gap', e.currentTarget, true)}
                    className="p-2.5 rounded border border-[#DDE3E6] dark:border-[#1F4480] hover:border-[#0081BC] dark:hover:border-[#38BDF8] bg-[#F4F2F1]/60 dark:bg-[#0E2730]/60 transition-colors cursor-help"
                  >
                    <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-[#4B636E] dark:text-[#94A3B8]">
                      <span>Est. Unregistered Gap</span>
                      <Info className="w-3 h-3 shrink-0 text-[#0081BC] opacity-80" aria-hidden="true" />
                    </div>
                    <div className="font-mono tabular-nums text-base font-bold text-[#0E2730] dark:text-white mt-0.5">
                      {selectedNbhd.estimated_unregistered_suite_gap.toLocaleString()}
                    </div>
                    <div className="font-mono tabular-nums text-[11px] text-[#4B636E] dark:text-[#CBD5E1] mt-0.5">
                      {selectedNbhd.stalled_suite_permits} stalled ·{' '}
                      {detail && detail.neighbourhood_id === selectedNbhd.neighbourhood_id
                        ? `${detail.high_risk_unregistered_parcel_count} high-risk lots`
                        : '…'}
                    </div>
                  </div>

                  {/* KPI 4: Module C Post-2021 Infill & Contractors */}
                  <div
                    tabIndex={0}
                    onMouseEnter={(e) => openMetricPopup('kpi_infill', e.currentTarget)}
                    onMouseLeave={() => closeMetricPopupIfUnpinned('kpi_infill')}
                    onFocus={(e) => openMetricPopup('kpi_infill', e.currentTarget)}
                    onBlur={() => closeMetricPopupIfUnpinned('kpi_infill')}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => openMetricPopup('kpi_infill', e.currentTarget, true)}
                    className="p-2.5 rounded border border-[#DDE3E6] dark:border-[#1F4480] hover:border-[#0081BC] dark:hover:border-[#38BDF8] bg-[#F4F2F1]/60 dark:bg-[#0E2730]/60 transition-colors cursor-help"
                  >
                    <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-[#4B636E] dark:text-[#94A3B8]">
                      <span>Post-2021 Infill Surge</span>
                      <Info className="w-3 h-3 shrink-0 text-[#0081BC] opacity-80" aria-hidden="true" />
                    </div>
                    <div className="font-mono tabular-nums text-base font-bold text-[#0E2730] dark:text-white mt-0.5">
                      +{selectedNbhd.post_2021_infill_units.toLocaleString()} units
                    </div>
                    <div className="font-mono tabular-nums text-[11px] text-[#4B636E] dark:text-[#CBD5E1] mt-0.5">
                      {selectedNbhd.infill_units_per_100_homes.toFixed(1)}/100 ·{' '}
                      {selectedNbhd.home_based_contractor_licences} contractors
                    </div>
                  </div>

                  {/* KPI 5: Module D 311 Friction */}
                  <div
                    tabIndex={0}
                    onMouseEnter={(e) => openMetricPopup('kpi_311', e.currentTarget)}
                    onMouseLeave={() => closeMetricPopupIfUnpinned('kpi_311')}
                    onFocus={(e) => openMetricPopup('kpi_311', e.currentTarget)}
                    onBlur={() => closeMetricPopupIfUnpinned('kpi_311')}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => openMetricPopup('kpi_311', e.currentTarget, true)}
                    className="p-2.5 rounded border border-[#DDE3E6] dark:border-[#1F4480] hover:border-[#0081BC] dark:hover:border-[#38BDF8] bg-[#F4F2F1]/60 dark:bg-[#0E2730]/60 transition-colors cursor-help"
                  >
                    <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-[#4B636E] dark:text-[#94A3B8]">
                      <span>Weighted 311 / 100 Homes</span>
                      <Info className="w-3 h-3 shrink-0 text-[#0081BC] opacity-80" aria-hidden="true" />
                    </div>
                    <div className="font-mono tabular-nums text-base font-bold text-[#0E2730] dark:text-white mt-0.5">
                      {selectedNbhd.weighted_311_per_100_homes.toFixed(1)}
                    </div>
                    <div className="font-mono tabular-nums text-[11px] text-[#4B636E] dark:text-[#CBD5E1] mt-0.5">
                      {selectedNbhd.total_311_parking_tickets.toLocaleString()} tickets ·{' '}
                      {selectedNbhd.winter_summer_surge_ratio.toFixed(2)}x winter
                    </div>
                  </div>

                  {/* KPI 6: Module E Winter Ban & EPark 350m */}
                  <div
                    tabIndex={0}
                    onMouseEnter={(e) => openMetricPopup('kpi_winter_epark', e.currentTarget)}
                    onMouseLeave={() => closeMetricPopupIfUnpinned('kpi_winter_epark')}
                    onFocus={(e) => openMetricPopup('kpi_winter_epark', e.currentTarget)}
                    onBlur={() => closeMetricPopupIfUnpinned('kpi_winter_epark')}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => openMetricPopup('kpi_winter_epark', e.currentTarget, true)}
                    className="p-2.5 rounded border border-[#DDE3E6] dark:border-[#1F4480] hover:border-[#0081BC] dark:hover:border-[#38BDF8] bg-[#F4F2F1]/60 dark:bg-[#0E2730]/60 transition-colors cursor-help"
                  >
                    <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-[#4B636E] dark:text-[#94A3B8]">
                      <span>Phase 1 Ban &amp; EPark 350m</span>
                      <Info className="w-3 h-3 shrink-0 text-[#0081BC] opacity-80" aria-hidden="true" />
                    </div>
                    <div className="font-mono tabular-nums text-base font-bold text-[#0E2730] dark:text-white mt-0.5">
                      {selectedNbhd.phase_1_curb_loss_pct.toFixed(1)}% curb
                    </div>
                    <div className="font-mono tabular-nums text-[11px] text-[#4B636E] dark:text-[#CBD5E1] mt-0.5">
                      EPark 350m: {selectedNbhd.epark_350m_buffer_overlap_pct.toFixed(1)}% · Gap:{' '}
                      {selectedNbhd.phase_2_displacement_gap.toLocaleString()}
                    </div>
                  </div>
                </div>
              </section>
            )}

            {/* Searchable, Sortable Citywide Residential Ranking Table (Frozen Top Header) */}
            <section
              aria-label="Citywide residential neighbourhood parking pressure ranking table"
              className="flex-1 bg-white dark:bg-[#193A5A] border border-[#DDE3E6] dark:border-[#1F4480] rounded-md flex flex-col min-h-[340px] max-h-[430px] overflow-hidden"
            >
              <div className="px-3.5 py-2.5 border-b border-[#DDE3E6] dark:border-[#1F4480] flex items-center justify-between gap-2">
                <div className="text-xs font-bold text-[#0E2730] dark:text-white">
                  Citywide Rankings ({tableRows.length} Residential Neighbourhoods)
                </div>
                <div className="relative w-44 sm:w-52">
                  <Search className="w-3.5 h-3.5 text-[#4B636E] dark:text-[#94A3B8] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={tableFilter}
                    onChange={(e) => setTableFilter(e.target.value)}
                    placeholder="Filter table…"
                    aria-label="Filter ranking table"
                    className="w-full min-h-[30px] pl-8 pr-2.5 py-1 text-xs rounded border border-[#C7D0D4] dark:border-[#1F4480] bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-white"
                  />
                </div>
              </div>

              <div className="flex-1 overflow-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 z-20 bg-[#F4F2F1] dark:bg-[#0E2730] border-b border-[#C7D0D4] dark:border-[#1F4480] text-[11px] font-bold text-[#193A5A] dark:text-[#CBD5E1]">
                    <tr>
                      <th className="py-2 px-2.5 whitespace-nowrap">#</th>
                      <th className="py-2 px-2.5">Neighbourhood</th>
                      <th
                        onMouseEnter={(e) => openMetricPopup('col_score', e.currentTarget)}
                        onMouseLeave={() => closeMetricPopupIfUnpinned('col_score')}
                        className="py-2 px-2 text-right whitespace-nowrap"
                      >
                        <button
                          type="button"
                          onFocus={(e) => openMetricPopup('col_score', e.currentTarget)}
                          onBlur={() => closeMetricPopupIfUnpinned('col_score')}
                          onClick={() => handleSortClick('composite')}
                          className="inline-flex items-center gap-1 hover:text-[#005087] dark:hover:text-white cursor-pointer"
                        >
                          <span>Score</span>
                          <Info
                            className="w-3 h-3 text-[#0081BC] opacity-80"
                            aria-hidden="true"
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              openMetricPopup('col_score', e.currentTarget as unknown as HTMLElement, true);
                            }}
                          />
                          <ArrowDownUp className="w-3 h-3" />
                        </button>
                      </th>
                      <th
                        onMouseEnter={(e) => openMetricPopup('col_cars_hh', e.currentTarget)}
                        onMouseLeave={() => closeMetricPopupIfUnpinned('col_cars_hh')}
                        className="py-2 px-2 text-right whitespace-nowrap"
                      >
                        <button
                          type="button"
                          onFocus={(e) => openMetricPopup('col_cars_hh', e.currentTarget)}
                          onBlur={() => closeMetricPopupIfUnpinned('col_cars_hh')}
                          onClick={() => handleSortClick('cars_per_hh')}
                          className="inline-flex items-center gap-1 hover:text-[#005087] dark:hover:text-white cursor-pointer"
                        >
                          <span>Cars/HH</span>
                          <Info
                            className="w-3 h-3 text-[#0081BC] opacity-80"
                            aria-hidden="true"
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              openMetricPopup('col_cars_hh', e.currentTarget as unknown as HTMLElement, true);
                            }}
                          />
                          <ArrowDownUp className="w-3 h-3" />
                        </button>
                      </th>
                      <th
                        onMouseEnter={(e) => openMetricPopup('col_ungar_pct', e.currentTarget)}
                        onMouseLeave={() => closeMetricPopupIfUnpinned('col_ungar_pct')}
                        className="py-2 px-2 text-right whitespace-nowrap"
                      >
                        <button
                          type="button"
                          onFocus={(e) => openMetricPopup('col_ungar_pct', e.currentTarget)}
                          onBlur={() => closeMetricPopupIfUnpinned('col_ungar_pct')}
                          onClick={() => handleSortClick('ungaraged_pct')}
                          className="inline-flex items-center gap-1 hover:text-[#005087] dark:hover:text-white cursor-pointer"
                        >
                          <span>Ungar. %</span>
                          <Info
                            className="w-3 h-3 text-[#0081BC] opacity-80"
                            aria-hidden="true"
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              openMetricPopup('col_ungar_pct', e.currentTarget as unknown as HTMLElement, true);
                            }}
                          />
                          <ArrowDownUp className="w-3 h-3" />
                        </button>
                      </th>
                      <th
                        onMouseEnter={(e) => openMetricPopup('col_311_100', e.currentTarget)}
                        onMouseLeave={() => closeMetricPopupIfUnpinned('col_311_100')}
                        className="py-2 px-2.5 text-right whitespace-nowrap"
                      >
                        <button
                          type="button"
                          onFocus={(e) => openMetricPopup('col_311_100', e.currentTarget)}
                          onBlur={() => closeMetricPopupIfUnpinned('col_311_100')}
                          onClick={() => handleSortClick('three11_100')}
                          className="inline-flex items-center gap-1 hover:text-[#005087] dark:hover:text-white cursor-pointer"
                        >
                          <span>311/100</span>
                          <Info
                            className="w-3 h-3 text-[#0081BC] opacity-80"
                            aria-hidden="true"
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              openMetricPopup('col_311_100', e.currentTarget as unknown as HTMLElement, true);
                            }}
                          />
                          <ArrowDownUp className="w-3 h-3" />
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ECEFF0] dark:divide-[#1F4480]">
                    {tableRows.map((row) => {
                      const isSelected =
                        selectedNbhd?.neighbourhood_id === row.neighbourhood_id;
                      const barPct = Math.max(2, Math.min(100, row.composite_parking_pressure_score));
                      return (
                        <tr
                          key={row.neighbourhood_id}
                          onClick={() => handleSelectNbhd(row.neighbourhood_id)}
                          className={`transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-[#E6F2F8] dark:bg-[#005087]/45'
                              : 'hover:bg-[#F4F2F1] dark:hover:bg-[#0E2730]/60'
                          }`}
                        >
                          <td className="py-2 px-2.5 font-mono tabular-nums font-semibold text-[#4B636E] dark:text-[#94A3B8]">
                            {row.rank}
                          </td>
                          <td className="py-2 px-2.5 min-w-[140px]">
                            <div className="font-semibold text-[#0E2730] dark:text-white leading-snug">
                              {row.descriptive_name}
                            </div>
                            <div className="text-[11px] text-[#4B636E] dark:text-[#94A3B8]">
                              {row.ward_name} · {row.neighbourhood_category.replace(' Neighbourhood', '')}
                            </div>
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums">
                            <div className="font-bold text-[#005087] dark:text-[#38BDF8]">
                              {row.composite_parking_pressure_score.toFixed(1)}
                            </div>
                            <div className="w-14 h-1.5 ml-auto mt-1 bg-[#DDE3E6] dark:bg-[#0E2730] rounded-sm overflow-hidden">
                              <div
                                className="h-full bg-[#005087] dark:bg-[#38BDF8]"
                                style={{ width: `${barPct}%` }}
                              />
                            </div>
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums text-[#0E2730] dark:text-[#F4F2F1]">
                            {row.est_cars_per_household.toFixed(2)}
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums text-[#0E2730] dark:text-[#F4F2F1]">
                            {row.ungaraged_suite_pct.toFixed(1)}%
                          </td>
                          <td className="py-2 px-2.5 text-right font-mono tabular-nums text-[#0E2730] dark:text-[#F4F2F1]">
                            {row.weighted_311_per_100_homes.toFixed(1)}
                          </td>
                        </tr>
                      );
                    })}
                    {tableRows.length === 0 && (
                      <tr>
                        <td
                          colSpan={6}
                          className="py-8 text-center text-xs text-[#4B636E] dark:text-[#94A3B8]"
                        >
                          No residential neighbourhoods match &ldquo;{tableFilter}&rdquo;.{' '}
                          <button
                            type="button"
                            onClick={() => setTableFilter('')}
                            className="underline font-semibold text-[#005087] dark:text-[#38BDF8] cursor-pointer"
                          >
                            Reset filter
                          </button>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        </div>
      )}

      {/* Methodology Disclaimer & Live 12-Dataset Feed Verification Strip */}
      <section
        aria-label="Methodology and live open data disclaimer"
        className="mx-4 sm:mx-6 mb-4 bg-white dark:bg-[#193A5A] border border-[#DDE3E6] dark:border-[#1F4480] rounded-md p-3.5 text-xs space-y-2"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 max-w-5xl">
            <Info className="w-4 h-4 shrink-0 text-[#0081BC] mt-0.5" aria-hidden="true" />
            <div className="space-y-1 text-[#334155] dark:text-[#CBD5E1] leading-relaxed">
              <p>{METHODOLOGY_DISCLAIMER_TEXT}</p>
              {citywidePayload?.snowClearingStatus && (
                <p className="font-medium text-[#0E2730] dark:text-white">
                  Live Snow Route Status:{' '}
                  <span className="font-normal text-[#4B636E] dark:text-[#94A3B8]">
                    {citywidePayload.snowClearingStatus.status_note}
                  </span>
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setSourcesExpanded((prev) => !prev)}
            className="min-h-[32px] px-2.5 py-1 inline-flex items-center gap-1.5 text-[11px] font-semibold rounded border border-[#C7D0D4] dark:border-[#1F4480] bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-white hover:bg-[#ECEFF0] dark:hover:bg-[#1F4480] shrink-0 cursor-pointer"
          >
            <Database className="w-3.5 h-3.5 text-[#0081BC]" />
            <span>{sourcesExpanded ? 'Hide 12 Open Data Feeds' : 'View 12 Open Data Feeds'}</span>
          </button>
        </div>

        {sourcesExpanded && citywidePayload && (
          <div className="pt-2.5 border-t border-[#ECEFF0] dark:border-[#1F4480] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {citywidePayload.dataSources.map((ds) => (
              <div
                key={ds.dataset_id}
                className="p-2 rounded border border-[#DDE3E6] dark:border-[#1F4480] bg-[#F4F2F1]/50 dark:bg-[#0E2730]/50 text-[11px]"
              >
                <div className="flex items-center justify-between gap-2 font-semibold text-[#0E2730] dark:text-white">
                  <span className="truncate">{ds.name}</span>
                  <span className="font-mono tabular-nums text-[#005087] dark:text-[#7DD3FC] shrink-0">
                    {ds.dataset_id}
                  </span>
                </div>
                <div className="text-[#4B636E] dark:text-[#94A3B8] mt-0.5">{ds.role}</div>
                <div className="font-mono tabular-nums text-[10px] text-[#64748B] dark:text-[#94A3B8] mt-1">
                  Records ingested: {ds.records_ingested.toLocaleString()}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Slide-Over Live Model Weight Drawer */}
      <ModelWeightDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        params={modelParams}
        onChangeParams={setModelParams}
      />

      {/* Strict v1.1.0 JSON Schema Inspector Modal */}
      <JsonSchemaModal
        open={schemaModalOpen}
        onClose={() => setSchemaModalOpen(false)}
        liveExportPreview={liveStructuredExport}
        onDownloadFullJson={() =>
          liveStructuredExport && downloadStructuredPressureJson(liveStructuredExport)
        }
      />

      {/* Plain-Language Metric Explanation Pop-Up */}
      {activePopup && (
        <div
          role="tooltip"
          onMouseDown={(e) => e.stopPropagation()}
          style={{
            left: `${activePopup.left}px`,
            top: `${activePopup.top}px`,
            transform: activePopup.placeBelow
              ? 'translate(-50%, 0)'
              : 'translate(-50%, -100%)',
          }}
          className="fixed z-[900] w-[304px] p-3 rounded-md bg-[#0E2730] dark:bg-[#0F172A] text-white border border-[#0081BC] shadow-lg text-xs leading-snug space-y-1.5 pointer-events-auto"
        >
          <div className="font-bold text-[#7DD3FC]">
            {METRIC_POPUP_EXPLANATIONS[activePopup.key].title}
          </div>
          <p className="text-[#F4F2F1]">
            {METRIC_POPUP_EXPLANATIONS[activePopup.key].line1}
          </p>
          <p className="text-[#CBD5E1]">
            {METRIC_POPUP_EXPLANATIONS[activePopup.key].line2}
          </p>
        </div>
      )}
    </div>
  );
};
