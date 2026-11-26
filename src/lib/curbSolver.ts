import type {
  Census2021Summary,
  CongestionTier,
  CurbSideEvaluation,
  CustomPinOverride,
  EvaluatedBlock,
  MergedInterval,
  NeighbourhoodSummary,
  PropertyGarageSuiteSummary,
  RawCurbFeature,
  RestrictionInterval,
  RestrictionType,
  RoadClassCategory,
  RoadSegmentRaw,
  RuleConfig,
  StreetRollup,
  UsableCurbIsland,
  WardSummary,
} from '../types/parking';
import { offsetPolylineMetres, projectPointOntoPolyline } from './geo';
import { renyiExpectedCars } from './renyi';

export const EFFICIENCY_TIER_META: Record<
  CongestionTier,
  {
    label: string;
    shortLabel: string;
    rangeLabel: string;
    colorHex: string; // Official City of Edmonton Visual Identity HEX tokens
  }
> = {
  critical: {
    label: 'Very Tight Block (Lots Lost to Cutouts)',
    shortLabel: 'Very Tight (<35%)',
    rangeLabel: '0–34% usable',
    colorHex: '#E01F27',
  },
  constrained: {
    label: 'Busy Block (Limited Curb Space)',
    shortLabel: 'Busy (35–54%)',
    rangeLabel: '35–54% usable',
    colorHex: '#F37727',
  },
  moderate: {
    label: 'Moderate Curb Space',
    shortLabel: 'Moderate (55–74%)',
    rangeLabel: '55–74% usable',
    colorHex: '#0081BC',
  },
  optimal: {
    label: 'Roomy Curb Space',
    shortLabel: 'Roomy (≥75%)',
    rangeLabel: '75–100% usable',
    colorHex: '#027648',
  },
};

export function classifyCongestionTier(
  usableEfficiencyRatio: number,
  totalDesignStalls: number
): CongestionTier {
  if (totalDesignStalls === 0 || usableEfficiencyRatio < 0.35) return 'critical';
  if (usableEfficiencyRatio < 0.55) return 'constrained';
  if (usableEfficiencyRatio < 0.75) return 'moderate';
  return 'optimal';
}

export const RESTRICTION_META: Record<
  RestrictionType,
  { label: string; shortLabel: string; colorHex: string; bylawRule: string }
> = {
  hydrant: {
    label: 'Fire Hydrant',
    shortLabel: 'Hydrant',
    colorHex: '#DC2626',
    bylawRule: '5.0 m no-parking space on each side (10.0 m total)',
  },
  alley_junction: {
    label: 'Back Alley Entrance',
    shortLabel: 'Alley',
    colorHex: '#7C3AED',
    bylawRule: '1.5 m clear space on each side of an alley opening',
  },
  bus_stop: {
    label: 'ETS Bus Stop',
    shortLabel: 'Bus Stop',
    colorHex: '#1D4ED8',
    bylawRule: '30.0 m curb zone kept clear for city buses',
  },
  dats_stop: {
    label: 'DATS Accessible Bus Stop',
    shortLabel: 'DATS Stop',
    colorHex: '#0284C7',
    bylawRule: '10.5 m clear zone for accessible transit pickups',
  },
  accessible_stall: {
    label: 'Accessible Parking Space',
    shortLabel: 'Accessible',
    colorHex: '#2563EB',
    bylawRule: '7.0 m reserved accessible space',
  },
  loading_zone: {
    label: 'Loading Zone',
    shortLabel: 'Loading',
    colorHex: '#D97706',
    bylawRule: '10.5 m curb space for deliveries and passenger drop-offs',
  },
  driveway: {
    label: 'Front Driveway',
    shortLabel: 'Driveway',
    colorHex: '#EA580C',
    bylawRule: 'Driveway opening plus 1.5 m clear space on each side',
  },
  intersection_setback: {
    label: 'Street Corner Rule',
    shortLabel: 'Corner 5m',
    colorHex: '#64748B',
    bylawRule: '5.0 m no-parking setback back from a corner (Bylaw 5590)',
  },
  no_parking_zone: {
    label: 'No-Parking Sign / Paid Zone',
    shortLabel: 'No Parking',
    colorHex: '#991B1B',
    bylawRule: 'City sign or paid zone where free parking is not allowed',
  },
  snow_windrow: {
    label: 'Winter Snowbank & Plow Space',
    shortLabel: 'Snowbank',
    colorHex: '#0284C7',
    bylawRule: 'Snowbanks pushed to the curb and space lost at open pockets',
  },
};

export interface WinterSnowClearingMetrics {
  nominalRoadWidthM: number;
  windrowShelfPerSideM: number; // Lateral width of curb snow windrow on each side
  endTaperM: number; // Longitudinal snowbank flare lost at each open curb pocket boundary
  midBlockMoundSpanM: number; // Longitudinal snow storage mound on unbroken stretches >28m
}

/**
 * Translates winter snow-clearing roadway width (5.0m..8.5m) into lateral curb windrow depth
 * and longitudinal parking buffer reductions along residential streets.
 */
export function computeWinterSnowClearingMetrics(
  winterClearedWidthM: number,
  roadClassCategory: RoadClassCategory = 'Local'
): WinterSnowClearingMetrics {
  const nominalRoadWidthM =
    roadClassCategory === 'Collector'
      ? 10.6
      : roadClassCategory === 'Service'
      ? 8.8
      : 9.2;

  const clampedClearW = Math.min(8.5, Math.max(5.0, winterClearedWidthM));
  const rawShelf = (nominalRoadWidthM - clampedClearW) / 2;
  const windrowShelfPerSideM = Math.min(2.4, Math.max(0.3, rawShelf));

  // Narrower Local/Service lanes require steeper pull-out tapers around bladed snow windrows
  const classFactor = roadClassCategory === 'Collector' ? 0.92 : 1.12;
  const endTaperM = Number((windrowShelfPerSideM * 1.3 * classFactor).toFixed(2));
  const midBlockMoundSpanM = Number((windrowShelfPerSideM * 1.9 * classFactor).toFixed(2));

  return {
    nominalRoadWidthM,
    windrowShelfPerSideM: Number(windrowShelfPerSideM.toFixed(2)),
    endTaperM,
    midBlockMoundSpanM,
  };
}

function isRuleEnabled(type: RestrictionType, rules: RuleConfig): boolean {
  switch (type) {
    case 'hydrant':
      return rules.enableHydrants;
    case 'alley_junction':
      return rules.enableAlleyJunctions;
    case 'bus_stop':
      return rules.enableBusStops;
    case 'dats_stop':
      return rules.enableDatsStops;
    case 'accessible_stall':
      return rules.enableAccessibleStalls;
    case 'loading_zone':
      return rules.enableLoadingZones;
    case 'driveway':
      return rules.enableDriveways;
    case 'intersection_setback':
      return rules.includeIntersectionSetback;
    case 'no_parking_zone':
      return true;
    case 'snow_windrow':
      return rules.seasonMode === 'winter';
  }
}

function getFeatureSpanMetres(feature: RawCurbFeature, rules: RuleConfig): number {
  switch (feature.type) {
    case 'hydrant':
      return rules.hydrantBufferEachSideM * 2;
    case 'alley_junction':
      return (feature.explicitSpanM ?? rules.alleyThroatWidthM) + rules.alleyBufferEachSideM * 2;
    case 'bus_stop':
      return feature.explicitSpanM ?? rules.busStopLengthM;
    case 'dats_stop':
      return feature.explicitSpanM ?? rules.datsStopLengthM;
    case 'accessible_stall':
      return feature.explicitSpanM ?? rules.accessibleStallLengthM;
    case 'loading_zone':
      return feature.explicitSpanM ?? rules.loadingZoneLengthM;
    case 'driveway':
      return (feature.explicitSpanM ?? rules.drivewayApronWidthM) + rules.drivewayBufferEachSideM * 2;
    case 'intersection_setback':
      return rules.intersectionSetbackM;
    case 'no_parking_zone':
      return feature.explicitSpanM ?? 10.0;
    case 'snow_windrow':
      return feature.explicitSpanM ?? 3.0;
  }
}

/**
 * Unions overlapping intervals on [0, blockLengthM] so co-located buffers (e.g. hydrant inside corner setback)
 * are never double-subtracted.
 */
export function unionRestrictionIntervals(raw: RestrictionInterval[]): MergedInterval[] {
  if (raw.length === 0) return [];
  const sorted = [...raw]
    .filter((r) => r.endM > r.startM + 1e-4)
    .sort((a, b) => a.startM - b.startM || a.endM - b.endM);

  if (sorted.length === 0) return [];

  const merged: MergedInterval[] = [];
  let cur: MergedInterval = {
    startM: sorted[0].startM,
    endM: sorted[0].endM,
    lengthM: sorted[0].endM - sorted[0].startM,
    types: [sorted[0].type],
    labels: [sorted[0].label],
  };

  for (let i = 1; i < sorted.length; i++) {
    const item = sorted[i];
    if (item.startM <= cur.endM + 0.05) {
      cur.endM = Math.max(cur.endM, item.endM);
      cur.lengthM = cur.endM - cur.startM;
      if (!cur.types.includes(item.type)) cur.types.push(item.type);
      if (cur.labels.length < 4 && !cur.labels.includes(item.label)) {
        cur.labels.push(item.label);
      }
    } else {
      merged.push(cur);
      cur = {
        startM: item.startM,
        endM: item.endM,
        lengthM: item.endM - item.startM,
        types: [item.type],
        labels: [item.label],
      };
    }
  }
  merged.push(cur);
  return merged;
}

function extractClearIntervals(
  L: number,
  unioned: MergedInterval[]
): { startM: number; endM: number }[] {
  const gaps: { startM: number; endM: number }[] = [];
  let cursor = 0;
  for (const r of unioned) {
    if (r.startM > cursor + 0.1) {
      gaps.push({ startM: cursor, endM: r.startM });
    }
    cursor = Math.max(cursor, r.endM);
  }
  if (L > cursor + 0.1) {
    gaps.push({ startM: cursor, endM: L });
  }
  return gaps;
}

function evaluateSingleCurbSide(
  block: RoadSegmentRaw,
  side: 'left' | 'right',
  sideFeatures: RawCurbFeature[],
  rules: RuleConfig,
  computeGeoOffset = true
): CurbSideEvaluation {
  const L = block.lengthM;
  const rawRestrictions: RestrictionInterval[] = [];

  // 1. Optional Bylaw 5590 5m corner setbacks at start and end of block
  if (rules.includeIntersectionSetback && rules.intersectionSetbackM > 0 && L > 8) {
    const cornerM = Math.min(L / 2, rules.intersectionSetbackM);
    rawRestrictions.push({
      id: `${block.id}-${side}-corner-start`,
      type: 'intersection_setback',
      startM: 0,
      endM: cornerM,
      lengthM: cornerM,
      label: `Intersection Setback (${rules.intersectionSetbackM}m)`,
      sourceDataset: 'Bylaw 5590 / b75n-4qt9',
    });
    rawRestrictions.push({
      id: `${block.id}-${side}-corner-end`,
      type: 'intersection_setback',
      startM: Math.max(0, L - cornerM),
      endM: L,
      lengthM: cornerM,
      label: `Intersection Setback (${rules.intersectionSetbackM}m)`,
      sourceDataset: 'Bylaw 5590 / b75n-4qt9',
    });
  }

  // 2. Statutory curbside restriction spans
  for (const f of sideFeatures) {
    if (!isRuleEnabled(f.type, rules)) continue;
    const span = getFeatureSpanMetres(f, rules);
    if (span <= 0) continue;

    let startM = Math.max(0, f.centerOffsetM - span / 2);
    let endM = Math.min(L, f.centerOffsetM + span / 2);

    if (f.type === 'bus_stop' || f.type === 'dats_stop') {
      startM = Math.max(0, f.centerOffsetM - span * 0.75);
      endM = Math.min(L, startM + span);
      if (endM - startM < span) {
        startM = Math.max(0, endM - span);
      }
    }

    if (endM > startM + 0.05) {
      rawRestrictions.push({
        id: f.id,
        type: f.type,
        startM,
        endM,
        lengthM: endM - startM,
        label: f.label,
        sourceDataset: f.sourceDataset,
        isInferred: f.isInferred,
        isCustom: f.isCustom,
      });
    }
  }

  // 3. Seasonal Winter Snow-Clearing Adjustment:
  // Plowed snow windrows at corners, curb cuts, hydrants, and mid-block storage mounds
  // reduce the effective available parking buffer based on winterClearedWidthM.
  if (rules.seasonMode === 'winter') {
    const baseUnioned = unionRestrictionIntervals(rawRestrictions);
    const summerGaps = extractClearIntervals(L, baseUnioned);
    const snowMetrics = computeWinterSnowClearingMetrics(
      rules.winterClearedWidthM,
      block.roadClassCategory
    );

    summerGaps.forEach((gap, gIdx) => {
      const gapLen = gap.endM - gap.startM;
      if (gapLen <= 0.1) return;

      const taper = snowMetrics.endTaperM;
      if (gapLen <= taper * 2 + 0.25) {
        // Short pocket completely pinched by adjacent plowed windrow flares
        rawRestrictions.push({
          id: `${block.id}-${side}-snow-pinch-${gIdx}`,
          type: 'snow_windrow',
          startM: gap.startM,
          endM: gap.endM,
          lengthM: gapLen,
          label: `Snow Windrow Pinch (${rules.winterClearedWidthM.toFixed(1)}m Cleared Width)`,
          sourceDataset: 'Seasonal Snow & Ice Model',
          isInferred: true,
        });
        return;
      }

      // Upstream & downstream plowed snow windrow tapers
      if (taper > 0.05) {
        rawRestrictions.push({
          id: `${block.id}-${side}-snow-start-${gIdx}`,
          type: 'snow_windrow',
          startM: gap.startM,
          endM: gap.startM + taper,
          lengthM: taper,
          label: `Plowed Windrow Taper (${taper.toFixed(1)}m)`,
          sourceDataset: 'Seasonal Snow & Ice Model',
          isInferred: true,
        });
        rawRestrictions.push({
          id: `${block.id}-${side}-snow-end-${gIdx}`,
          type: 'snow_windrow',
          startM: gap.endM - taper,
          endM: gap.endM,
          lengthM: taper,
          label: `Plowed Windrow Taper (${taper.toFixed(1)}m)`,
          sourceDataset: 'Seasonal Snow & Ice Model',
          isInferred: true,
        });
      }

      // Mid-block windrow drift / catch-basin snow storage mounds on long unbroken stretches (>28m)
      const innerStart = gap.startM + taper;
      const innerEnd = gap.endM - taper;
      const innerLen = innerEnd - innerStart;
      const moundCount = Math.floor(innerLen / 28);
      const moundSpan = snowMetrics.midBlockMoundSpanM;

      if (moundCount > 0 && moundSpan > 0.15) {
        const spacing = innerLen / (moundCount + 1);
        for (let m = 1; m <= moundCount; m++) {
          const center = innerStart + spacing * m;
          const mStart = Math.max(innerStart, center - moundSpan / 2);
          const mEnd = Math.min(innerEnd, center + moundSpan / 2);
          if (mEnd > mStart + 0.1) {
            rawRestrictions.push({
              id: `${block.id}-${side}-snow-mound-${gIdx}-${m}`,
              type: 'snow_windrow',
              startM: mStart,
              endM: mEnd,
              lengthM: mEnd - mStart,
              label: `Curb Snowbank Mound (${(mEnd - mStart).toFixed(1)}m)`,
              sourceDataset: 'Seasonal Snow & Ice Model',
              isInferred: true,
            });
          }
        }
      }
    });
  }

  const unionedRestrictions = unionRestrictionIntervals(rawRestrictions);
  const restrictedLengthM = unionedRestrictions.reduce((acc, r) => acc + r.lengthM, 0);

  // 4. Extract continuous clear curb islands [a_i, b_i] (exact effective curb lengths)
  const clearGaps = extractClearIntervals(L, unionedRestrictions);
  const usableIslands: UsableCurbIsland[] = clearGaps.map((g, idx) => {
    const segLen = g.endM - g.startM;
    const designStalls = Math.floor((segLen + 1e-4) / rules.designStallLengthM);
    const conservativeStalls = Math.floor(
      (segLen + 1e-4) / rules.conservativeStallLengthM
    );
    return {
      index: idx + 1,
      startM: g.startM,
      endM: g.endM,
      lengthM: segLen,
      designStalls7m: designStalls,
      conservativeStalls10_5m: conservativeStalls,
      renyiExpectedStalls: renyiExpectedCars(segLen, rules.designStallLengthM),
      wastedDesignRemainderM: segLen - designStalls * rules.designStallLengthM,
    };
  });

  const usableLengthM = usableIslands.reduce((acc, u) => acc + u.lengthM, 0);
  const designStalls = usableIslands.reduce((acc, u) => acc + u.designStalls7m, 0);
  const conservativeStalls = usableIslands.reduce(
    (acc, u) => acc + u.conservativeStalls10_5m,
    0
  );
  const renyiExpectedStalls = usableIslands.reduce(
    (acc, u) => acc + u.renyiExpectedStalls,
    0
  );
  const fragmentationLossM = usableIslands.reduce(
    (acc, u) => acc + u.wastedDesignRemainderM,
    0
  );

  // Offset polyline by ±3.8m so Left and Right curbs are visually distinct on zoomed-in GIS views
  const lateralOffset = side === 'left' ? 3.8 : -3.8;
  const offsetCoords = computeGeoOffset
    ? offsetPolylineMetres(block.coords, lateralOffset)
    : [];

  return {
    side,
    compassLabel: side === 'left' ? block.leftSideCompass : block.rightSideCompass,
    hasRearAlley: side === 'left' ? block.hasRearAlleyLeft : block.hasRearAlleyRight,
    hasSidewalk: side === 'left' ? block.hasSidewalkLeft : block.hasSidewalkRight,
    grossLengthM: L,
    rawRestrictions,
    unionedRestrictions,
    usableIslands,
    restrictedLengthM,
    usableLengthM,
    designStalls,
    conservativeStalls,
    renyiExpectedStalls,
    fragmentationLossM,
    offsetCoords,
  };
}

/**
 * Evaluates all road blocks in a neighbourhood by combining Socrata-projected features with any
 * user-supplied CustomPinOverrides (CSV/GeoJSON uploads or manual map pins) and applying RuleConfig.
 */
export function evaluateNeighbourhoodBlocks(
  rawBlocks: RoadSegmentRaw[],
  customPins: CustomPinOverride[],
  rules: RuleConfig
): EvaluatedBlock[] {
  // Snap custom pins within 22m to their nearest eligible block curb face
  const extraByBlock = new Map<string, RawCurbFeature[]>();

  for (const pin of customPins) {
    let bestBlockId: string | null = null;
    let bestDist = 22;
    let bestAlong = 0;
    let bestSide: 'left' | 'right' = 'right';

    for (const blk of rawBlocks) {
      const proj = projectPointOntoPolyline([pin.lat, pin.lng], blk.coords);
      if (proj.distanceM < bestDist) {
        bestDist = proj.distanceM;
        bestBlockId = blk.id;
        bestAlong = proj.alongM;
        bestSide = proj.side;
      }
    }

    if (bestBlockId) {
      const arr = extraByBlock.get(bestBlockId) || [];
      arr.push({
        id: pin.id,
        type: pin.type,
        side: bestSide,
        centerOffsetM: bestAlong,
        explicitSpanM: pin.explicitSpanM,
        sourceDataset: 'Custom Layer / Pin',
        label: pin.label || RESTRICTION_META[pin.type].label,
        lat: pin.lat,
        lng: pin.lng,
        isCustom: true,
      });
      extraByBlock.set(bestBlockId, arr);
    }
  }

  const summerRules: RuleConfig | null =
    rules.seasonMode === 'winter' ? { ...rules, seasonMode: 'summer' } : null;

  return rawBlocks.map((block) => {
    const combined = [...block.features, ...(extraByBlock.get(block.id) || [])];
    const leftFeatures = combined.filter((f) => f.side === 'left');
    const rightFeatures = combined.filter((f) => f.side === 'right');

    const leftCurb = evaluateSingleCurbSide(block, 'left', leftFeatures, rules, true);
    const rightCurb = evaluateSingleCurbSide(block, 'right', rightFeatures, rules, true);

    const breakdown: Record<RestrictionType, number> = {
      hydrant: 0,
      alley_junction: 0,
      bus_stop: 0,
      dats_stop: 0,
      accessible_stall: 0,
      loading_zone: 0,
      driveway: 0,
      intersection_setback: 0,
      no_parking_zone: 0,
      snow_windrow: 0,
    };

    for (const r of [...leftCurb.rawRestrictions, ...rightCurb.rawRestrictions]) {
      breakdown[r.type] += r.lengthM;
    }

    const totalDesignStalls = leftCurb.designStalls + rightCurb.designStalls;
    const totalConservativeStalls =
      leftCurb.conservativeStalls + rightCurb.conservativeStalls;
    const totalRenyiExpectedStalls =
      leftCurb.renyiExpectedStalls + rightCurb.renyiExpectedStalls;

    const totalGrossCurbM = leftCurb.grossLengthM + rightCurb.grossLengthM;
    const totalRestrictedCurbM =
      leftCurb.restrictedLengthM + rightCurb.restrictedLengthM;
    const totalUsableCurbM = leftCurb.usableLengthM + rightCurb.usableLengthM;

    let summerUsableCurbM = totalUsableCurbM;
    let summerDesignStalls = totalDesignStalls;
    if (summerRules) {
      const sumLeft = evaluateSingleCurbSide(
        block,
        'left',
        leftFeatures,
        summerRules,
        false
      );
      const sumRight = evaluateSingleCurbSide(
        block,
        'right',
        rightFeatures,
        summerRules,
        false
      );
      summerUsableCurbM = sumLeft.usableLengthM + sumRight.usableLengthM;
      summerDesignStalls = sumLeft.designStalls + sumRight.designStalls;
    }

    const winterCurbLossM = Math.max(0, summerUsableCurbM - totalUsableCurbM);
    const winterStallLoss = Math.max(0, summerDesignStalls - totalDesignStalls);

    const usableEfficiencyRatio =
      totalGrossCurbM > 0 ? Math.min(1, Math.max(0, totalUsableCurbM / totalGrossCurbM)) : 0;
    const congestionTier = classifyCongestionTier(
      usableEfficiencyRatio,
      totalDesignStalls
    );

    return {
      ...block,
      leftCurb,
      rightCurb,
      totalGrossCurbM,
      totalRestrictedCurbM,
      totalUsableCurbM,
      summerUsableCurbM,
      summerDesignStalls,
      winterCurbLossM,
      winterStallLoss,
      usableEfficiencyRatio,
      congestionTier,
      totalDesignStalls,
      totalConservativeStalls,
      totalRenyiExpectedStalls,
      renyiGapStalls: Math.max(0, totalDesignStalls - totalConservativeStalls),
      restrictionBreakdownM: breakdown,
    };
  });
}

export function groupBlocksByStreet(blocks: EvaluatedBlock[]): StreetRollup[] {
  const byStreet = new Map<string, EvaluatedBlock[]>();
  for (const b of blocks) {
    const key = b.streetName || 'Unnamed Residential Road';
    const list = byStreet.get(key) || [];
    list.push(b);
    byStreet.set(key, list);
  }

  const rollups: StreetRollup[] = [];
  for (const [streetName, list] of byStreet.entries()) {
    list.sort((a, b) => a.blockLabel.localeCompare(b.blockLabel, undefined, { numeric: true }));
    const classes = Array.from(new Set(list.map((b) => b.roadClassCategory)));

    const directBlocks = list.filter((b) => b.trafficVolume?.matchType === 'direct');
    const trafficSourceBlocks =
      directBlocks.length > 0
        ? directBlocks
        : list.filter((b) => Boolean(b.trafficVolume));

    let streetTraffic: StreetRollup['trafficVolume'] = null;
    if (trafficSourceBlocks.length > 0) {
      if (directBlocks.length > 0) {
        const vols = directBlocks
          .map((b) => b.trafficVolume!.avgWeekdayVolume)
          .sort((a, b) => a - b);
        const totalWeightedVol = directBlocks.reduce(
          (acc, b) =>
            acc + b.trafficVolume!.avgWeekdayVolume * b.trafficVolume!.stationCount,
          0
        );
        const totalStations = directBlocks.reduce(
          (acc, b) => acc + b.trafficVolume!.stationCount,
          0
        );
        const mid =
          vols.length % 2 === 1
            ? vols[(vols.length - 1) / 2]
            : Math.round((vols[vols.length / 2 - 1] + vols[vols.length / 2]) / 2);
        streetTraffic = {
          totalWeekdayVolume: Math.round(totalWeightedVol),
          avgWeekdayVolume: Math.round(totalWeightedVol / Math.max(1, totalStations)),
          medianWeekdayVolume: mid,
          minWeekdayVolume: vols[0],
          maxWeekdayVolume: vols[vols.length - 1],
          stationCount: totalStations,
          year: Math.max(...directBlocks.map((b) => b.trafficVolume!.year)),
        };
      } else {
        const firstTv = trafficSourceBlocks[0].trafficVolume!;
        streetTraffic = {
          totalWeekdayVolume: Math.round(firstTv.avgWeekdayVolume * firstTv.stationCount),
          avgWeekdayVolume: firstTv.avgWeekdayVolume,
          medianWeekdayVolume: firstTv.avgWeekdayVolume,
          minWeekdayVolume: firstTv.avgWeekdayVolume,
          maxWeekdayVolume: firstTv.avgWeekdayVolume,
          stationCount: firstTv.stationCount,
          year: firstTv.year,
        };
      }
    }

    rollups.push({
      streetName,
      blockCount: list.length,
      roadClasses: classes,
      alleyBackedBlocks: list.filter((b) => b.hasRearAlley).length,
      frontDrivewayBlocks: list.filter((b) => !b.hasRearAlley).length,
      grossCurbM: list.reduce((s, b) => s + b.totalGrossCurbM, 0),
      restrictedCurbM: list.reduce((s, b) => s + b.totalRestrictedCurbM, 0),
      usableCurbM: list.reduce((s, b) => s + b.totalUsableCurbM, 0),
      winterCurbLossM: list.reduce((s, b) => s + b.winterCurbLossM, 0),
      designStalls: list.reduce((s, b) => s + b.totalDesignStalls, 0),
      conservativeStalls: list.reduce((s, b) => s + b.totalConservativeStalls, 0),
      renyiExpectedStalls: list.reduce((s, b) => s + b.totalRenyiExpectedStalls, 0),
      trafficVolume: streetTraffic,
      blocks: list,
    });
  }

  rollups.sort((a, b) => b.designStalls - a.designStalls || a.streetName.localeCompare(b.streetName));
  return rollups;
}

export function exportBlocksToCsv(
  wardName: string,
  neighbourhoodName: string,
  blocks: EvaluatedBlock[],
  rules: RuleConfig,
  census2021?: Census2021Summary | null,
  garageSuite?: PropertyGarageSuiteSummary | null
): string {
  const headers = [
    'Ward',
    'Neighbourhood',
    'Census2021_Population',
    'Census2021_Working_Age_15_64',
    'Census2021_Working_Age_Pct',
    'Census2021_Median_Household_Income_CAD',
    'Census2021_Spending_30Pct_Plus_Housing_Pct',
    'Census2021_Homeownership_Own_Pct',
    'Census2021_Renter_Pct',
    'Census2021_Avg_Adults_Per_Household',
    'Census2021_Avg_Commute_Distance_km',
    'Census2021_Avg_Commute_Duration_min',
    'Census2021_Commuters_Total',
    'Census2021_Commute_Driver',
    'Census2021_Commute_Passenger',
    'Census2021_Commute_Public_Transit',
    'Census2021_Commute_Walked',
    'Census2021_Commute_Bicycle',
    'Census2021_Commute_Other',
    'Census2021_CarModel_Rank',
    'Census2021_CarModel_Score_0_100',
    'Census2021_Est_Cars_Per_Adult',
    'Census2021_Est_Total_Neighbourhood_Cars',
    'Census2021_Est_Cars_Per_HH',
    'Assessment_GarageSuite_Rank',
    'Assessment_Res_Parcels',
    'Assessment_Garaged_Parcels',
    'Assessment_Legal_Suites',
    'Assessment_Ungaraged_Suites',
    'Assessment_Suite_Pct',
    'Assessment_Ungaraged_Suite_Pct',
    'Assessment_Effective_Households',
    'Assessment_Households_Per_Garage',
    'Assessment_Parking_Pressure_Typology',
    'Season_Mode',
    'Winter_Cleared_Width_m',
    'Street_Name',
    'Block_Range',
    'Centerline_ID',
    'Road_Class',
    'Speed_Limit_kmh',
    'Avg_Weekday_Traffic_AAWDT',
    'Traffic_Match_Type',
    'Traffic_Station_Count',
    'Traffic_Data_Year',
    'Rear_Alley_Typology',
    'Road_Segment_Length_m',
    'Gross_Both_Curbs_m',
    'Unioned_Restricted_Curb_m',
    'Net_Usable_Curb_m',
    'Winter_Snow_Loss_m',
    'Curb_Efficiency_Pct',
    'Congestion_Tier',
    `Design_Standard_Stalls_${rules.designStallLengthM}m`,
    `Conservative_Estimate_Stalls_${rules.conservativeStallLengthM}m`,
    'Renyi_Expected_Stalls',
    'Left_Curb_Side',
    'Left_Design_Stalls',
    'Left_Conservative_Stalls',
    'Right_Curb_Side',
    'Right_Design_Stalls',
    'Right_Conservative_Stalls',
    'Hydrant_Exclusions_m',
    'Alley_Junction_Exclusions_m',
    'Bus_Stop_Exclusions_m',
    'DATS_Exclusions_m',
    'Accessible_Exclusions_m',
    'Loading_Exclusions_m',
    'Driveway_Exclusions_m',
    'Snow_Windrow_Exclusions_m',
  ];

  const escapeCsv = (val: string | number) => {
    const s = String(val ?? '');
    return s.includes(',') || s.includes('"') ? `"${s.replace(/"/g, '""')}"` : s;
  };

  const rows = blocks.map((b) =>
    [
      wardName,
      neighbourhoodName,
      census2021 ? census2021.totalPopulation : '',
      census2021 ? census2021.workingAge15To64 : '',
      census2021 ? census2021.workingAgeSharePct.toFixed(1) : '',
      census2021?.household.medianHouseholdIncome != null
        ? census2021.household.medianHouseholdIncome
        : '',
      census2021?.household.spending30PctPlusPct != null
        ? census2021.household.spending30PctPlusPct.toFixed(1)
        : '',
      census2021?.household.ownerPct != null ? census2021.household.ownerPct.toFixed(1) : '',
      census2021?.household.renterPct != null ? census2021.household.renterPct.toFixed(1) : '',
      census2021?.household.avgAdultsPerHousehold != null
        ? census2021.household.avgAdultsPerHousehold.toFixed(2)
        : '',
      census2021?.commuting?.avgCommuteDistanceKm != null
        ? census2021.commuting.avgCommuteDistanceKm.toFixed(1)
        : '',
      census2021?.commuting?.avgCommuteDurationMin != null
        ? census2021.commuting.avgCommuteDurationMin.toFixed(1)
        : '',
      census2021?.commuting ? census2021.commuting.totalCommuters : '',
      census2021?.commuting ? census2021.commuting.driver : '',
      census2021?.commuting ? census2021.commuting.passenger : '',
      census2021?.commuting ? census2021.commuting.publicTransit : '',
      census2021?.commuting ? census2021.commuting.walked : '',
      census2021?.commuting ? census2021.commuting.bicycle : '',
      census2021?.commuting ? census2021.commuting.otherMethod : '',
      census2021?.carOwnership?.rank != null ? census2021.carOwnership.rank : '',
      census2021?.carOwnership?.compositeScore != null
        ? census2021.carOwnership.compositeScore.toFixed(1)
        : '',
      census2021?.carOwnership ? census2021.carOwnership.estCarsPerAdult.toFixed(2) : '',
      census2021?.carOwnership ? census2021.carOwnership.estTotalCars : '',
      census2021?.carOwnership ? census2021.carOwnership.estCarsPerHousehold.toFixed(2) : '',
      garageSuite?.rank != null ? garageSuite.rank : '',
      garageSuite ? garageSuite.totalResParcels : '',
      garageSuite ? garageSuite.parcelsWithGarage : '',
      garageSuite ? garageSuite.legalSuites : '',
      garageSuite ? garageSuite.suitesNoGarage : '',
      garageSuite ? garageSuite.suitePenetrationPct.toFixed(1) : '',
      garageSuite ? garageSuite.ungaragedSuitePct.toFixed(1) : '',
      garageSuite ? garageSuite.effectiveHouseholds : '',
      garageSuite?.householdsPerGarage != null ? garageSuite.householdsPerGarage.toFixed(2) : '',
      garageSuite ? garageSuite.typology : '',
      rules.seasonMode,
      rules.seasonMode === 'winter' ? rules.winterClearedWidthM.toFixed(1) : 'Bare_Pavement',
      b.streetName,
      b.blockLabel,
      b.id,
      b.roadClassCategory,
      b.speedLimitKmh,
      b.trafficVolume ? b.trafficVolume.avgWeekdayVolume : '',
      b.trafficVolume ? b.trafficVolume.matchType : 'unmonitored',
      b.trafficVolume ? b.trafficVolume.stationCount : 0,
      b.trafficVolume ? b.trafficVolume.year : '',
      b.hasRearAlley ? 'Alley-Backed' : 'Front-Driveway',
      b.lengthM.toFixed(1),
      b.totalGrossCurbM.toFixed(1),
      b.totalRestrictedCurbM.toFixed(1),
      b.totalUsableCurbM.toFixed(1),
      b.winterCurbLossM.toFixed(1),
      (b.usableEfficiencyRatio * 100).toFixed(1),
      EFFICIENCY_TIER_META[b.congestionTier].shortLabel,
      b.totalDesignStalls,
      b.totalConservativeStalls,
      b.totalRenyiExpectedStalls.toFixed(2),
      b.leftCurb.compassLabel,
      b.leftCurb.designStalls,
      b.leftCurb.conservativeStalls,
      b.rightCurb.compassLabel,
      b.rightCurb.designStalls,
      b.rightCurb.conservativeStalls,
      b.restrictionBreakdownM.hydrant.toFixed(1),
      b.restrictionBreakdownM.alley_junction.toFixed(1),
      b.restrictionBreakdownM.bus_stop.toFixed(1),
      b.restrictionBreakdownM.dats_stop.toFixed(1),
      b.restrictionBreakdownM.accessible_stall.toFixed(1),
      b.restrictionBreakdownM.loading_zone.toFixed(1),
      b.restrictionBreakdownM.driveway.toFixed(1),
      b.restrictionBreakdownM.snow_windrow.toFixed(1),
    ]
      .map(escapeCsv)
      .join(',')
  );

  return [headers.join(','), ...rows].join('\n');
}

export function exportBlocksToGeoJson(
  wardName: string,
  neighbourhoodName: string,
  blocks: EvaluatedBlock[],
  rules?: RuleConfig,
  census2021?: Census2021Summary | null,
  garageSuite?: PropertyGarageSuiteSummary | null
): string {
  const features = blocks.map((b) => ({
    type: 'Feature',
    properties: {
      id: b.id,
      ward: wardName,
      neighbourhood: neighbourhoodName,
      census2021Population: census2021?.totalPopulation ?? null,
      census2021WorkingAge15To64: census2021?.workingAge15To64 ?? null,
      census2021WorkingAgePct: census2021?.workingAgeSharePct ?? null,
      census2021MedianHouseholdIncomeCad: census2021?.household.medianHouseholdIncome ?? null,
      census2021Spending30PctPlusHousingPct: census2021?.household.spending30PctPlusPct ?? null,
      census2021HomeownershipOwnPct: census2021?.household.ownerPct ?? null,
      census2021RenterPct: census2021?.household.renterPct ?? null,
      census2021AvgAdultsPerHousehold: census2021?.household.avgAdultsPerHousehold ?? null,
      census2021AvgCommuteDistanceKm: census2021?.commuting?.avgCommuteDistanceKm ?? null,
      census2021AvgCommuteDurationMin: census2021?.commuting?.avgCommuteDurationMin ?? null,
      census2021CommutersTotal: census2021?.commuting?.totalCommuters ?? null,
      census2021CommuteDriver: census2021?.commuting?.driver ?? null,
      census2021CommutePassenger: census2021?.commuting?.passenger ?? null,
      census2021CommutePublicTransit: census2021?.commuting?.publicTransit ?? null,
      census2021CommuteWalked: census2021?.commuting?.walked ?? null,
      census2021CommuteBicycle: census2021?.commuting?.bicycle ?? null,
      census2021CommuteOther: census2021?.commuting?.otherMethod ?? null,
      census2021CarModelRank: census2021?.carOwnership?.rank ?? null,
      census2021CarModelScore: census2021?.carOwnership?.compositeScore ?? null,
      census2021EstCarsPerAdult: census2021?.carOwnership?.estCarsPerAdult ?? null,
      census2021EstTotalNeighbourhoodCars: census2021?.carOwnership?.estTotalCars ?? null,
      census2021EstCarsPerHousehold: census2021?.carOwnership?.estCarsPerHousehold ?? null,
      assessmentGarageSuiteRank: garageSuite?.rank ?? null,
      assessmentResParcels: garageSuite?.totalResParcels ?? null,
      assessmentGaragedParcels: garageSuite?.parcelsWithGarage ?? null,
      assessmentLegalSuites: garageSuite?.legalSuites ?? null,
      assessmentUngaragedSuites: garageSuite?.suitesNoGarage ?? null,
      assessmentSuitePenetrationPct: garageSuite?.suitePenetrationPct ?? null,
      assessmentUngaragedSuitePct: garageSuite?.ungaragedSuitePct ?? null,
      assessmentEffectiveHouseholds: garageSuite?.effectiveHouseholds ?? null,
      assessmentHouseholdsPerGarage: garageSuite?.householdsPerGarage ?? null,
      assessmentParkingPressureTypology: garageSuite?.typology ?? null,
      seasonMode: rules?.seasonMode ?? 'summer',
      winterClearedWidthM:
        rules?.seasonMode === 'winter' ? rules.winterClearedWidthM : null,
      streetName: b.streetName,
      blockLabel: b.blockLabel,
      roadClass: b.roadClassCategory,
      speedLimitKmh: b.speedLimitKmh,
      avgWeekdayTrafficAawdt: b.trafficVolume?.avgWeekdayVolume ?? null,
      trafficMatchType: b.trafficVolume?.matchType ?? null,
      trafficStationCount: b.trafficVolume?.stationCount ?? 0,
      trafficYear: b.trafficVolume?.year ?? null,
      typology: b.hasRearAlley ? 'Alley-Backed' : 'Front-Driveway',
      grossCurbM: Number(b.totalGrossCurbM.toFixed(1)),
      restrictedCurbM: Number(b.totalRestrictedCurbM.toFixed(1)),
      usableCurbM: Number(b.totalUsableCurbM.toFixed(1)),
      winterCurbLossM: Number(b.winterCurbLossM.toFixed(1)),
      curbEfficiencyPct: Number((b.usableEfficiencyRatio * 100).toFixed(1)),
      congestionTier: b.congestionTier,
      designStalls7m: b.totalDesignStalls,
      conservativeStalls10_5m: b.totalConservativeStalls,
      renyiExpectedStalls: Number(b.totalRenyiExpectedStalls.toFixed(2)),
    },
    geometry: {
      type: 'LineString',
      coordinates: b.coords.map(([lat, lng]) => [lng, lat]),
    },
  }));

  return JSON.stringify(
    {
      type: 'FeatureCollection',
      features,
    },
    null,
    2
  );
}

export function exportCompiledSelectionCsv(params: {
  scope: 'ward' | 'neighbourhood' | 'street' | 'block';
  ward: WardSummary | null;
  neighbourhood: NeighbourhoodSummary | null;
  blocks: EvaluatedBlock[];
  rules: RuleConfig;
  neighbourhoodByBlockId?: Map<string, NeighbourhoodSummary>;
}): string {
  const { scope, ward, neighbourhood, blocks, rules, neighbourhoodByBlockId } = params;
  const scopeLabel =
    scope === 'ward'
      ? 'Ward'
      : scope === 'neighbourhood'
      ? 'Neighbourhood'
      : scope === 'street'
      ? 'Street'
      : 'Block';

  const headers = [
    'Selection_Scope',
    'Ward',
    'Ward_Councillor',
    'Ward_Census2021_Population',
    'Ward_Census2021_Working_Age_15_64',
    'Ward_Census2021_Median_Household_Income_CAD',
    'Ward_Census2021_Spending_30Pct_Plus_Housing_Pct',
    'Ward_Census2021_Homeownership_Own_Pct',
    'Ward_Census2021_Avg_Adults_Per_Household',
    'Ward_Census2021_Avg_Commute_Distance_km',
    'Ward_AAWDT_Total_veh_day',
    'Neighbourhood_ID',
    'Neighbourhood',
    'Mature_Neighbourhood',
    'Nbhd_Census2021_Population',
    'Nbhd_Census2021_Working_Age_15_64',
    'Nbhd_Census2021_Working_Age_Pct',
    'Nbhd_Census2021_Median_Household_Income_CAD',
    'Nbhd_Census2021_Spending_30Pct_Plus_Housing_Pct',
    'Nbhd_Census2021_Homeownership_Own_Pct',
    'Nbhd_Census2021_Renter_Pct',
    'Nbhd_Census2021_Avg_Adults_Per_Household',
    'Nbhd_Census2021_Avg_Commute_Distance_km',
    'Nbhd_Census2021_Avg_Commute_Duration_min',
    'Nbhd_Census2021_Commuters_Total',
    'Nbhd_Census2021_Commute_Driver',
    'Nbhd_Census2021_Commute_Passenger',
    'Nbhd_Census2021_Commute_Public_Transit',
    'Nbhd_Census2021_Commute_Walked',
    'Nbhd_Census2021_Commute_Bicycle',
    'Nbhd_Census2021_Commute_Other',
    'Neighbourhood_AAWDT_Total_veh_day',
    'Season_Mode',
    'Winter_Cleared_Width_m',
    'Street_Name',
    'Block_Range',
    'Centerline_ID',
    'Road_Class',
    'Speed_Limit_kmh',
    'Block_Start_Lat',
    'Block_Start_Lng',
    'Block_End_Lat',
    'Block_End_Lng',
    'Avg_Weekday_Traffic_AAWDT',
    'Traffic_Match_Type',
    'Traffic_Station_Count',
    'Traffic_Data_Year',
    'Rear_Alley_Typology',
    'Road_Segment_Length_m',
    'Gross_Both_Curbs_m',
    'Unioned_Restricted_Curb_m',
    'Net_Usable_Curb_m',
    'Winter_Snow_Loss_m',
    'Curb_Efficiency_Pct',
    'Congestion_Tier',
    `Design_Standard_Stalls_${rules.designStallLengthM}m`,
    `Conservative_Estimate_Stalls_${rules.conservativeStallLengthM}m`,
    'Renyi_Expected_Stalls',
    'Left_Curb_Side',
    'Left_Has_Sidewalk',
    'Left_Usable_Curb_m',
    'Left_Design_Stalls',
    'Left_Conservative_Stalls',
    'Right_Curb_Side',
    'Right_Has_Sidewalk',
    'Right_Usable_Curb_m',
    'Right_Design_Stalls',
    'Right_Conservative_Stalls',
    'Intersection_Corner_Exclusions_m',
    'Hydrant_Exclusions_m',
    'Alley_Junction_Exclusions_m',
    'Bus_Stop_Exclusions_m',
    'DATS_Exclusions_m',
    'Accessible_Exclusions_m',
    'Loading_Exclusions_m',
    'No_Parking_Zone_Exclusions_m',
    'Driveway_Exclusions_m',
    'Snow_Windrow_Exclusions_m',
  ];

  const escapeCsv = (val: string | number | boolean) => {
    const s = String(val ?? '');
    return s.includes(',') || s.includes('"') || s.includes('\n')
      ? `"${s.replace(/"/g, '""')}"`
      : s;
  };

  const rows = blocks.map((b) => {
    const rowNbhd = neighbourhoodByBlockId?.get(b.id) ?? neighbourhood;
    const nbhdCensus = rowNbhd?.census2021 ?? null;
    const startPt = b.coords[0];
    const endPt = b.coords[b.coords.length - 1];
    return [
      scopeLabel,
      ward?.name || rowNbhd?.wardName || '',
      ward?.councillor || '',
      ward?.census2021 ? ward.census2021.totalPopulation : '',
      ward?.census2021 ? ward.census2021.workingAge15To64 : '',
      ward?.census2021?.household.medianHouseholdIncome != null
        ? ward.census2021.household.medianHouseholdIncome
        : '',
      ward?.census2021?.household.spending30PctPlusPct != null
        ? ward.census2021.household.spending30PctPlusPct.toFixed(1)
        : '',
      ward?.census2021?.household.ownerPct != null
        ? ward.census2021.household.ownerPct.toFixed(1)
        : '',
      ward?.census2021?.household.avgAdultsPerHousehold != null
        ? ward.census2021.household.avgAdultsPerHousehold.toFixed(2)
        : '',
      ward?.census2021?.commuting?.avgCommuteDistanceKm != null
        ? ward.census2021.commuting.avgCommuteDistanceKm.toFixed(1)
        : '',
      ward?.trafficVolume ? ward.trafficVolume.totalWeekdayVolume : '',
      rowNbhd?.id || '',
      rowNbhd?.descriptiveName || '',
      rowNbhd ? (rowNbhd.isMature ? 'Yes' : 'No') : '',
      nbhdCensus ? nbhdCensus.totalPopulation : '',
      nbhdCensus ? nbhdCensus.workingAge15To64 : '',
      nbhdCensus ? nbhdCensus.workingAgeSharePct.toFixed(1) : '',
      nbhdCensus?.household.medianHouseholdIncome != null
        ? nbhdCensus.household.medianHouseholdIncome
        : '',
      nbhdCensus?.household.spending30PctPlusPct != null
        ? nbhdCensus.household.spending30PctPlusPct.toFixed(1)
        : '',
      nbhdCensus?.household.ownerPct != null ? nbhdCensus.household.ownerPct.toFixed(1) : '',
      nbhdCensus?.household.renterPct != null ? nbhdCensus.household.renterPct.toFixed(1) : '',
      nbhdCensus?.household.avgAdultsPerHousehold != null
        ? nbhdCensus.household.avgAdultsPerHousehold.toFixed(2)
        : '',
      nbhdCensus?.commuting?.avgCommuteDistanceKm != null
        ? nbhdCensus.commuting.avgCommuteDistanceKm.toFixed(1)
        : '',
      nbhdCensus?.commuting?.avgCommuteDurationMin != null
        ? nbhdCensus.commuting.avgCommuteDurationMin.toFixed(1)
        : '',
      nbhdCensus?.commuting ? nbhdCensus.commuting.totalCommuters : '',
      nbhdCensus?.commuting ? nbhdCensus.commuting.driver : '',
      nbhdCensus?.commuting ? nbhdCensus.commuting.passenger : '',
      nbhdCensus?.commuting ? nbhdCensus.commuting.publicTransit : '',
      nbhdCensus?.commuting ? nbhdCensus.commuting.walked : '',
      nbhdCensus?.commuting ? nbhdCensus.commuting.bicycle : '',
      nbhdCensus?.commuting ? nbhdCensus.commuting.otherMethod : '',
      rowNbhd?.trafficVolume ? rowNbhd.trafficVolume.totalWeekdayVolume : '',
      rules.seasonMode,
      rules.seasonMode === 'winter' ? rules.winterClearedWidthM.toFixed(1) : 'Bare_Pavement',
      b.streetName,
      b.blockLabel,
      b.id,
      b.roadClassCategory,
      b.speedLimitKmh,
      startPt ? startPt[0].toFixed(6) : '',
      startPt ? startPt[1].toFixed(6) : '',
      endPt ? endPt[0].toFixed(6) : '',
      endPt ? endPt[1].toFixed(6) : '',
      b.trafficVolume ? b.trafficVolume.avgWeekdayVolume : '',
      b.trafficVolume ? b.trafficVolume.matchType : 'unmonitored',
      b.trafficVolume ? b.trafficVolume.stationCount : 0,
      b.trafficVolume ? b.trafficVolume.year : '',
      b.hasRearAlley ? 'Alley-Backed' : 'Front-Driveway',
      b.lengthM.toFixed(1),
      b.totalGrossCurbM.toFixed(1),
      b.totalRestrictedCurbM.toFixed(1),
      b.totalUsableCurbM.toFixed(1),
      b.winterCurbLossM.toFixed(1),
      (b.usableEfficiencyRatio * 100).toFixed(1),
      EFFICIENCY_TIER_META[b.congestionTier].shortLabel,
      b.totalDesignStalls,
      b.totalConservativeStalls,
      b.totalRenyiExpectedStalls.toFixed(2),
      b.leftCurb.compassLabel,
      b.leftCurb.hasSidewalk ? 'Yes' : 'No',
      b.leftCurb.usableLengthM.toFixed(1),
      b.leftCurb.designStalls,
      b.leftCurb.conservativeStalls,
      b.rightCurb.compassLabel,
      b.rightCurb.hasSidewalk ? 'Yes' : 'No',
      b.rightCurb.usableLengthM.toFixed(1),
      b.rightCurb.designStalls,
      b.rightCurb.conservativeStalls,
      b.restrictionBreakdownM.intersection_setback.toFixed(1),
      b.restrictionBreakdownM.hydrant.toFixed(1),
      b.restrictionBreakdownM.alley_junction.toFixed(1),
      b.restrictionBreakdownM.bus_stop.toFixed(1),
      b.restrictionBreakdownM.dats_stop.toFixed(1),
      b.restrictionBreakdownM.accessible_stall.toFixed(1),
      b.restrictionBreakdownM.loading_zone.toFixed(1),
      b.restrictionBreakdownM.no_parking_zone.toFixed(1),
      b.restrictionBreakdownM.driveway.toFixed(1),
      b.restrictionBreakdownM.snow_windrow.toFixed(1),
    ]
      .map(escapeCsv)
      .join(',');
  });

  return `\uFEFF${[headers.join(','), ...rows].join('\n')}`;
}

export function exportCarOwnershipModelToCsv(neighbourhoods: NeighbourhoodSummary[]): string {
  const headers = [
    'Rank',
    'Neighbourhood',
    'Pop 15+',
    'Driver %',
    '15km+ %',
    'Ground Dwelling %',
    'Owner %',
    'Burden 30%+ %',
    'Passenger %',
    'Score (0-100)',
    'Est. Cars/Adult',
    'Est. Total Cars',
    'Est. Cars/HH',
  ];

  const escapeCsv = (val: string | number) => {
    const s = String(val ?? '');
    return s.includes(',') || s.includes('"') || s.includes('\n')
      ? `"${s.replace(/"/g, '""')}"`
      : s;
  };

  const ranked = neighbourhoods
    .filter((n) => n.census2021?.carOwnership && n.census2021.carOwnership.rank != null)
    .sort(
      (a, b) =>
        (a.census2021!.carOwnership!.rank ?? 9999) -
        (b.census2021!.carOwnership!.rank ?? 9999)
    );

  const rows = ranked.map((n) => {
    const co = n.census2021!.carOwnership!;
    return [
      co.rank ?? '',
      n.descriptiveName,
      co.pop15Plus,
      co.driverPct.toFixed(1),
      co.longCommute15KmPlusPct.toFixed(1),
      co.groundDwellingPct.toFixed(1),
      co.ownerPct.toFixed(1),
      co.shelterBurden30Pct.toFixed(1),
      co.passengerPct.toFixed(1),
      (co.compositeScore ?? 0).toFixed(1),
      co.estCarsPerAdult.toFixed(2),
      co.estTotalCars,
      co.estCarsPerHousehold.toFixed(2),
    ]
      .map(escapeCsv)
      .join(',');
  });

  return `\uFEFF${[headers.join(','), ...rows].join('\n')}`;
}

export function exportGarageSuitePressureToCsv(neighbourhoods: NeighbourhoodSummary[]): string {
  const headers = [
    'Rank',
    'Neighbourhood',
    'Ward',
    'Neighbourhood_ID',
    'Res. Parcels',
    'Legal Suites',
    'Un-Garaged Suites',
    'Suite %',
    'Un-Garaged Suite %',
    'Garaged Parcels',
    'Effective Households',
    'Households/Garage',
    'Typology',
    'Analytical Briefing',
  ];

  const escapeCsv = (val: string | number) => {
    const s = String(val ?? '');
    return s.includes(',') || s.includes('"') || s.includes('\n')
      ? `"${s.replace(/"/g, '""')}"`
      : s;
  };

  const ranked = neighbourhoods
    .filter((n) => n.garageSuite && n.garageSuite.rank != null)
    .sort((a, b) => (a.garageSuite!.rank ?? 9999) - (b.garageSuite!.rank ?? 9999));

  const rows = ranked.map((n) => {
    const gs = n.garageSuite!;
    return [
      gs.rank ?? '',
      n.descriptiveName,
      n.wardName,
      n.number,
      gs.totalResParcels,
      gs.legalSuites,
      gs.suitesNoGarage,
      gs.suitePenetrationPct.toFixed(1),
      gs.ungaragedSuitePct.toFixed(1),
      gs.parcelsWithGarage,
      gs.effectiveHouseholds,
      gs.householdsPerGarage != null ? gs.householdsPerGarage.toFixed(2) : 'N/A',
      gs.typology,
      gs.analyticalBriefing ?? '',
    ]
      .map(escapeCsv)
      .join(',');
  });

  return `\uFEFF${[headers.join(','), ...rows].join('\n')}`;
}
