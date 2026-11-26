import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  ChevronRight,
  Info,
  Loader2,
  Map as MapIcon,
  Phone,
  Search,
  Snowflake,
  Sun,
} from 'lucide-react';
import type {
  CustomPinOverride,
  EvaluatedBlock,
  NeighbourhoodInventoryPayload,
  NeighbourhoodSummary,
  RoadSegmentRaw,
  RuleConfig,
  StreetRollup,
  WardInventoryPayload,
  WardSummary,
} from '../types/parking';
import { evaluateNeighbourhoodBlocks, groupBlocksByStreet } from '../lib/curbSolver';
import type { NeighbourhoodParkingBriefing } from '../lib/demandMitigationPlanner';
import { fetchWardInventoryCached, getCachedWardInventory } from '../lib/wardInventoryClient';

export type StoryDrillLevel = 'ward' | 'neighbourhood' | 'street' | 'block';

interface StoryHubViewProps {
  isDark: boolean;
  wards: WardSummary[];
  neighbourhoods: NeighbourhoodSummary[];
  selectedWardName: string;
  onSelectWard: (wardName: string) => void;
  activeNeighbourhood: NeighbourhoodSummary | null;
  onSelectNeighbourhood: (nbhdId: string) => void;
  selectedStreetName: string;
  onSelectStreet: (streetName: string) => void;
  selectedBlock: EvaluatedBlock | null;
  onSelectBlock: (blockId: string) => void;
  inventory: NeighbourhoodInventoryPayload | null;
  loadingInventory: boolean;
  evaluatedBlocks: EvaluatedBlock[];
  customPins: CustomPinOverride[];
  rules: RuleConfig;
  onChangeRules: (next: RuleConfig) => void;
  parkingBriefing: NeighbourhoodParkingBriefing | null;
  onOpenTab: (
    tab: 'map' | 'ledger' | 'rankings' | 'methodology' | 'data'
  ) => void;
  onOpenBriefingModal: () => void;
  onOpenHelp311: () => void;
}

type DeductionSliceId =
  | 'usable'
  | 'driveways_alleys'
  | 'corners_hydrants'
  | 'bus_signs'
  | 'winter_snow';

interface CurbSummaryMetrics {
  scopeTitle: string;
  scopeSubtitle: string;
  blockCount: number;
  grossCurbM: number;
  usableCurbM: number;
  restrictedCurbM: number;
  painted7mStalls: number;
  renyiExpectedStalls: number;
  conservative105Stalls: number;
  drivewaysAndAlleysM: number;
  cornersAndHydrantsM: number;
  busAndSignsM: number;
  winterLossM: number;
  winterStallLoss: number;
}

function summarizeBlocks(
  list: EvaluatedBlock[],
  scopeTitle: string,
  scopeSubtitle: string
): CurbSummaryMetrics {
  let grossCurbM = 0;
  let usableCurbM = 0;
  let restrictedCurbM = 0;
  let painted7mStalls = 0;
  let renyiExpectedStalls = 0;
  let conservative105Stalls = 0;
  let drivewaysAndAlleysM = 0;
  let cornersAndHydrantsM = 0;
  let busAndSignsM = 0;
  let winterLossM = 0;
  let winterStallLoss = 0;

  for (const b of list) {
    grossCurbM += b.totalGrossCurbM;
    usableCurbM += b.totalUsableCurbM;
    restrictedCurbM += b.totalRestrictedCurbM;
    painted7mStalls += b.totalDesignStalls;
    renyiExpectedStalls += b.totalRenyiExpectedStalls;
    conservative105Stalls += b.totalConservativeStalls;
    drivewaysAndAlleysM +=
      b.restrictionBreakdownM.driveway + b.restrictionBreakdownM.alley_junction;
    cornersAndHydrantsM +=
      b.restrictionBreakdownM.intersection_setback + b.restrictionBreakdownM.hydrant;
    busAndSignsM +=
      b.restrictionBreakdownM.bus_stop +
      b.restrictionBreakdownM.dats_stop +
      b.restrictionBreakdownM.accessible_stall +
      b.restrictionBreakdownM.loading_zone +
      b.restrictionBreakdownM.no_parking_zone;
    winterLossM += b.winterCurbLossM;
    winterStallLoss += b.winterStallLoss;
  }

  return {
    scopeTitle,
    scopeSubtitle,
    blockCount: list.length,
    grossCurbM,
    usableCurbM,
    restrictedCurbM,
    painted7mStalls,
    renyiExpectedStalls,
    conservative105Stalls,
    drivewaysAndAlleysM,
    cornersAndHydrantsM,
    busAndSignsM,
    winterLossM,
    winterStallLoss,
  };
}

function formatCurbLength(metres: number): string {
  if (metres >= 2000) return `${(metres / 1000).toFixed(2)} km`;
  return `${Math.round(metres).toLocaleString()} m`;
}

export const StoryHubView: React.FC<StoryHubViewProps> = ({
  isDark,
  wards,
  neighbourhoods,
  selectedWardName,
  onSelectWard,
  activeNeighbourhood,
  onSelectNeighbourhood,
  selectedStreetName,
  onSelectStreet,
  selectedBlock,
  onSelectBlock,
  inventory,
  loadingInventory,
  evaluatedBlocks,
  customPins,
  rules,
  onChangeRules,
  parkingBriefing,
  onOpenTab,
  onOpenBriefingModal,
  onOpenHelp311,
}) => {
  const [drillLevel, setDrillLevel] = useState<StoryDrillLevel>('neighbourhood');
  const [activeSlice, setActiveSlice] = useState<DeductionSliceId>('usable');
  const [tableFilter, setTableFilter] = useState<string>('');
  const [wardPayload, setWardPayload] = useState<WardInventoryPayload | null>(null);
  const [wardLoading, setWardLoading] = useState<boolean>(false);

  const sortedWards = useMemo(
    () => [...wards].sort((a, b) => a.name.localeCompare(b.name)),
    [wards]
  );

  const effectiveWardName =
    selectedWardName !== 'ALL'
      ? selectedWardName
      : activeNeighbourhood?.wardName || sortedWards[0]?.name || '';

  const activeWardObj = useMemo(
    () =>
      sortedWards.find((w) => w.name.toLowerCase() === effectiveWardName.toLowerCase()) ||
      null,
    [sortedWards, effectiveWardName]
  );

  const wardNeighbourhoods = useMemo(() => {
    const filtered = effectiveWardName
      ? neighbourhoods.filter(
          (n) => n.wardName.toLowerCase() === effectiveWardName.toLowerCase()
        )
      : neighbourhoods;
    return [...filtered].sort((a, b) =>
      a.descriptiveName.localeCompare(b.descriptiveName)
    );
  }, [neighbourhoods, effectiveWardName]);

  const streetRollups: StreetRollup[] = useMemo(() => {
    const rollups = groupBlocksByStreet(evaluatedBlocks);
    return rollups.sort((a, b) =>
      a.streetName.localeCompare(b.streetName, undefined, { numeric: true })
    );
  }, [evaluatedBlocks]);

  const effectiveStreetName = useMemo(() => {
    if (
      selectedStreetName &&
      streetRollups.some((s) => s.streetName === selectedStreetName)
    ) {
      return selectedStreetName;
    }
    if (selectedBlock) return selectedBlock.streetName;
    return streetRollups[0]?.streetName || '';
  }, [selectedStreetName, streetRollups, selectedBlock]);

  const blocksOnActiveStreet = useMemo(
    () =>
      evaluatedBlocks
        .filter((b) => b.streetName === effectiveStreetName)
        .sort((a, b) =>
          a.blockLabel.localeCompare(b.blockLabel, undefined, { numeric: true })
        ),
    [evaluatedBlocks, effectiveStreetName]
  );

  // Load Ward curb geometry when Ward drill-down or Ward scope is active
  useEffect(() => {
    if (drillLevel !== 'ward' || !effectiveWardName) return;
    const cached = getCachedWardInventory(effectiveWardName);
    if (cached) {
      setWardPayload(cached);
      setWardLoading(false);
      return;
    }
    let cancelled = false;
    setWardLoading(true);
    fetchWardInventoryCached(effectiveWardName)
      .then((data) => {
        if (!cancelled) setWardPayload(data);
      })
      .catch(() => {
        // Non-blocking: neighbourhood data remains visible
      })
      .finally(() => {
        if (!cancelled) setWardLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [drillLevel, effectiveWardName]);

  const wardEvaluatedData = useMemo(() => {
    if (
      !wardPayload ||
      !effectiveWardName ||
      wardPayload.ward.name.toLowerCase() !== effectiveWardName.toLowerCase()
    ) {
      return null;
    }
    const rawBlocks: RoadSegmentRaw[] = [];
    const byNbhd = new Map<string, RoadSegmentRaw[]>();
    for (const item of wardPayload.items) {
      byNbhd.set(item.neighbourhood.id, item.eligibleBlocks);
      for (const b of item.eligibleBlocks) rawBlocks.push(b);
    }
    const evaluated = evaluateNeighbourhoodBlocks(rawBlocks, customPins, rules);
    const evaluatedByNbhd = new Map<string, EvaluatedBlock[]>();
    let offset = 0;
    for (const item of wardPayload.items) {
      const count = item.eligibleBlocks.length;
      evaluatedByNbhd.set(item.neighbourhood.id, evaluated.slice(offset, offset + count));
      offset += count;
    }
    return { allBlocks: evaluated, evaluatedByNbhd };
  }, [wardPayload, effectiveWardName, customPins, rules]);

  // Compute the active Chapter 01 Curb Math metrics for whichever scale the user is viewing
  const activeCurbMath: CurbSummaryMetrics = useMemo(() => {
    if (drillLevel === 'block' && selectedBlock) {
      return summarizeBlocks(
        [selectedBlock],
        `${selectedBlock.streetName} · ${selectedBlock.blockLabel}`,
        `${activeNeighbourhood?.descriptiveName || ''} (${effectiveWardName} Ward) · ${
          selectedBlock.hasRearAlley ? 'Back-alley block' : 'Front-driveway block'
        }`
      );
    }
    if (drillLevel === 'street' && blocksOnActiveStreet.length > 0) {
      return summarizeBlocks(
        blocksOnActiveStreet,
        effectiveStreetName,
        `${blocksOnActiveStreet.length} residential blocks in ${
          activeNeighbourhood?.descriptiveName || ''
        }`
      );
    }
    if (drillLevel === 'ward' && wardEvaluatedData) {
      return summarizeBlocks(
        wardEvaluatedData.allBlocks,
        `${effectiveWardName} Ward`,
        `Councillor ${activeWardObj?.councillor || '—'} · ${
          wardNeighbourhoods.length
        } neighbourhoods`
      );
    }
    return summarizeBlocks(
      evaluatedBlocks,
      activeNeighbourhood?.descriptiveName || 'Selected Neighbourhood',
      `${effectiveWardName} Ward · ${evaluatedBlocks.length} residential blocks (40 km/h and under)`
    );
  }, [
    drillLevel,
    selectedBlock,
    blocksOnActiveStreet,
    effectiveStreetName,
    wardEvaluatedData,
    evaluatedBlocks,
    activeNeighbourhood,
    effectiveWardName,
    activeWardObj,
    wardNeighbourhoods.length,
  ]);

  // Compute proportional slices so the stacked bar adds to 100% of gross curb length
  const waterfallSegments = useMemo(() => {
    const gross = Math.max(1, activeCurbMath.grossCurbM);
    const usablePct = Math.min(100, Math.max(0, (activeCurbMath.usableCurbM / gross) * 100));
    const restrictedPct = Math.max(0, 100 - usablePct);

    const rawSum =
      activeCurbMath.drivewaysAndAlleysM +
      activeCurbMath.cornersAndHydrantsM +
      activeCurbMath.busAndSignsM +
      (rules.seasonMode === 'winter' ? activeCurbMath.winterLossM : 0);

    const shareOfRestricted = (val: number) =>
      rawSum > 0.1 ? (val / rawSum) * restrictedPct : 0;

    return [
      {
        id: 'usable' as const,
        label: 'Open Curb Left for Parking',
        pct: usablePct,
        metres: activeCurbMath.usableCurbM,
        colorClass: 'bg-[#027648] dark:bg-[#10B981]',
        textClass: 'text-[#027648] dark:text-[#34D399]',
        plainExplain:
          'Only this green stretch is legally open for parking. Everywhere else is blocked by safety rules, driveways, or snow.',
      },
      {
        id: 'driveways_alleys' as const,
        label: 'Driveways & Back Alleys',
        pct: shareOfRestricted(activeCurbMath.drivewaysAndAlleysM),
        metres: activeCurbMath.drivewaysAndAlleysM,
        colorClass: 'bg-[#EA580C]',
        textClass: 'text-[#C2410C] dark:text-[#FDBA74]',
        plainExplain:
          'Every driveway opening and back-alley entrance needs 1.5 metres clear on each side so cars and waste trucks can pull out safely.',
      },
      {
        id: 'corners_hydrants' as const,
        label: 'Street Corners & Fire Hydrants',
        pct: shareOfRestricted(activeCurbMath.cornersAndHydrantsM),
        metres: activeCurbMath.cornersAndHydrantsM,
        colorClass: 'bg-[#DC2626]',
        textClass: 'text-[#89231D] dark:text-[#FCA5A5]',
        plainExplain:
          'Edmonton bylaws keep 5 metres clear from every corner and 5 metres on both sides of every fire hydrant so fire crews and turning drivers can see.',
      },
      {
        id: 'bus_signs' as const,
        label: 'Bus Stops & No-Parking Zones',
        pct: shareOfRestricted(activeCurbMath.busAndSignsM),
        metres: activeCurbMath.busAndSignsM,
        colorClass: 'bg-[#1D4ED8]',
        textClass: 'text-[#1D4ED8] dark:text-[#93C5FD]',
        plainExplain:
          'Transit bus stops reserve 30 metres along the curb, plus signed loading zones, DATS stops, and accessible spaces.',
      },
      ...(rules.seasonMode === 'winter'
        ? [
            {
              id: 'winter_snow' as const,
              label: 'Winter Snowbanks',
              pct: shareOfRestricted(activeCurbMath.winterLossM),
              metres: activeCurbMath.winterLossM,
              colorClass: 'bg-[#0284C7]',
              textClass: 'text-[#0284C7] dark:text-[#7DD3FC]',
              plainExplain:
                'When snowplows push snow toward the curb, windrows shrink the usable curb edge and narrow streets lose space.',
            },
          ]
        : []),
    ];
  }, [activeCurbMath, rules.seasonMode]);

  const activeSliceInfo =
    waterfallSegments.find((s) => s.id === activeSlice) || waterfallSegments[0];

  // Citywide & Ward-level Car Ownership + Demand summary for Chapter 03
  const wardDemandStats = useMemo(() => {
    const c = activeWardObj?.census2021;
    const gs = activeWardObj?.garageSuite;
    const estCars = c?.carOwnership?.estTotalCars ?? null;
    const carsPerHh = c?.carOwnership?.estCarsPerHousehold ?? null;
    const ungaragedSuites = gs?.suitesNoGarage ?? null;
    const households = c?.dwellings?.occupiedByUsualResidents ?? gs?.totalResParcels ?? null;
    return { estCars, carsPerHh, ungaragedSuites, households };
  }, [activeWardObj]);

  const qFilter = tableFilter.trim().toLowerCase();

  return (
    <div className="flex-1 bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-[#F4F2F1]">
      {/* Civic Editorial Hero & Unified Breadcrumb Picker */}
      <section className="bg-white dark:bg-[#193A5A] border-b border-[#DDE3E6] dark:border-[#1F4480]">
        <div className="max-w-[1380px] mx-auto px-4 sm:px-6 py-7 space-y-6">
          <div className="space-y-2">
            <div className="text-xs font-semibold text-[#005087] dark:text-[#7DD3FC]">
              Plain-Language Public Briefing · City of Edmonton Open Data &amp; 2021 Census
            </div>
            <h1
              style={{ textWrap: 'balance' }}
              className="font-display text-[1.9rem] sm:text-[2.25rem] leading-[1.1] font-bold tracking-tight text-[#0E2730] dark:text-white"
            >
              How Much Parking Really Fits on Edmonton&apos;s Residential Streets?
            </h1>
          </div>

          {/* Synchronized Ward -> Neighbourhood -> Street -> Block Picker */}
          <div className="p-4 rounded-lg bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#C7D0D4] dark:border-[#1F4480] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-[#193A5A] dark:text-[#D3ECEF]">
                <span>Your Location Trail:</span>
                <button
                  type="button"
                  onClick={() => setDrillLevel('ward')}
                  className={`hover:underline cursor-pointer ${
                    drillLevel === 'ward' ? 'text-[#005087] dark:text-[#F9D41B] font-bold' : ''
                  }`}
                >
                  {effectiveWardName ? `${effectiveWardName} Ward` : 'All Wards'}
                </button>
                <ChevronRight className="w-3.5 h-3.5 opacity-60" aria-hidden="true" />
                <button
                  type="button"
                  onClick={() => setDrillLevel('neighbourhood')}
                  className={`hover:underline cursor-pointer ${
                    drillLevel === 'neighbourhood'
                      ? 'text-[#005087] dark:text-[#F9D41B] font-bold'
                      : ''
                  }`}
                >
                  {activeNeighbourhood?.descriptiveName || 'Loading…'}
                </button>
                <ChevronRight className="w-3.5 h-3.5 opacity-60" aria-hidden="true" />
                <button
                  type="button"
                  onClick={() => setDrillLevel('street')}
                  className={`hover:underline cursor-pointer ${
                    drillLevel === 'street' ? 'text-[#005087] dark:text-[#F9D41B] font-bold' : ''
                  }`}
                >
                  {effectiveStreetName || 'All Streets'}
                </button>
                <ChevronRight className="w-3.5 h-3.5 opacity-60" aria-hidden="true" />
                <button
                  type="button"
                  onClick={() => setDrillLevel('block')}
                  className={`hover:underline cursor-pointer ${
                    drillLevel === 'block' ? 'text-[#005087] dark:text-[#F9D41B] font-bold' : ''
                  }`}
                >
                  {selectedBlock?.blockLabel || 'All Blocks'}
                </button>
              </div>

              {/* Summer vs Winter Season Switch */}
              <div
                role="group"
                aria-label="Choose summer or winter snow conditions"
                className="inline-flex items-center p-0.5 rounded-md border border-[#C7D0D4] dark:border-[#1F4480] bg-white dark:bg-[#193A5A] text-xs"
              >
                <button
                  type="button"
                  aria-pressed={rules.seasonMode === 'summer'}
                  onClick={() => onChangeRules({ ...rules, seasonMode: 'summer' })}
                  className={`min-h-[34px] px-3 py-1 inline-flex items-center gap-1.5 rounded font-semibold transition-colors cursor-pointer ${
                    rules.seasonMode === 'summer'
                      ? 'bg-[#005087] text-white'
                      : 'text-[#0E2730] dark:text-[#F4F2F1]'
                  }`}
                >
                  <Sun className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Summer Bare Curb</span>
                </button>
                <button
                  type="button"
                  aria-pressed={rules.seasonMode === 'winter'}
                  onClick={() => onChangeRules({ ...rules, seasonMode: 'winter' })}
                  className={`min-h-[34px] px-3 py-1 inline-flex items-center gap-1.5 rounded font-semibold transition-colors cursor-pointer ${
                    rules.seasonMode === 'winter'
                      ? 'bg-[#005087] text-white'
                      : 'text-[#0E2730] dark:text-[#F4F2F1]'
                  }`}
                >
                  <Snowflake className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Winter Snow ({rules.winterClearedWidthM.toFixed(1)} m)</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div>
                <label
                  htmlFor="story-ward-select"
                  className="block font-bold text-[#0E2730] dark:text-white mb-1"
                >
                  1. Ward
                </label>
                <select
                  id="story-ward-select"
                  value={effectiveWardName}
                  onChange={(e) => onSelectWard(e.target.value)}
                  className="w-full min-h-[38px] px-2.5 py-1.5 rounded border border-[#C7D0D4] dark:border-[#1F4480] bg-white dark:bg-[#193A5A] text-[#0E2730] dark:text-white font-semibold"
                >
                  {sortedWards.map((w) => (
                    <option key={w.id} value={w.name}>
                      {w.name} ({w.neighbourhoodCount} areas)
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="story-nbhd-select"
                  className="block font-bold text-[#0E2730] dark:text-white mb-1"
                >
                  2. Neighbourhood
                </label>
                <select
                  id="story-nbhd-select"
                  value={activeNeighbourhood?.id || ''}
                  onChange={(e) => onSelectNeighbourhood(e.target.value)}
                  className="w-full min-h-[38px] px-2.5 py-1.5 rounded border border-[#C7D0D4] dark:border-[#1F4480] bg-white dark:bg-[#193A5A] text-[#0E2730] dark:text-white font-semibold"
                >
                  {wardNeighbourhoods.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.descriptiveName}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="story-street-select"
                  className="block font-bold text-[#0E2730] dark:text-white mb-1"
                >
                  3. Residential Street
                </label>
                <select
                  id="story-street-select"
                  value={effectiveStreetName}
                  disabled={loadingInventory || streetRollups.length === 0}
                  onChange={(e) => {
                    onSelectStreet(e.target.value);
                    const firstBlk = evaluatedBlocks.find(
                      (b) => b.streetName === e.target.value
                    );
                    if (firstBlk) onSelectBlock(firstBlk.id);
                  }}
                  className="w-full min-h-[38px] px-2.5 py-1.5 rounded border border-[#C7D0D4] dark:border-[#1F4480] bg-white dark:bg-[#193A5A] text-[#0E2730] dark:text-white font-semibold disabled:opacity-60"
                >
                  {streetRollups.length === 0 ? (
                    <option value="">
                      {loadingInventory ? 'Loading streets…' : 'No residential blocks'}
                    </option>
                  ) : (
                    streetRollups.map((s) => (
                      <option key={s.streetName} value={s.streetName}>
                        {s.streetName} ({s.blockCount} blocks)
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div>
                <label
                  htmlFor="story-block-select"
                  className="block font-bold text-[#0E2730] dark:text-white mb-1"
                >
                  4. Street Block
                </label>
                <select
                  id="story-block-select"
                  value={selectedBlock?.id || ''}
                  disabled={loadingInventory || blocksOnActiveStreet.length === 0}
                  onChange={(e) => onSelectBlock(e.target.value)}
                  className="w-full min-h-[38px] px-2.5 py-1.5 rounded border border-[#C7D0D4] dark:border-[#1F4480] bg-white dark:bg-[#193A5A] text-[#0E2730] dark:text-white font-semibold disabled:opacity-60"
                >
                  {blocksOnActiveStreet.length === 0 ? (
                    <option value="">
                      {loadingInventory ? 'Loading blocks…' : 'Select a street'}
                    </option>
                  ) : (
                    blocksOnActiveStreet.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.blockLabel} ({Math.round(b.totalUsableCurbM)} m open curb)
                      </option>
                    ))
                  )}
                </select>
              </div>
            </div>
          </div>
        </div>
      </section>

      <div className="max-w-[1380px] mx-auto px-4 sm:px-6 py-8 space-y-10">
        {/* CHAPTER 01: CURB MATH WATERFALL */}
        <section aria-labelledby="chapter-1-title" className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="max-w-[68ch] space-y-1.5">
              <div className="text-xs font-bold text-[#005087] dark:text-[#7DD3FC]">
                01. How Street Parking Supply Is Measured
              </div>
              <h2
                id="chapter-1-title"
                style={{ textWrap: 'balance' }}
                className="font-display text-[1.4rem] sm:text-[1.6rem] leading-[1.2] font-bold text-[#0E2730] dark:text-white"
              >
                Open Parking = Total Curb Minus Driveways &amp; No-Parking Rules
              </h2>
              <p className="text-sm sm:text-base text-[#193A5A] dark:text-[#ECEFF0] leading-relaxed">
                You cannot park along every metre of a street. Starting from both curbs on local streets (40 km/h and slower), we subtract corners, fire hydrants, bus stops, driveways, and back alleys. Back alleys (0 spaces) and fast main roads are left out.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1 p-1 bg-white dark:bg-[#193A5A] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md text-xs">
              {(
                [
                  { id: 'ward', label: 'Ward' },
                  { id: 'neighbourhood', label: 'Neighbourhood' },
                  { id: 'street', label: 'Street' },
                  { id: 'block', label: 'Block' },
                ] as const
              ).map((lvl) => (
                <button
                  key={lvl.id}
                  type="button"
                  aria-pressed={drillLevel === lvl.id}
                  onClick={() => setDrillLevel(lvl.id)}
                  className={`min-h-[34px] px-3 py-1 rounded font-semibold transition-colors cursor-pointer ${
                    drillLevel === lvl.id
                      ? 'bg-[#005087] text-white'
                      : 'text-[#0E2730] dark:text-[#F4F2F1] hover:bg-[#F4F2F1] dark:hover:bg-[#0E2730]'
                  }`}
                >
                  {lvl.label}
                </button>
              ))}
            </div>
          </div>

          <div className="bg-white dark:bg-[#193A5A] border border-[#C7D0D4] dark:border-[#1F4480] rounded-lg p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-base font-bold text-[#0E2730] dark:text-white">
                  {activeCurbMath.scopeTitle}
                </div>
                <div className="text-xs text-[#193A5A] dark:text-[#D3ECEF]">
                  {activeCurbMath.scopeSubtitle}
                  {drillLevel === 'ward' && wardLoading ? ' · Loading all blocks in Ward…' : ''}
                  {loadingInventory && drillLevel !== 'ward' ? ' · Loading blocks…' : ''}
                </div>
              </div>

              <button
                type="button"
                onClick={() => onOpenTab('map')}
                className="min-h-[36px] px-3.5 py-1.5 inline-flex items-center gap-1.5 text-xs font-semibold rounded-md bg-[#005087] hover:bg-[#0071AD] text-white cursor-pointer"
              >
                <MapIcon className="w-3.5 h-3.5" aria-hidden="true" />
                <span>See This Area on Street Map</span>
              </button>
            </div>

            {/* 3-Metric Equation Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 font-mono tabular-nums">
              <div className="p-4 rounded-md bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#DDE3E6] dark:border-[#1F4480]">
                <div className="font-sans text-xs font-semibold text-[#193A5A] dark:text-[#D3ECEF]">
                  1. Total Curb (Both Sides)
                </div>
                <div className="text-2xl font-bold text-[#0E2730] dark:text-white mt-1">
                  {formatCurbLength(activeCurbMath.grossCurbM)}
                </div>
                <div className="font-sans text-xs text-[#4B636E] dark:text-[#94A3B8] mt-0.5">
                  Across {activeCurbMath.blockCount.toLocaleString()} residential blocks
                </div>
              </div>

              <div className="p-4 rounded-md bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#DDE3E6] dark:border-[#1F4480]">
                <div className="font-sans text-xs font-semibold text-[#89231D] dark:text-[#FCA5A5]">
                  2. Minus Rules, Driveways &amp; Cutouts
                </div>
                <div className="text-2xl font-bold text-[#89231D] dark:text-[#FCA5A5] mt-1">
                  −{formatCurbLength(activeCurbMath.restrictedCurbM)}
                </div>
                <div className="font-sans text-xs text-[#4B636E] dark:text-[#94A3B8] mt-0.5">
                  {activeCurbMath.grossCurbM > 0
                    ? `${((activeCurbMath.restrictedCurbM / activeCurbMath.grossCurbM) * 100).toFixed(0)}% cannot be parked on`
                    : 'Loading…'}
                </div>
              </div>

              <div className="p-4 rounded-md bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#DDE3E6] dark:border-[#1F4480]">
                <div className="font-sans text-xs font-semibold text-[#027648] dark:text-[#34D399]">
                  3. Open Curb Left for Parking
                </div>
                <div className="text-2xl font-bold text-[#027648] dark:text-[#34D399] mt-1">
                  {formatCurbLength(activeCurbMath.usableCurbM)}
                </div>
                <div className="font-sans text-xs text-[#4B636E] dark:text-[#94A3B8] mt-0.5">
                  {activeCurbMath.grossCurbM > 0
                    ? `${((activeCurbMath.usableCurbM / activeCurbMath.grossCurbM) * 100).toFixed(0)}% of curb stays open`
                    : 'Loading…'}
                </div>
              </div>
            </div>

            {/* Proportional Stacked Curb Waterfall Bar */}
            <div className="space-y-2.5">
              <div className="text-xs font-semibold text-[#193A5A] dark:text-[#D3ECEF]">
                Click any piece of the bar below to see what takes up that curb space:
              </div>
              <div
                className="w-full h-9 rounded-md overflow-hidden flex border border-[#C7D0D4] dark:border-[#1F4480]"
                role="group"
                aria-label="Curb length breakdown bar"
              >
                {waterfallSegments.map((seg) =>
                  seg.pct > 0.4 ? (
                    <button
                      key={seg.id}
                      type="button"
                      onClick={() => setActiveSlice(seg.id)}
                      style={{ width: `${seg.pct}%` }}
                      title={`${seg.label}: ${seg.pct.toFixed(1)}% (${formatCurbLength(seg.metres)})`}
                      className={`${seg.colorClass} h-full transition-opacity cursor-pointer flex items-center justify-center text-[11px] font-mono font-bold text-white ${
                        activeSlice === seg.id ? 'ring-2 ring-inset ring-white' : 'opacity-90 hover:opacity-100'
                      }`}
                    >
                      {seg.pct >= 8 ? `${seg.pct.toFixed(0)}%` : ''}
                    </button>
                  ) : null
                )}
              </div>

              {/* Legend buttons + Plain-English rule explanation */}
              <div className="flex flex-wrap items-center gap-3 text-xs pt-1">
                {waterfallSegments.map((seg) => (
                  <button
                    key={seg.id}
                    type="button"
                    onClick={() => setActiveSlice(seg.id)}
                    className={`inline-flex items-center gap-1.5 px-2 py-1 rounded border transition-colors cursor-pointer ${
                      activeSlice === seg.id
                        ? 'border-[#005087] dark:border-[#7DD3FC] bg-[#F4F2F1] dark:bg-[#0E2730] font-bold'
                        : 'border-transparent hover:bg-[#F4F2F1] dark:hover:bg-[#0E2730]'
                    }`}
                  >
                    <span className={`w-3 h-3 rounded-xs shrink-0 ${seg.colorClass}`} aria-hidden="true" />
                    <span>{seg.label}</span>
                    <span className="font-mono tabular-nums text-[#4B636E] dark:text-[#94A3B8]">
                      ({seg.pct.toFixed(0)}%)
                    </span>
                  </button>
                ))}
              </div>

              <div className="p-3.5 rounded-md bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#DDE3E6] dark:border-[#1F4480] text-sm text-[#0E2730] dark:text-[#ECEFF0] flex flex-wrap items-center justify-between gap-3">
                <div>
                  <span className={`font-bold ${activeSliceInfo.textClass}`}>
                    {activeSliceInfo.label}:
                  </span>{' '}
                  {activeSliceInfo.plainExplain}
                </div>
                <span className="font-mono tabular-nums font-bold text-xs shrink-0">
                  {formatCurbLength(activeSliceInfo.metres)} ({activeSliceInfo.pct.toFixed(1)}%)
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* CHAPTER 02: LINKED DRILL-DOWN SUPPLY VS. CAR DEMAND */}
        <section aria-labelledby="chapter-2-title" className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="max-w-[68ch] space-y-1.5">
              <div className="text-xs font-bold text-[#005087] dark:text-[#7DD3FC]">
                02. Open Curb Supply vs. Rising Car Demand
              </div>
              <h2
                id="chapter-2-title"
                style={{ textWrap: 'balance' }}
                className="font-display text-[1.4rem] sm:text-[1.6rem] leading-[1.2] font-bold text-[#0E2730] dark:text-white"
              >
                Explore Ward, Neighbourhood, Street &amp; Block Together
              </h2>
              <p className="text-sm sm:text-base text-[#193A5A] dark:text-[#ECEFF0] leading-relaxed">
                Click any row below to drill down from Ward to Block. We compare open street spots (on paper vs. real unmarked fit) against estimated cars owned by residents after subtracting garages and driveways.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onOpenBriefingModal}
                disabled={!parkingBriefing}
                className="min-h-[38px] px-3.5 py-1.5 text-xs font-semibold rounded-md bg-[#005087] hover:bg-[#0071AD] disabled:opacity-50 text-white cursor-pointer"
              >
                Print 1-Page Neighbourhood Brief
              </button>
            </div>
          </div>

          {/* Linked Supply vs. Demand Summary Strip */}
          <div className="bg-white dark:bg-[#193A5A] border border-[#C7D0D4] dark:border-[#1F4480] rounded-lg p-5 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 font-mono tabular-nums">
              <div className="p-3.5 rounded-md bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#DDE3E6] dark:border-[#1F4480]">
                <div className="font-sans text-xs font-semibold text-[#4B636E] dark:text-[#94A3B8]">
                  On-Paper Count (7 m Painted)
                </div>
                <div className="text-xl font-bold text-[#4B636E] dark:text-[#CBD5E1] mt-0.5 line-through decoration-1">
                  {activeCurbMath.painted7mStalls.toLocaleString()} spots
                </div>
                <div className="font-sans text-xs text-[#4B636E] dark:text-[#94A3B8] mt-0.5">
                  Overcounts unmarked streets
                </div>
              </div>

              <div className="p-3.5 rounded-md bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#DDE3E6] dark:border-[#1F4480]">
                <div className="font-sans text-xs font-semibold text-[#005087] dark:text-[#7DD3FC]">
                  Real Unmarked Fit (Rényi ~75%)
                </div>
                <div className="text-xl font-bold text-[#005087] dark:text-[#7DD3FC] mt-0.5">
                  {Math.round(activeCurbMath.renyiExpectedStalls).toLocaleString()} spots
                </div>
                <div className="font-sans text-xs text-[#193A5A] dark:text-[#D3ECEF] mt-0.5">
                  Everyday cushion (10.5 m): {activeCurbMath.conservative105Stalls.toLocaleString()}
                </div>
              </div>

              <div className="p-3.5 rounded-md bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#DDE3E6] dark:border-[#1F4480]">
                <div className="font-sans text-xs font-semibold text-[#0E2730] dark:text-white">
                  {drillLevel === 'ward'
                    ? `Estimated Resident Cars (${effectiveWardName})`
                    : `Estimated Cars in ${activeNeighbourhood?.descriptiveName || 'Area'}`}
                </div>
                <div className="text-xl font-bold text-[#0E2730] dark:text-white mt-0.5">
                  {drillLevel === 'ward'
                    ? wardDemandStats.estCars != null
                      ? `${wardDemandStats.estCars.toLocaleString()} cars`
                      : '—'
                    : parkingBriefing
                    ? `${parkingBriefing.balance.estTotalCars.toLocaleString()} cars`
                    : '—'}
                </div>
                <div className="font-sans text-xs text-[#193A5A] dark:text-[#D3ECEF] mt-0.5">
                  {drillLevel === 'ward'
                    ? wardDemandStats.carsPerHh != null
                      ? `${wardDemandStats.carsPerHh.toFixed(2)} cars per home · ${
                          wardDemandStats.ungaragedSuites?.toLocaleString() ?? 0
                        } suites without garage`
                      : 'Census car estimate'
                    : parkingBriefing
                    ? `${parkingBriefing.balance.estOffStreetCapacity.toLocaleString()} fit in garages & driveways`
                    : 'Off-street capacity'}
                </div>
              </div>

              <div className="p-3.5 rounded-md bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#DDE3E6] dark:border-[#1F4480]">
                <div className="font-sans text-xs font-semibold text-[#B54708] dark:text-[#F9D41B]">
                  Cars Likely Needing Street Space
                </div>
                <div className="text-xl font-bold text-[#B54708] dark:text-[#F9D41B] mt-0.5">
                  {parkingBriefing
                    ? `${parkingBriefing.balance.estCurbSpilloverCars.toLocaleString()} cars`
                    : '—'}
                </div>
                <div className="font-sans text-xs text-[#193A5A] dark:text-[#D3ECEF] mt-0.5">
                  {parkingBriefing?.balance.activeSeasonSaturationPct != null
                    ? `${parkingBriefing.balance.activeSeasonSaturationPct.toFixed(
                        0
                      )}% of realistic street spots filled`
                    : 'Neighbourhood-level estimate'}
                </div>
              </div>
            </div>

            {/* Drill-Down Controls & Search */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#DDE3E6] dark:border-[#1F4480]">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                {(
                  [
                    { id: 'ward', label: `12 Wards` },
                    {
                      id: 'neighbourhood',
                      label: `Neighbourhoods in ${effectiveWardName} (${wardNeighbourhoods.length})`,
                    },
                    {
                      id: 'street',
                      label: `Streets in ${activeNeighbourhood?.name || 'Area'} (${streetRollups.length})`,
                    },
                    {
                      id: 'block',
                      label: `Blocks on ${effectiveStreetName || 'Street'} (${blocksOnActiveStreet.length})`,
                    },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={drillLevel === tab.id}
                    onClick={() => {
                      setDrillLevel(tab.id);
                      setTableFilter('');
                    }}
                    className={`min-h-[34px] px-3 py-1 rounded-md border font-semibold transition-colors cursor-pointer ${
                      drillLevel === tab.id
                        ? 'bg-[#005087] border-[#005087] text-white'
                        : 'bg-[#F4F2F1] dark:bg-[#0E2730] border-[#C7D0D4] dark:border-[#1F4480] text-[#0E2730] dark:text-[#F4F2F1] hover:bg-[#ECEFF0]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="relative w-full sm:w-64">
                <Search
                  className="w-3.5 h-3.5 text-[#4B636E] dark:text-[#94A3B8] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={tableFilter}
                  onChange={(e) => setTableFilter(e.target.value)}
                  placeholder={`Filter ${drillLevel} list…`}
                  aria-label={`Filter ${drillLevel} table`}
                  className="w-full min-h-[34px] pl-8 pr-3 py-1 text-xs rounded-md border border-[#C7D0D4] dark:border-[#1F4480] bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-white"
                />
              </div>
            </div>

            {/* 4-Level Linked Table */}
            <div className="overflow-x-auto max-h-[380px] border border-[#DDE3E6] dark:border-[#1F4480] rounded-md">
              {drillLevel === 'ward' && (
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-[#F4F2F1] dark:bg-[#0E2730] border-b border-[#C7D0D4] dark:border-[#1F4480] font-bold">
                    <tr>
                      <th className="py-2.5 px-3">Ward</th>
                      <th className="py-2.5 px-3">Councillor</th>
                      <th className="py-2.5 px-3 text-right">Homes</th>
                      <th className="py-2.5 px-3 text-right">Est. Resident Cars</th>
                      <th className="py-2.5 px-3 text-right">Cars / Home</th>
                      <th className="py-2.5 px-3 text-right">Suites w/o Garage</th>
                      <th className="py-2.5 px-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ECEFF0] dark:divide-[#1F4480] font-mono tabular-nums">
                    {sortedWards
                      .filter(
                        (w) =>
                          !qFilter ||
                          w.name.toLowerCase().includes(qFilter) ||
                          w.councillor.toLowerCase().includes(qFilter)
                      )
                      .map((w) => {
                        const isSel = w.name.toLowerCase() === effectiveWardName.toLowerCase();
                        return (
                          <tr
                            key={w.id}
                            onClick={() => onSelectWard(w.name)}
                            className={`cursor-pointer ${
                              isSel
                                ? 'bg-[#E6F2F8] dark:bg-[#005087]/40'
                                : 'hover:bg-[#F4F2F1] dark:hover:bg-[#0E2730]/60'
                            }`}
                          >
                            <td className="py-2.5 px-3 font-sans font-bold text-[#0E2730] dark:text-white">
                              {w.name}
                            </td>
                            <td className="py-2.5 px-3 font-sans text-[#193A5A] dark:text-[#D3ECEF]">
                              {w.councillor}
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              {(
                                w.census2021?.dwellings?.occupiedByUsualResidents ??
                                w.garageSuite?.totalResParcels ??
                                0
                              ).toLocaleString()}
                            </td>
                            <td className="py-2.5 px-3 text-right font-bold">
                              {w.census2021?.carOwnership?.estTotalCars.toLocaleString() ?? '—'}
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              {w.census2021?.carOwnership?.estCarsPerHousehold.toFixed(2) ?? '—'}
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              {w.garageSuite?.suitesNoGarage.toLocaleString() ?? '—'}
                            </td>
                            <td className="py-2.5 px-3 text-right font-sans">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelectWard(w.name);
                                  setDrillLevel('neighbourhood');
                                }}
                                className="inline-flex items-center gap-1 font-semibold text-[#005087] dark:text-[#7DD3FC] hover:underline cursor-pointer"
                              >
                                <span>Neighbourhoods</span>
                                <ArrowRight className="w-3 h-3" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              )}

              {drillLevel === 'neighbourhood' && (
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-[#F4F2F1] dark:bg-[#0E2730] border-b border-[#C7D0D4] dark:border-[#1F4480] font-bold">
                    <tr>
                      <th className="py-2.5 px-3">Neighbourhood</th>
                      <th className="py-2.5 px-3 text-right">Homes</th>
                      <th className="py-2.5 px-3 text-right">Est. Cars</th>
                      <th className="py-2.5 px-3 text-right">Cars / Home</th>
                      <th className="py-2.5 px-3 text-right">Suites w/o Garage</th>
                      <th className="py-2.5 px-3 text-right">Homes / Garage</th>
                      <th className="py-2.5 px-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ECEFF0] dark:divide-[#1F4480] font-mono tabular-nums">
                    {wardNeighbourhoods
                      .filter(
                        (n) =>
                          !qFilter ||
                          n.descriptiveName.toLowerCase().includes(qFilter) ||
                          n.name.toLowerCase().includes(qFilter)
                      )
                      .map((n) => {
                        const isSel = activeNeighbourhood?.id === n.id;
                        return (
                          <tr
                            key={n.id}
                            onClick={() => onSelectNeighbourhood(n.id)}
                            className={`cursor-pointer ${
                              isSel
                                ? 'bg-[#E6F2F8] dark:bg-[#005087]/40'
                                : 'hover:bg-[#F4F2F1] dark:hover:bg-[#0E2730]/60'
                            }`}
                          >
                            <td className="py-2.5 px-3 font-sans">
                              <div className="font-bold text-[#0E2730] dark:text-white">
                                {n.descriptiveName}
                              </div>
                              <div className="text-[11px] text-[#4B636E] dark:text-[#94A3B8]">
                                {n.neighbourhoodCategory || (n.isMature ? 'Older Mature Area' : 'Newer Area')}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              {(
                                n.census2021?.dwellings?.occupiedByUsualResidents ??
                                n.garageSuite?.totalResParcels ??
                                0
                              ).toLocaleString()}
                            </td>
                            <td className="py-2.5 px-3 text-right font-bold">
                              {n.census2021?.carOwnership?.estTotalCars.toLocaleString() ?? '—'}
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              {n.census2021?.carOwnership?.estCarsPerHousehold.toFixed(2) ?? '—'}
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              {n.garageSuite?.suitesNoGarage.toLocaleString() ?? '—'}
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              {n.garageSuite?.householdsPerGarage != null
                                ? n.garageSuite.householdsPerGarage.toFixed(2)
                                : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-right font-sans">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelectNeighbourhood(n.id);
                                  setDrillLevel('street');
                                }}
                                className="inline-flex items-center gap-1 font-semibold text-[#005087] dark:text-[#7DD3FC] hover:underline cursor-pointer"
                              >
                                <span>Streets</span>
                                <ArrowRight className="w-3 h-3" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              )}

              {drillLevel === 'street' && (
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-[#F4F2F1] dark:bg-[#0E2730] border-b border-[#C7D0D4] dark:border-[#1F4480] font-bold">
                    <tr>
                      <th className="py-2.5 px-3">Street</th>
                      <th className="py-2.5 px-3 text-right">Blocks</th>
                      <th className="py-2.5 px-3 text-right">Open Curb</th>
                      <th className="py-2.5 px-3 text-right">On Paper (7 m)</th>
                      <th className="py-2.5 px-3 text-right">Real Fit (~75% Rényi)</th>
                      <th className="py-2.5 px-3 text-right">Weekday Traffic</th>
                      <th className="py-2.5 px-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ECEFF0] dark:divide-[#1F4480] font-mono tabular-nums">
                    {loadingInventory ? (
                      <tr>
                        <td colSpan={7} className="py-8 text-center font-sans text-[#4B636E]">
                          <Loader2 className="w-4 h-4 animate-spin inline mr-2" />
                          Loading streets in {activeNeighbourhood?.descriptiveName}…
                        </td>
                      </tr>
                    ) : (
                      streetRollups
                        .filter((s) => !qFilter || s.streetName.toLowerCase().includes(qFilter))
                        .map((s) => {
                          const isSel = s.streetName === effectiveStreetName;
                          return (
                            <tr
                              key={s.streetName}
                              onClick={() => {
                                onSelectStreet(s.streetName);
                                if (s.blocks[0]) onSelectBlock(s.blocks[0].id);
                              }}
                              className={`cursor-pointer ${
                                isSel
                                  ? 'bg-[#E6F2F8] dark:bg-[#005087]/40'
                                  : 'hover:bg-[#F4F2F1] dark:hover:bg-[#0E2730]/60'
                              }`}
                            >
                              <td className="py-2.5 px-3 font-sans font-bold text-[#0E2730] dark:text-white">
                                {s.streetName}
                              </td>
                              <td className="py-2.5 px-3 text-right">{s.blockCount}</td>
                              <td className="py-2.5 px-3 text-right">
                                {Math.round(s.usableCurbM).toLocaleString()} m
                              </td>
                              <td className="py-2.5 px-3 text-right text-[#4B636E] dark:text-[#94A3B8]">
                                {s.designStalls}
                              </td>
                              <td className="py-2.5 px-3 text-right font-bold text-[#005087] dark:text-[#7DD3FC]">
                                {s.renyiExpectedStalls.toFixed(1)}
                              </td>
                              <td className="py-2.5 px-3 text-right">
                                {s.trafficVolume
                                  ? `${s.trafficVolume.avgWeekdayVolume.toLocaleString()}/day`
                                  : '—'}
                              </td>
                              <td className="py-2.5 px-3 text-right font-sans">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onSelectStreet(s.streetName);
                                    if (s.blocks[0]) onSelectBlock(s.blocks[0].id);
                                    setDrillLevel('block');
                                  }}
                                  className="inline-flex items-center gap-1 font-semibold text-[#005087] dark:text-[#7DD3FC] hover:underline cursor-pointer"
                                >
                                  <span>Blocks</span>
                                  <ArrowRight className="w-3 h-3" />
                                </button>
                              </td>
                            </tr>
                          );
                        })
                    )}
                  </tbody>
                </table>
              )}

              {drillLevel === 'block' && (
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-[#F4F2F1] dark:bg-[#0E2730] border-b border-[#C7D0D4] dark:border-[#1F4480] font-bold">
                    <tr>
                      <th className="py-2.5 px-3">Block</th>
                      <th className="py-2.5 px-3">Layout</th>
                      <th className="py-2.5 px-3 text-right">Open Curb / Total</th>
                      <th className="py-2.5 px-3 text-right">On Paper (7 m)</th>
                      <th className="py-2.5 px-3 text-right">Real Fit (~75%)</th>
                      <th className="py-2.5 px-3 text-right">10.5 m Cushion</th>
                      <th className="py-2.5 px-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ECEFF0] dark:divide-[#1F4480] font-mono tabular-nums">
                    {blocksOnActiveStreet
                      .filter(
                        (b) =>
                          !qFilter ||
                          b.blockLabel.toLowerCase().includes(qFilter) ||
                          b.streetName.toLowerCase().includes(qFilter)
                      )
                      .map((b) => {
                        const isSel = selectedBlock?.id === b.id;
                        return (
                          <tr
                            key={b.id}
                            onClick={() => onSelectBlock(b.id)}
                            className={`cursor-pointer ${
                              isSel
                                ? 'bg-[#E6F2F8] dark:bg-[#005087]/40'
                                : 'hover:bg-[#F4F2F1] dark:hover:bg-[#0E2730]/60'
                            }`}
                          >
                            <td className="py-2.5 px-3 font-sans font-bold text-[#0E2730] dark:text-white">
                              {b.streetName} · {b.blockLabel}
                            </td>
                            <td className="py-2.5 px-3 font-sans text-[#193A5A] dark:text-[#D3ECEF]">
                              {b.hasRearAlley ? 'Back-alley street' : 'Front-driveway street'}
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              {Math.round(b.totalUsableCurbM)} m / {Math.round(b.totalGrossCurbM)} m
                            </td>
                            <td className="py-2.5 px-3 text-right text-[#4B636E] dark:text-[#94A3B8]">
                              {b.totalDesignStalls}
                            </td>
                            <td className="py-2.5 px-3 text-right font-bold text-[#005087] dark:text-[#7DD3FC]">
                              {b.totalRenyiExpectedStalls.toFixed(1)}
                            </td>
                            <td className="py-2.5 px-3 text-right">{b.totalConservativeStalls}</td>
                            <td className="py-2.5 px-3 text-right font-sans">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelectBlock(b.id);
                                  onOpenTab('map');
                                }}
                                className="inline-flex items-center gap-1 font-semibold text-[#005087] dark:text-[#7DD3FC] hover:underline cursor-pointer"
                              >
                                <span>Inspect on Map</span>
                                <ArrowRight className="w-3 h-3" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          {/* Transparent Plain-English Assumptions Box */}
          <div className="bg-white dark:bg-[#193A5A] border border-[#C7D0D4] dark:border-[#1F4480] rounded-lg p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Info className="w-4 h-4 text-[#0081BC] shrink-0" aria-hidden="true" />
                <h3 className="font-display text-[1.2rem] sm:text-[1.35rem] leading-[1.2] font-bold text-[#0E2730] dark:text-white">
                  Our Data &amp; Assumptions in Plain English
                </h3>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <button
                  type="button"
                  onClick={() => onOpenTab('rankings')}
                  className="font-semibold text-[#005087] dark:text-[#7DD3FC] hover:underline cursor-pointer"
                >
                  Compare All City Rankings →
                </button>
                <button
                  type="button"
                  onClick={() => onOpenTab('methodology')}
                  className="inline-flex items-center gap-1 font-semibold text-[#005087] dark:text-[#7DD3FC] hover:underline cursor-pointer"
                >
                  <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Full Guide &amp; Sources</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenHelp311}
                  className="inline-flex items-center gap-1 font-semibold text-[#005087] dark:text-[#7DD3FC] hover:underline cursor-pointer"
                >
                  <Phone className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>311 &amp; Bylaw Rules</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs leading-relaxed text-[#193A5A] dark:text-[#ECEFF0]">
              <div>
                <div className="font-bold text-[#0E2730] dark:text-white mb-1">
                  1. Streets Included
                </div>
                <p>
                  Counts both curbs on residential streets (40 km/h and under). Leaves out back alleys and busy main roads, and subtracts Edmonton Traffic Bylaw 5590 no-parking zones.
                </p>
              </div>
              <div>
                <div className="font-bold text-[#0E2730] dark:text-white mb-1">
                  2. How Cars Fit Without Paint
                </div>
                <p>
                  Uses 7.0 m as a painted-stall reference, Rényi&apos;s 74.8% rule for random unmarked parking, and 10.5 m per car as an everyday cushion when drivers leave pull-in room.
                </p>
              </div>
              <div>
                <div className="font-bold text-[#0E2730] dark:text-white mb-1">
                  3. Estimating Resident Cars
                </div>
                <p>
                  Because the Census does not count household cars directly, we combine 7 Census facts—driving to work, long commutes (15 km+), house type, owning vs. renting, income, and housing costs.
                </p>
              </div>
              <div>
                <div className="font-bold text-[#0E2730] dark:text-white mb-1">
                  4. Garages, Suites &amp; Winter
                </div>
                <p>
                  Uses City property records for garages and legal suites, assumes suites without a garage mostly park on the street, and models winter snowbanks narrowing plowed roads to {rules.winterClearedWidthM.toFixed(1)} m.
                </p>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
