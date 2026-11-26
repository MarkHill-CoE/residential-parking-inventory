import type {
  CustomPinOverride,
  NeighbourhoodSummary,
  RoadSegmentRaw,
  RuleConfig,
  StatCanCityCommuteDistanceSummary,
  WardSummary,
} from '../types/parking';
import { evaluateNeighbourhoodBlocks } from './curbSolver';

export type CurbPressureTier =
  | 'Acute Curb Deficit'
  | 'Elevated Evening Spillover'
  | 'Balanced / Localized Pinch'
  | 'Surplus Curb Capacity';

export type ChallengeSeverity = 'High' | 'Moderate' | 'Low';

export type MitigationPriority = 'High Priority' | 'Moderate Priority' | 'Targeted / Monitor';

export interface CurbSupplySnapshot {
  isLoaded: boolean;
  blockCount: number;
  alleyCount: number;
  alleyBackedBlocks: number;
  frontDrivewayBlocks: number;
  alleyBlockSharePct: number;
  frontDrivewaySharePct: number;
  grossCurbM: number;
  summerUsableCurbM: number;
  winterUsableCurbM: number;
  usableCurbPct: number;
  summerDesignStalls: number;
  summerConservativeStalls: number;
  winterDesignStalls: number;
  winterConservativeStalls: number;
  winterConservativeLoss: number;
  winterLossPct: number;
  pinchBlockCount: number;
  drivewayRestrictionM: number;
  hydrantRestrictionM: number;
  busStopRestrictionM: number;
  intersectionRestrictionM: number;
}

export interface DemandSupplyBalance {
  fleetSource: '7-var-census' | 'assessment-fallback' | 'unavailable';
  estTotalCars: number;
  estCarsPerAdult: number | null;
  estCarsPerHousehold: number | null;
  garagedParcelCapacity: number;
  apartmentParkadeCapacity: number;
  estOffStreetCapacity: number;
  unGaragedSuiteSpillover: number;
  estCurbSpilloverCars: number;
  summerSaturationPct: number | null;
  winterSaturationPct: number | null;
  activeSeasonSaturationPct: number | null;
  grossFleetToSummerCurbRatio: number | null;
}

export interface DiagnosedChallenge {
  id: string;
  title: string;
  severity: ChallengeSeverity;
  score: number;
  proofMetrics: string;
  summary: string;
}

export interface MitigationRecommendation {
  id: 'rpp_curb' | 'winter_clearance' | 'tdm_modeshift' | 'suite_alley_garage';
  trackTitle: string;
  shortLabel: string;
  priority: MitigationPriority;
  priorityScore: number;
  targetSegment: string;
  triggerEvidence: string;
  actions: string[];
}

export interface NeighbourhoodParkingBriefing {
  neighbourhoodId: string;
  neighbourhoodName: string;
  neighbourhoodNumber: string;
  wardName: string;
  isResidentialEvaluated: boolean;
  nonResidentialReason?: string;
  pressureTier: CurbPressureTier;
  executiveHeadline: string;
  supply: CurbSupplySnapshot;
  balance: DemandSupplyBalance;
  challenges: DiagnosedChallenge[];
  mitigations: MitigationRecommendation[];
  generatedDateIso: string;
  rulesSnapshot: RuleConfig;
}

export interface BuildParkingBriefingParams {
  neighbourhood: NeighbourhoodSummary;
  ward: WardSummary | null;
  cityCommuteDistance: StatCanCityCommuteDistanceSummary | null;
  eligibleBlocks: RoadSegmentRaw[];
  customPins: CustomPinOverride[];
  rules: RuleConfig;
  alleyCount: number;
  inventoryLoading: boolean;
}

const PRIORITY_ORDER: Record<MitigationPriority, number> = {
  'High Priority': 3,
  'Moderate Priority': 2,
  'Targeted / Monitor': 1,
};

const SEVERITY_ORDER: Record<ChallengeSeverity, number> = {
  High: 3,
  Moderate: 2,
  Low: 1,
};

export function buildNeighbourhoodParkingBriefing({
  neighbourhood,
  ward,
  cityCommuteDistance,
  eligibleBlocks,
  customPins,
  rules,
  alleyCount,
  inventoryLoading,
}: BuildParkingBriefingParams): NeighbourhoodParkingBriefing {
  const c = neighbourhood.census2021 ?? null;
  const gs = neighbourhood.garageSuite ?? null;
  const tv = neighbourhood.trafficVolume ?? null;
  const wardC = ward?.census2021 ?? null;
  const wardGs = ward?.garageSuite ?? null;

  // 1. Evaluate Summer & Winter Curb Supply from live block geometry
  const hasBlocks = !inventoryLoading && eligibleBlocks.length > 0;
  const summerBlocks = hasBlocks
    ? evaluateNeighbourhoodBlocks(eligibleBlocks, customPins, {
        ...rules,
        seasonMode: 'summer',
      })
    : [];
  const winterBlocks = hasBlocks
    ? evaluateNeighbourhoodBlocks(eligibleBlocks, customPins, {
        ...rules,
        seasonMode: 'winter',
      })
    : [];

  let alleyBackedBlocks = 0;
  let frontDrivewayBlocks = 0;
  let grossCurbM = 0;
  let summerUsableCurbM = 0;
  let summerDesignStalls = 0;
  let summerConservativeStalls = 0;
  let pinchBlockCount = 0;
  let drivewayRestrictionM = 0;
  let hydrantRestrictionM = 0;
  let busStopRestrictionM = 0;
  let intersectionRestrictionM = 0;

  for (const b of summerBlocks) {
    if (b.hasRearAlley) alleyBackedBlocks++;
    else frontDrivewayBlocks++;
    grossCurbM += b.totalGrossCurbM;
    summerUsableCurbM += b.totalUsableCurbM;
    summerDesignStalls += b.totalDesignStalls;
    summerConservativeStalls += b.totalConservativeStalls;
    if (b.congestionTier === 'critical' || b.congestionTier === 'constrained') {
      pinchBlockCount++;
    }
    drivewayRestrictionM +=
      (b.restrictionBreakdownM.driveway || 0) + (b.restrictionBreakdownM.alley_junction || 0);
    hydrantRestrictionM += b.restrictionBreakdownM.hydrant || 0;
    busStopRestrictionM += b.restrictionBreakdownM.bus_stop || 0;
    intersectionRestrictionM += b.restrictionBreakdownM.intersection_setback || 0;
  }

  let winterUsableCurbM = 0;
  let winterDesignStalls = 0;
  let winterConservativeStalls = 0;
  for (const b of winterBlocks) {
    winterUsableCurbM += b.totalUsableCurbM;
    winterDesignStalls += b.totalDesignStalls;
    winterConservativeStalls += b.totalConservativeStalls;
  }

  const blockCount = summerBlocks.length;
  const alleyBlockShare = blockCount > 0 ? alleyBackedBlocks / blockCount : 0.35;
  const frontDrivewayShare = blockCount > 0 ? frontDrivewayBlocks / blockCount : 0.65;
  const usableCurbPct = grossCurbM > 0 ? (summerUsableCurbM / grossCurbM) * 100 : 0;
  const winterConservativeLoss = Math.max(0, summerConservativeStalls - winterConservativeStalls);
  const winterLossPct =
    summerConservativeStalls > 0
      ? (winterConservativeLoss / summerConservativeStalls) * 100
      : 0;

  const supply: CurbSupplySnapshot = {
    isLoaded: !inventoryLoading,
    blockCount,
    alleyCount,
    alleyBackedBlocks,
    frontDrivewayBlocks,
    alleyBlockSharePct: alleyBlockShare * 100,
    frontDrivewaySharePct: frontDrivewayShare * 100,
    grossCurbM,
    summerUsableCurbM,
    winterUsableCurbM,
    usableCurbPct,
    summerDesignStalls,
    summerConservativeStalls,
    winterDesignStalls,
    winterConservativeStalls,
    winterConservativeLoss,
    winterLossPct,
    pinchBlockCount,
    drivewayRestrictionM,
    hydrantRestrictionM,
    busStopRestrictionM,
    intersectionRestrictionM,
  };

  // Handle non-residential / industrial corridors lacking both Census residential pop & >=50 res parcels
  const hasResidentialPop = (c?.totalPopulation ?? 0) >= 100;
  const hasAssessmentParcels = gs != null && gs.totalResParcels >= 50;

  if (!hasResidentialPop && !hasAssessmentParcels) {
    return {
      neighbourhoodId: neighbourhood.id,
      neighbourhoodName: neighbourhood.descriptiveName,
      neighbourhoodNumber: neighbourhood.number,
      wardName: neighbourhood.wardName,
      isResidentialEvaluated: false,
      nonResidentialReason:
        'Non-residential, industrial, or unpopulated area (fewer than 100 residents and fewer than 50 home lots in City tax records). Home parking pressure scoring is skipped here.',
      pressureTier: 'Surplus Curb Capacity',
      executiveHeadline:
        'Industrial or non-residential area — focus on loading zones, bus stops, and truck sightlines rather than home parking permits.',
      supply,
      balance: {
        fleetSource: 'unavailable',
        estTotalCars: 0,
        estCarsPerAdult: null,
        estCarsPerHousehold: null,
        garagedParcelCapacity: 0,
        apartmentParkadeCapacity: 0,
        estOffStreetCapacity: 0,
        unGaragedSuiteSpillover: 0,
        estCurbSpilloverCars: 0,
        summerSaturationPct: null,
        winterSaturationPct: null,
        activeSeasonSaturationPct: null,
        grossFleetToSummerCurbRatio: null,
      },
      challenges: [],
      mitigations: [],
      generatedDateIso: new Date().toISOString().slice(0, 10),
      rulesSnapshot: rules,
    };
  }

  // 2. Compute Off-Street Absorption & Net Curb Spillover Demand
  const co = c?.carOwnership ?? null;
  const dw = c?.dwellings ?? null;
  const hh = c?.household ?? null;
  const cm = c?.commuting ?? null;

  let fleetSource: DemandSupplyBalance['fleetSource'] = 'unavailable';
  let estTotalCars = 0;
  let estCarsPerAdult: number | null = null;
  let estCarsPerHousehold: number | null = null;

  if (co) {
    fleetSource = '7-var-census';
    estTotalCars = co.estTotalCars;
    estCarsPerAdult = co.estCarsPerAdult;
    estCarsPerHousehold = co.estCarsPerHousehold;
  } else if (gs) {
    fleetSource = 'assessment-fallback';
    estCarsPerHousehold = 1.45;
    estTotalCars = Math.round(gs.effectiveHouseholds * 1.45);
  } else if (hh && hh.privateHouseholds100Pct > 0) {
    fleetSource = 'assessment-fallback';
    estCarsPerHousehold = 1.35;
    estTotalCars = Math.round(hh.privateHouseholds100Pct * 1.35);
  }

  // Ground-oriented / titled garage & tandem driveway apron absorption
  const parcelsWithGarage = gs?.parcelsWithGarage ?? 0;
  const suitesNoGarage = gs?.suitesNoGarage ?? 0;
  const legalSuites = gs?.legalSuites ?? 0;
  const suitePenetrationPct = gs?.suitePenetrationPct ?? 0;
  const ungaragedSuitePct = gs?.ungaragedSuitePct ?? 0;
  const householdsPerGarage = gs?.householdsPerGarage ?? null;

  const apt5Plus = dw?.structuralTypes.apartment5PlusStoreys ?? 0;
  const aptUnder5 = dw?.structuralTypes.apartmentUnder5Storeys ?? 0;
  const structTotal = dw?.occupiedByStructuralTypeTotal ?? 0;
  const apartmentSharePct =
    structTotal > 0 ? ((apt5Plus + aptUnder5) / structTotal) * 100 : 0;
  const groundDwellingCount = dw
    ? dw.structuralTypes.singleDetached +
      dw.structuralTypes.semiDetached +
      dw.structuralTypes.rowHouse
    : 0;
  const groundSharePct =
    structTotal > 0 ? (groundDwellingCount / structTotal) * 100 : 0;

  // Fallback garage estimate when neighbourhood_id was null in q7d6-ambg (e.g. Chappelle Area)
  const effectiveGaragedParcels =
    gs != null ? parcelsWithGarage : Math.round(groundDwellingCount * 0.82);

  const garagedParcelCapacity = Math.round(
    effectiveGaragedParcels * (1.35 + 0.45 * frontDrivewayShare)
  );
  const apartmentParkadeCapacity = Math.round(apt5Plus * 0.85 + aptUnder5 * 0.7);
  const estOffStreetCapacity = garagedParcelCapacity + apartmentParkadeCapacity;

  const unGaragedSuiteSpillover = Math.round(suitesNoGarage * 0.85);
  const baseFleetDeficit = Math.max(0, estTotalCars - estOffStreetCapacity);
  const estCurbSpilloverCars = Math.min(
    estTotalCars,
    baseFleetDeficit + unGaragedSuiteSpillover
  );

  const summerSaturationPct =
    hasBlocks && summerConservativeStalls > 0
      ? (estCurbSpilloverCars / summerConservativeStalls) * 100
      : null;
  const winterSaturationPct =
    hasBlocks && winterConservativeStalls > 0
      ? (estCurbSpilloverCars / winterConservativeStalls) * 100
      : null;
  const activeSeasonSaturationPct =
    rules.seasonMode === 'winter' ? winterSaturationPct : summerSaturationPct;
  const grossFleetToSummerCurbRatio =
    hasBlocks && summerConservativeStalls > 0
      ? estTotalCars / summerConservativeStalls
      : null;

  const balance: DemandSupplyBalance = {
    fleetSource,
    estTotalCars,
    estCarsPerAdult,
    estCarsPerHousehold,
    garagedParcelCapacity,
    apartmentParkadeCapacity,
    estOffStreetCapacity,
    unGaragedSuiteSpillover,
    estCurbSpilloverCars,
    summerSaturationPct,
    winterSaturationPct,
    activeSeasonSaturationPct,
    grossFleetToSummerCurbRatio,
  };

  // 3. Classify Overall Curb Pressure Tier
  let pressureTier: CurbPressureTier = 'Surplus Curb Capacity';
  if (
    (winterSaturationPct != null && winterSaturationPct >= 85) ||
    (ungaragedSuitePct >= 4.0 && hasBlocks && usableCurbPct < 55) ||
    ((householdsPerGarage ?? 0) > 1.5 && (summerSaturationPct ?? 0) >= 65)
  ) {
    pressureTier = 'Acute Curb Deficit';
  } else if (
    (winterSaturationPct != null && winterSaturationPct >= 50) ||
    ungaragedSuitePct >= 2.0 ||
    ((estCarsPerHousehold ?? 0) >= 1.85 && hasBlocks && usableCurbPct < 60) ||
    ((householdsPerGarage ?? 0) > 1.45 && (summerSaturationPct ?? 0) >= 35)
  ) {
    pressureTier = 'Elevated Evening Spillover';
  } else if (
    (winterSaturationPct != null && winterSaturationPct >= 25) ||
    suitesNoGarage >= 15 ||
    winterLossPct >= 20 ||
    suitePenetrationPct >= 7.0
  ) {
    pressureTier = 'Balanced / Localized Pinch';
  }

  // 4. Evaluate 4 Evidence-Linked Challenge Domains
  const challenges: DiagnosedChallenge[] = [];

  // Domain A: Garage Shortage & Suites Without a Garage
  const hpgVal = householdsPerGarage ?? 1.0;
  if (gs && (suitesNoGarage >= 8 || ungaragedSuitePct >= 1.2 || hpgVal > 1.25)) {
    const isHigh = suitesNoGarage >= 25 || ungaragedSuitePct >= 2.5 || hpgVal > 1.5;
    challenges.push({
      id: 'suite-garage-deficit',
      title:
        suitesNoGarage >= 15
          ? 'Suites Without Garages & Off-Street Parking Shortage'
          : 'More Homes Than Garages on Local Lots',
      severity: isHigh ? 'High' : 'Moderate',
      score: isHigh ? 92 : 68,
      proofMetrics: [
        `${hpgVal.toFixed(2)} Household/Garage${wardGs?.householdsPerGarage != null ? ` (Ward ${wardGs.householdsPerGarage.toFixed(2)})` : ''}`,
        `${suitesNoGarage.toLocaleString()} suites without a garage (${ungaragedSuitePct.toFixed(1)}%)`,
        `${legalSuites.toLocaleString()} total legal suites (${suitePenetrationPct.toFixed(1)}%)`,
      ].join(' · '),
      summary:
        suitesNoGarage >= 15
          ? `${suitesNoGarage.toLocaleString()} home lots have a legal secondary suite and no garage on City tax records, sending about ${unGaragedSuiteSpillover.toLocaleString()} extra cars onto nearby streets every evening.`
          : `${gs.effectiveHouseholds.toLocaleString()} households share ${parcelsWithGarage.toLocaleString()} lots with a garage (${gs.garageCoveragePct.toFixed(1)}% coverage), above the 1.25 Household/Garage level where extra cars begin spilling onto the curb.`,
    });
  }

  // Domain B: Multi-Adult Households & Driving to Work
  const carDriverPct =
    cm && cm.totalCommuters > 0
      ? (cm.driver / cm.totalCommuters) * 100
      : co?.driverPct ?? 0;
  const transitWalkBikePct =
    cm && cm.totalCommuters > 0
      ? ((cm.publicTransit + cm.walked + cm.bicycle) / cm.totalCommuters) * 100
      : 0;
  const avgAdults = hh?.avgAdultsPerHousehold ?? null;
  const commuteKm = cm?.avgCommuteDistanceKm ?? null;
  const edmontonAvgKm = cityCommuteDistance?.edmontonAvgDistanceKm ?? 8.7;
  const wardCarsPerHh = wardC?.carOwnership?.estCarsPerHousehold ?? null;

  if (
    (estCarsPerHousehold ?? 0) >= 1.65 ||
    carDriverPct >= 75 ||
    (avgAdults != null && avgAdults >= 2.15)
  ) {
    const isHigh =
      (estCarsPerHousehold ?? 0) >= 1.95 ||
      (carDriverPct >= 82 && (avgAdults ?? 0) >= 2.2);
    challenges.push({
      id: 'fleet-commute-intensity',
      title: 'Many Cars per Home & High Driving Rates',
      severity: isHigh ? 'High' : 'Moderate',
      score: isHigh ? 86 : 62,
      proofMetrics: [
        `${(estCarsPerHousehold ?? 0).toFixed(2)} est. cars/home${wardCarsPerHh != null ? ` (Ward ${wardCarsPerHh.toFixed(2)})` : ''} · ${estTotalCars.toLocaleString()} total cars`,
        avgAdults != null ? `${avgAdults.toFixed(2)} adults/home` : `Working age ${c?.workingAgeSharePct.toFixed(1) ?? '—'}%`,
        `${carDriverPct.toFixed(1)}% drive to work${commuteKm != null ? ` · ${commuteKm.toFixed(1)} km avg trip (Edmonton ${edmontonAvgKm.toFixed(1)} km)` : ''}`,
      ].join(' · '),
      summary: `Homes average ${(estCarsPerHousehold ?? 0).toFixed(2)} cars across ${c?.workingAge15To64.toLocaleString() ?? '—'} working-age adults (${c?.workingAgeSharePct.toFixed(1) ?? '—'}% aged 15–64). ${carDriverPct.toFixed(1)}% of commuters drive to work, while ${transitWalkBikePct.toFixed(1)}% take transit, walk, or bike.`,
    });
  }

  // Domain C: Cut-Up Curbs & Winter Snowbanks
  if (
    hasBlocks &&
    (usableCurbPct < 58 || winterLossPct >= 18 || supply.frontDrivewaySharePct >= 65)
  ) {
    const isHigh =
      usableCurbPct < 48 ||
      winterLossPct >= 26 ||
      (winterSaturationPct != null && winterSaturationPct >= 75);
    challenges.push({
      id: 'curb-geometry-winter',
      title:
        winterLossPct >= 20
          ? 'Winter Snowbanks & Cut-Up Curb Pockets'
          : 'Front Driveways & No-Parking Zones Eating Up the Curb',
      severity: isHigh ? 'High' : 'Moderate',
      score: isHigh ? 88 : 64,
      proofMetrics: [
        `${usableCurbPct.toFixed(1)}% of curb open for parking`,
        `${supply.frontDrivewaySharePct.toFixed(0)}% front-driveway blocks`,
        `Winter removes ${winterConservativeLoss.toLocaleString()} spots (−${winterLossPct.toFixed(1)}%) at ${rules.winterClearedWidthM.toFixed(1)}m cleared width`,
      ].join(' · '),
      summary: `Driveways and alleys (${Math.round(drivewayRestrictionM).toLocaleString()} m), street corners (${Math.round(intersectionRestrictionM).toLocaleString()} m), fire hydrants (${Math.round(hydrantRestrictionM).toLocaleString()} m), and ETS bus stops (${Math.round(busStopRestrictionM).toLocaleString()} m) leave ${summerConservativeStalls.toLocaleString()} everyday summer spots—dropping to ${winterConservativeStalls.toLocaleString()} spots when winter snowbanks narrow the road.`,
    });
  }

  // Domain D: Renters, Housing Costs & Cut-Through Traffic
  const renterPct = hh?.renterPct ?? 0;
  const shelter30Pct = hh?.spending30PctPlusPct ?? 0;
  const vacancyPct = dw?.vacancyRatePct ?? null;
  const avgWeekdayTraffic = tv?.avgWeekdayVolume ?? 0;

  if (
    renterPct >= 35 ||
    apartmentSharePct >= 25 ||
    shelter30Pct >= 28 ||
    avgWeekdayTraffic >= 1800
  ) {
    const isHigh =
      (renterPct >= 50 && apartmentSharePct >= 40) ||
      (shelter30Pct >= 32 && renterPct >= 40);
    challenges.push({
      id: 'tenure-equity-traffic',
      title:
        apartmentSharePct >= 25 || renterPct >= 40
          ? 'Apartment Renters Competing for Curb Space & Tight Budgets'
          : 'Tight Housing Budgets & Busy Local Streets',
      severity: isHigh ? 'High' : 'Moderate',
      score: isHigh ? 80 : 56,
      proofMetrics: [
        `${renterPct.toFixed(1)}% renters · ${apartmentSharePct.toFixed(1)}% apartments`,
        `${shelter30Pct.toFixed(1)}% spend 30%+ on housing${hh?.medianHouseholdIncome != null ? ` · $${hh.medianHouseholdIncome.toLocaleString()} mid. income` : ''}`,
        vacancyPct != null
          ? `${vacancyPct.toFixed(1)}% empty homes`
          : tv
          ? `${tv.avgWeekdayVolume.toLocaleString()} avg cars/day (≤40 km/h)`
          : '2021 Census',
      ].join(' · '),
      summary:
        apartmentSharePct >= 25 || renterPct >= 40
          ? `Renters (${renterPct.toFixed(1)}%) and apartment residents (${(aptUnder5 + apt5Plus).toLocaleString()} units) often pay extra for or lack indoor stalls, while ${shelter30Pct.toFixed(1)}% of households already spend 30% or more of their income on housing—so curb rules need to stay fair.`
          : `${shelter30Pct.toFixed(1)}% of households spend 30% or more of their income on housing${tv ? `, while quiet 40 km/h streets carry ${tv.totalWeekdayVolume.toLocaleString()} weekday cars/day across ${tv.stationCount} traffic counters` : ''}.`,
    });
  }

  // Ensure at least two informative diagnostic items even in low-pressure neighbourhoods
  if (challenges.length === 0) {
    challenges.push({
      id: 'baseline-balance',
      title: 'Steady Street Demand with a Few Tight Blocks',
      severity: 'Low',
      score: 30,
      proofMetrics: [
        `${estCurbSpilloverCars.toLocaleString()} est. spillover cars vs. ${summerConservativeStalls.toLocaleString()} summer spots`,
        `${usableCurbPct.toFixed(1)}% open curb · ${pinchBlockCount} tight blocks`,
      ].join(' · '),
      summary: `Garages, driveways, and lots (${estOffStreetCapacity.toLocaleString()} est. off-street spots) hold most of the ${estTotalCars.toLocaleString()} local cars, leaving tight curbs mostly near ${pinchBlockCount} blocks with hydrants, bus stops, or cul-de-sacs.`,
    });
  }

  challenges.sort((a, b) => SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity] || b.score - a.score);

  // 5. Evaluate All 4 Practical Street Solutions
  const mitigations: MitigationRecommendation[] = [];

  // Track 1: Resident Parking Permits & 2-Hour Time Limits
  const rppHigh =
    (summerSaturationPct != null && summerSaturationPct >= 55) ||
    (renterPct >= 40 && hpgVal > 1.4) ||
    (transitWalkBikePct >= 22 && hpgVal > 1.35);
  const rppModerate =
    !rppHigh &&
    ((summerSaturationPct != null && summerSaturationPct >= 30) ||
      suitesNoGarage >= 20 ||
      renterPct >= 28);
  const rppPriority: MitigationPriority = rppHigh
    ? 'High Priority'
    : rppModerate
    ? 'Moderate Priority'
    : 'Targeted / Monitor';

  const equityClause =
    shelter30Pct >= 28 || renterPct >= 40
      ? `Because ${shelter30Pct.toFixed(1)}% of homes spend 30%+ on housing (${renterPct.toFixed(1)}% renters), keep the first resident permit per home (including legal secondary suites) free or low-cost, and only charge extra for a 3rd+ car.`
      : `Limit resident parking permits per address so overnight parking matches what actually fits along the block (${rules.conservativeStallLengthM.toFixed(1)}m everyday fit).`;

  mitigations.push({
    id: 'rpp_curb',
    trackTitle: 'Resident Parking Permits & Time-Limited Curb Zones',
    shortLabel: rppHigh
      ? 'Set 2-hour daytime limits & capped resident parking permits'
      : 'Use targeted 2-hour daytime parking limits on the tightest blocks',
    priority: rppPriority,
    priorityScore: rppHigh ? 94 : rppModerate ? 70 : 40,
    targetSegment:
      pinchBlockCount > 0
        ? `${pinchBlockCount} tight block faces & busier local streets`
        : 'Collector blocks & streets near schools, hospitals, or transit',
    triggerEvidence: [
      summerSaturationPct != null
        ? `${summerSaturationPct.toFixed(0)}% summer curb fullness`
        : `${hpgVal.toFixed(2)} Household/Garage`,
      `${renterPct.toFixed(1)}% renters`,
      `${shelter30Pct.toFixed(1)}% spend 30%+ on housing`,
    ].join(' · '),
    actions: [
      rppHigh
        ? 'Add 2-hour daytime limits for out-of-area cars (Mon–Fri 8 a.m.–6 p.m.) near LRT stations, hospitals, schools, and shops while letting registered resident plates stay.'
        : 'Try simple 2-hour visitor and loading zones near apartments, schools, and parks before drawing a whole-neighbourhood permit zone.',
      equityClause,
      'Use license-plate visitor passes on busier streets so deliveries, home care, and repair vans can stop without taking overnight resident spots.',
    ],
  });

  // Track 2: Winter Snow Bans & Narrow-Street Clearing
  const winterHigh =
    winterLossPct >= 18 ||
    (winterSaturationPct != null && winterSaturationPct >= 55) ||
    supply.frontDrivewaySharePct >= 65;
  const winterModerate =
    !winterHigh &&
    (winterLossPct >= 10 ||
      (winterSaturationPct != null && winterSaturationPct >= 30) ||
      hydrantRestrictionM >= 350);
  const winterPriority: MitigationPriority = winterHigh
    ? 'High Priority'
    : winterModerate
    ? 'Moderate Priority'
    : 'Targeted / Monitor';

  mitigations.push({
    id: 'winter_clearance',
    trackTitle: 'Winter Snow Bans & Narrow-Street Plowing',
    shortLabel: winterHigh
      ? 'Use winter snow bans & one-side parking on narrow streets'
      : 'Keep snowbanks out of hydrant, bus-stop & corner clear zones',
    priority: winterPriority,
    priorityScore: winterHigh ? 91 : winterModerate ? 68 : 42,
    targetSegment: `${supply.frontDrivewayBlocks} front-driveway blocks & streets cleared to ≤${rules.winterClearedWidthM.toFixed(1)}m`,
    triggerEvidence: [
      `−${winterConservativeLoss.toLocaleString()} winter spots (−${winterLossPct.toFixed(1)}%)`,
      winterSaturationPct != null
        ? `${winterSaturationPct.toFixed(0)}% winter curb fullness`
        : `${supply.frontDrivewaySharePct.toFixed(0)}% front-driveway blocks`,
      `${Math.round(hydrantRestrictionM + intersectionRestrictionM).toLocaleString()}m corner/hydrant zones`,
    ].join(' · '),
    actions: [
      `Coordinate winter parking ban alerts so homes with garages (${parcelsWithGarage.toLocaleString()} lots) and driveways move cars off the street on plow days, keeping snowbanks from narrowing the road below ${rules.winterClearedWidthM.toFixed(1)}m.`,
      supply.frontDrivewaySharePct >= 55
        ? 'Avoid piling snow on the few remaining ≥10.5m open curb pockets between front driveways so single-car spots stay usable all winter.'
        : 'Allow parking on only one side of narrow streets (under 6.5m cleared width) so fire trucks and ambulances always have a 3.5m clear lane.',
      `Keep the 5.0m no-parking setback clear at corners and fire hydrants (${Math.round(hydrantRestrictionM).toLocaleString()}m total hydrant curb) where snowbanks tighten turns.`,
    ],
  });

  // Track 3: Transit, Walking, Biking & Shared Cars
  const shortAutoCommute =
    commuteKm != null && commuteKm <= 9.5 && carDriverPct >= 65;
  const highDensityTdm = apartmentSharePct >= 22 || renterPct >= 35 || transitWalkBikePct >= 20;
  const tdmHigh = shortAutoCommute || (apartmentSharePct >= 30 && renterPct >= 40);
  const tdmModerate =
    !tdmHigh && (highDensityTdm || (commuteKm != null && commuteKm <= 11.5) || busStopRestrictionM >= 180);
  const tdmPriority: MitigationPriority = tdmHigh
    ? 'High Priority'
    : tdmModerate
    ? 'Moderate Priority'
    : 'Targeted / Monitor';

  mitigations.push({
    id: 'tdm_modeshift',
    trackTitle: 'Better Transit, Walking, Biking & Car-Share Options',
    shortLabel: tdmHigh
      ? 'Shift short car trips & add shared street cars near apartments'
      : 'Improve local ETS bus connections & safe bike/walk routes',
    priority: tdmPriority,
    priorityScore: tdmHigh ? 87 : tdmModerate ? 66 : 38,
    targetSegment:
      aptUnder5 + apt5Plus > 0
        ? `${(aptUnder5 + apt5Plus).toLocaleString()} apartment homes & ETS bus stops`
        : 'ETS collector bus routes & school/park walkways',
    triggerEvidence: [
      commuteKm != null ? `${commuteKm.toFixed(1)} km avg work trip` : 'Census commute sample',
      `${carDriverPct.toFixed(1)}% drive · ${transitWalkBikePct.toFixed(1)}% bus/walk/bike`,
      `${apartmentSharePct.toFixed(1)}% apartments`,
    ].join(' · '),
    actions: [
      aptUnder5 + apt5Plus >= 80 || renterPct >= 35
        ? `Set aside 2–4 street spots for car-share vehicles near the neighbourhood's ${(aptUnder5 + apt5Plus).toLocaleString()} apartment units (each shared car typically replaces 5–8 extra household cars parked overnight).`
        : 'Pair local ETS bus and On-Demand Transit stops with winter-cleared sidewalks and bikeways so families feel less pressure to own a 2nd or 3rd car.',
      commuteKm != null && commuteKm <= 9.5
        ? `With an average straight-line work trip of only ${commuteKm.toFixed(1)} km (compared to ${edmontonAvgKm.toFixed(1)} km citywide) yet ${carDriverPct.toFixed(1)}% driving, safer bike lanes and transit incentives can quickly take cars off the curb.`
        : `Add more frequent ETS feeder buses and heated shelters along main stops (${Math.round(busStopRestrictionM / 30)} stop zones) to give longer-distance (${commuteKm != null ? `${commuteKm.toFixed(1)} km` : 'suburban'}) drivers (${carDriverPct.toFixed(1)}%) a real choice.`,
      'Include safe indoor bike rooms and transit or car-share perks in new multi-unit infill buildings so new homes do not automatically pack the curb.',
    ],
  });

  // Track 4: Suite Parking Pads & Back-Alley Access
  const suiteHigh =
    suitesNoGarage >= 15 || ungaragedSuitePct >= 1.5 || suitePenetrationPct >= 8.0;
  const suiteModerate =
    !suiteHigh && (suitesNoGarage >= 5 || suitePenetrationPct >= 4.0 || supply.alleyBlockSharePct >= 50);
  const suitePriority: MitigationPriority = suiteHigh
    ? 'High Priority'
    : suiteModerate
    ? 'Moderate Priority'
    : 'Targeted / Monitor';

  mitigations.push({
    id: 'suite_alley_garage',
    trackTitle: 'Back-Alley Parking Pads & Suite Garages',
    shortLabel:
      supply.alleyBlockSharePct >= 40
        ? 'Put suite parking off the back alley & protect unbroken front curbs'
        : 'Encourage off-street parking pads for basement & garden suites',
    priority: suitePriority,
    priorityScore: suiteHigh ? 95 : suiteModerate ? 69 : 36,
    targetSegment:
      suitesNoGarage > 0
        ? `${suitesNoGarage.toLocaleString()} suite lots without a garage & ${supply.alleyBackedBlocks} back-alley blocks`
        : `${groundSharePct.toFixed(0)}% house/row-house lots (${supply.alleyBackedBlocks} alley blocks)`,
    triggerEvidence: [
      `${suitesNoGarage.toLocaleString()} suites without garage (${ungaragedSuitePct.toFixed(1)}%)`,
      `${suitePenetrationPct.toFixed(1)}% of lots have a suite`,
      `${supply.alleyBlockSharePct.toFixed(0)}% back-alley blocks (${alleyCount} alleys)`,
    ].join(' · '),
    actions: [
      supply.alleyBlockSharePct >= 40
        ? `Use the neighbourhood's ${supply.alleyBlockSharePct.toFixed(0)}% back-alley network (${alleyCount} alleys) for rear parking pads or backyard-suite garages on new infill lots—avoiding new front driveways that wipe out 10m+ of public curb space each.`
        : `On front-driveway streets (${supply.frontDrivewaySharePct.toFixed(0)}% of blocks), pair new secondary suite permits with on-site parking pads so extra cars do not permanently fill small curb pockets.`,
      suitesNoGarage > 0
        ? `Offer simple pad incentives or permit guidance to the ${suitesNoGarage.toLocaleString()} existing legal-suite lots listed without a garage (${ungaragedSuitePct.toFixed(1)}% of home lots).`
        : 'Keep front curbs continuous during row-house and multiplex infill by putting vehicle access on back alleys or shared side driveways.',
      'Keep the 1.5m clearance beside back-alley and driveway entrances clear so residents can easily pull into their rear garages year-round.',
    ],
  });

  mitigations.sort(
    (a, b) =>
      PRIORITY_ORDER[b.priority] - PRIORITY_ORDER[a.priority] ||
      b.priorityScore - a.priorityScore
  );

  // Executive Headline
  const topChallenge = challenges[0];
  const topMitigation = mitigations[0];
  const plainTierText =
    pressureTier === 'Acute Curb Deficit'
      ? 'high curb squeeze'
      : pressureTier === 'Elevated Evening Spillover'
      ? 'growing evening street spillover'
      : pressureTier === 'Balanced / Localized Pinch'
      ? 'mostly balanced parking with a few tight spots'
      : 'plenty of room on the curb';
  const satLabel =
    activeSeasonSaturationPct != null
      ? `${activeSeasonSaturationPct.toFixed(0)}% ${rules.seasonMode} street fullness (${estCurbSpilloverCars.toLocaleString()} spillover cars for ${(rules.seasonMode === 'winter' ? winterConservativeStalls : summerConservativeStalls).toLocaleString()} everyday spots)`
      : `${estCurbSpilloverCars.toLocaleString()} est. street spillover cars`;

  const executiveHeadline = `${neighbourhood.descriptiveName} shows ${plainTierText} (${satLabel}), mainly because of ${topChallenge.title.toLowerCase()}. The #1 practical step is to ${topMitigation.shortLabel.toLowerCase()}.`;

  return {
    neighbourhoodId: neighbourhood.id,
    neighbourhoodName: neighbourhood.descriptiveName,
    neighbourhoodNumber: neighbourhood.number,
    wardName: neighbourhood.wardName,
    isResidentialEvaluated: true,
    pressureTier,
    executiveHeadline,
    supply,
    balance,
    challenges,
    mitigations,
    generatedDateIso: new Date().toISOString().slice(0, 10),
    rulesSnapshot: rules,
  };
}

export function formatParkingBriefingMarkdown(
  briefing: NeighbourhoodParkingBriefing,
  neighbourhood: NeighbourhoodSummary
): string {
  const c = neighbourhood.census2021;
  const gs = neighbourhood.garageSuite;
  const { supply, balance } = briefing;
  const tierLabel =
    briefing.pressureTier === 'Acute Curb Deficit'
      ? 'High Curb Squeeze'
      : briefing.pressureTier === 'Elevated Evening Spillover'
      ? 'Growing Evening Spillover'
      : briefing.pressureTier === 'Balanced / Localized Pinch'
      ? 'Mostly Balanced (Some Tight Blocks)'
      : 'Room to Spare';

  const lines: string[] = [
    `# Neighbourhood Parking & Curb Pressure Summary — ${briefing.neighbourhoodName}`,
    `**Ward:** ${briefing.wardName} · **Neighbourhood #:** ${briefing.neighbourhoodNumber} · **Date:** ${briefing.generatedDateIso}`,
    `**Curb Status:** ${tierLabel}`,
    '',
    `> ${briefing.executiveHeadline}`,
    '',
    '## 1. Car Demand vs. Real Curb Space',
    '| Measure | Value | Plain-Language Context |',
    '| :--- | ---: | :--- |',
    `| Estimated Local Cars | ${balance.estTotalCars.toLocaleString()} cars | ${balance.estCarsPerHousehold != null ? `${balance.estCarsPerHousehold.toFixed(2)} cars/home` : 'N/A'}${balance.estCarsPerAdult != null ? ` · ${balance.estCarsPerAdult.toFixed(2)} cars/adult` : ''} |`,
    `| Fits in Garages, Driveways & Lots | ${balance.estOffStreetCapacity.toLocaleString()} spots | ${balance.garagedParcelCapacity.toLocaleString()} garage/driveway + ${balance.apartmentParkadeCapacity.toLocaleString()} apartment lot |`,
    `| Cars Needing Street Parking | ${balance.estCurbSpilloverCars.toLocaleString()} cars | Includes ${balance.unGaragedSuiteSpillover.toLocaleString()} cars from suites without a garage |`,
    `| Summer Street Spots (Everyday Fit) | ${supply.summerConservativeStalls.toLocaleString()} spots | ${briefing.rulesSnapshot.conservativeStallLengthM.toFixed(1)}m everyday fit (${supply.summerDesignStalls.toLocaleString()} at ${briefing.rulesSnapshot.designStallLengthM.toFixed(1)}m on paper) · ${supply.usableCurbPct.toFixed(1)}% open curb |`,
    `| Winter Street Spots (After Snowbanks) | ${supply.winterConservativeStalls.toLocaleString()} spots | ${briefing.rulesSnapshot.winterClearedWidthM.toFixed(1)}m cleared width (−${supply.winterConservativeLoss.toLocaleString()} spots / −${supply.winterLossPct.toFixed(1)}%) |`,
    `| Summer / Winter Street Fullness | ${balance.summerSaturationPct != null ? `${balance.summerSaturationPct.toFixed(1)}%` : 'N/A'} / ${balance.winterSaturationPct != null ? `${balance.winterSaturationPct.toFixed(1)}%` : 'N/A'} | Street spillover cars ÷ everyday legal street spots |`,
    '',
    '## 2. People, Homes, Garages & Suites',
    `- **2021 Population & Age:** ${c ? `${c.totalPopulation.toLocaleString()} residents · ${c.workingAge15To64.toLocaleString()} aged 15–64 (${c.workingAgeSharePct.toFixed(1)}%)` : 'N/A'}`,
    `- **Income, Housing Costs & Renters:** ${c?.household ? `${c.household.medianHouseholdIncome != null ? `$${c.household.medianHouseholdIncome.toLocaleString()} middle household income` : 'Income hidden by Census'} · ${c.household.spending30PctPlusPct != null ? `${c.household.spending30PctPlusPct.toFixed(1)}% spend 30%+ on housing` : 'N/A'} · ${c.household.ownerPct != null ? `${c.household.ownerPct.toFixed(1)}% Own / ${c.household.renterPct?.toFixed(1)}% Rent` : 'N/A'} · ${c.household.avgAdultsPerHousehold != null ? `${c.household.avgAdultsPerHousehold.toFixed(2)} adults/home` : 'N/A'}` : 'N/A'}`,
    `- **Homes & Empty Units:** ${c?.dwellings ? `${(c.dwellings.totalPrivateDwellings ?? c.dwellings.occupiedByStructuralTypeTotal).toLocaleString()} total homes · ${(c.dwellings.occupiedByUsualResidents ?? c.dwellings.occupiedByStructuralTypeTotal).toLocaleString()} occupied · ${c.dwellings.vacancyRatePct != null ? `${c.dwellings.vacancyRatePct.toFixed(1)}% empty` : 'N/A'}` : 'N/A'}`,
    `- **Garages & Legal Suites (City Tax Records):** ${gs ? `${gs.totalResParcels.toLocaleString()} home lots · ${gs.parcelsWithGarage.toLocaleString()} have a garage (${gs.garageCoveragePct.toFixed(1)}%) · ${gs.legalSuites.toLocaleString()} legal suites (${gs.suitePenetrationPct.toFixed(1)}%) · ${gs.suitesNoGarage.toLocaleString()} suites without a garage (${gs.ungaragedSuitePct.toFixed(1)}%) · ${gs.householdsPerGarage != null ? `${gs.householdsPerGarage.toFixed(2)} Household/Garage` : 'N/A'}` : 'Not scored (<50 home lots)'}`,
    '',
    '## 3. Main Curb Parking Challenges',
  ];

  for (const ch of briefing.challenges) {
    lines.push(`### ${ch.title} (${ch.severity} Impact)`);
    lines.push(`- **Numbers:** ${ch.proofMetrics}`);
    lines.push(`- **What This Means:** ${ch.summary}`);
    lines.push('');
  }

  lines.push('## 4. Practical Steps That Can Help');
  for (const m of briefing.mitigations) {
    lines.push(`### ${m.trackTitle} — ${m.priority}`);
    lines.push(`- **Where:** ${m.targetSegment}`);
    lines.push(`- **Why:** ${m.triggerEvidence}`);
    for (const act of m.actions) {
      lines.push(`- ${act}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}
