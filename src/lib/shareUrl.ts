import type {
  MapColorMode,
  NeighbourhoodSummary,
  RuleConfig,
} from '../types/parking';
import { DEFAULT_RULE_CONFIG } from '../types/parking';

// Holds all map, neighbourhood, ward, block, and parking rule settings read from a shared link
export interface ParsedSharedView {
  hasSharedParams: boolean;
  wardName?: string;
  nbhdKey?: string;
  blockId?: string;
  colorMode?: MapColorMode;
  showEfficiencyHeatmap?: boolean;
  heatmapIntensity?: number;
  isolateCongestedOnly?: boolean;
  showAlleys?: boolean;
  showExcludedRoads?: boolean;
  showPointMarkers?: boolean;
  rulesPatch: Partial<RuleConfig>;
}

const VALID_COLOR_MODES: MapColorMode[] = [
  'efficiency',
  'capacity',
  'typology',
  'renyi_loss',
];

// Safely restricts a number from a URL parameter to an allowed minimum and maximum range
function parseClampedNumber(
  raw: string | null,
  min: number,
  max: number
): number | undefined {
  if (raw === null || raw.trim() === '') return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n)) return undefined;
  return Math.min(max, Math.max(min, n));
}

function parseBoolParam(raw: string | null): boolean | undefined {
  if (raw === '1' || raw === 'true') return true;
  if (raw === '0' || raw === 'false') return false;
  return undefined;
}

function cleanParamText(raw: string | null, maxLen = 80): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().slice(0, maxLen);
  return trimmed.length > 0 ? trimmed : undefined;
}

// Builds a shareable web link containing the active ward, neighbourhood, selected block, seasonal mode, and filter settings
export function buildShareableViewUrl(params: {
  baseUrl: string;
  selectedWardName: string;
  activeNeighbourhood: NeighbourhoodSummary | null;
  selectedBlockId: string | null;
  colorMode: MapColorMode;
  showEfficiencyHeatmap: boolean;
  heatmapIntensity: number;
  isolateCongestedOnly: boolean;
  showAlleys: boolean;
  showExcludedRoads: boolean;
  showPointMarkers: boolean;
  rules: RuleConfig;
}): string {
  const url = new URL(params.baseUrl);
  const sp = new URLSearchParams();

  // Always include the current Ward and Neighbourhood so the link is clear and self-describing
  const effectiveWard =
    params.selectedWardName !== 'ALL'
      ? params.selectedWardName
      : params.activeNeighbourhood?.wardName || 'ALL';
  sp.set('ward', effectiveWard);

  if (params.activeNeighbourhood) {
    sp.set(
      'nbhd',
      params.activeNeighbourhood.name || params.activeNeighbourhood.id
    );
  }

  if (params.selectedBlockId) {
    sp.set('block', params.selectedBlockId);
  }

  // Seasonal snow-clearing mode & cleared roadway width
  if (params.rules.seasonMode === 'winter') {
    sp.set('season', 'winter');
    sp.set('snowW', params.rules.winterClearedWidthM.toFixed(1));
  } else if (
    params.rules.winterClearedWidthM !== DEFAULT_RULE_CONFIG.winterClearedWidthM
  ) {
    sp.set('snowW', params.rules.winterClearedWidthM.toFixed(1));
  }

  // Map congestion and layer visibility settings
  sp.set('mode', params.colorMode);
  sp.set('heat', params.showEfficiencyHeatmap ? '1' : '0');
  sp.set('hInt', params.heatmapIntensity.toFixed(2));
  if (params.isolateCongestedOnly) {
    sp.set('pinch', '1');
  }
  if (!params.showAlleys) {
    sp.set('alleys', '0');
  }
  if (params.showExcludedRoads) {
    sp.set('excl', '1');
  }
  if (!params.showPointMarkers) {
    sp.set('markers', '0');
  }

  // Car space standards and any customized no-parking exclusion rules
  sp.set('dLen', String(params.rules.designStallLengthM));
  sp.set('cLen', String(params.rules.conservativeStallLengthM));

  if (params.rules.drivewayApronWidthM !== DEFAULT_RULE_CONFIG.drivewayApronWidthM) {
    sp.set('dwyW', String(params.rules.drivewayApronWidthM));
  }
  if (params.rules.enableHydrants !== DEFAULT_RULE_CONFIG.enableHydrants) {
    sp.set('hyd', params.rules.enableHydrants ? '1' : '0');
  }
  if (params.rules.enableAlleyJunctions !== DEFAULT_RULE_CONFIG.enableAlleyJunctions) {
    sp.set('alyJct', params.rules.enableAlleyJunctions ? '1' : '0');
  }
  if (params.rules.enableBusStops !== DEFAULT_RULE_CONFIG.enableBusStops) {
    sp.set('bus', params.rules.enableBusStops ? '1' : '0');
  }
  if (params.rules.enableDatsStops !== DEFAULT_RULE_CONFIG.enableDatsStops) {
    sp.set('dats', params.rules.enableDatsStops ? '1' : '0');
  }
  if (params.rules.enableAccessibleStalls !== DEFAULT_RULE_CONFIG.enableAccessibleStalls) {
    sp.set('acc', params.rules.enableAccessibleStalls ? '1' : '0');
  }
  if (params.rules.enableLoadingZones !== DEFAULT_RULE_CONFIG.enableLoadingZones) {
    sp.set('load', params.rules.enableLoadingZones ? '1' : '0');
  }
  if (params.rules.enableDriveways !== DEFAULT_RULE_CONFIG.enableDriveways) {
    sp.set('dwy', params.rules.enableDriveways ? '1' : '0');
  }
  if (
    params.rules.includeIntersectionSetback !==
    DEFAULT_RULE_CONFIG.includeIntersectionSetback
  ) {
    sp.set('corner', params.rules.includeIntersectionSetback ? '1' : '0');
  }

  url.search = sp.toString();
  url.hash = '';
  return url.toString();
}

// Reads and validates view settings from the browser address bar when a shared link is opened
export function parseSharedViewFromSearch(search: string): ParsedSharedView {
  const sp = new URLSearchParams(search);
  const wardName = cleanParamText(sp.get('ward'));
  const nbhdKey = cleanParamText(sp.get('nbhd'));
  const blockId = cleanParamText(sp.get('block'));

  const rawMode = sp.get('mode');
  const colorMode =
    rawMode && (VALID_COLOR_MODES as string[]).includes(rawMode)
      ? (rawMode as MapColorMode)
      : undefined;

  const showEfficiencyHeatmap = parseBoolParam(sp.get('heat'));
  const heatmapIntensity = parseClampedNumber(sp.get('hInt'), 0.35, 1.0);
  const isolateCongestedOnly = parseBoolParam(sp.get('pinch'));
  const showAlleys = parseBoolParam(sp.get('alleys'));
  const showExcludedRoads = parseBoolParam(sp.get('excl'));
  const showPointMarkers = parseBoolParam(sp.get('markers'));

  const rulesPatch: Partial<RuleConfig> = {};
  const rawSeason = sp.get('season');
  if (rawSeason === 'winter' || rawSeason === 'summer') {
    rulesPatch.seasonMode = rawSeason;
  }

  const snowW = parseClampedNumber(sp.get('snowW'), 5.0, 8.5);
  if (snowW !== undefined) {
    rulesPatch.winterClearedWidthM = Number(snowW.toFixed(1));
  }

  const dLen = parseClampedNumber(sp.get('dLen'), 5.0, 9.0);
  if (dLen !== undefined) rulesPatch.designStallLengthM = dLen;

  const cLen = parseClampedNumber(sp.get('cLen'), 7.0, 14.0);
  if (cLen !== undefined) rulesPatch.conservativeStallLengthM = cLen;

  const dwyW = parseClampedNumber(sp.get('dwyW'), 3.0, 6.5);
  if (dwyW !== undefined) rulesPatch.drivewayApronWidthM = dwyW;

  const hyd = parseBoolParam(sp.get('hyd'));
  if (hyd !== undefined) rulesPatch.enableHydrants = hyd;

  const alyJct = parseBoolParam(sp.get('alyJct'));
  if (alyJct !== undefined) rulesPatch.enableAlleyJunctions = alyJct;

  const bus = parseBoolParam(sp.get('bus'));
  if (bus !== undefined) rulesPatch.enableBusStops = bus;

  const dats = parseBoolParam(sp.get('dats'));
  if (dats !== undefined) rulesPatch.enableDatsStops = dats;

  const acc = parseBoolParam(sp.get('acc'));
  if (acc !== undefined) rulesPatch.enableAccessibleStalls = acc;

  const load = parseBoolParam(sp.get('load'));
  if (load !== undefined) rulesPatch.enableLoadingZones = load;

  const dwy = parseBoolParam(sp.get('dwy'));
  if (dwy !== undefined) rulesPatch.enableDriveways = dwy;

  const corner = parseBoolParam(sp.get('corner'));
  if (corner !== undefined) rulesPatch.includeIntersectionSetback = corner;

  const hasSharedParams = Boolean(
    wardName ||
      nbhdKey ||
      blockId ||
      colorMode ||
      showEfficiencyHeatmap !== undefined ||
      isolateCongestedOnly !== undefined ||
      Object.keys(rulesPatch).length > 0
  );

  return {
    hasSharedParams,
    wardName,
    nbhdKey,
    blockId,
    colorMode,
    showEfficiencyHeatmap,
    heatmapIntensity,
    isolateCongestedOnly,
    showAlleys,
    showExcludedRoads,
    showPointMarkers,
    rulesPatch,
  };
}
