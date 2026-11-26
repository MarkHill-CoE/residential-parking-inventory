import type {
  CustomPinOverride,
  EvaluatedBlock,
  NeighbourhoodSummary,
  RoadSegmentRaw,
  RuleConfig,
  StreetRollup,
  WardInventoryPayload,
  WardSummary,
} from '../types/parking';
import { evaluateNeighbourhoodBlocks, groupBlocksByStreet } from './curbSolver';

export type RankingLevel = 'ward' | 'neighbourhood' | 'street' | 'block';

export type RankingMetricCategory =
  | 'vehicle_ownership'
  | 'parking_demand'
  | 'non_auto_commute';

export type MacroMetricId =
  | 'est_cars_per_adult'
  | 'est_cars_per_hh'
  | 'est_total_cars'
  | 'demand_mitigation_score'
  | 'net_curb_spillover_cars'
  | 'ungaraged_suites'
  | 'hh_per_garage'
  | 'non_auto_commute_pct'
  | 'non_auto_commuters_count';

export type MicroMetricId =
  | 'curb_pinch_pct'
  | 'winter_stall_loss_pct'
  | 'renyi_gap_stalls'
  | 'conservative_stalls'
  | 'usable_curb_pct'
  | 'weekday_traffic';

export type RankingMetricId = MacroMetricId | MicroMetricId;

export interface RankingMetricDefinition {
  id: RankingMetricId;
  label: string;
  shortLabel: string;
  category: RankingMetricCategory;
  categoryLabel: string;
  scope: 'macro' | 'micro';
  unit: string;
  defaultSortDesc: boolean;
  description: string;
  thresholdPct?: number;
}

export const RANKING_METRICS: RankingMetricDefinition[] = [
  // Macro Group 1: Estimated Cars Owned (Ward & Neighbourhood)
  {
    id: 'est_cars_per_adult',
    label: 'Est. Cars per Adult (15+)',
    shortLabel: 'Est. Cars / Adult',
    category: 'vehicle_ownership',
    categoryLabel: 'Estimated Cars Owned (2021 Census)',
    scope: 'macro',
    unit: 'cars/adult',
    defaultSortDesc: true,
    description:
      'Estimated personal cars for each resident aged 15 and older, based on 7 local factors from the 2021 Census (from 0.30 to 1.05).',
  },
  {
    id: 'est_cars_per_hh',
    label: 'Est. Cars per Home (Household)',
    shortLabel: 'Est. Cars / Home',
    category: 'vehicle_ownership',
    categoryLabel: 'Estimated Cars Owned (2021 Census)',
    scope: 'macro',
    unit: 'cars/home',
    defaultSortDesc: true,
    description:
      'Estimated personal cars divided by the number of occupied homes in the Ward or Neighbourhood.',
  },
  {
    id: 'est_total_cars',
    label: 'Est. Total Personal Cars',
    shortLabel: 'Total Est. Cars',
    category: 'vehicle_ownership',
    categoryLabel: 'Estimated Cars Owned (2021 Census)',
    scope: 'macro',
    unit: 'cars',
    defaultSortDesc: true,
    description:
      'Total estimated resident cars parked overnight in garages, driveways, apartment lots, or on the street.',
  },

  // Macro Group 2: Street Parking Pressure & Solutions (Ward & Neighbourhood)
  {
    id: 'demand_mitigation_score',
    label: 'Street Parking Pressure Score (0–100)',
    shortLabel: 'Parking Pressure Score',
    category: 'parking_demand',
    categoryLabel: 'Street Parking Pressure & Solutions',
    scope: 'macro',
    unit: 'pts',
    defaultSortDesc: true,
    description:
      'A 0–100 priority score combining street spillover cars, extra homes without garages, suites without garages, and renters facing high housing costs.',
    thresholdPct: 70,
  },
  {
    id: 'net_curb_spillover_cars',
    label: 'Est. Cars Spilling Onto the Street',
    shortLabel: 'Street Spillover Cars',
    category: 'parking_demand',
    categoryLabel: 'Street Parking Pressure & Solutions',
    scope: 'macro',
    unit: 'cars',
    defaultSortDesc: true,
    description:
      'Estimated cars that do not fit in garages, driveways, or apartment lots and must park on the street, including cars from suites without garages.',
  },
  {
    id: 'ungaraged_suites',
    label: 'Legal Basement/Garden Suites Without a Garage',
    shortLabel: 'Suites Without Garage',
    category: 'parking_demand',
    categoryLabel: 'Street Parking Pressure & Solutions',
    scope: 'macro',
    unit: 'suites',
    defaultSortDesc: true,
    description:
      'Homes with a legal secondary suite and no garage on City tax records—these bring the most extra cars to the curb in the evening.',
  },
  {
    id: 'hh_per_garage',
    label: 'Homes Sharing Each Garaged Lot',
    shortLabel: 'Household / Garage',
    category: 'parking_demand',
    categoryLabel: 'Street Parking Pressure & Solutions',
    scope: 'macro',
    unit: 'HH/garage',
    defaultSortDesc: true,
    description:
      'Total residential homes plus legal suites divided by lots with a garage (numbers above 1.25 mean off-street parking is running short).',
    thresholdPct: 62.5, // 1.25 on a 0..2.00 scale
  },

  // Macro Group 3: Commuting Without a Car (Ward & Neighbourhood)
  {
    id: 'non_auto_commute_pct',
    label: 'People Commuting Without a Car % (Bus, Walk, Bike, Other)',
    shortLabel: 'Bus + Walk + Bike %',
    category: 'non_auto_commute',
    categoryLabel: 'Commuting Without a Car (Bus, Walk, Bike, Other)',
    scope: 'macro',
    unit: '%',
    defaultSortDesc: true,
    description:
      'Share of working residents who commute by transit, walking, biking, or another non-car option (2021 Census).',
  },
  {
    id: 'non_auto_commuters_count',
    label: 'Total Workers Commuting Without a Car',
    shortLabel: 'Non-Car Commuters',
    category: 'non_auto_commute',
    categoryLabel: 'Commuting Without a Car (Bus, Walk, Bike, Other)',
    scope: 'macro',
    unit: 'commuters',
    defaultSortDesc: true,
    description:
      'Total working residents commuting by public transit, walking, bicycle, or another non-car method.',
  },

  // Micro Group: Curb Space & Squeeze (Street & Block)
  {
    id: 'curb_pinch_pct',
    label: 'Blocked Curb Share (% Lost to No-Parking & Interruptions)',
    shortLabel: 'Blocked Curb %',
    category: 'parking_demand',
    categoryLabel: 'Street & Block Curb Space & Squeeze',
    scope: 'micro',
    unit: '%',
    defaultSortDesc: true,
    description:
      'Share of total street curb lost to driveways, fire hydrants, bus stops, corner setbacks, no-parking signs, and winter snowbanks.',
    thresholdPct: 65,
  },
  {
    id: 'winter_stall_loss_pct',
    label: 'Spots Lost to Winter Snowbanks (%)',
    shortLabel: 'Winter Spot Loss %',
    category: 'parking_demand',
    categoryLabel: 'Street & Block Curb Space & Squeeze',
    scope: 'micro',
    unit: '%',
    defaultSortDesc: true,
    description:
      'Share of everyday summer street spots lost when winter snowbanks narrow the cleared street.',
  },
  {
    id: 'renyi_gap_stalls',
    label: 'Spots Lost to Unmarked Gaps (On-Paper vs. Everyday Fit)',
    shortLabel: 'Unmarked Gap Loss',
    category: 'parking_demand',
    categoryLabel: 'Street & Block Curb Space & Squeeze',
    scope: 'micro',
    unit: 'spots',
    defaultSortDesc: true,
    description:
      'Parking spots lost when drivers leave random gaps on unmarked curbs instead of fitting neatly into 7.0 m stalls.',
  },
  {
    id: 'conservative_stalls',
    label: 'Realistic Street Spots (Everyday 10.5 m Fit)',
    shortLabel: 'Everyday Spots',
    category: 'parking_demand',
    categoryLabel: 'Street & Block Curb Space & Squeeze',
    scope: 'micro',
    unit: 'spots',
    defaultSortDesc: true,
    description:
      'Realistic number of legal street parking spots when drivers park at everyday unmarked spacing under current seasonal rules.',
  },
  {
    id: 'usable_curb_pct',
    label: 'Open Curb Share (% Legal for Parking)',
    shortLabel: 'Open Curb %',
    category: 'parking_demand',
    categoryLabel: 'Street & Block Curb Space & Squeeze',
    scope: 'micro',
    unit: '%',
    defaultSortDesc: true,
    description:
      'Share of the total curb length left open for parking after subtracting driveways, corners, hydrants, and no-parking rules.',
  },
  {
    id: 'weekday_traffic',
    label: 'Typical Weekday Traffic (40 km/h & Under Streets)',
    shortLabel: 'Weekday Traffic',
    category: 'parking_demand',
    categoryLabel: 'Street & Block Curb Space & Squeeze',
    scope: 'micro',
    unit: 'cars/day',
    defaultSortDesc: true,
    description:
      'Average weekday vehicle count on local and neighbourhood streets that have a City traffic counter.',
  },
];

export function isMacroLevel(level: RankingLevel): boolean {
  return level === 'ward' || level === 'neighbourhood';
}

export function getMetricsForLevel(level: RankingLevel): RankingMetricDefinition[] {
  const targetScope = isMacroLevel(level) ? 'macro' : 'micro';
  return RANKING_METRICS.filter((m) => m.scope === targetScope);
}

export function getMetricDefinition(id: RankingMetricId): RankingMetricDefinition {
  return RANKING_METRICS.find((m) => m.id === id) || RANKING_METRICS[0];
}

export interface BarSegmentSpec {
  widthPct: number;
  tone: 'blue' | 'sky' | 'emerald' | 'amber' | 'crimson' | 'slate';
}

export interface RankedItemRow {
  id: string;
  rank: number;
  level: RankingLevel;
  title: string;
  subtitle: string;
  neighbourhoodCategory?: string;
  wardName: string;
  neighbourhoodId?: string;
  neighbourhoodName?: string;
  streetName?: string;
  blockId?: string;
  briefingTargetNeighbourhoodId?: string;
  metricValue: number;
  formattedValue: string;
  tieBreakerValue: number;
  barSegments: BarSegmentSpec[];
  barCaption: string;
  thresholdTickPct?: number;
  breakdownText: string;
  mitigationCue: string;
}

export interface RankingComputationResult {
  rows: RankedItemRow[];
  excludedCount: number;
  excludedReason?: string;
  medianValue: number | null;
  minValue: number | null;
  maxValue: number | null;
}

interface MacroDerivedMetrics {
  estCarsPerAdult: number | null;
  estCarsPerHh: number | null;
  estTotalCars: number;
  pop15Plus: number;
  occupiedDwellings: number;
  compositeCarScore: number | null;
  offStreetCapacity: number;
  netCurbSpilloverCars: number;
  ungaragedSuites: number;
  ungaragedSuitePct: number;
  legalSuites: number;
  hhPerGarage: number | null;
  garageCoveragePct: number;
  demandMitigationScore: number;
  pressureLabel: string;
  topMitigationTrack: string;
  nonAutoCommutePct: number | null;
  nonAutoCommuters: number;
  totalCommuters: number;
  transitPct: number;
  walkedPct: number;
  bicyclePct: number;
  otherMethodPct: number;
}

function computeMacroDerived(
  entity: WardSummary | NeighbourhoodSummary,
  cachedSummerCurbStalls?: number | null
): MacroDerivedMetrics | null {
  const c = entity.census2021 ?? null;
  const gs = entity.garageSuite ?? null;

  const hasPop = (c?.totalPopulation ?? 0) >= 100;
  const hasParcels = (gs?.totalResParcels ?? 0) >= 50;
  if (!hasPop && !hasParcels) {
    return null;
  }

  const co = c?.carOwnership ?? null;
  const dw = c?.dwellings ?? null;
  const hh = c?.household ?? null;
  const cm = c?.commuting ?? null;

  let estTotalCars = 0;
  let estCarsPerAdult: number | null = null;
  let estCarsPerHh: number | null = null;

  if (co) {
    estTotalCars = co.estTotalCars;
    estCarsPerAdult = co.estCarsPerAdult;
    estCarsPerHh = co.estCarsPerHousehold;
  } else if (gs && gs.effectiveHouseholds > 0) {
    estCarsPerHh = 1.45;
    estTotalCars = Math.round(gs.effectiveHouseholds * 1.45);
  } else if (hh && hh.privateHouseholds100Pct > 0) {
    estCarsPerHh = 1.35;
    estTotalCars = Math.round(hh.privateHouseholds100Pct * 1.35);
  }

  const pop15Plus = co?.pop15Plus ?? c?.pop15Plus ?? 0;
  const occupiedDwellings =
    co?.occupiedPrivateDwellings ??
    dw?.occupiedByUsualResidents ??
    dw?.occupiedByStructuralTypeTotal ??
    0;

  const apt5Plus = dw?.structuralTypes.apartment5PlusStoreys ?? 0;
  const aptUnder5 = dw?.structuralTypes.apartmentUnder5Storeys ?? 0;
  const groundDwellings = dw
    ? dw.structuralTypes.singleDetached +
      dw.structuralTypes.semiDetached +
      dw.structuralTypes.rowHouse
    : 0;

  const parcelsWithGarage =
    gs != null ? gs.parcelsWithGarage : Math.round(groundDwellings * 0.82);
  // Use mature vs newer heuristic when exact block front-driveway ratio isn't loaded
  const isMature = 'isMature' in entity ? entity.isMature : false;
  const assumedFrontDriveShare = isMature ? 0.25 : 0.72;

  const garagedCapacity = Math.round(
    parcelsWithGarage * (1.35 + 0.45 * assumedFrontDriveShare)
  );
  const parkadeCapacity = Math.round(apt5Plus * 0.85 + aptUnder5 * 0.7);
  const offStreetCapacity = garagedCapacity + parkadeCapacity;

  const ungaragedSuites = gs?.suitesNoGarage ?? 0;
  const ungaragedSuitePct = gs?.ungaragedSuitePct ?? 0;
  const legalSuites = gs?.legalSuites ?? 0;
  const hhPerGarage = gs?.householdsPerGarage ?? null;
  const garageCoveragePct = gs?.garageCoveragePct ?? 0;

  const suiteSpillover = Math.round(ungaragedSuites * 0.85);
  const baseDeficit = Math.max(0, estTotalCars - offStreetCapacity);
  const netCurbSpilloverCars = Math.min(estTotalCars, baseDeficit + suiteSpillover);

  // Demand & Mitigation Composite Priority Score (0..100)
  const spilloverFleetRatio =
    cachedSummerCurbStalls != null && cachedSummerCurbStalls > 0
      ? Math.min(1, netCurbSpilloverCars / cachedSummerCurbStalls)
      : estTotalCars > 0
      ? Math.min(1, (netCurbSpilloverCars / estTotalCars) * 1.8)
      : 0;
  const hpgNorm =
    hhPerGarage != null ? Math.min(1, Math.max(0, (hhPerGarage - 1.0) / 0.85)) : 0.2;
  const suiteNorm = Math.min(1, ungaragedSuitePct / 6.0);
  const renterPct = hh?.renterPct ?? 0;
  const shelter30Pct = hh?.spending30PctPlusPct ?? 0;
  const equityNorm =
    0.55 * Math.min(1, renterPct / 75) + 0.45 * Math.min(1, shelter30Pct / 45);

  const demandMitigationScore = Number(
    (
      100 *
      (0.35 * spilloverFleetRatio +
        0.25 * hpgNorm +
        0.25 * suiteNorm +
        0.15 * equityNorm)
    ).toFixed(1)
  );

  let pressureLabel = 'Room to Spare';
  if (demandMitigationScore >= 68 || ungaragedSuitePct >= 4.0 || (hhPerGarage ?? 0) > 1.55) {
    pressureLabel = 'High Curb Squeeze';
  } else if (demandMitigationScore >= 45 || ungaragedSuitePct >= 2.0 || (hhPerGarage ?? 0) > 1.35) {
    pressureLabel = 'Growing Spillover';
  } else if (demandMitigationScore >= 25 || ungaragedSuites >= 15) {
    pressureLabel = 'Getting Tight';
  }

  // Non-auto commuting sum: Public Transit + Walked + Bicycle + Other Method
  let nonAutoCommutePct: number | null = null;
  let nonAutoCommuters = 0;
  let totalCommuters = 0;
  let transitPct = 0;
  let walkedPct = 0;
  let bicyclePct = 0;
  let otherMethodPct = 0;

  if (cm && cm.totalCommuters > 0) {
    totalCommuters = cm.totalCommuters;
    nonAutoCommuters =
      cm.publicTransit + cm.walked + cm.bicycle + cm.otherMethod;
    transitPct = (cm.publicTransit / totalCommuters) * 100;
    walkedPct = (cm.walked / totalCommuters) * 100;
    bicyclePct = (cm.bicycle / totalCommuters) * 100;
    otherMethodPct = (cm.otherMethod / totalCommuters) * 100;
    nonAutoCommutePct = Number(
      ((nonAutoCommuters / totalCommuters) * 100).toFixed(1)
    );
  }

  // Identify primary helpful fix
  let topMitigationTrack = 'Use 2-hour daytime limits and clear winter snowbanks';
  if (ungaragedSuitePct >= 2.0 || ungaragedSuites >= 25) {
    topMitigationTrack = isMature
      ? 'Add back-alley parking pads for suites and set permit caps'
      : 'Encourage suite parking pads and clear winter snow-ban rules';
  } else if ((nonAutoCommutePct ?? 0) >= 22 || renterPct >= 45) {
    topMitigationTrack = 'Resident parking permits, better bus links, and car-share spots';
  } else if (!isMature && (estCarsPerHh ?? 0) >= 1.85) {
    topMitigationTrack = 'Enforce snow parking bans and keep driveway aprons clear';
  }

  return {
    estCarsPerAdult,
    estCarsPerHh,
    estTotalCars,
    pop15Plus,
    occupiedDwellings,
    compositeCarScore: co?.compositeScore ?? null,
    offStreetCapacity,
    netCurbSpilloverCars,
    ungaragedSuites,
    ungaragedSuitePct,
    legalSuites,
    hhPerGarage,
    garageCoveragePct,
    demandMitigationScore,
    pressureLabel,
    topMitigationTrack,
    nonAutoCommutePct,
    nonAutoCommuters,
    totalCommuters,
    transitPct,
    walkedPct,
    bicyclePct,
    otherMethodPct,
  };
}

function computeMedian(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function buildMacroRankings(params: {
  level: 'ward' | 'neighbourhood';
  metricId: MacroMetricId;
  sortDesc: boolean;
  wards: WardSummary[];
  neighbourhoods: NeighbourhoodSummary[];
  wardFilter: string; // 'ALL' or ward name
  searchQuery: string;
}): RankingComputationResult {
  const {
    level,
    metricId,
    sortDesc,
    wards,
    neighbourhoods,
    wardFilter,
    searchQuery,
  } = params;

  // Pre-find highest-demand residential neighbourhood per Ward for quick Ward -> Brief modal opening
  const leadNeighbourhoodByWard = new Map<string, string>();
  if (level === 'ward') {
    for (const w of wards) {
      const inWard = neighbourhoods.filter(
        (n) => n.wardName.toLowerCase() === w.name.toLowerCase()
      );
      let bestId: string | undefined;
      let bestScore = -1;
      for (const n of inWard) {
        const dm = computeMacroDerived(n);
        if (dm && dm.demandMitigationScore > bestScore) {
          bestScore = dm.demandMitigationScore;
          bestId = n.id;
        }
      }
      if (bestId) leadNeighbourhoodByWard.set(w.name.toLowerCase(), bestId);
      else if (inWard[0]) leadNeighbourhoodByWard.set(w.name.toLowerCase(), inWard[0].id);
    }
  }

  const sourceEntities: Array<WardSummary | NeighbourhoodSummary> =
    level === 'ward'
      ? wards
      : wardFilter !== 'ALL'
      ? neighbourhoods.filter(
          (n) => n.wardName.toLowerCase() === wardFilter.toLowerCase()
        )
      : neighbourhoods;

  interface Candidate {
    entity: WardSummary | NeighbourhoodSummary;
    derived: MacroDerivedMetrics;
    metricValue: number;
    tieBreaker: number;
  }

  const candidates: Candidate[] = [];
  let excludedCount = 0;

  for (const ent of sourceEntities) {
    const derived = computeMacroDerived(ent);
    if (!derived) {
      excludedCount++;
      continue;
    }

    let val: number | null = null;
    let tie = 0;

    switch (metricId) {
      case 'est_cars_per_adult':
        val = derived.estCarsPerAdult;
        tie = derived.estTotalCars;
        break;
      case 'est_cars_per_hh':
        val = derived.estCarsPerHh;
        tie = derived.estTotalCars;
        break;
      case 'est_total_cars':
        val = derived.estTotalCars > 0 ? derived.estTotalCars : null;
        tie = derived.estCarsPerHh ?? 0;
        break;
      case 'demand_mitigation_score':
        val = derived.demandMitigationScore;
        tie = derived.netCurbSpilloverCars;
        break;
      case 'net_curb_spillover_cars':
        val = derived.netCurbSpilloverCars;
        tie = derived.demandMitigationScore;
        break;
      case 'ungaraged_suites':
        val = derived.ungaragedSuites;
        tie = derived.ungaragedSuitePct;
        break;
      case 'hh_per_garage':
        val = derived.hhPerGarage;
        tie = derived.ungaragedSuites;
        break;
      case 'non_auto_commute_pct':
        val = derived.nonAutoCommutePct;
        tie = derived.nonAutoCommuters;
        break;
      case 'non_auto_commuters_count':
        val = derived.totalCommuters > 0 ? derived.nonAutoCommuters : null;
        tie = derived.nonAutoCommutePct ?? 0;
        break;
    }

    if (val == null || Number.isNaN(val)) {
      excludedCount++;
      continue;
    }

    candidates.push({
      entity: ent,
      derived,
      metricValue: val,
      tieBreaker: tie,
    });
  }

  // Sort across the full evaluated scope before assigning Rank #1..#N
  candidates.sort((a, b) => {
    const diff = sortDesc
      ? b.metricValue - a.metricValue
      : a.metricValue - b.metricValue;
    if (Math.abs(diff) > 1e-6) return diff;
    const tieDiff = sortDesc
      ? b.tieBreaker - a.tieBreaker
      : a.tieBreaker - b.tieBreaker;
    if (Math.abs(tieDiff) > 1e-6) return tieDiff;
    return a.entity.name.localeCompare(b.entity.name);
  });

  const allValues = candidates.map((c) => c.metricValue);
  const maxVal = allValues.length > 0 ? Math.max(...allValues) : null;
  const minVal = allValues.length > 0 ? Math.min(...allValues) : null;
  const medianVal = computeMedian(allValues);

  const q = searchQuery.trim().toLowerCase();

  const rows: RankedItemRow[] = [];
  candidates.forEach((cand, index) => {
    const rank = index + 1;
    const { entity, derived, metricValue, tieBreaker } = cand;
    const isWard = level === 'ward';
    const wardEntity = isWard ? (entity as WardSummary) : null;
    const nbhdEntity = !isWard ? (entity as NeighbourhoodSummary) : null;

    const title = isWard
      ? `${wardEntity!.name} Ward`
      : nbhdEntity!.descriptiveName;
    const subtitle = isWard
      ? `Cllr. ${wardEntity!.councillor} · ${wardEntity!.neighbourhoodCount} neighbourhoods`
      : `${nbhdEntity!.wardName} Ward`;
    const neighbourhoodCategory = isWard
      ? undefined
      : nbhdEntity!.neighbourhoodCategory ||
        (nbhdEntity!.isMature ? 'Mature Neighbourhood' : 'Established Neighbourhood');

    if (q) {
      const hay = `${title} ${subtitle} ${neighbourhoodCategory || ''}`.toLowerCase();
      if (!hay.includes(q)) return;
    }

    let formattedValue = '';
    let barSegments: BarSegmentSpec[] = [];
    let barCaption = '';
    let thresholdTickPct: number | undefined;
    let breakdownText = '';
    const mitigationCue = derived.topMitigationTrack;

    const relativePct =
      maxVal != null && maxVal > 0
        ? Math.min(100, Math.max(0, (metricValue / maxVal) * 100))
        : 0;

    switch (metricId) {
      case 'est_cars_per_adult': {
        formattedValue = `${metricValue.toFixed(2)} cars/adult`;
        const w = Math.min(100, Math.max(0, ((metricValue - 0.3) / 0.75) * 100));
        barSegments = [{ widthPct: w, tone: 'blue' }];
        barCaption =
          derived.compositeCarScore != null
            ? `Score ${derived.compositeCarScore.toFixed(1)} / 100 (0.30–1.05 scale)`
            : '0.30–1.05 citywide scale';
        breakdownText = `${
          derived.estCarsPerHh != null ? `${derived.estCarsPerHh.toFixed(2)} cars/home` : '—'
        } · ${derived.estTotalCars.toLocaleString()} est. cars · ${derived.pop15Plus.toLocaleString()} residents 15+`;
        break;
      }
      case 'est_cars_per_hh': {
        formattedValue = `${metricValue.toFixed(2)} cars/home`;
        const w = Math.min(100, Math.max(0, (metricValue / 2.6) * 100));
        barSegments = [{ widthPct: w, tone: 'blue' }];
        barCaption = `${
          derived.estCarsPerAdult != null
            ? `${derived.estCarsPerAdult.toFixed(2)} cars/adult`
            : 'Tax record est.'
        }`;
        breakdownText = `${derived.estTotalCars.toLocaleString()} est. cars across ${derived.occupiedDwellings.toLocaleString()} occupied homes`;
        break;
      }
      case 'est_total_cars': {
        formattedValue = `${Math.round(metricValue).toLocaleString()} cars`;
        barSegments = [{ widthPct: relativePct, tone: 'blue' }];
        barCaption = `${relativePct.toFixed(0)}% of highest ${level}`;
        breakdownText = `${
          derived.estCarsPerHh != null ? `${derived.estCarsPerHh.toFixed(2)} cars/home` : '—'
        } · ${
          derived.estCarsPerAdult != null
            ? `${derived.estCarsPerAdult.toFixed(2)} cars/adult`
            : '—'
        } · ${derived.offStreetCapacity.toLocaleString()} off-street spots`;
        break;
      }
      case 'demand_mitigation_score': {
        formattedValue = `${metricValue.toFixed(1)} / 100`;
        const tone: BarSegmentSpec['tone'] =
          metricValue >= 68 ? 'crimson' : metricValue >= 45 ? 'amber' : 'blue';
        barSegments = [{ widthPct: Math.min(100, Math.max(0, metricValue)), tone }];
        thresholdTickPct = 68;
        barCaption = derived.pressureLabel;
        breakdownText = `${derived.netCurbSpilloverCars.toLocaleString()} spillover cars · ${derived.ungaragedSuites.toLocaleString()} suites without garage · ${
          derived.hhPerGarage != null ? `${derived.hhPerGarage.toFixed(2)} Household/Garage` : 'N/A'
        }`;
        break;
      }
      case 'net_curb_spillover_cars': {
        formattedValue = `${Math.round(metricValue).toLocaleString()} cars`;
        const fleetShare =
          derived.estTotalCars > 0
            ? Math.min(100, (metricValue / derived.estTotalCars) * 100)
            : 0;
        barSegments = [
          {
            widthPct: relativePct,
            tone: fleetShare >= 35 ? 'crimson' : 'amber',
          },
        ];
        barCaption = `${fleetShare.toFixed(0)}% of local cars need street parking`;
        breakdownText = `${derived.estTotalCars.toLocaleString()} total cars − ${derived.offStreetCapacity.toLocaleString()} off-street + suite cars · ${derived.pressureLabel}`;
        break;
      }
      case 'ungaraged_suites': {
        formattedValue = `${Math.round(metricValue).toLocaleString()} suites`;
        barSegments = [
          {
            widthPct: relativePct,
            tone: derived.ungaragedSuitePct >= 3.0 ? 'crimson' : 'amber',
          },
        ];
        barCaption = `${derived.ungaragedSuitePct.toFixed(1)}% of home lots`;
        breakdownText = `${derived.legalSuites.toLocaleString()} total legal suites · ${derived.garageCoveragePct.toFixed(0)}% lots have a garage · ${
          derived.hhPerGarage != null ? `${derived.hhPerGarage.toFixed(2)} Household/Garage` : 'N/A'
        }`;
        break;
      }
      case 'hh_per_garage': {
        formattedValue = `${metricValue.toFixed(2)} HH/gar`;
        const w = Math.min(100, Math.max(0, (metricValue / 2.0) * 100));
        barSegments = [
          {
            widthPct: w,
            tone: metricValue > 1.35 ? 'crimson' : metricValue > 1.25 ? 'amber' : 'blue',
          },
        ];
        thresholdTickPct = 62.5; // 1.25 / 2.00
        barCaption =
          metricValue > 1.25
            ? 'Above 1.25 garage shortage line'
            : 'Within 1.25 garage balance';
        breakdownText = `${derived.garageCoveragePct.toFixed(1)}% lots have a garage · ${derived.ungaragedSuites.toLocaleString()} suites without garage`;
        break;
      }
      case 'non_auto_commute_pct': {
        formattedValue = `${metricValue.toFixed(1)}%`;
        // 4-part proportional mode bar across 0..100%: Transit + Walked + Bicycle + Other
        barSegments = [
          { widthPct: Math.max(0, derived.transitPct), tone: 'emerald' },
          { widthPct: Math.max(0, derived.walkedPct), tone: 'blue' },
          { widthPct: Math.max(0, derived.bicyclePct), tone: 'sky' },
          { widthPct: Math.max(0, derived.otherMethodPct), tone: 'amber' },
        ];
        barCaption = `${derived.nonAutoCommuters.toLocaleString()} of ${derived.totalCommuters.toLocaleString()} commuters`;
        breakdownText = `Bus/LRT ${derived.transitPct.toFixed(1)}% · Walked ${derived.walkedPct.toFixed(1)}% · Bike ${derived.bicyclePct.toFixed(1)}% · Other ${derived.otherMethodPct.toFixed(1)}%`;
        break;
      }
      case 'non_auto_commuters_count': {
        formattedValue = `${Math.round(metricValue).toLocaleString()}`;
        barSegments = [{ widthPct: relativePct, tone: 'emerald' }];
        barCaption = `${(derived.nonAutoCommutePct ?? 0).toFixed(1)}% commute without a car`;
        breakdownText = `Bus/LRT ${derived.transitPct.toFixed(1)}% · Walked ${derived.walkedPct.toFixed(1)}% · Bike ${derived.bicyclePct.toFixed(1)}% · Other ${derived.otherMethodPct.toFixed(1)}%`;
        break;
      }
    }

    rows.push({
      id: entity.id,
      rank,
      level,
      title,
      subtitle,
      neighbourhoodCategory,
      wardName: isWard ? wardEntity!.name : nbhdEntity!.wardName,
      neighbourhoodId: isWard ? undefined : nbhdEntity!.id,
      neighbourhoodName: isWard ? undefined : nbhdEntity!.descriptiveName,
      briefingTargetNeighbourhoodId: isWard
        ? leadNeighbourhoodByWard.get(wardEntity!.name.toLowerCase())
        : nbhdEntity!.id,
      metricValue,
      formattedValue,
      tieBreakerValue: tieBreaker,
      barSegments,
      barCaption,
      thresholdTickPct,
      breakdownText,
      mitigationCue,
    });
  });

  return {
    rows,
    excludedCount,
    excludedReason:
      excludedCount > 0
        ? 'Industrial, river-valley, non-residential (<100 people & <50 homes), or Census-hidden areas not shown.'
        : undefined,
    medianValue: medianVal,
    minValue: minVal,
    maxValue: maxVal,
  };
}

export function buildMicroRankings(params: {
  level: 'street' | 'block';
  metricId: MicroMetricId;
  sortDesc: boolean;
  wardPayload: WardInventoryPayload | null;
  neighbourhoodFilterId: string; // 'ALL' or neighbourhoodId
  streetFilterName: string; // 'ALL' or streetName
  customPins: CustomPinOverride[];
  rules: RuleConfig;
  searchQuery: string;
}): RankingComputationResult {
  const {
    level,
    metricId,
    sortDesc,
    wardPayload,
    neighbourhoodFilterId,
    streetFilterName,
    customPins,
    rules,
    searchQuery,
  } = params;

  if (!wardPayload) {
    return {
      rows: [],
      excludedCount: 0,
      medianValue: null,
      minValue: null,
      maxValue: null,
    };
  }

  const wardName = wardPayload.ward.name;
  const rawBlocks: RoadSegmentRaw[] = [];
  const nbhdByBlockId = new Map<string, NeighbourhoodSummary>();

  for (const item of wardPayload.items) {
    if (
      neighbourhoodFilterId !== 'ALL' &&
      item.neighbourhood.id !== neighbourhoodFilterId
    ) {
      continue;
    }
    for (const blk of item.eligibleBlocks) {
      if (
        level === 'block' &&
        streetFilterName !== 'ALL' &&
        blk.streetName.toLowerCase() !== streetFilterName.toLowerCase()
      ) {
        continue;
      }
      rawBlocks.push(blk);
      nbhdByBlockId.set(blk.id, item.neighbourhood);
    }
  }

  // Evaluate active rules AND summer/winter pair so winter stall loss is always accurate regardless of active toggle
  const activeEvaluated = evaluateNeighbourhoodBlocks(rawBlocks, customPins, rules);
  const summerEvaluated =
    rules.seasonMode === 'summer'
      ? activeEvaluated
      : evaluateNeighbourhoodBlocks(rawBlocks, customPins, {
          ...rules,
          seasonMode: 'summer',
        });
  const winterEvaluated =
    rules.seasonMode === 'winter'
      ? activeEvaluated
      : evaluateNeighbourhoodBlocks(rawBlocks, customPins, {
          ...rules,
          seasonMode: 'winter',
        });

  const summerStallsByBlock = new Map<string, number>();
  const winterStallsByBlock = new Map<string, number>();
  for (const sb of summerEvaluated) {
    summerStallsByBlock.set(sb.id, sb.totalConservativeStalls);
  }
  for (const wb of winterEvaluated) {
    winterStallsByBlock.set(wb.id, wb.totalConservativeStalls);
  }

  const q = searchQuery.trim().toLowerCase();

  if (level === 'street') {
    const streetRollups: StreetRollup[] = groupBlocksByStreet(activeEvaluated);
    interface StreetCandidate {
      rollup: StreetRollup;
      neighbourhoodNames: string[];
      primaryNeighbourhoodId?: string;
      firstBlockId?: string;
      summerStalls: number;
      winterStalls: number;
      winterLossStalls: number;
      winterLossPct: number;
      usablePct: number;
      pinchPct: number;
      renyiGap: number;
      metricValue: number;
      tieBreaker: number;
    }

    const candidates: StreetCandidate[] = [];
    let excludedCount = 0;

    for (const sr of streetRollups) {
      const nbhdNamesSet = new Set<string>();
      let primaryNbhdId: string | undefined;
      for (const b of sr.blocks) {
        const nb = nbhdByBlockId.get(b.id);
        if (nb) {
          nbhdNamesSet.add(nb.descriptiveName);
          if (!primaryNbhdId) primaryNbhdId = nb.id;
        }
      }

      let summerStalls = 0;
      let winterStalls = 0;
      for (const b of sr.blocks) {
        summerStalls += summerStallsByBlock.get(b.id) ?? 0;
        winterStalls += winterStallsByBlock.get(b.id) ?? 0;
      }
      const winterLossStalls = Math.max(0, summerStalls - winterStalls);
      const winterLossPct =
        summerStalls > 0 ? (winterLossStalls / summerStalls) * 100 : 0;
      const usablePct = sr.grossCurbM > 0 ? (sr.usableCurbM / sr.grossCurbM) * 100 : 0;
      const pinchPct = Math.max(0, 100 - usablePct);
      const renyiGap = Math.max(0, sr.designStalls - sr.conservativeStalls);

      let val: number | null = null;
      let tie = 0;
      switch (metricId) {
        case 'curb_pinch_pct':
          val = Number(pinchPct.toFixed(1));
          tie = sr.restrictedCurbM;
          break;
        case 'winter_stall_loss_pct':
          val = Number(winterLossPct.toFixed(1));
          tie = winterLossStalls;
          break;
        case 'renyi_gap_stalls':
          val = renyiGap;
          tie = sr.designStalls;
          break;
        case 'conservative_stalls':
          val = sr.conservativeStalls;
          tie = sr.usableCurbM;
          break;
        case 'usable_curb_pct':
          val = Number(usablePct.toFixed(1));
          tie = sr.conservativeStalls;
          break;
        case 'weekday_traffic':
          val = sr.trafficVolume ? sr.trafficVolume.avgWeekdayVolume : null;
          tie = sr.blockCount;
          break;
      }

      if (val == null || Number.isNaN(val)) {
        excludedCount++;
        continue;
      }

      candidates.push({
        rollup: sr,
        neighbourhoodNames: Array.from(nbhdNamesSet),
        primaryNeighbourhoodId: primaryNbhdId,
        firstBlockId: sr.blocks[0]?.id,
        summerStalls,
        winterStalls,
        winterLossStalls,
        winterLossPct,
        usablePct,
        pinchPct,
        renyiGap,
        metricValue: val,
        tieBreaker: tie,
      });
    }

    candidates.sort((a, b) => {
      const diff = sortDesc
        ? b.metricValue - a.metricValue
        : a.metricValue - b.metricValue;
      if (Math.abs(diff) > 1e-6) return diff;
      const tieDiff = sortDesc
        ? b.tieBreaker - a.tieBreaker
        : a.tieBreaker - b.tieBreaker;
      if (Math.abs(tieDiff) > 1e-6) return tieDiff;
      return a.rollup.streetName.localeCompare(b.rollup.streetName);
    });

    const vals = candidates.map((c) => c.metricValue);
    const maxVal = vals.length > 0 ? Math.max(...vals) : null;
    const minVal = vals.length > 0 ? Math.min(...vals) : null;
    const medianVal = computeMedian(vals);

    const rows: RankedItemRow[] = [];
    candidates.forEach((cand, idx) => {
      const rank = idx + 1;
      const { rollup } = cand;
      const nbhdLabel =
        cand.neighbourhoodNames.length <= 2
          ? cand.neighbourhoodNames.join(', ')
          : `${cand.neighbourhoodNames[0]} +${cand.neighbourhoodNames.length - 1} more`;
      const subtitle = `${wardName} Ward · ${nbhdLabel || 'Residential'} · ${rollup.blockCount} ${
        rollup.blockCount === 1 ? 'block' : 'blocks'
      } (${rollup.roadClasses.join('/')})`;

      if (q) {
        const hay = `${rollup.streetName} ${subtitle}`.toLowerCase();
        if (!hay.includes(q)) return;
      }

      const relPct =
        maxVal != null && maxVal > 0
          ? Math.min(100, Math.max(0, (cand.metricValue / maxVal) * 100))
          : 0;

      let formattedValue = '';
      let barSegments: BarSegmentSpec[] = [];
      let barCaption = '';
      let thresholdTickPct: number | undefined;

      switch (metricId) {
        case 'curb_pinch_pct':
          formattedValue = `${cand.metricValue.toFixed(1)}%`;
          barSegments = [
            {
              widthPct: cand.metricValue,
              tone: cand.metricValue >= 65 ? 'crimson' : cand.metricValue >= 45 ? 'amber' : 'blue',
            },
          ];
          thresholdTickPct = 65;
          barCaption = `${cand.usablePct.toFixed(0)}% open curb left`;
          break;
        case 'winter_stall_loss_pct':
          formattedValue = `${cand.metricValue.toFixed(1)}%`;
          barSegments = [
            {
              widthPct: Math.min(100, cand.metricValue),
              tone: cand.metricValue >= 25 ? 'crimson' : 'amber',
            },
          ];
          barCaption = `−${cand.winterLossStalls.toLocaleString()} spots in winter`;
          break;
        case 'renyi_gap_stalls':
          formattedValue = `${cand.renyiGap.toLocaleString()} spots`;
          barSegments = [{ widthPct: relPct, tone: 'amber' }];
          barCaption = `${rollup.designStalls} on paper vs. ${rollup.conservativeStalls} everyday`;
          break;
        case 'conservative_stalls':
          formattedValue = `${rollup.conservativeStalls.toLocaleString()} spots`;
          barSegments = [{ widthPct: relPct, tone: 'emerald' }];
          barCaption = `${rollup.designStalls.toLocaleString()} on-paper (7.0 m) spots`;
          break;
        case 'usable_curb_pct':
          formattedValue = `${cand.metricValue.toFixed(1)}%`;
          barSegments = [
            {
              widthPct: cand.metricValue,
              tone: cand.metricValue >= 60 ? 'emerald' : 'blue',
            },
          ];
          barCaption = `${Math.round(rollup.usableCurbM).toLocaleString()} m of ${Math.round(
            rollup.grossCurbM
          ).toLocaleString()} m`;
          break;
        case 'weekday_traffic':
          formattedValue = `${Math.round(cand.metricValue).toLocaleString()} cars/d`;
          barSegments = [
            {
              widthPct: relPct,
              tone: cand.metricValue >= 2500 ? 'amber' : 'blue',
            },
          ];
          barCaption = `${rollup.trafficVolume?.stationCount ?? 1} traffic counter(s)`;
          break;
      }

      const breakdownText = `${rollup.conservativeStalls.toLocaleString()} everyday spots (${rules.seasonMode}) · ${
        rollup.alleyBackedBlocks
      } back-alley / ${rollup.frontDrivewayBlocks} front-driveway blocks · −${cand.winterLossStalls} winter spots`;

      const mitigationCue =
        cand.pinchPct >= 60
          ? 'Protect remaining ≥10.5 m parking pockets and limit new front curb cuts'
          : cand.winterLossPct >= 20
          ? 'Use winter snow bans and clear one side for fire trucks'
          : 'Keep corner and fire-hydrant sightlines clear';

      rows.push({
        id: `street-${wardName}-${rollup.streetName}`,
        rank,
        level: 'street',
        title: rollup.streetName,
        subtitle,
        wardName,
        neighbourhoodId: cand.primaryNeighbourhoodId,
        neighbourhoodName: cand.neighbourhoodNames[0],
        streetName: rollup.streetName,
        blockId: cand.firstBlockId,
        briefingTargetNeighbourhoodId: cand.primaryNeighbourhoodId,
        metricValue: cand.metricValue,
        formattedValue,
        tieBreakerValue: cand.tieBreaker,
        barSegments,
        barCaption,
        thresholdTickPct,
        breakdownText,
        mitigationCue,
      });
    });

    return {
      rows,
      excludedCount,
      excludedReason:
        metricId === 'weekday_traffic' && excludedCount > 0
          ? `${excludedCount} quiet local streets without a City traffic counter are not shown.`
          : undefined,
      medianValue: medianVal,
      minValue: minVal,
      maxValue: maxVal,
    };
  }

  // Block-level ranking
  interface BlockCandidate {
    block: EvaluatedBlock;
    nbhd?: NeighbourhoodSummary;
    summerStalls: number;
    winterStalls: number;
    winterLossStalls: number;
    winterLossPct: number;
    usablePct: number;
    pinchPct: number;
    metricValue: number;
    tieBreaker: number;
  }

  const blockCandidates: BlockCandidate[] = [];
  let excludedCount = 0;

  for (const blk of activeEvaluated) {
    const nbhd = nbhdByBlockId.get(blk.id);
    const summerStalls = summerStallsByBlock.get(blk.id) ?? 0;
    const winterStalls = winterStallsByBlock.get(blk.id) ?? 0;
    const winterLossStalls = Math.max(0, summerStalls - winterStalls);
    const winterLossPct =
      summerStalls > 0 ? (winterLossStalls / summerStalls) * 100 : 0;
    const usablePct = blk.usableEfficiencyRatio * 100;
    const pinchPct = Math.max(0, 100 - usablePct);

    let val: number | null = null;
    let tie = 0;
    switch (metricId) {
      case 'curb_pinch_pct':
        val = Number(pinchPct.toFixed(1));
        tie = blk.totalRestrictedCurbM;
        break;
      case 'winter_stall_loss_pct':
        val = Number(winterLossPct.toFixed(1));
        tie = winterLossStalls;
        break;
      case 'renyi_gap_stalls':
        val = blk.renyiGapStalls;
        tie = blk.totalDesignStalls;
        break;
      case 'conservative_stalls':
        val = blk.totalConservativeStalls;
        tie = blk.totalUsableCurbM;
        break;
      case 'usable_curb_pct':
        val = Number(usablePct.toFixed(1));
        tie = blk.totalConservativeStalls;
        break;
      case 'weekday_traffic':
        val = blk.trafficVolume ? blk.trafficVolume.avgWeekdayVolume : null;
        tie = blk.lengthM;
        break;
    }

    if (val == null || Number.isNaN(val)) {
      excludedCount++;
      continue;
    }

    blockCandidates.push({
      block: blk,
      nbhd,
      summerStalls,
      winterStalls,
      winterLossStalls,
      winterLossPct,
      usablePct,
      pinchPct,
      metricValue: val,
      tieBreaker: tie,
    });
  }

  blockCandidates.sort((a, b) => {
    const diff = sortDesc
      ? b.metricValue - a.metricValue
      : a.metricValue - b.metricValue;
    if (Math.abs(diff) > 1e-6) return diff;
    const tieDiff = sortDesc
      ? b.tieBreaker - a.tieBreaker
      : a.tieBreaker - b.tieBreaker;
    if (Math.abs(tieDiff) > 1e-6) return tieDiff;
    return a.block.blockLabel.localeCompare(b.block.blockLabel, undefined, {
      numeric: true,
    });
  });

  const vals = blockCandidates.map((c) => c.metricValue);
  const maxVal = vals.length > 0 ? Math.max(...vals) : null;
  const minVal = vals.length > 0 ? Math.min(...vals) : null;
  const medianVal = computeMedian(vals);

  const rows: RankedItemRow[] = [];
  blockCandidates.forEach((cand, idx) => {
    const rank = idx + 1;
    const { block, nbhd } = cand;
    const title = block.blockLabel || block.streetName;
    const subtitle = `${nbhd?.descriptiveName || wardName} · ${block.roadClassCategory} (${
      block.speedLimitKmh
    } km/h) · ${block.hasRearAlley ? 'Alley-backed' : 'Front-driveway'}`;

    if (q) {
      const hay = `${title} ${block.streetName} ${subtitle}`.toLowerCase();
      if (!hay.includes(q)) return;
    }

    const relPct =
      maxVal != null && maxVal > 0
        ? Math.min(100, Math.max(0, (cand.metricValue / maxVal) * 100))
        : 0;

    let formattedValue = '';
    let barSegments: BarSegmentSpec[] = [];
    let barCaption = '';
    let thresholdTickPct: number | undefined;

    switch (metricId) {
      case 'curb_pinch_pct':
        formattedValue = `${cand.metricValue.toFixed(1)}%`;
        barSegments = [
          {
            widthPct: cand.metricValue,
            tone: cand.metricValue >= 65 ? 'crimson' : cand.metricValue >= 45 ? 'amber' : 'blue',
          },
        ];
        thresholdTickPct = 65;
        barCaption = `${cand.usablePct.toFixed(0)}% open (${Math.round(
          block.totalUsableCurbM
        )} m)`;
        break;
      case 'winter_stall_loss_pct':
        formattedValue = `${cand.metricValue.toFixed(1)}%`;
        barSegments = [
          {
            widthPct: Math.min(100, cand.metricValue),
            tone: cand.metricValue >= 25 ? 'crimson' : 'amber',
          },
        ];
        barCaption = `${cand.summerStalls} summer → ${cand.winterStalls} winter`;
        break;
      case 'renyi_gap_stalls':
        formattedValue = `${block.renyiGapStalls} spots`;
        barSegments = [{ widthPct: relPct, tone: 'amber' }];
        barCaption = `${block.totalDesignStalls} on paper vs. ${block.totalConservativeStalls} everyday`;
        break;
      case 'conservative_stalls':
        formattedValue = `${block.totalConservativeStalls} spots`;
        barSegments = [{ widthPct: relPct, tone: 'emerald' }];
        barCaption = `${block.totalDesignStalls} on-paper (7.0 m) spots`;
        break;
      case 'usable_curb_pct':
        formattedValue = `${cand.metricValue.toFixed(1)}%`;
        barSegments = [
          {
            widthPct: cand.metricValue,
            tone: cand.metricValue >= 60 ? 'emerald' : 'blue',
          },
        ];
        barCaption = `${Math.round(block.totalUsableCurbM)} m of ${Math.round(
          block.totalGrossCurbM
        )} m`;
        break;
      case 'weekday_traffic':
        formattedValue = `${Math.round(cand.metricValue).toLocaleString()} cars/d`;
        barSegments = [
          {
            widthPct: relPct,
            tone: cand.metricValue >= 2500 ? 'amber' : 'blue',
          },
        ];
        barCaption =
          block.trafficVolume?.matchType === 'direct'
            ? 'Direct counter on this block'
            : 'Nearby street traffic match';
        break;
    }

    const breakdownText = `${block.totalConservativeStalls} everyday spots (${
      block.leftCurb.conservativeStalls
    } ${block.leftSideCompass} / ${block.rightCurb.conservativeStalls} ${
      block.rightSideCompass
    }) · −${cand.winterLossStalls} winter loss`;

    const mitigationCue =
      cand.pinchPct >= 65
        ? 'Very tight curb — check signs, hydrants & 2-hr parking limits'
        : cand.winterLossStalls >= 2
        ? 'Loses spots to snowbanks — keep one side clear for fire trucks'
        : 'Normal residential block curb';

    rows.push({
      id: block.id,
      rank,
      level: 'block',
      title,
      subtitle,
      wardName,
      neighbourhoodId: nbhd?.id,
      neighbourhoodName: nbhd?.descriptiveName,
      streetName: block.streetName,
      blockId: block.id,
      briefingTargetNeighbourhoodId: nbhd?.id,
      metricValue: cand.metricValue,
      formattedValue,
      tieBreakerValue: cand.tieBreaker,
      barSegments,
      barCaption,
      thresholdTickPct,
      breakdownText,
      mitigationCue,
    });
  });

  return {
    rows,
    excludedCount,
    excludedReason:
      metricId === 'weekday_traffic' && excludedCount > 0
        ? `${excludedCount} blocks without a traffic counter are not shown.`
        : undefined,
    medianValue: medianVal,
    minValue: minVal,
    maxValue: maxVal,
  };
}

export function exportRankedRowsToCsv(
  level: RankingLevel,
  metric: RankingMetricDefinition,
  rows: RankedItemRow[]
): string {
  const esc = (v: string | number | undefined) => {
    const s = String(v ?? '');
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };

  const header = [
    'Rank',
    'Level',
    'Name',
    'Ward',
    'Neighbourhood',
    'Street',
    `${metric.shortLabel} (${metric.unit})`,
    'Formatted_Metric',
    'Breakdown_Details',
    'Mitigation_Cue',
  ];

  const lines = [header.join(',')];
  for (const r of rows) {
    lines.push(
      [
        r.rank,
        r.level,
        r.title,
        r.wardName,
        r.neighbourhoodName || '',
        r.streetName || '',
        r.metricValue,
        r.formattedValue,
        r.breakdownText,
        r.mitigationCue,
      ]
        .map(esc)
        .join(',')
    );
  }
  return lines.join('\n');
}
