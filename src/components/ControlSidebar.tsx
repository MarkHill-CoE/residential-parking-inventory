import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, FileText, Info, MapPin, RotateCcw, Search, Snowflake, Sun, X } from 'lucide-react';
import type {
  AddressSearchResult,
  MapColorMode,
  NeighbourhoodSummary,
  RuleConfig,
  StatCanCityCommuteDistanceSummary,
  WardSummary,
} from '../types/parking';
import { DEFAULT_RULE_CONFIG } from '../types/parking';
import { computeWinterSnowClearingMetrics } from '../lib/curbSolver';
import type { NeighbourhoodParkingBriefing } from '../lib/demandMitigationPlanner';

// Controls for selecting wards, neighbourhoods, parking distance rules, and map layers
interface ControlSidebarProps {
  wards: WardSummary[];
  neighbourhoods: NeighbourhoodSummary[];
  cityCommuteDistance?: StatCanCityCommuteDistanceSummary | null;
  selectedWardName: string;
  onSelectWard: (wardName: string) => void;
  activeNeighbourhood: NeighbourhoodSummary | null;
  onSelectNeighbourhood: (nbhdId: string) => void;
  onSelectAddress: (result: AddressSearchResult) => void;
  onClearAddress?: () => void;
  rules: RuleConfig;
  onChangeRules: (next: RuleConfig) => void;
  colorMode: MapColorMode;
  onChangeColorMode: (mode: MapColorMode) => void;
  showEfficiencyHeatmap: boolean;
  onToggleEfficiencyHeatmap: (v: boolean) => void;
  heatmapIntensity: number;
  onChangeHeatmapIntensity: (val: number) => void;
  showAlleys: boolean;
  onToggleAlleys: (v: boolean) => void;
  showExcludedRoads: boolean;
  onToggleExcludedRoads: (v: boolean) => void;
  showPointMarkers: boolean;
  onTogglePointMarkers: (v: boolean) => void;
  showTrafficStations: boolean;
  onToggleTrafficStations: (v: boolean) => void;
  parkingBriefing?: NeighbourhoodParkingBriefing | null;
  onOpenParkingBriefing?: () => void;
}

export const ControlSidebar: React.FC<ControlSidebarProps> = ({
  wards,
  neighbourhoods,
  cityCommuteDistance = null,
  selectedWardName,
  activeNeighbourhood,
  onSelectNeighbourhood,
  onSelectAddress,
  onClearAddress,
  rules,
  onChangeRules,
  colorMode,
  onChangeColorMode,
  showEfficiencyHeatmap,
  onToggleEfficiencyHeatmap,
  heatmapIntensity,
  onChangeHeatmapIntensity,
  showAlleys,
  onToggleAlleys,
  showExcludedRoads,
  onToggleExcludedRoads,
  showPointMarkers,
  onTogglePointMarkers,
  showTrafficStations,
  onToggleTrafficStations,
  parkingBriefing = null,
  onOpenParkingBriefing,
}) => {
  const [searchMode, setSearchMode] = useState<'neighbourhood' | 'address'>('address');
  const [nbhdQuery, setNbhdQuery] = useState('');
  const [addressQuery, setAddressQuery] = useState('');
  const [addressResults, setAddressResults] = useState<AddressSearchResult[]>([]);
  const [addressLoading, setAddressLoading] = useState(false);
  const [addressError, setAddressError] = useState<string | null>(null);
  const [matchedAddressLabel, setMatchedAddressLabel] = useState<string | null>(null);
  const [isRegulationsOpen, setIsRegulationsOpen] = useState<boolean>(false);
  const [isMapLayersOpen, setIsMapLayersOpen] = useState<boolean>(false);
  const [showAddressTip, setShowAddressTip] = useState<boolean>(true);
  const [isAddressHovered, setIsAddressHovered] = useState<boolean>(false);

  const isAddressTooltipVisible =
    (showAddressTip || isAddressHovered) &&
    !addressQuery &&
    !matchedAddressLabel &&
    addressResults.length === 0;

  // Filters the neighbourhood list by the search box text
  const filteredNeighbourhoods = useMemo(() => {
    const q = nbhdQuery.trim().toLowerCase();
    return neighbourhoods.filter((n) => {
      return (
        !q ||
        n.descriptiveName.toLowerCase().includes(q) ||
        n.wardName.toLowerCase().includes(q) ||
        n.number.toLowerCase().includes(q)
      );
    });
  }, [neighbourhoods, nbhdQuery]);


  const onSelectNeighbourhoodRef = useRef(onSelectNeighbourhood);
  onSelectNeighbourhoodRef.current = onSelectNeighbourhood;

  // Fetches matching City of Edmonton property addresses when searching by street address
  useEffect(() => {
    if (searchMode !== 'address') return;
    const q = addressQuery.trim();
    if (q.length < 2) {
      setAddressResults([]);
      setAddressLoading(false);
      setAddressError(null);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setAddressLoading(true);
      setAddressError(null);
      try {
        const res = await fetch(`/api/address-search?q=${encodeURIComponent(q)}`, {
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        setAddressResults(Array.isArray(data.results) ? data.results : []);
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          setAddressError('Could not search addresses right now.');
          setAddressResults([]);
        }
      } finally {
        if (!controller.signal.aborted) {
          setAddressLoading(false);
        }
      }
    }, 280);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [searchMode, addressQuery]);

  // Logs neighbourhood filter queries after typing settles
  useEffect(() => {
    if (searchMode !== 'neighbourhood') return;
    const q = nbhdQuery.trim();
    if (q.length < 2) return;
    const timer = window.setTimeout(() => {
      fetch('/api/search-log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          searchType: 'neighbourhood',
          query: q,
          resultCount: filteredNeighbourhoods.length,
        }),
        keepalive: true,
      }).catch(() => {
        // Non-blocking audit log
      });
    }, 450);
    return () => window.clearTimeout(timer);
  }, [searchMode, nbhdQuery, filteredNeighbourhoods.length]);

  const lastAutoCenteredRef = useRef<{ query: string; id: string } | null>(null);

  // Auto-selects and centres the map when a neighbourhood search narrows to 1 match or 1 exact name match
  useEffect(() => {
    const q = nbhdQuery.trim().toLowerCase();
    if (!q) {
      lastAutoCenteredRef.current = null;
      return;
    }

    const exactMatches = filteredNeighbourhoods.filter(
      (n) =>
        n.descriptiveName.toLowerCase() === q ||
        n.name.toLowerCase() === q
    );
    const matched =
      filteredNeighbourhoods.length === 1
        ? filteredNeighbourhoods[0]
        : exactMatches.length === 1
        ? exactMatches[0]
        : null;

    if (!matched) return;
    if (
      lastAutoCenteredRef.current?.query === q &&
      lastAutoCenteredRef.current?.id === matched.id
    ) {
      return;
    }

    const timer = window.setTimeout(() => {
      lastAutoCenteredRef.current = { query: q, id: matched.id };
      setMatchedAddressLabel(null);
      onSelectNeighbourhoodRef.current(matched.id);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [nbhdQuery, filteredNeighbourhoods]);

  const isActiveInFiltered = useMemo(
    () =>
      Boolean(
        activeNeighbourhood &&
          filteredNeighbourhoods.some((n) => n.id === activeNeighbourhood.id)
      ),
    [activeNeighbourhood, filteredNeighbourhoods]
  );

  const activeWardObj = useMemo(
    () => wards.find((w) => w.name === (activeNeighbourhood?.wardName || selectedWardName)),
    [wards, activeNeighbourhood, selectedWardName]
  );

  const winterMetrics = useMemo(
    () => computeWinterSnowClearingMetrics(rules.winterClearedWidthM, 'Local'),
    [rules.winterClearedWidthM]
  );

  return (
    <aside
      aria-label="Neighbourhood and parking rule controls"
      className="w-full lg:w-[336px] shrink-0 border-b lg:border-b-0 lg:border-r border-[#DDE3E6] dark:border-[#1F4480] bg-white dark:bg-[#193A5A] text-[#0E2730] dark:text-[#F4F2F1] overflow-y-auto flex flex-col divide-y divide-[#DDE3E6] dark:divide-[#1F4480]"
    >
      {/* 1. Ward & Neighbourhood Selector */}
      <section className="p-4 space-y-3">
        <div>
          <h2 className="text-sm font-bold text-[#0E2730] dark:text-white">
            1. Ward &amp; Neighbourhood
          </h2>
        </div>

        <div className="space-y-2.5">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor={searchMode === 'neighbourhood' ? 'nbhd-search' : 'address-search'}
                className="block text-xs font-semibold text-[#0E2730] dark:text-[#ECEFF0]"
              >
                {searchMode === 'neighbourhood'
                  ? `Search Neighbourhood (${filteredNeighbourhoods.length})`
                  : 'Search Street Address'}
              </label>
              <div
                role="group"
                aria-label="Search mode"
                className="inline-flex rounded border border-[#C7D0D4] dark:border-[#1F4480] bg-[#F4F2F1] dark:bg-[#0E2730] p-0.5 text-[11px]"
              >
                <button
                  type="button"
                  aria-pressed={searchMode === 'address'}
                  onClick={() => setSearchMode('address')}
                  className={`px-2 py-0.5 rounded font-semibold transition-colors cursor-pointer ${
                    searchMode === 'address'
                      ? 'bg-[#005087] text-white'
                      : 'text-[#193A5A] dark:text-[#D3ECEF] hover:text-[#0E2730] dark:hover:text-white'
                  }`}
                >
                  Street Address
                </button>
                <button
                  type="button"
                  aria-pressed={searchMode === 'neighbourhood'}
                  onClick={() => setSearchMode('neighbourhood')}
                  className={`px-2 py-0.5 rounded font-semibold transition-colors cursor-pointer ${
                    searchMode === 'neighbourhood'
                      ? 'bg-[#005087] text-white'
                      : 'text-[#193A5A] dark:text-[#D3ECEF] hover:text-[#0E2730] dark:hover:text-white'
                  }`}
                >
                  Neighbourhood
                </button>
              </div>
            </div>

            {searchMode === 'neighbourhood' ? (
              <div className="relative">
                <Search
                  aria-hidden="true"
                  className="w-4 h-4 text-[#839899] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                />
                <input
                  id="nbhd-search"
                  type="text"
                  value={nbhdQuery}
                  onChange={(e) => setNbhdQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && filteredNeighbourhoods.length > 0) {
                      e.preventDefault();
                      const q = nbhdQuery.trim().toLowerCase();
                      const exactMatch = filteredNeighbourhoods.find(
                        (n) =>
                          n.descriptiveName.toLowerCase() === q ||
                          n.name.toLowerCase() === q
                      );
                      const chosen = exactMatch || filteredNeighbourhoods[0];
                      lastAutoCenteredRef.current = { query: q, id: chosen.id };
                      setMatchedAddressLabel(null);
                      onSelectNeighbourhood(chosen.id);
                    }
                  }}
                  placeholder="Type neighbourhood name…"
                  className="w-full min-h-[40px] pl-9 pr-8 py-1.5 text-sm bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md text-[#0E2730] dark:text-[#F4F2F1] placeholder:text-[#839899]"
                />
                {nbhdQuery && (
                  <button
                    type="button"
                    aria-label="Clear neighbourhood search"
                    onClick={() => setNbhdQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#839899] hover:text-[#0E2730] dark:hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-1.5">
                <div
                  className="relative"
                  onMouseEnter={() => setIsAddressHovered(true)}
                  onMouseLeave={() => setIsAddressHovered(false)}
                >
                  <MapPin
                    aria-hidden="true"
                    className="w-4 h-4 text-[#1F5E3B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  />
                  <input
                    id="address-search"
                    type="text"
                    aria-describedby={isAddressTooltipVisible ? 'address-search-tooltip' : undefined}
                    value={addressQuery}
                    onFocus={() => setShowAddressTip(false)}
                    onChange={(e) => {
                      setShowAddressTip(false);
                      setAddressQuery(e.target.value);
                      setMatchedAddressLabel(null);
                    }}
                    onKeyDown={async (e) => {
                      if (e.key !== 'Enter') return;
                      e.preventDefault();
                      let top: AddressSearchResult | undefined = addressResults[0];
                      let count = addressResults.length;
                      if (!top && addressQuery.trim().length >= 2) {
                        try {
                          setAddressLoading(true);
                          const res = await fetch(
                            `/api/address-search?q=${encodeURIComponent(addressQuery.trim())}`
                          );
                          if (res.ok) {
                            const data = await res.json();
                            const list: AddressSearchResult[] = Array.isArray(data.results)
                              ? data.results
                              : [];
                            top = list[0];
                            count = list.length;
                          }
                        } catch {
                          // Handled below if no match
                        } finally {
                          setAddressLoading(false);
                        }
                      }
                      if (top) {
                        setAddressQuery(top.address);
                        setMatchedAddressLabel(top.address);
                        setAddressResults([]);
                        fetch('/api/search-log', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            searchType: 'address_select',
                            query: top.address,
                            resultCount: count,
                            selectedNeighbourhoodId: top.neighbourhoodId,
                            selectedNeighbourhoodName: top.neighbourhoodName,
                          }),
                          keepalive: true,
                        }).catch(() => {
                          // Non-blocking audit log
                        });
                        onSelectAddress(top);
                      }
                    }}
                    placeholder="e.g. 9724 76 St or 10530 60A Ave…"
                    className={`w-full min-h-[40px] pl-9 pr-8 py-1.5 text-sm bg-[#E8F6EC] dark:bg-[#E8F6EC] border rounded-md text-[#0E2730] dark:text-[#0E2730] placeholder:text-[#2E5640] dark:placeholder:text-[#2E5640] transition-shadow ${
                      isAddressTooltipVisible
                        ? 'border-[#1F7A4C] dark:border-[#34D399] ring-2 ring-[#34D399]/75 shadow-[0_0_0_4px_rgba(52,211,153,0.18)]'
                        : 'border-[#2B7A4B] dark:border-[#34D399]'
                    }`}
                  />
                  {addressQuery && (
                    <button
                      type="button"
                      aria-label="Clear street address search"
                      onClick={() => {
                        const hadMatched = Boolean(matchedAddressLabel);
                        setAddressQuery('');
                        setAddressResults([]);
                        setMatchedAddressLabel(null);
                        if (hadMatched) {
                          onClearAddress?.();
                        }
                      }}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#1F5E3B] hover:text-[#0E2730] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  )}

                  {isAddressTooltipVisible && (
                    <div
                      id="address-search-tooltip"
                      role="tooltip"
                      className="absolute left-0 right-0 top-full mt-2.5 z-[50] rounded-md bg-[#0E2730] dark:bg-[#062B49] text-white border border-[#34D399] shadow-lg px-3 py-2.5 text-xs leading-snug flex items-start justify-between gap-2"
                    >
                      <span
                        aria-hidden="true"
                        className="absolute -top-1.5 left-6 w-3 h-3 rotate-45 bg-[#0E2730] dark:bg-[#062B49] border-l border-t border-[#34D399]"
                      />
                      <span className="relative font-semibold text-[#E8F6EC]">
                        Enter your street address or select your neighbourhood.
                      </span>
                      <button
                        type="button"
                        aria-label="Dismiss tip"
                        onClick={() => {
                          setShowAddressTip(false);
                          setIsAddressHovered(false);
                        }}
                        className="relative shrink-0 p-0.5 rounded text-[#D3ECEF] hover:text-white cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </div>

                {addressLoading && (
                  <div className="text-[11px] text-[#193A5A] dark:text-[#D3ECEF] px-1">
                    Searching Edmonton addresses…
                  </div>
                )}
                {addressError && (
                  <div className="text-[11px] text-[#89231D] dark:text-[#F9D41B] px-1">
                    {addressError}
                  </div>
                )}
                {!addressLoading &&
                  !addressError &&
                  addressQuery.trim().length >= 2 &&
                  !matchedAddressLabel &&
                  addressResults.length === 0 && (
                    <div className="text-[11px] text-[#193A5A] dark:text-[#D3ECEF] px-1">
                      No matching Edmonton addresses found.
                    </div>
                  )}
                {addressResults.length > 0 && (
                  <ul
                    aria-label="Matching street addresses"
                    className="max-h-44 overflow-y-auto rounded-md border border-[#C7D0D4] dark:border-[#1F4480] bg-white dark:bg-[#0E2730] divide-y divide-[#DDE3E6] dark:divide-[#1F4480]"
                  >
                    {addressResults.map((res) => (
                      <li key={`${res.address}-${res.neighbourhoodId}`}>
                        <button
                          type="button"
                          onClick={() => {
                            setAddressQuery(res.address);
                            setMatchedAddressLabel(res.address);
                            setAddressResults([]);
                            fetch('/api/search-log', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({
                                searchType: 'address_select',
                                query: res.address,
                                resultCount: addressResults.length,
                                selectedNeighbourhoodId: res.neighbourhoodId,
                                selectedNeighbourhoodName: res.neighbourhoodName,
                              }),
                              keepalive: true,
                            }).catch(() => {
                              // Non-blocking audit log
                            });
                            onSelectAddress(res);
                          }}
                          className="w-full px-2.5 py-2 text-left hover:bg-[#F4F2F1] dark:hover:bg-[#193A5A] transition-colors cursor-pointer"
                        >
                          <div className="text-xs font-semibold text-[#0E2730] dark:text-white truncate">
                            {res.address}
                          </div>
                          <div className="text-[11px] text-[#193A5A] dark:text-[#D3ECEF] truncate">
                            {res.neighbourhoodName} - {res.wardName}
                          </div>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {matchedAddressLabel && (
                  <div className="text-[11px] font-medium text-[#027648] dark:text-[#D8EBCF] px-1 truncate">
                    Located: {matchedAddressLabel}
                  </div>
                )}
              </div>
            )}

            <div>
              <label
                htmlFor="nbhd-select"
                className="block text-xs font-semibold text-[#0E2730] dark:text-[#ECEFF0] mb-1"
              >
                Active Neighbourhood
              </label>
            <select
              id="nbhd-select"
              value={
                matchedAddressLabel && activeNeighbourhood
                  ? '__address__'
                  : isActiveInFiltered
                  ? activeNeighbourhood?.id || ''
                  : ''
              }
              onChange={(e) => {
                if (e.target.value && e.target.value !== '__address__') {
                  setMatchedAddressLabel(null);
                  onSelectNeighbourhood(e.target.value);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && activeNeighbourhood) {
                  setMatchedAddressLabel(null);
                  onSelectNeighbourhood(activeNeighbourhood.id);
                }
              }}
              className="w-full min-h-[40px] px-3 py-1.5 text-sm bg-white dark:bg-[#0E2730] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md text-[#0E2730] dark:text-[#F4F2F1] font-semibold"
            >
              {matchedAddressLabel && activeNeighbourhood && (
                <option value="__address__" disabled>
                  {activeNeighbourhood.descriptiveName} - {activeNeighbourhood.wardName} ({matchedAddressLabel})
                </option>
              )}
              {!matchedAddressLabel && !isActiveInFiltered && (
                <option value="" disabled>
                  {filteredNeighbourhoods.length === 0
                    ? 'No matching neighbourhoods'
                    : `Select from ${filteredNeighbourhoods.length} ${
                        filteredNeighbourhoods.length === 1 ? 'match' : 'matches'
                      }…`}
                </option>
              )}
              {filteredNeighbourhoods.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.descriptiveName} - {n.wardName}
                </option>
              ))}
            </select>
            </div>
          </div>

          {(activeWardObj || activeNeighbourhood) && (
            <div
              tabIndex={0}
              className="relative group p-2.5 bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md space-y-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#005087]"
            >
              <div className="font-bold text-[#0E2730] dark:text-white flex items-start justify-between gap-2">
                <span>
                  Typical Weekday Traffic (Local Streets 40 km/h &amp; Under)
                </span>
                <Info
                  className="w-3.5 h-3.5 text-[#193A5A] dark:text-[#D3ECEF] shrink-0 mt-0.5"
                  aria-hidden="true"
                />
              </div>
              {activeWardObj && (
                <div
                  title={
                    activeWardObj.trafficVolume
                      ? `Ward - ${activeWardObj.name} (≤40 km/h local streets): Total ${activeWardObj.trafficVolume.totalWeekdayVolume.toLocaleString()} · Avg ${activeWardObj.trafficVolume.avgWeekdayVolume.toLocaleString()} · Median ${activeWardObj.trafficVolume.medianWeekdayVolume.toLocaleString()} cars/day · ${activeWardObj.trafficVolume.stationCount} counters (2022)`
                      : 'No ≤40 km/h local street traffic counters in this ward'
                  }
                  className="flex items-baseline justify-between gap-2"
                >
                  <span className="text-[#193A5A] dark:text-[#D3ECEF] truncate">
                    Ward - {activeWardObj.name}
                  </span>
                  <span className="font-mono tabular-nums font-semibold text-[#0E2730] dark:text-white shrink-0">
                    {activeWardObj.trafficVolume
                      ? `${activeWardObj.trafficVolume.totalWeekdayVolume.toLocaleString()} cars/day`
                      : 'No counters'}
                  </span>
                </div>
              )}
              {activeNeighbourhood && (
                <div
                  title={
                    activeNeighbourhood.trafficVolume
                      ? `Neighbourhood - ${activeNeighbourhood.descriptiveName} (≤40 km/h local streets): Total ${activeNeighbourhood.trafficVolume.totalWeekdayVolume.toLocaleString()} · Avg ${activeNeighbourhood.trafficVolume.avgWeekdayVolume.toLocaleString()} · Median ${activeNeighbourhood.trafficVolume.medianWeekdayVolume.toLocaleString()} cars/day · ${activeNeighbourhood.trafficVolume.stationCount} counters (2022)`
                      : 'No ≤40 km/h local street traffic counters in this neighbourhood'
                  }
                  className="flex items-baseline justify-between gap-2 pt-1 border-t border-[#DDE3E6] dark:border-[#1F4480]"
                >
                  <span className="text-[#193A5A] dark:text-[#D3ECEF] truncate">
                    Neighbourhood - {activeNeighbourhood.descriptiveName}
                  </span>
                  <span className="font-mono tabular-nums font-semibold text-[#0E2730] dark:text-white shrink-0">
                    {activeNeighbourhood.trafficVolume
                      ? `${activeNeighbourhood.trafficVolume.totalWeekdayVolume.toLocaleString()} cars/day`
                      : 'No counters'}
                  </span>
                </div>
              )}

              {/* Hover / Focus Tooltip */}
              <div
                role="tooltip"
                className="pointer-events-none opacity-0 invisible group-hover:opacity-100 group-hover:visible group-focus-within:opacity-100 group-focus-within:visible transition-opacity duration-150 absolute left-0 right-0 top-full mt-1.5 z-40 p-2.5 rounded-md bg-[#0E2730] text-[#F4F2F1] border border-[#1F4480] shadow-lg text-[11px] space-y-1"
              >
                <div className="font-mono text-[#D3ECEF]">
                  City traffic counts on 40 km/h &amp; under streets (2022)
                </div>
                {activeWardObj?.trafficVolume && (
                  <div className="font-mono tabular-nums">
                    Ward - {activeWardObj.name}: Avg{' '}
                    {activeWardObj.trafficVolume.avgWeekdayVolume.toLocaleString()} · Median{' '}
                    {activeWardObj.trafficVolume.medianWeekdayVolume.toLocaleString()} ·{' '}
                    {activeWardObj.trafficVolume.stationCount} counters
                  </div>
                )}
                {activeNeighbourhood?.trafficVolume && (
                  <div className="font-mono tabular-nums">
                    Neighbourhood - {activeNeighbourhood.descriptiveName}: Avg{' '}
                    {activeNeighbourhood.trafficVolume.avgWeekdayVolume.toLocaleString()} · Median{' '}
                    {activeNeighbourhood.trafficVolume.medianWeekdayVolume.toLocaleString()} ·{' '}
                    {activeNeighbourhood.trafficVolume.stationCount} counters
                  </div>
                )}
              </div>
            </div>
          )}

          {activeNeighbourhood && (
            <div className="p-2.5 bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md space-y-2 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-bold text-[#0E2730] dark:text-white">
                    Census 2021 · {activeNeighbourhood.descriptiveName}
                  </div>
                  <div className="text-[11px] text-[#193A5A] dark:text-[#D3ECEF]">
                    Statistics Canada / data.edmonton.ca
                  </div>
                </div>
              </div>

              {activeNeighbourhood.census2021 ? (
                <>
                  <div className="grid grid-cols-2 gap-2 pt-1 border-t border-[#DDE3E6] dark:border-[#1F4480]">
                    <div>
                      <div className="text-[11px] text-[#193A5A] dark:text-[#D3ECEF]">
                        2021 Population
                      </div>
                      <div className="font-mono tabular-nums text-sm font-bold text-[#0E2730] dark:text-white">
                        {activeNeighbourhood.census2021.totalPopulation.toLocaleString()}
                      </div>
                      {activeWardObj?.census2021 && (
                        <div className="text-[10px] font-mono tabular-nums text-[#193A5A] dark:text-[#839899]">
                          Ward: {activeWardObj.census2021.totalPopulation.toLocaleString()}
                        </div>
                      )}
                    </div>

                    <div className="border-l border-[#DDE3E6] dark:border-[#1F4480] pl-2.5">
                      <div className="text-[11px] text-[#193A5A] dark:text-[#D3ECEF]">
                        Working Age (15–64)
                      </div>
                      <div className="font-mono tabular-nums text-sm font-bold text-[#027648] dark:text-[#D8EBCF]">
                        {activeNeighbourhood.census2021.workingAge15To64.toLocaleString()}{' '}
                        <span className="text-[11px] font-semibold">
                          ({activeNeighbourhood.census2021.workingAgeSharePct.toFixed(1)}%)
                        </span>
                      </div>
                      {activeWardObj?.census2021 && (
                        <div className="text-[10px] font-mono tabular-nums text-[#193A5A] dark:text-[#839899]">
                          Ward: {activeWardObj.census2021.workingAge15To64.toLocaleString()} (
                          {activeWardObj.census2021.workingAgeSharePct.toFixed(1)}%)
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Census 2021 Household Income, Housing Affordability, Homeownership & Adults/HH */}
                  {(() => {
                    const hh = activeNeighbourhood.census2021.household;
                    const wardHh = activeWardObj?.census2021?.household;
                    const ownPct = hh.ownerPct ?? 0;
                    const rentPct = hh.renterPct ?? 0;
                    const tenureSum = ownPct + rentPct;
                    const ownBarWidth = tenureSum > 0 ? (ownPct / tenureSum) * 100 : 0;
                    const rentBarWidth = tenureSum > 0 ? (rentPct / tenureSum) * 100 : 0;

                    return (
                      <div className="pt-1.5 border-t border-[#DDE3E6] dark:border-[#1F4480] space-y-2">
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <div className="text-[11px] text-[#193A5A] dark:text-[#D3ECEF]">
                              Median Household Income
                            </div>
                            <div className="font-mono tabular-nums text-sm font-bold text-[#0E2730] dark:text-white">
                              {hh.medianHouseholdIncome != null
                                ? `$${hh.medianHouseholdIncome.toLocaleString()}`
                                : 'Suppressed (x)'}
                            </div>
                            {wardHh?.medianHouseholdIncome != null ? (
                              <div className="text-[10px] font-mono tabular-nums text-[#193A5A] dark:text-[#839899]">
                                Ward: ${wardHh.medianHouseholdIncome.toLocaleString()}
                              </div>
                            ) : hh.medianAfterTaxHouseholdIncome != null ? (
                              <div className="text-[10px] font-mono tabular-nums text-[#193A5A] dark:text-[#839899]">
                                After-tax: ${hh.medianAfterTaxHouseholdIncome.toLocaleString()}
                              </div>
                            ) : null}
                          </div>

                          <div className="border-l border-[#DDE3E6] dark:border-[#1F4480] pl-2.5">
                            <div className="text-[11px] text-[#193A5A] dark:text-[#D3ECEF]">
                              Spending 30%+ on Housing
                            </div>
                            <div className="font-mono tabular-nums text-sm font-bold text-[#0E2730] dark:text-white">
                              {hh.spending30PctPlusPct != null
                                ? `${hh.spending30PctPlusPct.toFixed(1)}%`
                                : 'Suppressed (x)'}
                            </div>
                            {hh.spending30PctPlusPct != null && (
                              <div className="text-[10px] font-mono tabular-nums text-[#193A5A] dark:text-[#839899]">
                                {hh.spending30PctPlusHouseholds.toLocaleString()} /{' '}
                                {hh.shelterEvaluatedHouseholds.toLocaleString()} HH
                                {wardHh?.spending30PctPlusPct != null
                                  ? ` · Ward ${wardHh.spending30PctPlusPct.toFixed(1)}%`
                                  : ''}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2 pt-1.5 border-t border-[#DDE3E6]/70 dark:border-[#1F4480]/70">
                          <div>
                            <div className="text-[11px] text-[#193A5A] dark:text-[#D3ECEF]">
                              Avg Adults per Household
                            </div>
                            <div className="font-mono tabular-nums text-sm font-bold text-[#0E2730] dark:text-white">
                              {hh.avgAdultsPerHousehold != null
                                ? hh.avgAdultsPerHousehold.toFixed(2)
                                : '—'}{' '}
                              {hh.avgAdultsPerHousehold != null && (
                                <span className="text-[11px] font-normal text-[#193A5A] dark:text-[#D3ECEF]">
                                  adults (15+)
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] font-mono tabular-nums text-[#193A5A] dark:text-[#839899]">
                              {hh.avgHouseholdSize != null
                                ? `Total HH size: ${hh.avgHouseholdSize.toFixed(1)}`
                                : `${hh.privateHouseholds100Pct.toLocaleString()} households`}
                              {wardHh?.avgAdultsPerHousehold != null
                                ? ` · Ward ${wardHh.avgAdultsPerHousehold.toFixed(2)}`
                                : ''}
                            </div>
                          </div>

                          <div className="border-l border-[#DDE3E6] dark:border-[#1F4480] pl-2.5">
                            <div className="text-[11px] text-[#193A5A] dark:text-[#D3ECEF]">
                              Homeownership (Own / Rent)
                            </div>
                            {hh.ownerPct != null && hh.renterPct != null ? (
                              <>
                                <div className="font-mono tabular-nums text-xs font-bold text-[#0E2730] dark:text-white leading-tight mt-0.5">
                                  <span className="text-[#027648] dark:text-[#D8EBCF]">
                                    {hh.ownerPct.toFixed(1)}% Own
                                  </span>{' '}
                                  ·{' '}
                                  <span className="text-[#005087] dark:text-[#7DD3FC]">
                                    {hh.renterPct.toFixed(1)}% Rent
                                  </span>
                                </div>
                                <svg
                                  viewBox="0 0 100 6"
                                  preserveAspectRatio="none"
                                  aria-hidden="true"
                                  className="h-1.5 w-full rounded-sm overflow-hidden mt-1 bg-[#DDE3E6] dark:bg-[#193A5A]"
                                >
                                  <rect
                                    x={0}
                                    y={0}
                                    width={ownBarWidth}
                                    height={6}
                                    className="fill-[#027648]"
                                  />
                                  <rect
                                    x={ownBarWidth}
                                    y={0}
                                    width={rentBarWidth}
                                    height={6}
                                    className="fill-[#0081BC]"
                                  />
                                </svg>
                                <div className="text-[10px] font-mono tabular-nums text-[#193A5A] dark:text-[#839899] mt-0.5">
                                  {hh.ownerHouseholds.toLocaleString()} own ·{' '}
                                  {hh.renterHouseholds.toLocaleString()} rent
                                </div>
                              </>
                            ) : (
                              <div className="font-mono tabular-nums text-xs font-semibold text-[#193A5A] dark:text-[#839899]">
                                Suppressed (x)
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Canada Census 2021 Private Dwellings, Vacancy Rate & Structural Type (100% Data) */}
                  {activeNeighbourhood.census2021.dwellings &&
                    (() => {
                      const dw = activeNeighbourhood.census2021!.dwellings!;
                      const wardDw = activeWardObj?.census2021?.dwellings;
                      const structTot = dw.occupiedByStructuralTypeTotal;
                      const pctStruct = (v: number) =>
                        structTot > 0 ? ((v / structTot) * 100).toFixed(1) : '0.0';

                      const structItems = [
                        {
                          label: 'Single-detached house',
                          val: dw.structuralTypes.singleDetached,
                          dotClass: 'bg-[#005087]',
                          fillClass: 'fill-[#005087]',
                        },
                        {
                          label: 'Semi-detached house',
                          val: dw.structuralTypes.semiDetached,
                          dotClass: 'bg-[#0081BC]',
                          fillClass: 'fill-[#0081BC]',
                        },
                        {
                          label: 'Row house',
                          val: dw.structuralTypes.rowHouse,
                          dotClass: 'bg-[#2A9D8F]',
                          fillClass: 'fill-[#2A9D8F]',
                        },
                        {
                          label: 'Apartment or flat in a duplex',
                          val: dw.structuralTypes.apartmentDuplex,
                          dotClass: 'bg-[#027648]',
                          fillClass: 'fill-[#027648]',
                        },
                        {
                          label: 'Apartment < 5 storeys',
                          val: dw.structuralTypes.apartmentUnder5Storeys,
                          dotClass: 'bg-[#F37727]',
                          fillClass: 'fill-[#F37727]',
                        },
                        {
                          label: 'Apartment 5+ storeys',
                          val: dw.structuralTypes.apartment5PlusStoreys,
                          dotClass: 'bg-[#6B4C9A]',
                          fillClass: 'fill-[#6B4C9A]',
                        },
                        {
                          label: 'Other single-attached house',
                          val: dw.structuralTypes.otherSingleAttached,
                          dotClass: 'bg-[#B55D00]',
                          fillClass: 'fill-[#B55D00]',
                        },
                        {
                          label: 'Movable dwelling',
                          val: dw.structuralTypes.movableDwelling,
                          dotClass: 'bg-[#839899]',
                          fillClass: 'fill-[#839899]',
                        },
                      ];

                      let accX = 0;
                      const structBars = structItems.map((item) => {
                        const w = structTot > 0 ? (item.val / structTot) * 100 : 0;
                        const x = accX;
                        accX += w;
                        return { ...item, x, w };
                      });

                      const occupiedBarW =
                        dw.totalPrivateDwellings != null &&
                        dw.totalPrivateDwellings > 0 &&
                        dw.occupiedByUsualResidents != null
                          ? Math.min(
                              100,
                              (dw.occupiedByUsualResidents / dw.totalPrivateDwellings) * 100
                            )
                          : 0;
                      const vacantBarW = Math.max(0, 100 - occupiedBarW);

                      return (
                        <>
                          {/* Total Private Dwellings, Occupied by Usual Residents & Vacancy Rate */}
                          {dw.totalPrivateDwellings != null &&
                            dw.occupiedByUsualResidents != null && (
                              <div className="pt-1.5 border-t border-[#DDE3E6] dark:border-[#1F4480] space-y-1.5">
                                <div className="flex items-baseline justify-between gap-2">
                                  <span className="font-semibold text-[#0E2730] dark:text-white">
                                    Private Dwellings &amp; Vacancy Rate
                                  </span>
                                  <span className="text-[10px] font-mono text-[#193A5A] dark:text-[#839899]">
                                    100% Data
                                  </span>
                                </div>

                                <div className="space-y-1 text-[11px]">
                                  <div className="flex items-baseline justify-between gap-2">
                                    <span className="text-[#193A5A] dark:text-[#D3ECEF]">
                                      Total private dwellings
                                    </span>
                                    <span className="font-mono tabular-nums font-bold text-[#0E2730] dark:text-white">
                                      {dw.totalPrivateDwellings.toLocaleString()}
                                    </span>
                                  </div>

                                  <div className="flex items-baseline justify-between gap-2">
                                    <span className="text-[#193A5A] dark:text-[#D3ECEF]">
                                      Private dwellings occupied by usual residents
                                    </span>
                                    <span className="font-mono tabular-nums font-semibold text-[#027648] dark:text-[#D8EBCF]">
                                      {dw.occupiedByUsualResidents.toLocaleString()}
                                    </span>
                                  </div>

                                  <div className="flex items-baseline justify-between gap-2 pt-1 border-t border-[#DDE3E6]/70 dark:border-[#1F4480]/70">
                                    <span className="font-semibold text-[#0E2730] dark:text-white">
                                      Vacancy Rate (Total − Occupied)
                                    </span>
                                    <span className="font-mono tabular-nums font-bold text-[#89231D] dark:text-[#F9D41B]">
                                      {dw.vacancyRatePct != null
                                        ? `${dw.vacancyRatePct.toFixed(1)}%`
                                        : '—'}{' '}
                                      {dw.unoccupiedPrivateDwellings != null && (
                                        <span className="text-[10px] font-normal text-[#193A5A] dark:text-[#D3ECEF]">
                                          ({dw.unoccupiedPrivateDwellings.toLocaleString()} vacant)
                                        </span>
                                      )}
                                    </span>
                                  </div>
                                </div>

                                {dw.totalPrivateDwellings > 0 && (
                                  <svg
                                    viewBox="0 0 100 6"
                                    preserveAspectRatio="none"
                                    aria-hidden="true"
                                    className="h-1.5 w-full rounded-sm overflow-hidden bg-[#DDE3E6] dark:bg-[#193A5A]"
                                  >
                                    <rect
                                      x={0}
                                      y={0}
                                      width={occupiedBarW}
                                      height={6}
                                      className="fill-[#027648]"
                                    />
                                    <rect
                                      x={occupiedBarW}
                                      y={0}
                                      width={vacantBarW}
                                      height={6}
                                      className="fill-[#F37727]"
                                    />
                                  </svg>
                                )}

                                <div className="text-[10px] font-mono tabular-nums text-[#193A5A] dark:text-[#839899]">
                                  {wardDw?.vacancyRatePct != null
                                    ? `Ward vacancy: ${wardDw.vacancyRatePct.toFixed(1)}% (${(wardDw.unoccupiedPrivateDwellings ?? 0).toLocaleString()} vacant)`
                                    : ''}
                                  {wardDw?.vacancyRatePct != null && dw.edmontonVacancyRatePct != null
                                    ? ' · '
                                    : ''}
                                  {dw.edmontonVacancyRatePct != null
                                    ? `Edmonton: ${dw.edmontonVacancyRatePct.toFixed(1)}%`
                                    : ''}
                                </div>
                              </div>
                            )}

                          {/* Total - Occupied private dwellings by structural type of dwelling - 100% data */}
                          <div className="pt-1.5 border-t border-[#DDE3E6] dark:border-[#1F4480] space-y-1.5">
                            <div className="flex items-start justify-between gap-2">
                              <span className="font-semibold text-[#0E2730] dark:text-white leading-snug">
                                Total - Occupied private dwellings by structural type of dwelling - 100% data
                              </span>
                              <span className="font-mono tabular-nums text-xs font-bold text-[#0E2730] dark:text-white shrink-0">
                                {structTot.toLocaleString()}
                              </span>
                            </div>

                            {structTot > 0 && (
                              <>
                                <svg
                                  viewBox="0 0 100 8"
                                  preserveAspectRatio="none"
                                  aria-hidden="true"
                                  className="h-2 w-full rounded-sm overflow-hidden bg-[#DDE3E6] dark:bg-[#193A5A]"
                                >
                                  {structBars.map((b) =>
                                    b.w > 0 ? (
                                      <rect
                                        key={b.label}
                                        x={b.x}
                                        y={0}
                                        width={b.w}
                                        height={8}
                                        className={b.fillClass}
                                      >
                                        <title>{`${b.label}: ${b.val.toLocaleString()} (${pctStruct(b.val)}%)`}</title>
                                      </rect>
                                    ) : null
                                  )}
                                </svg>

                                <div className="space-y-1 pt-0.5">
                                  {structItems.map((item) => (
                                    <div
                                      key={item.label}
                                      className="flex items-center justify-between gap-2 text-[11px]"
                                    >
                                      <span className="flex items-center gap-1.5 text-[#193A5A] dark:text-[#ECEFF0] truncate">
                                        <span
                                          aria-hidden="true"
                                          className={`w-2 h-2 rounded-[2px] shrink-0 ${item.dotClass}`}
                                        />
                                        <span className="truncate">{item.label}</span>
                                      </span>
                                      <span className="font-mono tabular-nums text-[#0E2730] dark:text-white shrink-0">
                                        {item.val.toLocaleString()}{' '}
                                        <span className="text-[#193A5A] dark:text-[#839899]">
                                          ({pctStruct(item.val)}%)
                                        </span>
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              </>
                            )}
                          </div>
                        </>
                      );
                    })()}

                  {/* Neighbourhood Garage & Secondary Suite Data */}
                  <div className="pt-1.5 border-t border-[#DDE3E6] dark:border-[#1F4480] space-y-1.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-semibold text-[#0E2730] dark:text-white">
                        Garages &amp; Approved Suites
                      </span>
                      {activeNeighbourhood.garageSuite ? (
                        <span className="font-mono tabular-nums text-[10px] font-semibold text-[#005087] dark:text-[#7DD3FC]">
                          Rank #{activeNeighbourhood.garageSuite.rank} /{' '}
                          {activeNeighbourhood.garageSuite.includedCount}
                        </span>
                      ) : (
                        <span className="font-mono text-[10px] text-[#839899]">
                          Too few homes (&lt;50)
                        </span>
                      )}
                    </div>

                    {activeNeighbourhood.garageSuite ? (
                      (() => {
                        const gs = activeNeighbourhood.garageSuite;
                        const wardGs = activeWardObj?.garageSuite ?? null;
                        const garagedBarW = Math.max(
                          0,
                          Math.min(100, gs.garageCoveragePct)
                        );
                        const ungaragedSuiteBarW = Math.max(
                          0,
                          Math.min(100 - garagedBarW, gs.ungaragedSuitePct)
                        );
                        const hasGarageDeficit =
                          gs.householdsPerGarage != null && gs.householdsPerGarage > 1.25;
                        return (
                          <>
                            <div className="grid grid-cols-2 gap-2">
                              <div>
                                <div className="font-mono tabular-nums text-xs font-bold text-[#0E2730] dark:text-white">
                                  {gs.totalResParcels.toLocaleString()} homes
                                </div>
                                <div className="text-[10px] text-[#193A5A] dark:text-[#839899]">
                                  Taxed living units (&gt;30 m²)
                                </div>
                              </div>
                              <div className="border-l border-[#DDE3E6] dark:border-[#1F4480] pl-2.5">
                                <div className="font-mono tabular-nums text-xs font-bold text-[#005087] dark:text-[#7DD3FC]">
                                  {gs.parcelsWithGarage.toLocaleString()}{' '}
                                  <span className="font-normal text-[10px] text-[#193A5A] dark:text-[#839899]">
                                    ({gs.garageCoveragePct.toFixed(1)}%)
                                  </span>
                                </div>
                                <div className="text-[10px] text-[#193A5A] dark:text-[#839899]">
                                  Lots With a Garage
                                </div>
                              </div>
                            </div>

                            <svg
                              viewBox="0 0 100 6"
                              preserveAspectRatio="none"
                              aria-hidden="true"
                              className="h-1.5 w-full rounded-sm overflow-hidden bg-[#DDE3E6] dark:bg-[#193A5A]"
                            >
                              {garagedBarW > 0 && (
                                <rect
                                  x={0}
                                  y={0}
                                  width={garagedBarW}
                                  height={6}
                                  className="fill-[#005087] dark:fill-[#0098D5]"
                                >
                                  <title>{`Lots with a garage: ${gs.parcelsWithGarage.toLocaleString()} (${gs.garageCoveragePct.toFixed(1)}%)`}</title>
                                </rect>
                              )}
                              {ungaragedSuiteBarW > 0 && (
                                <rect
                                  x={garagedBarW}
                                  y={0}
                                  width={ungaragedSuiteBarW}
                                  height={6}
                                  className="fill-[#F37727]"
                                >
                                  <title>{`Suites without a garage: ${gs.suitesNoGarage.toLocaleString()} (${gs.ungaragedSuitePct.toFixed(1)}%)`}</title>
                                </rect>
                              )}
                            </svg>

                            <div className="grid grid-cols-2 gap-2 pt-0.5">
                              <div>
                                <div className="font-mono tabular-nums text-xs font-bold text-[#027648] dark:text-[#D8EBCF]">
                                  {gs.legalSuites.toLocaleString()}{' '}
                                  <span className="font-normal text-[10px] text-[#193A5A] dark:text-[#839899]">
                                    ({gs.suitePenetrationPct.toFixed(1)}%)
                                  </span>
                                </div>
                                <div className="text-[10px] text-[#193A5A] dark:text-[#839899]">
                                  Approved Suites
                                </div>
                              </div>
                              <div className="border-l border-[#DDE3E6] dark:border-[#1F4480] pl-2.5">
                                <div
                                  className={`font-mono tabular-nums text-xs font-bold ${
                                    gs.suitesNoGarage > 0
                                      ? 'text-[#B54708] dark:text-[#F9D41B]'
                                      : 'text-[#0E2730] dark:text-white'
                                  }`}
                                >
                                  {gs.suitesNoGarage.toLocaleString()}{' '}
                                  <span className="font-normal text-[10px] text-[#193A5A] dark:text-[#839899]">
                                    ({gs.ungaragedSuitePct.toFixed(1)}%)
                                  </span>
                                </div>
                                <div className="text-[10px] text-[#193A5A] dark:text-[#839899]">
                                  Suites Without a Garage
                                </div>
                              </div>
                            </div>

                            <div className="grid grid-cols-2 gap-2 pt-0.5 border-t border-[#DDE3E6]/70 dark:border-[#1F4480]/70">
                              <div>
                                <div className="font-mono tabular-nums text-xs font-bold text-[#0E2730] dark:text-white">
                                  {gs.effectiveHouseholds.toLocaleString()}
                                </div>
                                <div className="text-[10px] text-[#193A5A] dark:text-[#839899]">
                                  Total Households
                                </div>
                              </div>
                              <div className="border-l border-[#DDE3E6] dark:border-[#1F4480] pl-2.5">
                                <div
                                  className={`font-mono tabular-nums text-xs font-bold ${
                                    hasGarageDeficit
                                      ? 'text-[#89231D] dark:text-[#F9D41B]'
                                      : 'text-[#005087] dark:text-[#7DD3FC]'
                                  }`}
                                >
                                  {gs.householdsPerGarage != null
                                    ? gs.householdsPerGarage.toFixed(2)
                                    : 'N/A'}
                                </div>
                                <div className="text-[10px] text-[#193A5A] dark:text-[#839899]">
                                  {hasGarageDeficit
                                    ? 'Household/Garage (>1.25 tight)'
                                    : 'Household/Garage'}
                                </div>
                              </div>
                            </div>

                            {wardGs && (
                              <div className="text-[10px] font-mono tabular-nums text-[#193A5A] dark:text-[#839899]">
                                Ward: {wardGs.garageCoveragePct.toFixed(1)}% with garage ·{' '}
                                {wardGs.suitePenetrationPct.toFixed(1)}% suites ·{' '}
                                {wardGs.householdsPerGarage != null
                                  ? `${wardGs.householdsPerGarage.toFixed(2)} homes/garage`
                                  : 'N/A'}
                              </div>
                            )}
                          </>
                        );
                      })()
                    ) : (
                      <div className="text-[11px] text-[#193A5A] dark:text-[#D3ECEF]">
                        Not included in the garage and suite check (fewer than 50 residential lots).
                      </div>
                    )}
                  </div>

                  {/* Canadian Census 2021 Average Commute Distance & Duration */}
                  {(activeNeighbourhood.census2021.commuting?.avgCommuteDistanceKm != null ||
                    cityCommuteDistance != null) && (
                    <div className="pt-1.5 border-t border-[#DDE3E6] dark:border-[#1F4480] space-y-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-semibold text-[#0E2730] dark:text-white">
                          Avg Commute Distance (Straight-Line)
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <div className="font-mono tabular-nums text-sm font-bold text-[#005087] dark:text-[#7DD3FC]">
                            {activeNeighbourhood.census2021.commuting?.avgCommuteDistanceKm != null
                              ? `${activeNeighbourhood.census2021.commuting.avgCommuteDistanceKm.toFixed(1)} km`
                              : cityCommuteDistance
                              ? `${cityCommuteDistance.edmontonAvgDistanceKm.toFixed(1)} km`
                              : 'x'}
                          </div>
                          <div className="text-[10px] font-mono tabular-nums text-[#193A5A] dark:text-[#839899]">
                            {activeNeighbourhood.census2021.commuting?.avgCommuteDurationMin != null
                              ? `Avg duration: ${activeNeighbourhood.census2021.commuting.avgCommuteDurationMin.toFixed(1)} min`
                              : 'Straight-line home-to-work'}
                          </div>
                        </div>

                        <div className="border-l border-[#DDE3E6] dark:border-[#1F4480] pl-2.5 text-[10px] font-mono tabular-nums text-[#193A5A] dark:text-[#D3ECEF] space-y-0.5">
                          {activeWardObj?.census2021?.commuting?.avgCommuteDistanceKm != null && (
                            <div>
                              Ward:{' '}
                              <strong className="text-[#0E2730] dark:text-white">
                                {activeWardObj.census2021.commuting.avgCommuteDistanceKm.toFixed(1)}{' '}
                                km
                              </strong>
                            </div>
                          )}
                          {cityCommuteDistance && (
                            <>
                              <div>
                                Edmonton:{' '}
                                <strong className="text-[#0E2730] dark:text-white">
                                  {cityCommuteDistance.edmontonAvgDistanceKm.toFixed(1)} km
                                </strong>{' '}
                                <span className="text-[#193A5A] dark:text-[#839899]">
                                  (med {cityCommuteDistance.edmontonMedianDistanceKm.toFixed(1)})
                                </span>
                              </div>
                              <div>
                                Canada:{' '}
                                <strong className="text-[#0E2730] dark:text-white">
                                  {cityCommuteDistance.canadaAvgDistanceKm.toFixed(1)} km
                                </strong>
                              </div>
                            </>
                          )}
                        </div>
                      </div>

                      {cityCommuteDistance && (
                        <div className="text-[10px] font-mono tabular-nums text-[#193A5A] dark:text-[#839899] pt-0.5">
                          Edmonton by mode: Car {cityCommuteDistance.byModeAvgDistanceKm.carTruckVan.toFixed(1)} km · Transit {cityCommuteDistance.byModeAvgDistanceKm.publicTransit.toFixed(1)} km · Walk/Bike {cityCommuteDistance.byModeAvgDistanceKm.activeTransport.toFixed(1)} km
                        </div>
                      )}
                    </div>
                  )}

                  <div className="pt-1.5 border-t border-[#DDE3E6] dark:border-[#1F4480] space-y-1.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-semibold text-[#0E2730] dark:text-white">
                        Main Mode of Commuting (15+)
                      </span>
                      {activeNeighbourhood.census2021.commuting && (
                        <span className="font-mono tabular-nums text-[11px] text-[#193A5A] dark:text-[#D3ECEF]">
                          {activeNeighbourhood.census2021.commuting.totalCommuters.toLocaleString()}{' '}
                          commuters
                        </span>
                      )}
                    </div>

                    {activeNeighbourhood.census2021.commuting &&
                    activeNeighbourhood.census2021.commuting.totalCommuters > 0 ? (
                      (() => {
                        const cm = activeNeighbourhood.census2021.commuting;
                        const tot = cm.totalCommuters;
                        const pct = (v: number) => ((v / tot) * 100).toFixed(1);
                        const modes = [
                          {
                            label: 'Car/Van — Driver',
                            val: cm.driver,
                            color: 'bg-[#005087]',
                          },
                          {
                            label: 'Car/Van — Passenger',
                            val: cm.passenger,
                            color: 'bg-[#0081BC]',
                          },
                          {
                            label: 'Public Transit',
                            val: cm.publicTransit,
                            color: 'bg-[#F37727]',
                          },
                          {
                            label: 'Walked',
                            val: cm.walked,
                            color: 'bg-[#027648]',
                          },
                          {
                            label: 'Bicycle',
                            val: cm.bicycle,
                            color: 'bg-[#6B4C9A]',
                          },
                          {
                            label: 'Other Method',
                            val: cm.otherMethod,
                            color: 'bg-[#839899]',
                          },
                        ];

                        return (
                          <>
                            <div
                              aria-hidden="true"
                              className="h-2 w-full rounded-sm overflow-hidden flex bg-[#DDE3E6] dark:bg-[#193A5A]"
                            >
                              {modes.map((m) =>
                                m.val > 0 ? (
                                  <div
                                    key={m.label}
                                    className={`${m.color} h-full`}
                                    style={{ width: `${(m.val / tot) * 100}%` }}
                                    title={`${m.label}: ${m.val.toLocaleString()} (${pct(m.val)}%)`}
                                  />
                                ) : null
                              )}
                            </div>

                            <div className="space-y-1 pt-0.5">
                              {modes.map((m) => (
                                <div
                                  key={m.label}
                                  className="flex items-center justify-between gap-2 text-[11px]"
                                >
                                  <span className="flex items-center gap-1.5 text-[#193A5A] dark:text-[#ECEFF0] truncate">
                                    <span
                                      aria-hidden="true"
                                      className={`w-2 h-2 rounded-[2px] shrink-0 ${m.color}`}
                                    />
                                    <span className="truncate">{m.label}</span>
                                  </span>
                                  <span className="font-mono tabular-nums text-[#0E2730] dark:text-white shrink-0">
                                    {m.val.toLocaleString()}{' '}
                                    <span className="text-[#193A5A] dark:text-[#839899]">
                                      ({pct(m.val)}%)
                                    </span>
                                  </span>
                                </div>
                              ))}
                            </div>
                          </>
                        );
                      })()
                    ) : (
                      <div className="text-[11px] text-[#193A5A] dark:text-[#D3ECEF]">
                        {activeNeighbourhood.census2021.commutingSuppressed
                          ? '25% sample commuting breakdown suppressed by Statistics Canada for confidentiality.'
                          : 'No employed commuter sample reported for this area in 2021.'}
                      </div>
                    )}
                  </div>

                  {/* Estimated Resident Cars (Census 2021) */}
                  <div className="pt-1.5 border-t border-[#DDE3E6] dark:border-[#1F4480] space-y-1.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-semibold text-[#0E2730] dark:text-white">
                        Estimated Cars Owned Here
                      </span>
                      {activeNeighbourhood.census2021.carOwnership ? (
                        <span className="font-mono tabular-nums text-[10px] font-semibold text-[#005087] dark:text-[#7DD3FC]">
                          Rank #{activeNeighbourhood.census2021.carOwnership.rank} /{' '}
                          {activeNeighbourhood.census2021.carOwnership.includedCount} · Score{' '}
                          {(activeNeighbourhood.census2021.carOwnership.compositeScore ?? 0).toFixed(1)}
                        </span>
                      ) : (
                        <span className="font-mono text-[10px] text-[#839899]">Not ranked</span>
                      )}
                    </div>

                    {activeNeighbourhood.census2021.carOwnership ? (
                      (() => {
                        const co = activeNeighbourhood.census2021.carOwnership;
                        const wardCo = activeWardObj?.census2021?.carOwnership ?? null;
                        const scoreW = Math.max(0, Math.min(100, co.compositeScore ?? 0));
                        return (
                          <>
                            <div className="grid grid-cols-3 gap-1.5 text-center">
                              <div className="p-1.5 rounded bg-white dark:bg-[#193A5A] border border-[#DDE3E6] dark:border-[#1F4480]">
                                <div className="font-mono tabular-nums text-xs font-bold text-[#005087] dark:text-[#7DD3FC]">
                                  {co.estCarsPerAdult.toFixed(2)}
                                </div>
                                <div className="text-[10px] text-[#193A5A] dark:text-[#D3ECEF]">
                                  Cars / Adult
                                </div>
                              </div>
                              <div className="p-1.5 rounded bg-white dark:bg-[#193A5A] border border-[#DDE3E6] dark:border-[#1F4480]">
                                <div className="font-mono tabular-nums text-xs font-bold text-[#027648] dark:text-[#D8EBCF]">
                                  {co.estTotalCars.toLocaleString()}
                                </div>
                                <div className="text-[10px] text-[#193A5A] dark:text-[#D3ECEF]">
                                  Est. Cars
                                </div>
                              </div>
                              <div className="p-1.5 rounded bg-white dark:bg-[#193A5A] border border-[#DDE3E6] dark:border-[#1F4480]">
                                <div className="font-mono tabular-nums text-xs font-bold text-[#0E2730] dark:text-[#F9D41B]">
                                  {co.estCarsPerHousehold.toFixed(2)}
                                </div>
                                <div className="text-[10px] text-[#193A5A] dark:text-[#D3ECEF]">
                                  Cars / Home
                                </div>
                              </div>
                            </div>

                            <svg
                              viewBox="0 0 100 5"
                              preserveAspectRatio="none"
                              aria-hidden="true"
                              className="h-1.5 w-full rounded-sm overflow-hidden bg-[#DDE3E6] dark:bg-[#193A5A]"
                            >
                              <rect
                                x={0}
                                y={0}
                                width={scoreW}
                                height={5}
                                className="fill-[#005087] dark:fill-[#0098D5]"
                              />
                            </svg>

                            <div className="text-[10px] font-mono tabular-nums text-[#193A5A] dark:text-[#839899] leading-snug">
                              Adults 15+: {co.pop15Plus.toLocaleString()} · 15km+ drive: {co.longCommute15KmPlusPct.toFixed(1)}% · Houses/row: {co.groundDwellingPct.toFixed(1)}%
                              {wardCo && (
                                <div className="pt-0.5 text-[#193A5A] dark:text-[#D3ECEF]">
                                  Ward cars: <strong className="text-[#0E2730] dark:text-white">{wardCo.estTotalCars.toLocaleString()}</strong> ({wardCo.estCarsPerAdult.toFixed(2)}/adult · {wardCo.estCarsPerHousehold.toFixed(2)}/home)
                                </div>
                              )}
                            </div>
                          </>
                        );
                      })()
                    ) : (
                      <div className="text-[11px] text-[#193A5A] dark:text-[#D3ECEF]">
                        Not included in car estimate (under 100 residents or Census sample hidden for privacy).
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <div className="pt-1 border-t border-[#DDE3E6] dark:border-[#1F4480] space-y-2">
                  <div className="text-[11px] text-[#193A5A] dark:text-[#D3ECEF]">
                    Non-residential or post-2021 developing corridor — no 2021 Federal Census residential population reported.
                  </div>
                  {activeNeighbourhood.garageSuite && (
                    <div className="pt-1.5 border-t border-[#DDE3E6] dark:border-[#1F4480] space-y-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-semibold text-[#0E2730] dark:text-white">
                          Garage &amp; Secondary Suite Data
                        </span>
                        <span className="font-mono tabular-nums text-[10px] font-semibold text-[#005087] dark:text-[#7DD3FC]">
                          Rank #{activeNeighbourhood.garageSuite.rank} /{' '}
                          {activeNeighbourhood.garageSuite.includedCount}
                        </span>
                      </div>
                      <div className="text-[10px] font-mono text-[#193A5A] dark:text-[#D3ECEF]">
                        {activeNeighbourhood.garageSuite.typology} ·{' '}
                        {activeNeighbourhood.garageSuite.totalResParcels.toLocaleString()} res. parcels ·{' '}
                        {activeNeighbourhood.garageSuite.parcelsWithGarage.toLocaleString()} garaged ({activeNeighbourhood.garageSuite.garageCoveragePct.toFixed(1)}%) ·{' '}
                        {activeNeighbourhood.garageSuite.legalSuites.toLocaleString()} suites ({activeNeighbourhood.garageSuite.suitesNoGarage.toLocaleString()} un-garaged) ·{' '}
                        {activeNeighbourhood.garageSuite.householdsPerGarage != null
                          ? `${activeNeighbourhood.garageSuite.householdsPerGarage.toFixed(2)} HH/garage`
                          : 'N/A'}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Compact Neighbourhood Parking Demand, Challenges & Mitigation Summary */}
              {parkingBriefing && (
                <div className="pt-2 border-t border-[#DDE3E6] dark:border-[#1F4480] space-y-2">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-semibold text-[#0E2730] dark:text-white">
                      Parking Demand &amp; Mitigation
                    </span>
                    <span
                      className={`font-mono text-[10px] font-semibold ${
                        parkingBriefing.pressureTier === 'Acute Curb Deficit'
                          ? 'text-[#89231D] dark:text-[#F9D41B]'
                          : parkingBriefing.pressureTier === 'Elevated Evening Spillover'
                          ? 'text-[#B54708] dark:text-[#F9D41B]'
                          : parkingBriefing.pressureTier === 'Balanced / Localized Pinch'
                          ? 'text-[#005087] dark:text-[#7DD3FC]'
                          : 'text-[#027648] dark:text-[#D8EBCF]'
                      }`}
                    >
                      {parkingBriefing.pressureTier}
                    </span>
                  </div>

                  {parkingBriefing.isResidentialEvaluated ? (
                    (() => {
                      const { balance, supply, challenges, mitigations } = parkingBriefing;
                      const activeSat =
                        balance.activeSeasonSaturationPct ??
                        balance.summerSaturationPct ??
                        0;
                      const satBarW = Math.max(0, Math.min(100, activeSat));
                      const satBarClass =
                        activeSat >= 85
                          ? 'fill-[#89231D] dark:fill-[#F9D41B]'
                          : activeSat >= 50
                          ? 'fill-[#F37727]'
                          : activeSat >= 25
                          ? 'fill-[#005087] dark:fill-[#0098D5]'
                          : 'fill-[#027648]';

                      return (
                        <>
                          <div className="grid grid-cols-3 gap-1.5 text-center">
                            <div className="p-1.5 rounded bg-white dark:bg-[#193A5A] border border-[#DDE3E6] dark:border-[#1F4480]">
                              <div className="font-mono tabular-nums text-xs font-bold text-[#B54708] dark:text-[#F9D41B]">
                                {balance.estCurbSpilloverCars.toLocaleString()}
                              </div>
                              <div className="text-[10px] text-[#193A5A] dark:text-[#D3ECEF]">
                                Spillover Cars
                              </div>
                            </div>
                            <div className="p-1.5 rounded bg-white dark:bg-[#193A5A] border border-[#DDE3E6] dark:border-[#1F4480]">
                              <div className="font-mono tabular-nums text-xs font-bold text-[#027648] dark:text-[#D8EBCF]">
                                {supply.isLoaded && balance.summerSaturationPct != null
                                  ? `${balance.summerSaturationPct.toFixed(0)}%`
                                  : '…'}
                              </div>
                              <div className="text-[10px] text-[#193A5A] dark:text-[#D3ECEF]">
                                Summer Curb
                              </div>
                            </div>
                            <div className="p-1.5 rounded bg-white dark:bg-[#193A5A] border border-[#DDE3E6] dark:border-[#1F4480]">
                              <div className="font-mono tabular-nums text-xs font-bold text-[#005087] dark:text-[#7DD3FC]">
                                {supply.isLoaded && balance.winterSaturationPct != null
                                  ? `${balance.winterSaturationPct.toFixed(0)}%`
                                  : '…'}
                              </div>
                              <div className="text-[10px] text-[#193A5A] dark:text-[#D3ECEF]">
                                Winter Curb
                              </div>
                            </div>
                          </div>

                          <svg
                            viewBox="0 0 100 5"
                            preserveAspectRatio="none"
                            aria-hidden="true"
                            className="h-1.5 w-full rounded-sm overflow-hidden bg-[#DDE3E6] dark:bg-[#193A5A]"
                          >
                            {satBarW > 0 && (
                              <rect
                                x={0}
                                y={0}
                                width={satBarW}
                                height={5}
                                className={satBarClass}
                              />
                            )}
                          </svg>

                          <div className="space-y-1 text-[11px] leading-snug">
                            {challenges[0] && (
                              <div className="text-[#0E2730] dark:text-[#ECEFF0]">
                                <span className="font-semibold text-[#193A5A] dark:text-[#D3ECEF]">
                                  Challenge:{' '}
                                </span>
                                {challenges[0].title}
                              </div>
                            )}
                            {mitigations[0] && (
                              <div className="text-[#0E2730] dark:text-[#ECEFF0]">
                                <span className="font-semibold text-[#027648] dark:text-[#D8EBCF]">
                                  Opportunity:{' '}
                                </span>
                                {mitigations[0].shortLabel}
                              </div>
                            )}
                          </div>
                        </>
                      );
                    })()
                  ) : (
                    <div className="text-[11px] text-[#193A5A] dark:text-[#D3ECEF]">
                      {parkingBriefing.executiveHeadline}
                    </div>
                  )}

                  {onOpenParkingBriefing && (
                    <button
                      type="button"
                      onClick={onOpenParkingBriefing}
                      className="w-full min-h-[38px] px-3 py-1.5 inline-flex items-center justify-center gap-1.5 text-xs font-semibold rounded-md bg-[#005087] hover:bg-[#0071AD] text-white transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>Open Demand &amp; Mitigation Brief</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

      </section>

      {/* 2. Seasonal Curb Condition & Dual Car Space Length Standards */}
      <section className="p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-[#0E2730] dark:text-white">
            2. Season &amp; Car Space Lengths
          </h2>
          <button
            type="button"
            onClick={() => onChangeRules(DEFAULT_RULE_CONFIG)}
            className="min-h-[32px] px-2 inline-flex items-center gap-1.5 text-xs font-semibold text-[#005087] dark:text-[#D3ECEF] hover:underline rounded whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Reset Defaults</span>
          </button>
        </div>

        {/* Seasonal Curb Solver Toggle (Summer Bare Curb vs. Winter Snow Clearing) */}
        <div className="space-y-2.5">
          <div
            role="group"
            aria-label="Seasonal curb condition"
            className="grid grid-cols-2 gap-1 p-1 bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md"
          >
            <button
              type="button"
              aria-pressed={rules.seasonMode === 'summer'}
              onClick={() => onChangeRules({ ...rules, seasonMode: 'summer' })}
              className={`min-h-[36px] px-2.5 py-1.5 inline-flex items-center justify-center gap-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                rules.seasonMode === 'summer'
                  ? 'bg-[#005087] text-white'
                  : 'text-[#0E2730] dark:text-[#F4F2F1] hover:bg-[#ECEFF0] dark:hover:bg-[#193A5A]'
              }`}
            >
              <Sun className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Summer Curb</span>
            </button>
            <button
              type="button"
              aria-pressed={rules.seasonMode === 'winter'}
              onClick={() => onChangeRules({ ...rules, seasonMode: 'winter' })}
              className={`min-h-[36px] px-2.5 py-1.5 inline-flex items-center justify-center gap-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                rules.seasonMode === 'winter'
                  ? 'bg-[#005087] text-white'
                  : 'text-[#0E2730] dark:text-[#F4F2F1] hover:bg-[#ECEFF0] dark:hover:bg-[#193A5A]'
              }`}
            >
              <Snowflake className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Winter Snow</span>
            </button>
          </div>

          {rules.seasonMode === 'winter' && (
            <div className="pt-2 pb-1 border-t border-b border-[#DDE3E6] dark:border-[#1F4480] space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <label
                  htmlFor="winter-cleared-width-range"
                  className="font-semibold text-[#0E2730] dark:text-[#ECEFF0]"
                >
                  Snow-Clearing Road Width
                </label>
                <span className="font-mono tabular-nums font-bold text-[#005087] dark:text-[#7DD3FC]">
                  {rules.winterClearedWidthM.toFixed(1)}m cleared
                </span>
              </div>

              {/* Single-pointer step buttons + range slider (WCAG 2.2 SC 2.5.7) */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  aria-label="Decrease winter snow-clearing road width by 0.5 metres"
                  onClick={() =>
                    onChangeRules({
                      ...rules,
                      winterClearedWidthM: Math.max(
                        5.0,
                        Number((rules.winterClearedWidthM - 0.5).toFixed(1))
                      ),
                    })
                  }
                  className="min-w-[32px] min-h-[32px] border border-[#C7D0D4] dark:border-[#1F4480] rounded bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-white font-mono font-bold cursor-pointer"
                >
                  -
                </button>
                <input
                  id="winter-cleared-width-range"
                  type="range"
                  min={5.0}
                  max={8.5}
                  step={0.5}
                  value={rules.winterClearedWidthM}
                  onChange={(e) =>
                    onChangeRules({
                      ...rules,
                      winterClearedWidthM: parseFloat(e.target.value),
                    })
                  }
                  className="flex-1 accent-[#005087] cursor-pointer"
                />
                <button
                  type="button"
                  aria-label="Increase winter snow-clearing road width by 0.5 metres"
                  onClick={() =>
                    onChangeRules({
                      ...rules,
                      winterClearedWidthM: Math.min(
                        8.5,
                        Number((rules.winterClearedWidthM + 0.5).toFixed(1))
                      ),
                    })
                  }
                  className="min-w-[32px] min-h-[32px] border border-[#C7D0D4] dark:border-[#1F4480] rounded bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-white font-mono font-bold cursor-pointer"
                >
                  +
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                {[
                  { widthM: 5.5, label: '5.5m Narrow' },
                  { widthM: 6.5, label: '6.5m Standard' },
                  { widthM: 8.0, label: '8.0m Wide' },
                ].map((preset) => {
                  const isActive = Math.abs(rules.winterClearedWidthM - preset.widthM) < 0.05;
                  return (
                    <button
                      key={preset.widthM}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() =>
                        onChangeRules({
                          ...rules,
                          winterClearedWidthM: preset.widthM,
                        })
                      }
                      className={`min-h-[32px] px-2 py-1 text-[11px] rounded border font-mono tabular-nums transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        isActive
                          ? 'bg-[#005087] text-white border-[#0081BC] font-semibold'
                          : 'bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-[#F4F2F1] border-[#C7D0D4] dark:border-[#1F4480] hover:bg-[#ECEFF0] dark:hover:bg-[#1F4480]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              <p className="text-[11px] font-mono tabular-nums text-[#193A5A] dark:text-[#D3ECEF] leading-snug">
                ~{winterMetrics.windrowShelfPerSideM.toFixed(2)}m snow shelf/side · −
                {winterMetrics.endTaperM.toFixed(1)}m buffer at each corner &amp; driveway cut
              </p>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div className="p-2.5 bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md">
            <label
              htmlFor="design-len"
              className="block text-xs font-bold text-[#027648] dark:text-[#D8EBCF]"
            >
              On Paper (7.0m)
            </label>
            <div className="flex items-center justify-between gap-1 mt-1.5">
              <input
                id="design-len"
                type="number"
                min={5.5}
                max={9.0}
                step={0.5}
                value={rules.designStallLengthM}
                onChange={(e) =>
                  onChangeRules({
                    ...rules,
                    designStallLengthM: Math.max(5, Number(e.target.value) || 7.0),
                  })
                }
                className="w-16 min-h-[34px] px-2 py-1 text-xs font-mono tabular-nums bg-white dark:bg-[#193A5A] border border-[#C7D0D4] dark:border-[#1F4480] rounded text-[#0E2730] dark:text-white"
              />
              <span className="text-xs font-mono text-[#193A5A] dark:text-[#ECEFF0]">m / car</span>
            </div>
          </div>

          <div className="p-2.5 bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md">
            <label
              htmlFor="conserv-len"
              className="block text-xs font-bold text-[#0E2730] dark:text-[#F9D41B]"
            >
              Everyday Fit (10.5m)
            </label>
            <div className="flex items-center justify-between gap-1 mt-1.5">
              <input
                id="conserv-len"
                type="number"
                min={7.5}
                max={14.0}
                step={0.5}
                value={rules.conservativeStallLengthM}
                onChange={(e) =>
                  onChangeRules({
                    ...rules,
                    conservativeStallLengthM: Math.max(7, Number(e.target.value) || 10.5),
                  })
                }
                className="w-16 min-h-[34px] px-2 py-1 text-xs font-mono tabular-nums bg-white dark:bg-[#193A5A] border border-[#C7D0D4] dark:border-[#1F4480] rounded text-[#0E2730] dark:text-white"
              />
              <span className="text-xs font-mono text-[#193A5A] dark:text-[#ECEFF0]">m / car</span>
            </div>
          </div>
        </div>
      </section>

      {/* 3. Curbside No-Parking Buffer Rules */}
      <section className="p-4">
        <button
          type="button"
          aria-expanded={isRegulationsOpen}
          aria-controls="sidebar-parking-regulations-panel"
          onClick={() => setIsRegulationsOpen((prev) => !prev)}
          className="w-full flex items-center justify-between gap-2 text-left text-sm font-bold text-[#0E2730] dark:text-white hover:text-[#005087] dark:hover:text-[#D3ECEF] transition-colors cursor-pointer"
        >
          <span>Parking Regulations Applied</span>
          <ChevronDown
            aria-hidden="true"
            className={`w-4 h-4 shrink-0 text-[#193A5A] dark:text-[#D3ECEF] transition-transform duration-150 ${
              isRegulationsOpen ? 'rotate-180' : ''
            }`}
          />
        </button>

        {isRegulationsOpen && (
          <div id="sidebar-parking-regulations-panel" className="mt-2.5 space-y-1.5 text-xs">
          <label className="min-h-[34px] flex items-center justify-between gap-2 cursor-pointer">
            <span className="flex items-center gap-2.5 text-[#0E2730] dark:text-[#F4F2F1]">
              <input
                type="checkbox"
                checked={rules.enableHydrants}
                onChange={(e) =>
                  onChangeRules({ ...rules, enableHydrants: e.target.checked })
                }
                className="w-4 h-4 accent-[#005087] rounded shrink-0"
              />
              <span>Fire Hydrants (±{rules.hydrantBufferEachSideM}m)</span>
            </span>
            <span className="font-mono tabular-nums text-[#193A5A] dark:text-[#D3ECEF]">
              {(rules.hydrantBufferEachSideM * 2).toFixed(1)}m
            </span>
          </label>

          <label className="min-h-[34px] flex items-center justify-between gap-2 cursor-pointer">
            <span className="flex items-center gap-2.5 text-[#0E2730] dark:text-[#F4F2F1]">
              <input
                type="checkbox"
                checked={rules.enableAlleyJunctions}
                onChange={(e) =>
                  onChangeRules({ ...rules, enableAlleyJunctions: e.target.checked })
                }
                className="w-4 h-4 accent-[#005087] rounded shrink-0"
              />
              <span>Alley Entrances (±{rules.alleyBufferEachSideM}m)</span>
            </span>
            <span className="font-mono tabular-nums text-[#193A5A] dark:text-[#D3ECEF]">
              Opening + {(rules.alleyBufferEachSideM * 2).toFixed(1)}m
            </span>
          </label>

          <label className="min-h-[34px] flex items-center justify-between gap-2 cursor-pointer">
            <span className="flex items-center gap-2.5 text-[#0E2730] dark:text-[#F4F2F1]">
              <input
                type="checkbox"
                checked={rules.enableBusStops}
                onChange={(e) =>
                  onChangeRules({ ...rules, enableBusStops: e.target.checked })
                }
                className="w-4 h-4 accent-[#005087] rounded shrink-0"
              />
              <span>ETS Bus Stops</span>
            </span>
            <span className="font-mono tabular-nums text-[#193A5A] dark:text-[#D3ECEF]">
              {rules.busStopLengthM.toFixed(1)}m
            </span>
          </label>

          <label className="min-h-[34px] flex items-center justify-between gap-2 cursor-pointer">
            <span className="flex items-center gap-2.5 text-[#0E2730] dark:text-[#F4F2F1]">
              <input
                type="checkbox"
                checked={rules.enableDatsStops}
                onChange={(e) =>
                  onChangeRules({ ...rules, enableDatsStops: e.target.checked })
                }
                className="w-4 h-4 accent-[#005087] rounded shrink-0"
              />
              <span>DATS Bus Stops</span>
            </span>
            <span className="font-mono tabular-nums text-[#193A5A] dark:text-[#D3ECEF]">
              {rules.datsStopLengthM.toFixed(1)}m
            </span>
          </label>

          <label className="min-h-[34px] flex items-center justify-between gap-2 cursor-pointer">
            <span className="flex items-center gap-2.5 text-[#0E2730] dark:text-[#F4F2F1]">
              <input
                type="checkbox"
                checked={rules.enableAccessibleStalls}
                onChange={(e) =>
                  onChangeRules({ ...rules, enableAccessibleStalls: e.target.checked })
                }
                className="w-4 h-4 accent-[#005087] rounded shrink-0"
              />
              <span>Accessible Parking Stalls</span>
            </span>
            <span className="font-mono tabular-nums text-[#193A5A] dark:text-[#D3ECEF]">
              {rules.accessibleStallLengthM.toFixed(1)}m
            </span>
          </label>

          <label className="min-h-[34px] flex items-center justify-between gap-2 cursor-pointer">
            <span className="flex items-center gap-2.5 text-[#0E2730] dark:text-[#F4F2F1]">
              <input
                type="checkbox"
                checked={rules.enableLoadingZones}
                onChange={(e) =>
                  onChangeRules({ ...rules, enableLoadingZones: e.target.checked })
                }
                className="w-4 h-4 accent-[#005087] rounded shrink-0"
              />
              <span>Loading Zones</span>
            </span>
            <span className="font-mono tabular-nums text-[#193A5A] dark:text-[#D3ECEF]">
              {rules.loadingZoneLengthM.toFixed(1)}m
            </span>
          </label>

          <div className="space-y-1.5 pt-0.5">
            <label className="min-h-[34px] flex items-center justify-between gap-2 cursor-pointer">
              <span className="flex items-center gap-2.5 text-[#0E2730] dark:text-[#F4F2F1]">
                <input
                  type="checkbox"
                  checked={rules.enableDriveways}
                  onChange={(e) =>
                    onChangeRules({ ...rules, enableDriveways: e.target.checked })
                  }
                  className="w-4 h-4 accent-[#005087] rounded shrink-0"
                />
                <span>Front Driveways (±{rules.drivewayBufferEachSideM}m)</span>
              </span>
              <span className="font-mono tabular-nums text-[#193A5A] dark:text-[#D3ECEF]">
                {(rules.drivewayApronWidthM + rules.drivewayBufferEachSideM * 2).toFixed(1)}m
              </span>
            </label>

            {/* Single-pointer step buttons + slider for WCAG 2.2 SC 2.5.7 compliance */}
            {rules.enableDriveways && (
              <div className="pl-6 flex items-center justify-between gap-2 text-xs text-[#193A5A] dark:text-[#ECEFF0]">
                <label htmlFor="driveway-apron-range">
                  Width ({rules.drivewayApronWidthM.toFixed(1)}m)
                </label>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-label="Decrease driveway width by 0.5 metres"
                    onClick={() =>
                      onChangeRules({
                        ...rules,
                        drivewayApronWidthM: Math.max(
                          3.0,
                          Number((rules.drivewayApronWidthM - 0.5).toFixed(1))
                        ),
                      })
                    }
                    className="min-w-[30px] min-h-[30px] border border-[#C7D0D4] dark:border-[#1F4480] rounded bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-white font-mono font-bold cursor-pointer"
                  >
                    -
                  </button>
                  <input
                    id="driveway-apron-range"
                    type="range"
                    min={3.0}
                    max={6.5}
                    step={0.5}
                    value={rules.drivewayApronWidthM}
                    onChange={(e) =>
                      onChangeRules({
                        ...rules,
                        drivewayApronWidthM: parseFloat(e.target.value),
                      })
                    }
                    className="w-20 accent-[#005087] cursor-pointer"
                  />
                  <button
                    type="button"
                    aria-label="Increase driveway width by 0.5 metres"
                    onClick={() =>
                      onChangeRules({
                        ...rules,
                        drivewayApronWidthM: Math.min(
                          6.5,
                          Number((rules.drivewayApronWidthM + 0.5).toFixed(1))
                        ),
                      })
                    }
                    className="min-w-[30px] min-h-[30px] border border-[#C7D0D4] dark:border-[#1F4480] rounded bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-white font-mono font-bold cursor-pointer"
                  >
                    +
                  </button>
                </div>
              </div>
            )}
          </div>

          <label className="min-h-[34px] flex items-center justify-between gap-2 cursor-pointer">
            <span className="flex items-center gap-2.5 text-[#0E2730] dark:text-[#F4F2F1]">
              <input
                type="checkbox"
                checked={rules.includeIntersectionSetback}
                onChange={(e) =>
                  onChangeRules({
                    ...rules,
                    includeIntersectionSetback: e.target.checked,
                  })
                }
                className="w-4 h-4 accent-[#005087] rounded shrink-0"
              />
              <span>Street Corners (Bylaw 5590)</span>
            </span>
            <span className="font-mono tabular-nums text-[#193A5A] dark:text-[#D3ECEF]">
              {rules.intersectionSetbackM.toFixed(1)}m
            </span>
          </label>
          </div>
        )}
      </section>

      {/* 4. Map Layers */}
      <section className="p-4">
        <button
          type="button"
          aria-expanded={isMapLayersOpen}
          aria-controls="sidebar-map-layers-panel"
          onClick={() => setIsMapLayersOpen((prev) => !prev)}
          className="w-full flex items-center justify-between gap-2 text-left text-sm font-bold text-[#0E2730] dark:text-white hover:text-[#005087] dark:hover:text-[#D3ECEF] transition-colors cursor-pointer"
        >
          <span>Map Layers</span>
          <ChevronDown
            aria-hidden="true"
            className={`w-4 h-4 shrink-0 text-[#193A5A] dark:text-[#D3ECEF] transition-transform duration-150 ${
              isMapLayersOpen ? 'rotate-180' : ''
            }`}
          />
        </button>

        {isMapLayersOpen && (
          <div id="sidebar-map-layers-panel" className="mt-3 space-y-3">
            <div>
          <label
            htmlFor="color-mode"
            className="block text-xs font-semibold text-[#0E2730] dark:text-[#ECEFF0] mb-1"
          >
            Colour Streets By
          </label>
          <select
            id="color-mode"
            value={colorMode}
            onChange={(e) => onChangeColorMode(e.target.value as MapColorMode)}
            className="w-full min-h-[40px] px-3 py-1.5 text-sm bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md text-[#0E2730] dark:text-[#F4F2F1]"
          >
            <option value="efficiency">Curb Tightness (Usable vs. Total %)</option>
            <option value="capacity">Parking Spaces per 100m</option>
            <option value="typology">Back Alley vs. Front Driveway</option>
            <option value="renyi_loss">Everyday Fit Loss</option>
          </select>
        </div>

        <div className="space-y-1.5 text-xs text-[#0E2730] dark:text-[#F4F2F1]">
          <div className="space-y-1.5">
            <label className="min-h-[34px] flex items-center gap-2.5 cursor-pointer font-semibold">
              <input
                type="checkbox"
                checked={showEfficiencyHeatmap}
                onChange={(e) => onToggleEfficiencyHeatmap(e.target.checked)}
                className="accent-[#005087] rounded w-4 h-4 shrink-0"
              />
              <span>Show Curb Tightness Heatmap</span>
            </label>

            {showEfficiencyHeatmap && (
              <div className="pl-6 flex items-center justify-between gap-2 text-xs text-[#193A5A] dark:text-[#ECEFF0]">
                <label htmlFor="heatmap-opacity">
                  Strength ({Math.round(heatmapIntensity * 100)}%)
                </label>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-label="Decrease heatmap strength"
                    onClick={() =>
                      onChangeHeatmapIntensity(
                        Math.max(0.35, Number((heatmapIntensity - 0.15).toFixed(2)))
                      )
                    }
                    className="min-w-[30px] min-h-[30px] border border-[#C7D0D4] dark:border-[#1F4480] rounded bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-white font-mono font-bold cursor-pointer"
                  >
                    -
                  </button>
                  <input
                    id="heatmap-opacity"
                    type="range"
                    min={0.35}
                    max={1}
                    step={0.05}
                    value={heatmapIntensity}
                    onChange={(e) => onChangeHeatmapIntensity(parseFloat(e.target.value))}
                    className="w-20 accent-[#005087] cursor-pointer"
                  />
                  <button
                    type="button"
                    aria-label="Increase heatmap strength"
                    onClick={() =>
                      onChangeHeatmapIntensity(
                        Math.min(1, Number((heatmapIntensity + 0.15).toFixed(2)))
                      )
                    }
                    className="min-w-[30px] min-h-[30px] border border-[#C7D0D4] dark:border-[#1F4480] rounded bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-white font-mono font-bold cursor-pointer"
                  >
                    +
                  </button>
                </div>
              </div>
            )}
          </div>

          <label className="min-h-[34px] flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={showAlleys}
              onChange={(e) => onToggleAlleys(e.target.checked)}
              className="accent-[#005087] rounded w-4 h-4 shrink-0"
            />
            <span>Show Alleys (0 Curbside Spaces)</span>
          </label>
          <label className="min-h-[34px] flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={showPointMarkers}
              onChange={(e) => onTogglePointMarkers(e.target.checked)}
              className="accent-[#005087] rounded w-4 h-4 shrink-0"
            />
            <span>Show Hydrant &amp; Bus Stop Dots</span>
          </label>
          <label className="min-h-[34px] flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={showTrafficStations}
              onChange={(e) => onToggleTrafficStations(e.target.checked)}
              className="accent-[#005087] rounded w-4 h-4 shrink-0"
            />
            <span>Show Weekday Traffic Counters</span>
          </label>
          <label className="min-h-[34px] flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={showExcludedRoads}
              onChange={(e) => onToggleExcludedRoads(e.target.checked)}
              className="accent-[#005087] rounded w-4 h-4 shrink-0"
            />
            <span>Show Excluded &gt;40 km/h Roads</span>
          </label>
        </div>
          </div>
        )}
      </section>
    </aside>
  );
};
