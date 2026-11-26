import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  BookOpen,
  ChevronRight,
  Download,
  FileText,
  MapPin,
  RotateCcw,
  Search,
} from 'lucide-react';
import type {
  CustomPinOverride,
  NeighbourhoodSummary,
  RuleConfig,
  WardInventoryPayload,
  WardSummary,
} from '../types/parking';
import {
  fetchWardInventoryCached,
  getCachedWardInventory,
} from '../lib/wardInventoryClient';
import {
  type BarSegmentSpec,
  type MacroMetricId,
  type MicroMetricId,
  RANKING_METRICS,
  type RankedItemRow,
  type RankingLevel,
  type RankingMetricId,
  buildMacroRankings,
  buildMicroRankings,
  exportRankedRowsToCsv,
  getMetricDefinition,
  isMacroLevel,
} from '../lib/rankingsEngine';

interface RankingsViewProps {
  wards: WardSummary[];
  neighbourhoods: NeighbourhoodSummary[];
  activeWard: WardSummary | null;
  activeNeighbourhood: NeighbourhoodSummary | null;
  customPins: CustomPinOverride[];
  rules: RuleConfig;
  onJumpToWardOnMap: (wardName: string) => void;
  onJumpToNeighbourhoodOnMap: (neighbourhoodId: string) => void;
  onJumpToBlockOnMap: (blockId: string, neighbourhoodId?: string) => void;
  onOpenBriefingForNeighbourhood: (neighbourhoodId: string) => void;
  onOpenMethodology: () => void;
}

function segmentFillClass(tone: BarSegmentSpec['tone']): string {
  switch (tone) {
    case 'emerald':
      return 'fill-[#027648] dark:fill-[#34D399]';
    case 'sky':
      return 'fill-[#0081BC] dark:fill-[#7DD3FC]';
    case 'amber':
      return 'fill-[#F37727]';
    case 'crimson':
      return 'fill-[#ED2D2C]';
    case 'slate':
      return 'fill-[#839899]';
    case 'blue':
    default:
      return 'fill-[#005087] dark:fill-[#0098D5]';
  }
}

function formatStatNumber(val: number | null, unit: string): string {
  if (val == null || Number.isNaN(val)) return '—';
  if (unit === '%') return `${val.toFixed(1)}%`;
  if (unit === 'cars/adult' || unit === 'cars/home' || unit === 'HH/garage') {
    return `${val.toFixed(2)} ${unit}`;
  }
  if (unit === 'pts') return `${val.toFixed(1)} / 100`;
  return `${Math.round(val).toLocaleString()} ${unit}`;
}

const PAGE_STEP = 100;

export const RankingsView: React.FC<RankingsViewProps> = ({
  wards,
  neighbourhoods,
  activeWard,
  activeNeighbourhood,
  customPins,
  rules,
  onJumpToWardOnMap,
  onJumpToNeighbourhoodOnMap,
  onJumpToBlockOnMap,
  onOpenBriefingForNeighbourhood,
  onOpenMethodology,
}) => {
  const [level, setLevel] = useState<RankingLevel>('neighbourhood');
  const [macroMetricId, setMacroMetricId] = useState<MacroMetricId>(
    'demand_mitigation_score'
  );
  const [microMetricId, setMicroMetricId] = useState<MicroMetricId>('curb_pinch_pct');
  const [sortDesc, setSortDesc] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [visibleLimit, setVisibleLimit] = useState<number>(PAGE_STEP);

  // Scope & drill-down filters
  const [macroWardFilter, setMacroWardFilter] = useState<string>('ALL');
  const sortedWards = useMemo(
    () => [...wards].sort((a, b) => a.name.localeCompare(b.name)),
    [wards]
  );

  const defaultMicroWard =
    activeWard?.name ||
    activeNeighbourhood?.wardName ||
    sortedWards[0]?.name ||
    '';
  const [microWardName, setMicroWardName] = useState<string>(defaultMicroWard);
  const [microNbhdFilterId, setMicroNbhdFilterId] = useState<string>('ALL');
  const [microStreetFilter, setMicroStreetFilter] = useState<string>('ALL');

  useEffect(() => {
    if (!microWardName && defaultMicroWard) {
      setMicroWardName(defaultMicroWard);
    }
  }, [microWardName, defaultMicroWard]);

  // Ward inventory loading state for Street & Block levels
  const [wardPayload, setWardPayload] = useState<WardInventoryPayload | null>(() =>
    microWardName ? getCachedWardInventory(microWardName) : null
  );
  const [wardLoading, setWardLoading] = useState<boolean>(false);
  const [wardError, setWardError] = useState<string | null>(null);
  const [wardReloadSeq, setWardReloadSeq] = useState<number>(0);

  useEffect(() => {
    if (isMacroLevel(level)) return;
    if (!microWardName) return;

    const cached = getCachedWardInventory(microWardName);
    if (cached && wardReloadSeq === 0) {
      setWardPayload(cached);
      setWardError(null);
      setWardLoading(false);
      return;
    }

    let cancelled = false;
    setWardLoading(true);
    setWardError(null);

    fetchWardInventoryCached(microWardName)
      .then((payload) => {
        if (!cancelled) {
          setWardPayload(payload);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setWardError(
            (err as Error).message ||
              'Could not load street and block curb records for this Ward.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setWardLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [level, microWardName, wardReloadSeq]);

  const activeMetricId: RankingMetricId = isMacroLevel(level)
    ? macroMetricId
    : microMetricId;
  const activeMetricDef = useMemo(
    () => getMetricDefinition(activeMetricId),
    [activeMetricId]
  );

  const macroMetricGroups = useMemo(() => {
    const macroList = RANKING_METRICS.filter((m) => m.scope === 'macro');
    const byCategory = new Map<string, typeof macroList>();
    for (const m of macroList) {
      const list = byCategory.get(m.categoryLabel) || [];
      list.push(m);
      byCategory.set(m.categoryLabel, list);
    }
    return Array.from(byCategory.entries());
  }, []);

  const microMetrics = useMemo(
    () => RANKING_METRICS.filter((m) => m.scope === 'micro'),
    []
  );

  const wardNeighbourhoodOptions = useMemo(() => {
    if (!microWardName) return [];
    return neighbourhoods
      .filter((n) => n.wardName.toLowerCase() === microWardName.toLowerCase())
      .sort((a, b) => a.descriptiveName.localeCompare(b.descriptiveName));
  }, [neighbourhoods, microWardName]);

  // Compute ranked rows
  const rankingResult = useMemo(() => {
    if (level === 'ward' || level === 'neighbourhood') {
      return buildMacroRankings({
        level,
        metricId: macroMetricId,
        sortDesc,
        wards: sortedWards,
        neighbourhoods,
        wardFilter: level === 'neighbourhood' ? macroWardFilter : 'ALL',
        searchQuery,
      });
    }

    const matchedPayload =
      wardPayload &&
      wardPayload.ward.name.toLowerCase() === microWardName.toLowerCase()
        ? wardPayload
        : null;

    return buildMicroRankings({
      level,
      metricId: microMetricId,
      sortDesc,
      wardPayload: matchedPayload,
      neighbourhoodFilterId: microNbhdFilterId,
      streetFilterName: level === 'block' ? microStreetFilter : 'ALL',
      customPins,
      rules,
      searchQuery,
    });
  }, [
    level,
    macroMetricId,
    microMetricId,
    sortDesc,
    sortedWards,
    neighbourhoods,
    macroWardFilter,
    searchQuery,
    wardPayload,
    microWardName,
    microNbhdFilterId,
    microStreetFilter,
    customPins,
    rules,
  ]);

  const handleChangeLevel = (nextLevel: RankingLevel) => {
    setLevel(nextLevel);
    setVisibleLimit(PAGE_STEP);
    if (nextLevel === 'ward') {
      setMacroWardFilter('ALL');
    } else if (
      (nextLevel === 'street' || nextLevel === 'block') &&
      macroWardFilter !== 'ALL'
    ) {
      setMicroWardName(macroWardFilter);
    }
  };

  const handleSelectMetric = (rawId: string) => {
    const def = getMetricDefinition(rawId as RankingMetricId);
    setSortDesc(def.defaultSortDesc);
    setVisibleLimit(PAGE_STEP);
    if (def.scope === 'macro') {
      setMacroMetricId(def.id as MacroMetricId);
    } else {
      setMicroMetricId(def.id as MicroMetricId);
    }
  };

  const handleDrillDownRow = (row: RankedItemRow) => {
    setSearchQuery('');
    setVisibleLimit(PAGE_STEP);
    if (row.level === 'ward') {
      setMacroWardFilter(row.wardName);
      setMicroWardName(row.wardName);
      setMicroNbhdFilterId('ALL');
      setMicroStreetFilter('ALL');
      setLevel('neighbourhood');
    } else if (row.level === 'neighbourhood' && row.neighbourhoodId) {
      setMicroWardName(row.wardName);
      setMicroNbhdFilterId(row.neighbourhoodId);
      setMicroStreetFilter('ALL');
      setLevel('street');
    } else if (row.level === 'street' && row.streetName) {
      setMicroStreetFilter(row.streetName);
      setLevel('block');
    }
  };

  const handleResetScope = () => {
    setSearchQuery('');
    setVisibleLimit(PAGE_STEP);
    setMacroWardFilter('ALL');
    setMicroNbhdFilterId('ALL');
    setMicroStreetFilter('ALL');
  };

  const handleExportCsv = () => {
    if (rankingResult.rows.length === 0) return;
    const csv = exportRankedRowsToCsv(level, activeMetricDef, rankingResult.rows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `edmonton_rankings_${level}_${activeMetricDef.id}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const activeMicroNbhdName = useMemo(() => {
    if (microNbhdFilterId === 'ALL') return null;
    return (
      neighbourhoods.find((n) => n.id === microNbhdFilterId)?.descriptiveName ||
      null
    );
  }, [neighbourhoods, microNbhdFilterId]);

  const visibleRows = useMemo(
    () => rankingResult.rows.slice(0, visibleLimit),
    [rankingResult.rows, visibleLimit]
  );

  const topLeader = rankingResult.rows[0] || null;
  const isMicroLoading =
    !isMacroLevel(level) &&
    (wardLoading ||
      !wardPayload ||
      wardPayload.ward.name.toLowerCase() !== microWardName.toLowerCase()) &&
    !wardError;

  return (
    <div className="flex-1 bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-[#F4F2F1]">
      {/* Workspace Header & Control Surface */}
      <div className="bg-white dark:bg-[#193A5A] border-b border-[#DDE3E6] dark:border-[#1F4480]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4">
            <div className="space-y-1 max-w-3xl">
              <div className="text-xs text-[#193A5A] dark:text-[#D3ECEF] flex flex-wrap items-center gap-1.5">
                <span className="font-semibold text-[#005087] dark:text-[#7DD3FC]">
                  City Rankings
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Compare all Wards &amp; Neighbourhoods, or pick a Ward to rank Streets &amp; Blocks
                </span>
              </div>
              <h1 className="font-display text-[1.85rem] sm:text-[2.25rem] leading-[1.1] font-bold tracking-tight text-[#0E2730] dark:text-white">
                Ward, Neighbourhood, Street &amp; Block Rankings
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={onOpenMethodology}
                className="min-h-[40px] px-3 py-1.5 inline-flex items-center gap-1.5 text-xs font-semibold rounded-md border border-[#C7D0D4] dark:border-[#0081BC] bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-[#F4F2F1] hover:bg-[#ECEFF0] dark:hover:bg-[#1F4480] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <BookOpen className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>How We Measure This</span>
              </button>

              <button
                type="button"
                disabled={rankingResult.rows.length === 0}
                onClick={handleExportCsv}
                className="min-h-[40px] px-3.5 py-1.5 inline-flex items-center gap-1.5 text-xs font-semibold rounded-md bg-[#005087] hover:bg-[#0071AD] disabled:opacity-50 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Download Spreadsheet (CSV)</span>
              </button>
            </div>
          </div>

          {/* Primary Controls Grid: Geographic Level + Single Active Metric Dropdown + Scope Filters */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 pt-1">
            {/* 1. Geographic Level Segmented Control (4 cols) */}
            <div className="lg:col-span-4 space-y-1">
              <label className="block text-xs font-semibold text-[#193A5A] dark:text-[#D3ECEF]">
                1. Zoom Level
              </label>
              <div
                role="group"
                aria-label="Ranking zoom level"
                className="grid grid-cols-4 gap-1 p-1 bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md"
              >
                {(
                  [
                    { id: 'ward', label: 'Ward' },
                    { id: 'neighbourhood', label: 'Nbhd' },
                    { id: 'street', label: 'Street' },
                    { id: 'block', label: 'Block' },
                  ] as const
                ).map((item) => {
                  const isActive = level === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => handleChangeLevel(item.id)}
                      className={`min-h-[36px] px-2 py-1 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        isActive
                          ? 'bg-[#005087] text-white'
                          : 'text-[#0E2730] dark:text-[#ECEFF0] hover:bg-[#ECEFF0] dark:hover:bg-[#193A5A]'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 2. Single Active Ranking Metric Dropdown + Sort Order (5 cols) */}
            <div className="lg:col-span-5 space-y-1">
              <label
                htmlFor="active-ranking-metric-select"
                className="block text-xs font-semibold text-[#193A5A] dark:text-[#D3ECEF]"
              >
                2. What to Rank By
              </label>
              <div className="flex items-center gap-2">
                <select
                  id="active-ranking-metric-select"
                  value={activeMetricId}
                  onChange={(e) => handleSelectMetric(e.target.value)}
                  className="flex-1 min-w-0 min-h-[40px] px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-md border border-[#C7D0D4] dark:border-[#0081BC] bg-white dark:bg-[#0E2730] text-[#0E2730] dark:text-white cursor-pointer"
                >
                  {isMacroLevel(level) ? (
                    macroMetricGroups.map(([groupLabel, items]) => (
                      <optgroup key={groupLabel} label={groupLabel}>
                        {items.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                          </option>
                        ))}
                      </optgroup>
                    ))
                  ) : (
                    <optgroup label="Street & Block Curb Space & Squeeze">
                      {microMetrics.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>

                <button
                  type="button"
                  onClick={() => setSortDesc((prev) => !prev)}
                  title={
                    sortDesc
                      ? 'Currently sorting Highest to Lowest'
                      : 'Currently sorting Lowest to Highest'
                  }
                  className="min-h-[40px] px-3 py-1.5 inline-flex items-center gap-1.5 text-xs font-semibold rounded-md border border-[#C7D0D4] dark:border-[#0081BC] bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-[#F4F2F1] hover:bg-[#ECEFF0] dark:hover:bg-[#1F4480] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {sortDesc ? (
                    <>
                      <ArrowDownWideNarrow className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>High → Low</span>
                    </>
                  ) : (
                    <>
                      <ArrowUpNarrowWide className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>Low → High</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* 3. Search Filter (3 cols) */}
            <div className="lg:col-span-3 space-y-1">
              <label
                htmlFor="rankings-search-input"
                className="block text-xs font-semibold text-[#193A5A] dark:text-[#D3ECEF]"
              >
                3. Filter by Name
              </label>
              <div className="relative">
                <Search
                  className="w-4 h-4 text-[#193A5A] dark:text-[#839899] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="rankings-search-input"
                  type="search"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setVisibleLimit(PAGE_STEP);
                  }}
                  placeholder={`Search ${level}s…`}
                  className="w-full min-h-[40px] pl-9 pr-3 py-1.5 text-xs sm:text-sm rounded-md border border-[#C7D0D4] dark:border-[#0081BC] bg-white dark:bg-[#0E2730] text-[#0E2730] dark:text-white placeholder:text-[#839899]"
                />
              </div>
            </div>
          </div>

          {/* Contextual Geographic Scope Bar + Drill-Down Breadcrumb */}
          <div className="pt-2 border-t border-[#DDE3E6] dark:border-[#1F4480] flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              {level === 'ward' && (
                <span className="font-medium text-[#193A5A] dark:text-[#D3ECEF]">
                  Scope: <strong>All 12 Civic Wards (Citywide)</strong>
                </span>
              )}

              {level === 'neighbourhood' && (
                <div className="flex flex-wrap items-center gap-2">
                  <label
                    htmlFor="macro-ward-scope-select"
                    className="font-semibold text-[#193A5A] dark:text-[#D3ECEF]"
                  >
                    Ward Scope:
                  </label>
                  <select
                    id="macro-ward-scope-select"
                    value={macroWardFilter}
                    onChange={(e) => {
                      setMacroWardFilter(e.target.value);
                      setVisibleLimit(PAGE_STEP);
                    }}
                    className="min-h-[34px] px-2.5 py-1 text-xs font-semibold rounded border border-[#C7D0D4] dark:border-[#0081BC] bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-white cursor-pointer"
                  >
                    <option value="ALL">All 12 Wards (Citywide)</option>
                    {sortedWards.map((w) => (
                      <option key={w.id} value={w.name}>
                        {w.name} Ward
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {(level === 'street' || level === 'block') && (
                <div className="flex flex-wrap items-center gap-2">
                  <label
                    htmlFor="micro-ward-scope-select"
                    className="font-semibold text-[#193A5A] dark:text-[#D3ECEF]"
                  >
                    Ward (Required):
                  </label>
                  <select
                    id="micro-ward-scope-select"
                    value={microWardName}
                    onChange={(e) => {
                      setMicroWardName(e.target.value);
                      setMicroNbhdFilterId('ALL');
                      setMicroStreetFilter('ALL');
                      setVisibleLimit(PAGE_STEP);
                    }}
                    className="min-h-[34px] px-2.5 py-1 text-xs font-semibold rounded border border-[#C7D0D4] dark:border-[#0081BC] bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-white cursor-pointer"
                  >
                    {sortedWards.map((w) => (
                      <option key={w.id} value={w.name}>
                        {w.name} Ward
                      </option>
                    ))}
                  </select>

                  <label
                    htmlFor="micro-nbhd-scope-select"
                    className="font-semibold text-[#193A5A] dark:text-[#D3ECEF] ml-1"
                  >
                    Neighbourhood:
                  </label>
                  <select
                    id="micro-nbhd-scope-select"
                    value={microNbhdFilterId}
                    onChange={(e) => {
                      setMicroNbhdFilterId(e.target.value);
                      setMicroStreetFilter('ALL');
                      setVisibleLimit(PAGE_STEP);
                    }}
                    className="min-h-[34px] max-w-[220px] px-2.5 py-1 text-xs font-semibold rounded border border-[#C7D0D4] dark:border-[#0081BC] bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-white cursor-pointer"
                  >
                    <option value="ALL">All in {microWardName} Ward</option>
                    {wardNeighbourhoodOptions.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.descriptiveName}
                      </option>
                    ))}
                  </select>

                  {level === 'block' && microStreetFilter !== 'ALL' && (
                    <span className="text-[#005087] dark:text-[#7DD3FC] font-semibold">
                      · Street: {microStreetFilter}
                    </span>
                  )}
                </div>
              )}

              {(macroWardFilter !== 'ALL' ||
                microNbhdFilterId !== 'ALL' ||
                microStreetFilter !== 'ALL' ||
                searchQuery.trim() !== '') && (
                <button
                  type="button"
                  onClick={handleResetScope}
                  className="min-h-[32px] px-2.5 py-1 inline-flex items-center gap-1 font-semibold text-[#005087] dark:text-[#7DD3FC] hover:underline whitespace-nowrap cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Reset Scope</span>
                </button>
              )}
            </div>

            {/* Active Metric Note & Level Boundary Disclosure */}
            <div className="text-[#193A5A] dark:text-[#839899]">
              {!isMacroLevel(level) ? (
                <span>
                  Car ownership and commute numbers cover Wards &amp; Neighbourhoods. Streets &amp; Blocks are ranked by curb space ({rules.seasonMode === 'winter' ? `Winter ${rules.winterClearedWidthM.toFixed(1)}m cleared` : 'Summer bare curb'}).
                </span>
              ) : (
                <span>{activeMetricDef.description}</span>
              )}
            </div>
          </div>

          {/* 4-Mode Non-Auto Commute Legend when non_auto_commute_pct is active */}
          {isMacroLevel(level) && activeMetricId === 'non_auto_commute_pct' && (
            <div className="pt-2 border-t border-[#DDE3E6] dark:border-[#1F4480] flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums text-[#0E2730] dark:text-[#ECEFF0]">
              <span className="font-sans font-semibold text-[#193A5A] dark:text-[#D3ECEF]">
                Combined Mode Share Bar Key:
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="w-2.5 h-2.5 rounded-xs bg-[#027648] dark:bg-[#34D399]"
                />
                <span>Public Transit</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="w-2.5 h-2.5 rounded-xs bg-[#005087] dark:bg-[#0098D5]"
                />
                <span>Walked</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="w-2.5 h-2.5 rounded-xs bg-[#0081BC] dark:bg-[#7DD3FC]"
                />
                <span>Bicycle</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="w-2.5 h-2.5 rounded-xs bg-[#F37727]"
                />
                <span>Other Method</span>
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Main Content Container */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-5">
        {/* Breadcrumb Drill-Down Trail */}
        {(level !== 'ward' &&
          (macroWardFilter !== 'ALL' ||
            !isMacroLevel(level) ||
            activeMicroNbhdName ||
            microStreetFilter !== 'ALL')) && (
          <nav
            aria-label="Ranking drill-down path"
            className="flex flex-wrap items-center gap-1.5 text-xs text-[#193A5A] dark:text-[#D3ECEF]"
          >
            <button
              type="button"
              onClick={() => handleChangeLevel('ward')}
              className="font-semibold text-[#005087] dark:text-[#7DD3FC] hover:underline cursor-pointer"
            >
              All 12 Wards
            </button>
            <ChevronRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            {isMacroLevel(level) ? (
              <span className="font-semibold text-[#0E2730] dark:text-white">
                {macroWardFilter === 'ALL'
                  ? 'All Neighbourhoods (Citywide)'
                  : `${macroWardFilter} Ward Neighbourhoods`}
              </span>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setMacroWardFilter(microWardName);
                    setLevel('neighbourhood');
                  }}
                  className="font-semibold text-[#005087] dark:text-[#7DD3FC] hover:underline cursor-pointer"
                >
                  {microWardName} Ward
                </button>
                <ChevronRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                {level === 'street' ? (
                  <span className="font-semibold text-[#0E2730] dark:text-white">
                    {activeMicroNbhdName
                      ? `${activeMicroNbhdName} Streets`
                      : 'All Ward Streets'}
                  </span>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setMicroStreetFilter('ALL');
                        setLevel('street');
                      }}
                      className="font-semibold text-[#005087] dark:text-[#7DD3FC] hover:underline cursor-pointer"
                    >
                      {activeMicroNbhdName || 'Ward Streets'}
                    </button>
                    <ChevronRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span className="font-semibold text-[#0E2730] dark:text-white">
                      {microStreetFilter !== 'ALL'
                        ? `${microStreetFilter} Blocks`
                        : 'All Blocks'}
                    </span>
                  </>
                )}
              </>
            )}
          </nav>
        )}

        {/* 4-Cell Summary Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 bg-white dark:bg-[#193A5A] border border-[#DDE3E6] dark:border-[#1F4480] rounded-lg divide-y lg:divide-y-0 sm:divide-x divide-[#DDE3E6] dark:divide-[#1F4480]">
          <div className="p-4 space-y-0.5">
            <div className="text-xs text-[#193A5A] dark:text-[#D3ECEF]">
              Ranked {level.charAt(0).toUpperCase() + level.slice(1)}s
            </div>
            <div className="font-mono tabular-nums text-lg font-bold text-[#0E2730] dark:text-white">
              {isMicroLoading ? '…' : rankingResult.rows.length.toLocaleString()}
            </div>
          </div>

          <div className="p-4 space-y-0.5">
            <div className="text-xs text-[#193A5A] dark:text-[#D3ECEF]">
              {sortDesc ? '#1 Highest Ranked' : '#1 Lowest Ranked'}
            </div>
            <div className="text-sm sm:text-base font-bold text-[#005087] dark:text-[#7DD3FC] truncate">
              {isMicroLoading ? 'Loading…' : topLeader ? topLeader.title : '—'}
            </div>
          </div>

          <div className="p-4 space-y-0.5">
            <div className="text-xs text-[#193A5A] dark:text-[#D3ECEF]">
              Middle Value ({activeMetricDef.shortLabel})
            </div>
            <div className="font-mono tabular-nums text-lg font-bold text-[#0E2730] dark:text-white">
              {isMicroLoading
                ? '…'
                : formatStatNumber(rankingResult.medianValue, activeMetricDef.unit)}
            </div>
          </div>

          <div className="p-4 space-y-0.5">
            <div className="text-xs text-[#193A5A] dark:text-[#D3ECEF]">
              Based On
            </div>
            <div className="text-sm font-bold text-[#0E2730] dark:text-white truncate">
              {isMacroLevel(level)
                ? '2021 Census + City Tax Records'
                : rules.seasonMode === 'winter'
                ? `Winter (${rules.winterClearedWidthM.toFixed(1)}m Cleared)`
                : 'Summer Bare Curb'}
            </div>
          </div>
        </div>

        {/* Main Ranked Leaderboard Table */}
        <div className="bg-white dark:bg-[#193A5A] border border-[#DDE3E6] dark:border-[#1F4480] rounded-lg overflow-hidden">
          {wardError && !isMacroLevel(level) ? (
            <div className="p-8 text-center space-y-3">
              <p className="text-sm font-semibold text-[#89231D] dark:text-[#F9D41B]">
                {wardError}
              </p>
              <button
                type="button"
                onClick={() => setWardReloadSeq((s) => s + 1)}
                className="min-h-[40px] px-4 py-2 text-xs font-semibold rounded-md bg-[#005087] hover:bg-[#0071AD] text-white cursor-pointer"
              >
                Retry Loading {microWardName} Ward
              </button>
            </div>
          ) : isMicroLoading ? (
            <div className="divide-y divide-[#DDE3E6] dark:divide-[#1F4480]">
              <div className="px-4 py-3 bg-[#F4F2F1] dark:bg-[#0E2730] text-xs font-semibold text-[#193A5A] dark:text-[#D3ECEF]">
                Compiling street and block curb geometry for {microWardName} Ward…
              </div>
              {Array.from({ length: 8 }).map((_, idx) => (
                <div
                  key={idx}
                  className="px-4 py-3.5 flex items-center justify-between gap-4 animate-pulse"
                >
                  <div className="h-4 w-10 rounded bg-[#DDE3E6] dark:bg-[#1F4480]" />
                  <div className="h-4 flex-1 max-w-xs rounded bg-[#DDE3E6] dark:bg-[#1F4480]" />
                  <div className="h-4 w-24 rounded bg-[#DDE3E6] dark:bg-[#1F4480]" />
                  <div className="h-3 w-40 rounded bg-[#DDE3E6] dark:bg-[#1F4480]" />
                  <div className="h-7 w-28 rounded bg-[#DDE3E6] dark:bg-[#1F4480]" />
                </div>
              ))}
            </div>
          ) : rankingResult.rows.length === 0 ? (
            <div className="p-8 text-center space-y-3">
              <p className="text-sm text-[#193A5A] dark:text-[#D3ECEF]">
                No {level}s match your current search or scope filters.
              </p>
              <button
                type="button"
                onClick={handleResetScope}
                className="min-h-[40px] px-4 py-2 text-xs font-semibold rounded-md bg-[#005087] hover:bg-[#0071AD] text-white cursor-pointer"
              >
                Reset Filters
              </button>
            </div>
          ) : (
            <>
              <div className="overflow-auto max-h-[calc(100vh-220px)]">
                <table className="w-full text-left border-collapse text-xs sm:text-sm">
                  <thead className="sticky top-0 z-20">
                    <tr className="bg-[#F4F2F1] dark:bg-[#0E2730] border-b border-[#DDE3E6] dark:border-[#1F4480] text-xs text-[#193A5A] dark:text-[#D3ECEF]">
                      <th className="sticky top-0 z-20 bg-[#F4F2F1] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-2.5 px-3.5 font-bold w-[7%]">
                        Rank
                      </th>
                      <th className="sticky top-0 z-20 bg-[#F4F2F1] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-2.5 px-3.5 font-bold w-[24%]">
                        {level === 'ward'
                          ? 'Ward'
                          : level === 'neighbourhood'
                          ? 'Neighbourhood'
                          : level === 'street'
                          ? 'Street Corridor'
                          : 'Street Block'}
                      </th>
                      <th className="sticky top-0 z-20 bg-[#F4F2F1] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-2.5 px-3.5 font-bold text-right w-[14%]">
                        {activeMetricDef.shortLabel}
                      </th>
                      <th className="sticky top-0 z-20 bg-[#F4F2F1] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-2.5 px-3.5 font-bold w-[20%]">
                        Visual Scale
                      </th>
                      <th className="sticky top-0 z-20 bg-[#F4F2F1] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-2.5 px-3.5 font-bold w-[21%]">
                        Key Numbers &amp; Next Step
                      </th>
                      <th className="sticky top-0 z-20 bg-[#F4F2F1] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-2.5 px-3.5 font-bold text-right w-[14%]">
                        Open
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DDE3E6] dark:divide-[#1F4480]">
                    {visibleRows.map((row) => {
                      let cumulativeX = 0;
                      const canDrillDown = row.level !== 'block';
                      return (
                        <tr
                          key={row.id}
                          className="hover:bg-[#F4F2F1]/65 dark:hover:bg-[#0E2730]/60 transition-colors align-middle"
                        >
                          {/* Rank */}
                          <td className="py-3 px-3.5 font-mono tabular-nums font-bold text-xs sm:text-sm text-[#193A5A] dark:text-[#839899] whitespace-nowrap">
                            #{row.rank}
                          </td>

                          {/* Name & Inline Context */}
                          <td className="py-3 px-3.5">
                            {canDrillDown ? (
                              <button
                                type="button"
                                onClick={() => handleDrillDownRow(row)}
                                className="text-left font-bold text-[#0E2730] dark:text-white hover:text-[#005087] dark:hover:text-[#7DD3FC] hover:underline cursor-pointer"
                              >
                                {row.title}
                              </button>
                            ) : (
                              <div className="font-bold text-[#0E2730] dark:text-white">
                                {row.title}
                              </div>
                            )}
                            <div className="text-xs text-[#193A5A] dark:text-[#839899] mt-0.5">
                              {row.subtitle}
                            </div>
                            {row.neighbourhoodCategory && (
                              <div className="text-[11px] text-[#193A5A] dark:text-[#D3ECEF] mt-0.5">
                                {row.neighbourhoodCategory}
                              </div>
                            )}
                          </td>

                          {/* Primary Metric Figure */}
                          <td className="py-3 px-3.5 text-right font-mono tabular-nums font-bold text-sm text-[#0E2730] dark:text-white whitespace-nowrap">
                            {row.formattedValue}
                          </td>

                          {/* SVG Proportional Visual Scale */}
                          <td className="py-3 px-3.5">
                            <svg
                              viewBox="0 0 100 8"
                              preserveAspectRatio="none"
                              aria-hidden="true"
                              className="h-2.5 w-full rounded-xs overflow-hidden bg-[#DDE3E6] dark:bg-[#0E2730]"
                            >
                              {row.barSegments.map((seg, sIdx) => {
                                const w = Math.max(
                                  0,
                                  Math.min(100 - cumulativeX, seg.widthPct)
                                );
                                const x = cumulativeX;
                                cumulativeX += w;
                                if (w <= 0) return null;
                                return (
                                  <rect
                                    key={sIdx}
                                    x={x}
                                    y={0}
                                    width={w}
                                    height={8}
                                    className={segmentFillClass(seg.tone)}
                                  />
                                );
                              })}
                              {row.thresholdTickPct != null && (
                                <line
                                  x1={row.thresholdTickPct}
                                  y1={0}
                                  x2={row.thresholdTickPct}
                                  y2={8}
                                  strokeWidth={1}
                                  className="stroke-[#0E2730] dark:stroke-white"
                                />
                              )}
                            </svg>
                            <div className="mt-1 text-[11px] font-mono tabular-nums text-[#193A5A] dark:text-[#839899]">
                              {row.barCaption}
                            </div>
                          </td>

                          {/* Breakdown & Mitigation Cue */}
                          <td className="py-3 px-3.5 text-xs space-y-1">
                            <div className="font-mono tabular-nums text-[#0E2730] dark:text-[#ECEFF0] space-y-0.5">
                              {row.breakdownText
                                .split(/\s*·\s*/)
                                .filter(Boolean)
                                .map((item, bIdx) => (
                                  <div
                                    key={bIdx}
                                    className="flex items-start gap-1.5 leading-snug"
                                  >
                                    <span
                                      aria-hidden="true"
                                      className="text-[#193A5A] dark:text-[#839899] select-none"
                                    >
                                      •
                                    </span>
                                    <span>{item}</span>
                                  </div>
                                ))}
                            </div>
                            <div className="text-[11px] text-[#193A5A] dark:text-[#839899]">
                              {row.mitigationCue}
                            </div>
                          </td>

                          {/* Actions: Drill Down + Map + Brief */}
                          <td className="py-3 px-3.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {canDrillDown && (
                                <button
                                  type="button"
                                  onClick={() => handleDrillDownRow(row)}
                                  title={
                                    row.level === 'ward'
                                      ? 'Drill down to Neighbourhoods in this Ward'
                                      : row.level === 'neighbourhood'
                                      ? 'Drill down to Streets in this Neighbourhood'
                                      : 'Drill down to Blocks on this Street'
                                  }
                                  className="min-h-[34px] px-2.5 py-1 inline-flex items-center gap-1 text-xs font-semibold rounded border border-[#C7D0D4] dark:border-[#0081BC] bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-[#F4F2F1] hover:bg-[#ECEFF0] dark:hover:bg-[#1F4480] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                                >
                                  <span>
                                    {row.level === 'ward'
                                      ? 'Nbhds'
                                      : row.level === 'neighbourhood'
                                      ? 'Streets'
                                      : 'Blocks'}
                                  </span>
                                  <ChevronRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => {
                                  if (row.level === 'ward') {
                                    onJumpToWardOnMap(row.wardName);
                                  } else if (
                                    row.level === 'neighbourhood' &&
                                    row.neighbourhoodId
                                  ) {
                                    onJumpToNeighbourhoodOnMap(row.neighbourhoodId);
                                  } else if (row.blockId) {
                                    onJumpToBlockOnMap(row.blockId, row.neighbourhoodId);
                                  } else if (row.neighbourhoodId) {
                                    onJumpToNeighbourhoodOnMap(row.neighbourhoodId);
                                  }
                                }}
                                title="Focus on Map Explorer"
                                className="min-h-[34px] px-2.5 py-1 inline-flex items-center gap-1 text-xs font-semibold rounded bg-[#005087] hover:bg-[#0071AD] text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                <span>Map</span>
                              </button>

                              {row.briefingTargetNeighbourhoodId && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onOpenBriefingForNeighbourhood(
                                      row.briefingTargetNeighbourhoodId!
                                    )
                                  }
                                  title={
                                    row.level === 'ward'
                                      ? 'Open Plain-Language Summary for highest-pressure neighbourhood in this Ward'
                                      : 'Open Plain-Language Parking Summary'
                                  }
                                  className="min-h-[34px] px-2.5 py-1 inline-flex items-center gap-1 text-xs font-semibold rounded border border-[#C7D0D4] dark:border-[#0081BC] bg-white dark:bg-[#193A5A] text-[#005087] dark:text-[#7DD3FC] hover:bg-[#ECEFF0] dark:hover:bg-[#1F4480] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                                >
                                  <FileText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                  <span>Summary</span>
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Load More Footer + Exclusion Disclosure */}
              <div className="px-4 py-3 bg-[#F4F2F1]/70 dark:bg-[#0E2730]/70 border-t border-[#DDE3E6] dark:border-[#1F4480] flex flex-wrap items-center justify-between gap-3 text-xs text-[#193A5A] dark:text-[#D3ECEF]">
                <div>
                  <span>
                    Showing{' '}
                    <strong className="font-mono tabular-nums">
                      {visibleRows.length.toLocaleString()}
                    </strong>{' '}
                    of{' '}
                    <strong className="font-mono tabular-nums">
                      {rankingResult.rows.length.toLocaleString()}
                    </strong>{' '}
                    ranked {level}s
                  </span>
                  {rankingResult.excludedReason && (
                    <span> · {rankingResult.excludedReason}</span>
                  )}
                </div>

                {visibleLimit < rankingResult.rows.length && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setVisibleLimit((prev) => prev + PAGE_STEP)}
                      className="min-h-[34px] px-3 py-1 font-semibold rounded border border-[#C7D0D4] dark:border-[#0081BC] bg-white dark:bg-[#193A5A] text-[#0E2730] dark:text-[#F4F2F1] hover:bg-[#ECEFF0] dark:hover:bg-[#1F4480] whitespace-nowrap cursor-pointer"
                    >
                      Show {PAGE_STEP} More
                    </button>
                    <button
                      type="button"
                      onClick={() => setVisibleLimit(rankingResult.rows.length)}
                      className="min-h-[34px] px-3 py-1 font-semibold text-[#005087] dark:text-[#7DD3FC] hover:underline whitespace-nowrap cursor-pointer"
                    >
                      Show All ({rankingResult.rows.length.toLocaleString()})
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
