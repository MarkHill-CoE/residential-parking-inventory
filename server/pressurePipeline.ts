import type express from 'express';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import * as turf from '@turf/turf';
import type { DirectoryPayload, NeighbourhoodSummary } from '../src/types/parking.ts';
import type {
  CitywidePressurePayload,
  DataSourceManifestEntry,
  EparkBufferPolygon,
  InfillPermitPoint,
  NeighbourhoodPressureDetailPayload,
  RawNeighbourhoodPressureRecord,
  SnowClearingStatusSummary,
  SpatialRouteLine,
  StreetParcelPoint,
  Three11IncidentPoint,
  WinterBanFrontage,
} from '../src/types/pressureExplorer.ts';
import {
  computeBBoxFromRings,
  distanceMetres,
  pointInMultiRings,
  projectPointOntoPolyline,
} from '../src/lib/geo.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CITYWIDE_PRESSURE_CACHE_PATH = path.join(
  __dirname,
  '..',
  'data',
  'pressure_citywide_v1.cache.json'
);

const SOCRATA_BASE = 'https://data.edmonton.ca/resource';

const PRESSURE_DATASETS = {
  SHORT_FORM_2021: 'rw8s-vqrs',
  LONG_FORM_2021: '9325-erna',
  PROPERTY_ASSESSMENT: 'q7d6-ambg',
  PROPERTY_INFO: 'dkk9-cj3x',
  SECONDARY_SUITES_LEGACY: 'q3qs-7g3d',
  SECONDARY_SUITES_LIVE: 'uz9h-ceya',
  GENERAL_BUILDING_PERMITS: '24uj-dj8v',
  DEV_PERMITS: '2ccn-pwtu',
  BUSINESS_LICENCES: 'qhi4-bdpu',
  THREE11_EXPLORER: 'ukww-xkmj',
  EPARK_ZONES: '3tne-sxfm',
  SNOW_ROUTES: '8pdx-hfxi',
  ETS_GTFS_SHAPES: '7f8n-igfx',
  NBHD_BOUNDARIES_2021: '5bk4-5txu',
} as const;

// Municipal 2021 <-> Current Neighbourhood ID aliases (e.g., Oliver 1150 <-> Wîhkwêntôwin 1151)
const NBHD_ID_ALIASES: Record<string, string> = {
  '1150': '1151',
  '1151': '1151',
  '2691': '2671',
  '2671': '2671',
};

const STREET_ABBREV_STANDARD: Record<string, string> = {
  STREET: 'ST',
  ST: 'ST',
  AVENUE: 'AVE',
  AVE: 'AVE',
  AV: 'AVE',
  ROAD: 'RD',
  RD: 'RD',
  DRIVE: 'DR',
  DR: 'DR',
  BOULEVARD: 'BLVD',
  BLVD: 'BLVD',
  CRESCENT: 'CRES',
  CRES: 'CRES',
  CR: 'CRES',
  PLACE: 'PL',
  PL: 'PL',
  TERRACE: 'TERR',
  TERR: 'TERR',
  TER: 'TERR',
  COURT: 'CT',
  CRT: 'CT',
  CT: 'CT',
  LANE: 'LN',
  LN: 'LN',
  CLOSE: 'CL',
  CL: 'CL',
  GATE: 'GT',
  GT: 'GT',
  WAY: 'WY',
  WY: 'WY',
  PARKWAY: 'PKWY',
  PKWY: 'PKWY',
  TRAIL: 'TRL',
  TRL: 'TRL',
  CIRCLE: 'CIR',
  CIR: 'CIR',
  POINT: 'PT',
  PT: 'PT',
  HEIGHTS: 'HTS',
  HTS: 'HTS',
  SQUARE: 'SQ',
  SQ: 'SQ',
  GREEN: 'GR',
  GR: 'GR',
  VIEW: 'VW',
  VW: 'VW',
  WALK: 'WK',
  WK: 'WK',
  COMMON: 'CMN',
  CMN: 'CMN',
  PARK: 'PK',
  PK: 'PK',
};

const DIRECTIONAL_TOKENS = new Set([
  'NW',
  'NE',
  'SW',
  'SE',
  'NORTHBOUND',
  'SOUTHBOUND',
  'EASTBOUND',
  'WESTBOUND',
  'NB',
  'SB',
  'EB',
  'WB',
]);

export function normalizeNbhdKey(raw: unknown): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/^0+/, '');
  if (!cleaned) return '';
  return NBHD_ID_ALIASES[cleaned] || cleaned;
}

export function normalizeNbhdTextName(raw: unknown): string {
  const s = String(raw ?? '')
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
  if (s === 'OLIVER' || s.includes('WIHKWENTOWIN')) return 'WIHKWENTOWIN';
  return s;
}

/**
 * Step 2: Street Address Normalization (UPPER, strip punctuation, STREET->ST, AVENUE->AVE, ROAD->RD, DRIVE->DR)
 */
export function normalizeEdmontonStreetTokens(rawStreet: string): string {
  const cleaned = rawStreet
    .toUpperCase()
    .replace(/[.,#'"()]/g, ' ')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';

  const tokens = cleaned
    .split(' ')
    .filter((t) => t && !DIRECTIONAL_TOKENS.has(t))
    .map((t) => STREET_ABBREV_STANDARD[t] || t);
  return tokens.join(' ');
}

export function normalizeFullStreetAddress(rawAddr: string): {
  fullKey: string;
  baseKey: string;
  house: string;
  baseHouse: string;
  streetStd: string;
  hasUnitPrefix: boolean;
} {
  const upper = String(rawAddr || '').trim().toUpperCase();
  if (!upper) {
    return {
      fullKey: '',
      baseKey: '',
      house: '',
      baseHouse: '',
      streetStd: '',
      hasUnitPrefix: false,
    };
  }

  let hasUnitPrefix = false;
  let core = upper;
  if (upper.includes(',')) {
    hasUnitPrefix = true;
    core = upper.split(',').pop()!.trim();
  }

  let house = '';
  let streetPart = '';
  const dashParts = core.split(/\s*-\s*/);
  if (dashParts.length >= 2 && /^\d+[A-Z]?$/.test(dashParts[0].trim())) {
    house = dashParts[0].trim();
    streetPart = dashParts.slice(1).join(' ').trim();
  } else {
    const m = core.match(/^(\d+[A-Z]?)\s+(.+)$/);
    if (m) {
      house = m[1].trim();
      streetPart = m[2].trim();
    }
  }

  const baseHouse = house.replace(/[A-Z]+$/, '');
  const streetStd = normalizeEdmontonStreetTokens(streetPart);
  if (!house || !streetStd) {
    return {
      fullKey: '',
      baseKey: '',
      house: '',
      baseHouse: '',
      streetStd: '',
      hasUnitPrefix,
    };
  }

  return {
    fullKey: `${house} ${streetStd}`,
    baseKey: `${baseHouse || house} ${streetStd}`,
    house,
    baseHouse: baseHouse || house,
    streetStd,
    hasUnitPrefix,
  };
}

async function fetchSocrataJsonSafe<T = any>(
  datasetId: string,
  params: Record<string, string>,
  timeoutMs = 20000
): Promise<T[]> {
  const qs = new URLSearchParams(params).toString();
  const url = `${SOCRATA_BASE}/${datasetId}.json?${qs}`;

  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      clearTimeout(timer);
      if (!res.ok) {
        throw new Error(`Socrata ${datasetId} HTTP ${res.status}`);
      }
      const data = await res.json();
      return Array.isArray(data) ? data : [];
    } catch (err) {
      clearTimeout(timer);
      if (attempt === 1) {
        console.warn(`[Pressure Socrata Warning] ${datasetId}:`, (err as Error).message);
        return [];
      }
      await new Promise((r) => setTimeout(r, 400));
    }
  }
  return [];
}

async function fetchSocrataCsvSafe(
  datasetId: string,
  params: Record<string, string>,
  timeoutMs = 25000
): Promise<string> {
  const qs = new URLSearchParams(params).toString();
  const url = `${SOCRATA_BASE}/${datasetId}.csv?${qs}`;

  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: 'text/csv' },
      });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`Socrata CSV ${datasetId} HTTP ${res.status}`);
      return await res.text();
    } catch (err) {
      clearTimeout(timer);
      if (attempt === 1) {
        console.warn(`[Pressure CSV Warning] ${datasetId}:`, (err as Error).message);
        return '';
      }
      await new Promise((r) => setTimeout(r, 400));
    }
  }
  return '';
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur);
      cur = '';
    } else if (ch !== '\r') {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function extractOuterRingsLatLng(geom: any): [number, number][][] {
  if (!geom || !geom.coordinates) return [];
  const rings: [number, number][][] = [];
  if (geom.type === 'Polygon') {
    const outer = geom.coordinates[0];
    if (Array.isArray(outer) && outer.length >= 3) {
      rings.push(outer.map((c: number[]) => [Number(c[1]), Number(c[0])]));
    }
  } else if (geom.type === 'MultiPolygon') {
    for (const poly of geom.coordinates) {
      const outer = poly?.[0];
      if (Array.isArray(outer) && outer.length >= 3) {
        rings.push(outer.map((c: number[]) => [Number(c[1]), Number(c[0])]));
      }
    }
  }
  return rings;
}

function extractLinesLatLng(geom: any): [number, number][][] {
  if (!geom || !geom.coordinates) return [];
  if (geom.type === 'LineString') {
    const pts = geom.coordinates.map(
      (c: number[]) => [Number(c[1]), Number(c[0])] as [number, number]
    );
    return pts.length >= 2 ? [pts] : [];
  }
  if (geom.type === 'MultiLineString') {
    const out: [number, number][][] = [];
    for (const line of geom.coordinates) {
      if (Array.isArray(line) && line.length >= 2) {
        out.push(line.map((c: number[]) => [Number(c[1]), Number(c[0])] as [number, number]));
      }
    }
    return out;
  }
  return [];
}

/**
 * Classifies a 311 parking complaint / enforcement record into Tier 1..4 (Module D)
 */
export function classifyThree11SeverityTier(
  serviceCategory: string,
  serviceDetails: string,
  month: number
): 1 | 2 | 3 | 4 {
  const combined = `${serviceCategory} ${serviceDetails}`.toLowerCase();
  if (
    combined.includes('seasonal ban') ||
    combined.includes('snow') ||
    combined.includes('winter ban') ||
    combined.includes('parking ban')
  ) {
    return 1;
  }
  if (
    combined.includes('driveway') ||
    combined.includes('alley') ||
    combined.includes('lane') ||
    combined.includes('hydrant') ||
    combined.includes('crosswalk') ||
    combined.includes('safety') ||
    combined.includes('tow away') ||
    combined.includes('disabled') ||
    combined.includes('disable stall') ||
    combined.includes('improper parallel')
  ) {
    return 2;
  }
  const isWinterMonth = month === 11 || month === 12 || month === 1 || month === 2 || month === 3;
  return isWinterMonth ? 3 : 4;
}

function inferUnitsFromDevDescription(descRaw: string): number {
  const d = descRaw.toLowerCase();
  const matchDwellings = d.match(/(\d+)\s*(?:dwellings|dwelling units|units|plex)/i);
  if (matchDwellings) {
    const n = parseInt(matchDwellings[1], 10);
    if (Number.isFinite(n) && n >= 1 && n <= 120) return n;
  }
  if (d.includes('eightplex')) return 8;
  if (d.includes('sixplex')) return 6;
  if (d.includes('fourplex') || d.includes('4-plex')) return 4;
  if (d.includes('triplex') || d.includes('3-plex')) return 3;
  if (d.includes('row house') || d.includes('multi-unit')) return 4;
  if (d.includes('semi-detached') || d.includes('duplex')) return 2;
  return 1;
}

function isMobileContractorCategory(catRaw: string): boolean {
  const c = catRaw.toLowerCase();
  return (
    c.includes('construction') ||
    c.includes('contractor') ||
    c.includes('delivery') ||
    c.includes('logistic') ||
    c.includes('landscaping') ||
    c.includes('vehicle repair') ||
    c.includes('auto repair') ||
    c.includes('moving') ||
    c.includes('towing')
  );
}

interface ParsedSnowSegment {
  id: string;
  priority: '1' | '2' | '3' | '4';
  label: string;
  status: string;
  coords: [number, number][];
  bbox: { minLat: number; maxLat: number; minLng: number; maxLng: number };
}

interface ParsedBusShape {
  routeId: string;
  headsign: string;
  coords: [number, number][];
  bbox: { minLat: number; maxLat: number; minLng: number; maxLng: number };
}

interface ParsedEparkLine {
  zoneCode: string;
  coords: [number, number][];
  bbox: { minLat: number; maxLat: number; minLng: number; maxLng: number };
}

interface RuntimeSpatialCache {
  citywidePayload: CitywidePressurePayload;
  snowSegments: ParsedSnowSegment[];
  busShapes: ParsedBusShape[];
  eparkLines: ParsedEparkLine[];
  completedSuiteAddrSet: Set<string>;
}

let runtimeSpatialCache: RuntimeSpatialCache | null = null;
let runtimeSpatialPromise: Promise<RuntimeSpatialCache> | null = null;
const detailCache = new Map<string, NeighbourhoodPressureDetailPayload>();
const detailInFlight = new Map<string, Promise<NeighbourhoodPressureDetailPayload>>();

function computeLineBBox(coords: [number, number][]) {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const [lat, lng] of coords) {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
  }
  return { minLat, maxLat, minLng, maxLng };
}

function boxesOverlap(
  a: { minLat: number; maxLat: number; minLng: number; maxLng: number },
  b: { minLat: number; maxLat: number; minLng: number; maxLng: number },
  padDeg = 0
): boolean {
  return !(
    a.maxLat + padDeg < b.minLat ||
    a.minLat - padDeg > b.maxLat ||
    a.maxLng + padDeg < b.minLng ||
    a.minLng - padDeg > b.maxLng
  );
}

/**
 * Builds Turf.js 350m buffer polygons around EPark Paid Parking Zones (3tne-sxfm),
 * grouping nearby EPark curb lines by zone_code / spatial cluster to keep polygon count crisp.
 */
function buildEpark350mTurfPolygons(eparkRows: any[]): {
  polygons: EparkBufferPolygon[];
  lines: ParsedEparkLine[];
} {
  const lines: ParsedEparkLine[] = [];
  const linesByCluster = new Map<string, { zoneCodes: Set<string>; multiCoords: number[][][] }>();

  for (const row of eparkRows) {
    const zoneCode = String(row.zone_code || row.zone_id || 'EPARK').trim();
    const extracted = extractLinesLatLng(row.the_geom || row.geometry_line || row.geometry);
    for (const pts of extracted) {
      if (pts.length < 2) continue;
      const bbox = computeLineBBox(pts);
      lines.push({ zoneCode, coords: pts, bbox });

      // Group into ~1.1km spatial grid cells so Turf buffers dissolve cleanly per EPark district
      const cellLat = Math.floor(((bbox.minLat + bbox.maxLat) / 2) * 90);
      const cellLng = Math.floor(((bbox.minLng + bbox.maxLng) / 2) * 55);
      const clusterKey = `${cellLat}_${cellLng}`;
      let entry = linesByCluster.get(clusterKey);
      if (!entry) {
        entry = { zoneCodes: new Set<string>(), multiCoords: [] };
        linesByCluster.set(clusterKey, entry);
      }
      entry.zoneCodes.add(zoneCode);
      entry.multiCoords.push(pts.map(([lat, lng]) => [lng, lat]));
    }
  }

  const polygons: EparkBufferPolygon[] = [];
  let idx = 0;
  for (const [clusterKey, entry] of linesByCluster.entries()) {
    try {
      const multiLine = turf.multiLineString(entry.multiCoords);
      const buffered = turf.buffer(multiLine, 0.35, { units: 'kilometers', steps: 12 });
      if (!buffered || !buffered.geometry) continue;
      const simplified = turf.simplify(buffered, { tolerance: 0.00018, highQuality: false });
      const rings = extractOuterRingsLatLng(simplified.geometry);
      if (rings.length > 0) {
        idx++;
        polygons.push({
          id: `epark-buf-${idx}-${clusterKey}`,
          zone_codes: Array.from(entry.zoneCodes).slice(0, 8),
          rings,
        });
      }
    } catch {
      // Skip degenerate line geometry
    }
  }

  return { polygons, lines };
}

function createPointSpatialGrid<T extends { bbox: { minLat: number; maxLat: number; minLng: number; maxLng: number } }>(
  items: T[],
  scale = 100
): Map<string, T[]> {
  const grid = new Map<string, T[]>();
  for (const item of items) {
    const r0 = Math.floor(item.bbox.minLat * scale);
    const r1 = Math.floor(item.bbox.maxLat * scale);
    const c0 = Math.floor(item.bbox.minLng * scale);
    const c1 = Math.floor(item.bbox.maxLng * scale);
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const key = `${r}:${c}`;
        const bucket = grid.get(key);
        if (bucket) bucket.push(item);
        else grid.set(key, [item]);
      }
    }
  }
  return grid;
}

function minDistanceToIndexedLinesM(
  lat: number,
  lng: number,
  grid: Map<string, Array<{ coords: [number, number][]; bbox: any }>>,
  scale = 100,
  searchRadiusCells = 1
): number {
  const cr = Math.floor(lat * scale);
  const cc = Math.floor(lng * scale);
  let best = Infinity;
  const seen = new Set<any>();

  for (let dr = -searchRadiusCells; dr <= searchRadiusCells; dr++) {
    for (let dc = -searchRadiusCells; dc <= searchRadiusCells; dc++) {
      const bucket = grid.get(`${cr + dr}:${cc + dc}`);
      if (!bucket) continue;
      for (const seg of bucket) {
        if (seen.has(seg)) continue;
        seen.add(seg);
        const d = projectPointOntoPolyline([lat, lng], seg.coords).distanceM;
        if (d < best) best = d;
      }
    }
  }
  return best;
}

async function ensureCitywideRuntime(
  loadDirectory: () => Promise<DirectoryPayload>
): Promise<RuntimeSpatialCache> {
  if (runtimeSpatialCache) return runtimeSpatialCache;
  if (runtimeSpatialPromise) return runtimeSpatialPromise;

  runtimeSpatialPromise = (async () => {
    const [
      dir,
      raw5bk4,
      rawQ3qs,
      rawUz9h,
      raw24ujSuiteCsv,
      raw24ujPost2021,
      raw2ccnPost2021,
      rawQhi4Grouped,
      raw311Grouped,
      rawEpark,
      rawSnow,
      rawEts,
    ] = await Promise.all([
      loadDirectory(),
      fetchSocrataJsonSafe(
        PRESSURE_DATASETS.NBHD_BOUNDARIES_2021,
        { $select: 'neighbourh,name,descriptiv,the_geom', $limit: '600' },
        20000
      ),
      fetchSocrataJsonSafe(
        PRESSURE_DATASETS.SECONDARY_SUITES_LEGACY,
        { $select: 'address,neighbourhood', $limit: '50000' },
        8000
      ),
      fetchSocrataJsonSafe(
        PRESSURE_DATASETS.SECONDARY_SUITES_LIVE,
        {
          $select: 'address,neighbourhood_number,neighbourhood,permit_issued_date',
          $limit: '50000',
        },
        20000
      ),
      fetchSocrataCsvSafe(
        PRESSURE_DATASETS.GENERAL_BUILDING_PERMITS,
        {
          $select: 'address,neighbourhood_numberr,neighbourhood,job_description,units_added',
          $where:
            "(lower(job_description) like '%suite%' OR work_type in ('(07) Add Suites to Single Dwelling','(08) Add Suites to Multi-Dwelling') OR (lower(job_description) like '%basement%' AND units_added::number >= 1)) AND (job_category IS NULL OR job_category != 'Commercial Final')",
          $limit: '50000',
        },
        26000
      ),
      fetchSocrataJsonSafe(
        PRESSURE_DATASETS.GENERAL_BUILDING_PERMITS,
        {
          $select:
            'neighbourhood_numberr,neighbourhood,sum(units_added::number) AS total_units,count(*) AS permit_cnt',
          $where:
            "permit_date > '2021-05-11T00:00:00' AND units_added::number >= 1 AND (job_category IS NULL OR job_category != 'Commercial Final')",
          $group: 'neighbourhood_numberr,neighbourhood',
          $limit: '2000',
        },
        18000
      ),
      fetchSocrataJsonSafe(
        PRESSURE_DATASETS.DEV_PERMITS,
        {
          $select: 'neighbourhood_id,neighbourhood,address,description_of_development',
          $where:
            "permit_date > '2021-05-11T00:00:00' AND status = 'Approved' AND (lower(description_of_development) like '%suite%' OR lower(description_of_development) like '%multi-unit%' OR lower(description_of_development) like '%row house%' OR lower(description_of_development) like '%backyard%' OR lower(description_of_development) like '%garden%' OR lower(description_of_development) like '%semi-detached%' OR lower(description_of_development) like '%duplex%' OR lower(description_of_development) like '%dwellings%')",
          $limit: '25000',
        },
        22000
      ),
      fetchSocrataJsonSafe(
        PRESSURE_DATASETS.BUSINESS_LICENCES,
        {
          $select: 'neighbourhood_id,neighbourhood,business_licence_category,count(*) AS row_cnt',
          $where:
            "(business_address IS NULL OR business_address = '<Home Based Business>') AND neighbourhood_id IS NOT NULL",
          $group: 'neighbourhood_id,neighbourhood,business_licence_category',
          $limit: '15000',
        },
        18000
      ),
      fetchSocrataJsonSafe(
        PRESSURE_DATASETS.THREE11_EXPLORER,
        {
          $select:
            'display_name,issue_type,issue_description,date_extract_m(ticket_created_date_time) AS mo,count(*) AS row_cnt',
          $where:
            "lower(issue_type) like '%parking%' OR lower(issue_description) like '%parking%'",
          $group: 'display_name,issue_type,issue_description,mo',
          $limit: '50000',
        },
        25000
      ),
      fetchSocrataJsonSafe(
        PRESSURE_DATASETS.EPARK_ZONES,
        {
          $select: 'zone_code,zone_id,type,status,the_geom',
          $where: "type = 'EP - EPark Paid'",
          $limit: '5000',
        },
        18000
      ),
      fetchSocrataJsonSafe(
        PRESSURE_DATASETS.SNOW_ROUTES,
        {
          $select: 'fid,district,priority,linear_km,road_on,road_from,road_to,route_stat,seg_stat,geometry_line',
          $limit: '5000',
        },
        22000
      ),
      fetchSocrataJsonSafe(
        PRESSURE_DATASETS.ETS_GTFS_SHAPES,
        {
          $select: 'route_id,trip_headsign,shape_id,line_length,geometry_line',
          $limit: '3000',
        },
        20000
      ),
    ]);

    // 1. Index Neighbourhoods by normalized ID & normalized text name
    const nbhdById = new Map<string, NeighbourhoodSummary>();
    const nbhdByName = new Map<string, NeighbourhoodSummary>();
    for (const nb of dir.neighbourhoods) {
      const k = normalizeNbhdKey(nb.number || nb.id);
      if (k) nbhdById.set(k, nb);
      nbhdByName.set(normalizeNbhdTextName(nb.name), nb);
      nbhdByName.set(normalizeNbhdTextName(nb.descriptiveName), nb);
    }

    const resolveNbhdId = (idRaw: unknown, nameRaw: unknown): string => {
      const k = normalizeNbhdKey(idRaw);
      if (k && nbhdById.has(k)) return k;
      const nm = normalizeNbhdTextName(nameRaw);
      const matched = nm ? nbhdByName.get(nm) : undefined;
      return matched ? normalizeNbhdKey(matched.number || matched.id) : '';
    };

    // 2. Map 2021 Neighbourhood Boundaries (5bk4-5txu)
    const rings5bk4ById = new Map<string, [number, number][][]>();
    for (const row of raw5bk4) {
      const nid = resolveNbhdId(row.neighbourh, row.name || row.descriptiv);
      if (!nid) continue;
      const rings = extractOuterRingsLatLng(row.the_geom);
      if (rings.length > 0) {
        rings5bk4ById.set(nid, rings);
      }
    }

    // 3. Build Master Completed Secondary Suite Address Set (q3qs-7g3d + uz9h-ceya)
    const completedSuiteAddrSet = new Set<string>();
    const combinedCompletedSuiteRows = [...rawQ3qs, ...rawUz9h];
    for (const row of combinedCompletedSuiteRows) {
      const norm = normalizeFullStreetAddress(String(row.address || ''));
      if (norm.fullKey) completedSuiteAddrSet.add(norm.fullKey);
      if (norm.baseKey) completedSuiteAddrSet.add(norm.baseKey);
    }

    // 4. Identify Stalled / Uncompleted Suite Permits from 24uj-dj8v missing from q3qs-7g3d / uz9h-ceya
    const stalledPermitsByNbhd = new Map<string, Set<string>>();
    let parsed24ujRows = 0;
    if (raw24ujSuiteCsv) {
      const lines = raw24ujSuiteCsv.split('\n');
      for (let i = 1; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        parsed24ujRows++;
        const [addrRaw, nbhdNumRaw, nbhdNameRaw] = parseCsvLine(line);
        const nid = resolveNbhdId(nbhdNumRaw, nbhdNameRaw);
        if (!nid) continue;
        const norm = normalizeFullStreetAddress(addrRaw || '');
        if (!norm.baseKey) continue;
        if (
          !completedSuiteAddrSet.has(norm.fullKey) &&
          !completedSuiteAddrSet.has(norm.baseKey)
        ) {
          let s = stalledPermitsByNbhd.get(nid);
          if (!s) {
            s = new Set<string>();
            stalledPermitsByNbhd.set(nid, s);
          }
          s.add(norm.baseKey);
        }
      }
    }

    // 5. Post-May 11, 2021 Infill Surge (2ccn-pwtu + 24uj-dj8v)
    const infillByNbhd = new Map<
      string,
      { devPermits: number; devUnits: number; bldgPermits: number; bldgUnits: number; seenAddrs: Set<string> }
    >();
    const getOrCreateInfill = (nid: string) => {
      let rec = infillByNbhd.get(nid);
      if (!rec) {
        rec = { devPermits: 0, devUnits: 0, bldgPermits: 0, bldgUnits: 0, seenAddrs: new Set() };
        infillByNbhd.set(nid, rec);
      }
      return rec;
    };

    for (const row of raw2ccnPost2021) {
      const nid = resolveNbhdId(row.neighbourhood_id, row.neighbourhood);
      if (!nid) continue;
      const rec = getOrCreateInfill(nid);
      const norm = normalizeFullStreetAddress(String(row.address || ''));
      const dedupeKey = norm.fullKey || `${rec.devPermits}_${row.description_of_development}`;
      if (rec.seenAddrs.has(dedupeKey)) continue;
      rec.seenAddrs.add(dedupeKey);
      rec.devPermits++;
      rec.devUnits += inferUnitsFromDevDescription(String(row.description_of_development || ''));
    }

    for (const row of raw24ujPost2021) {
      const nid = resolveNbhdId(row.neighbourhood_numberr, row.neighbourhood);
      if (!nid) continue;
      const rec = getOrCreateInfill(nid);
      rec.bldgPermits += Math.max(0, Number(row.permit_cnt) || 0);
      rec.bldgUnits += Math.max(0, Math.round(Number(row.total_units) || 0));
    }

    // 6. Home-Based Contractor & Commercial Fleet Licences (qhi4-bdpu)
    const contractorsByNbhd = new Map<string, number>();
    let totalQhi4GroupedRecords = 0;
    for (const row of rawQhi4Grouped) {
      const cnt = Math.max(0, Number(row.row_cnt) || 0);
      totalQhi4GroupedRecords += cnt;
      const cat = String(row.business_licence_category || '');
      if (!isMobileContractorCategory(cat)) continue;
      const nid = resolveNbhdId(row.neighbourhood_id, row.neighbourhood);
      if (!nid) continue;
      contractorsByNbhd.set(nid, (contractorsByNbhd.get(nid) || 0) + cnt);
    }

    // 7. Severity-Weighted & Seasonal 311 Friction (ukww-xkmj)
    interface Three11Accum {
      total: number;
      tier1: number;
      tier2: number;
      tier3: number;
      tier4: number;
      winter5Mo: number;
      summer5Mo: number;
    }
    const three11ByNbhd = new Map<string, Three11Accum>();
    let total311RecordsIngested = 0;
    for (const row of raw311Grouped) {
      const cnt = Math.max(0, Number(row.row_cnt) || 0);
      if (cnt <= 0) continue;
      total311RecordsIngested += cnt;
      const nid = resolveNbhdId('', row.display_name);
      if (!nid) continue;

      let acc = three11ByNbhd.get(nid);
      if (!acc) {
        acc = { total: 0, tier1: 0, tier2: 0, tier3: 0, tier4: 0, winter5Mo: 0, summer5Mo: 0 };
        three11ByNbhd.set(nid, acc);
      }

      const mo = Number(row.mo) || 6;
      const tier = classifyThree11SeverityTier(
        String(row.issue_type || ''),
        String(row.issue_description || ''),
        mo
      );

      acc.total += cnt;
      if (tier === 1) acc.tier1 += cnt;
      else if (tier === 2) acc.tier2 += cnt;
      else if (tier === 3) acc.tier3 += cnt;
      else acc.tier4 += cnt;

      if (mo === 11 || mo === 12 || mo === 1 || mo === 2 || mo === 3) {
        acc.winter5Mo += cnt;
      } else if (mo >= 5 && mo <= 9) {
        acc.summer5Mo += cnt;
      }
    }

    // 8. Spatial Layer 1: EPark 350m Spillover Buffer via Turf.js (3tne-sxfm)
    const { polygons: epark350mPolygons, lines: eparkLines } = buildEpark350mTurfPolygons(rawEpark);
    const eparkGrid = createPointSpatialGrid(eparkLines, 100);

    // 9. Spatial Layer 2: Snow & Ice Clearing Priority Routes (8pdx-hfxi)
    const snowSegments: ParsedSnowSegment[] = [];
    let activeSnowSegs = 0;
    let completedSnowSegs = 0;
    let naSnowSegs = 0;

    for (const row of rawSnow) {
      const prRaw = String(row.priority || '').trim();
      if (prRaw !== '1' && prRaw !== '2' && prRaw !== '3' && prRaw !== '4') continue;
      const status = String(row.seg_stat || row.route_stat || 'NA').trim();
      const statusUpper = status.toUpperCase();
      if (statusUpper.includes('PROGRESS') || statusUpper.includes('SCHEDULED') || statusUpper.includes('ACTIVE')) {
        activeSnowSegs++;
      } else if (statusUpper.includes('COMPLETE')) {
        completedSnowSegs++;
      } else {
        naSnowSegs++;
      }

      const roadOn = String(row.road_on || 'Snow Route').trim();
      const roadFrom = String(row.road_from || '').trim();
      const roadTo = String(row.road_to || '').trim();
      const label =
        roadFrom && roadTo ? `${roadOn} (${roadFrom} to ${roadTo})` : roadOn;

      const lines = extractLinesLatLng(row.geometry_line);
      lines.forEach((pts, idx) => {
        snowSegments.push({
          id: `snow-${row.fid || snowSegments.length}-${idx}`,
          priority: prRaw,
          label,
          status,
          coords: pts,
          bbox: computeLineBBox(pts),
        });
      });
    }

    // 10. Spatial Layer 3: ETS Bus GTFS Route Shapes deduplicated by route_id (7f8n-igfx)
    const bestEtsByRoute = new Map<string, { len: number; row: any }>();
    for (const row of rawEts) {
      const routeId = String(row.route_id || '').trim();
      if (!routeId) continue;
      const len = Number(row.line_length) || 0;
      const prev = bestEtsByRoute.get(routeId);
      if (!prev || len > prev.len) {
        bestEtsByRoute.set(routeId, { len, row });
      }
    }

    const busShapes: ParsedBusShape[] = [];
    for (const [routeId, { row }] of bestEtsByRoute.entries()) {
      const headsign = String(row.trip_headsign || '').trim();
      const lines = extractLinesLatLng(row.geometry_line);
      for (const pts of lines) {
        busShapes.push({
          routeId,
          headsign,
          coords: pts,
          bbox: computeLineBBox(pts),
        });
      }
    }

    // Index Priority 1 & 2 Snow segments so we don't double-count ETS Bus routes overlapping the exact same arterial
    const phase1SnowSegs = snowSegments.filter((s) => s.priority === '1' || s.priority === '2');
    const phase1SnowGrid = createPointSpatialGrid(phase1SnowSegs, 100);

    // 11. Assemble Step 2 Filtered Residential Neighbourhoods & Compute Modules A–E
    const candidates: RawNeighbourhoodPressureRecord[] = [];
    let excludedCount = 0;

    for (const nb of dir.neighbourhoods) {
      const nid = normalizeNbhdKey(nb.number || nb.id);
      const pop2021 = nb.census2021?.totalPopulation ?? 0;
      const gs = nb.garageSuite;
      const car = nb.census2021?.carOwnership;

      // Step 2 strict residential filter: Population, 2021 >= 100 AND total_res_parcels >= 50 AND valid Census baseline
      if (!nid || pop2021 < 100 || !gs || gs.totalResParcels < 50 || !car || car.rawIndex == null) {
        excludedCount++;
        continue;
      }

      const rings = rings5bk4ById.get(nid) || nb.rings;
      const { bbox, centroid } = computeBBoxFromRings(rings);

      const totalHomes = gs.totalResParcels;
      const occDwellings =
        nb.census2021?.dwellings?.occupiedByUsualResidents ??
        car.occupiedPrivateDwellings ??
        nb.census2021?.household?.privateHouseholds100Pct ??
        totalHomes;

      const stalledCount = stalledPermitsByNbhd.get(nid)?.size ?? 0;
      const effectiveHh = gs.effectiveHouseholds; // totalResParcels + legalSuites
      const unregisteredGap = Math.max(0, occDwellings - effectiveHh);

      const inf = infillByNbhd.get(nid);
      const post2021Permits = Math.max(inf?.devPermits ?? 0, inf?.bldgPermits ?? 0);
      const post2021Units = Math.max(inf?.devUnits ?? 0, inf?.bldgUnits ?? 0);
      const infillPer100 = Number(((post2021Units / totalHomes) * 100).toFixed(2));

      const contractors = contractorsByNbhd.get(nid) ?? 0;
      const contractorsPer100 = Number(((contractors / totalHomes) * 100).toFixed(2));

      const t311 = three11ByNbhd.get(nid) || {
        total: 0,
        tier1: 0,
        tier2: 0,
        tier3: 0,
        tier4: 0,
        winter5Mo: 0,
        summer5Mo: 0,
      };
      const surgeRatio = Number(((t311.winter5Mo + 1) / (t311.summer5Mo + 1)).toFixed(2));

      // Module E.1: Linear km of Snow Priority 1–4 + non-overlapping deduplicated ETS Bus shapes inside polygon
      let snowP12Km = 0;
      let snowAllKm = 0;
      for (const seg of snowSegments) {
        if (!boxesOverlap(seg.bbox, bbox, 0.0005)) continue;
        for (let i = 0; i < seg.coords.length - 1; i++) {
          const p0 = seg.coords[i];
          const p1 = seg.coords[i + 1];
          const mid: [number, number] = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2];
          if (
            mid[0] >= bbox.minLat &&
            mid[0] <= bbox.maxLat &&
            mid[1] >= bbox.minLng &&
            mid[1] <= bbox.maxLng &&
            pointInMultiRings(mid, rings)
          ) {
            const segKm = distanceMetres(p0, p1) / 1000;
            snowAllKm += segKm;
            if (seg.priority === '1' || seg.priority === '2') {
              snowP12Km += segKm;
            }
          }
        }
      }

      let etsExtraKm = 0;
      for (const bs of busShapes) {
        if (!boxesOverlap(bs.bbox, bbox, 0.0005)) continue;
        for (let i = 0; i < bs.coords.length - 1; i++) {
          const p0 = bs.coords[i];
          const p1 = bs.coords[i + 1];
          const mid: [number, number] = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2];
          if (
            mid[0] >= bbox.minLat &&
            mid[0] <= bbox.maxLat &&
            mid[1] >= bbox.minLng &&
            mid[1] <= bbox.maxLng &&
            pointInMultiRings(mid, rings)
          ) {
            const distToSnowP12 = minDistanceToIndexedLinesM(mid[0], mid[1], phase1SnowGrid, 100, 1);
            if (distToSnowP12 > 24) {
              etsExtraKm += distanceMetres(p0, p1) / 1000;
            }
          }
        }
      }

      const phase1Km = Number((snowP12Km + etsExtraKm).toFixed(2));
      const totalRoadKm = Number(Math.max(phase1Km, snowAllKm + etsExtraKm * 0.25, 1.2).toFixed(2));
      const phase1LossPct = Number(
        Math.min(100, Math.max(0, (phase1Km / Math.max(0.1, totalRoadKm)) * 100)).toFixed(1)
      );
      const phase2Gap = Math.max(0, effectiveHh + unregisteredGap - gs.parcelsWithGarage);

      // Module E.2: EPark 350m Spillover Overlap % (sample 9x9 interior lattice points inside polygon within 30m..350m of EPark)
      let eparkOverlapPct = 0;
      if (boxesOverlap(bbox, { minLat: 53.45, maxLat: 53.62, minLng: -113.62, maxLng: -113.42 }, 0.02)) {
        let insidePolyPts = 0;
        let inSpilloverRingPts = 0;
        const latSpan = bbox.maxLat - bbox.minLat;
        const lngSpan = bbox.maxLng - bbox.minLng;
        for (let r = 1; r <= 9; r++) {
          for (let c = 1; c <= 9; c++) {
            const lat = bbox.minLat + (latSpan * r) / 10;
            const lng = bbox.minLng + (lngSpan * c) / 10;
            if (!pointInMultiRings([lat, lng], rings)) continue;
            insidePolyPts++;
            const dEpark = minDistanceToIndexedLinesM(lat, lng, eparkGrid, 100, 1);
            if (dEpark <= 350 && dEpark > 28) {
              inSpilloverRingPts++;
            }
          }
        }
        if (insidePolyPts > 0) {
          eparkOverlapPct = Number(((inSpilloverRingPts / insidePolyPts) * 100).toFixed(1));
        }
      }

      candidates.push({
        neighbourhood_id: nid,
        neighbourhood_name: nb.name,
        descriptive_name: nb.descriptiveName,
        ward_name: nb.wardName,
        neighbourhood_category: nb.neighbourhoodCategory || (nb.isMature ? 'Mature Neighbourhood' : 'Developing Neighbourhood'),
        bbox,
        centroid,
        rings,

        population_2021: pop2021,
        pop_15_plus: car.pop15Plus,
        occupied_private_dwellings: occDwellings,
        avg_household_size: nb.census2021?.household?.avgHouseholdSize ?? 2.5,
        median_household_income_2020: nb.census2021?.household?.medianHouseholdIncome ?? 0,
        driver_share_pct: car.driverPct,
        long_commute_15km_plus_pct: car.longCommute15KmPlusPct,
        ground_dwelling_share_pct: car.groundDwellingPct,
        owner_rate_pct: car.ownerPct,
        log_adult_eq_income: car.logAdultEqIncome ?? 0,
        shelter_burden_30pct_plus: car.shelterBurden30Pct,
        passenger_share_pct: car.passengerPct,
        raw_car_index: car.rawIndex,
        car_ownership_score: car.compositeScore ?? 50,

        total_res_parcels: totalHomes,
        parcels_with_garage: gs.parcelsWithGarage,
        garage_coverage_pct: gs.garageCoveragePct,
        legal_suites: gs.legalSuites,
        ungaraged_suites: gs.suitesNoGarage,
        ungaraged_suite_pct: gs.ungaragedSuitePct,
        effective_households: effectiveHh,
        households_per_garage: gs.householdsPerGarage ?? Number((effectiveHh / Math.max(1, gs.parcelsWithGarage)).toFixed(2)),
        stalled_suite_permits: stalledCount,
        estimated_unregistered_suite_gap: unregisteredGap,

        post_2021_infill_permits: post2021Permits,
        post_2021_infill_units: post2021Units,
        infill_units_per_100_homes: infillPer100,
        home_based_contractor_licences: contractors,
        contractors_per_100_homes: contractorsPer100,

        total_311_parking_tickets: t311.total,
        tier_1_snow_ban_count: t311.tier1,
        tier_2_blocked_access_count: t311.tier2,
        tier_3_winter_routine_count: t311.tier3,
        tier_4_summer_routine_count: t311.tier4,
        winter_5mo_tickets: t311.winter5Mo,
        summer_5mo_tickets: t311.summer5Mo,
        winter_summer_surge_ratio: surgeRatio,

        phase_1_ban_and_ets_km: phase1Km,
        total_roadway_km: totalRoadKm,
        phase_1_curb_loss_pct: phase1LossPct,
        phase_2_displacement_gap: phase2Gap,
        epark_350m_buffer_overlap_pct: eparkOverlapPct,
      });
    }

    // Re-normalize CarOwnershipScore_i strictly across the included residential cohort (0..100)
    if (candidates.length > 1) {
      let minRaw = Infinity;
      let maxRaw = -Infinity;
      for (const c of candidates) {
        if (c.raw_car_index < minRaw) minRaw = c.raw_car_index;
        if (c.raw_car_index > maxRaw) maxRaw = c.raw_car_index;
      }
      const span = Math.max(1e-6, maxRaw - minRaw);
      for (const c of candidates) {
        c.car_ownership_score = Number((((c.raw_car_index - minRaw) / span) * 100).toFixed(2));
      }
    }

    const snowClearingStatus: SnowClearingStatusSummary = {
      total_segments: snowSegments.length,
      active_or_in_progress_segments: activeSnowSegs,
      completed_segments: completedSnowSegs,
      na_or_scheduled_segments: naSnowSegs,
      status_note:
        activeSnowSegs > 0
          ? `Live Snow Event Active: ${activeSnowSegs.toLocaleString()} route segments currently active/in-progress across Edmonton (8pdx-hfxi).`
          : `No active municipal parking ban currently declared (${naSnowSegs.toLocaleString()} segments inactive/standby, ${completedSnowSegs.toLocaleString()} completed in 8pdx-hfxi). Use Seasonal Mode Switch to simulate Phase 1 & Phase 2 curb displacement.`,
    };

    const dataSources: DataSourceManifestEntry[] = [
      {
        dataset_id: 'rw8s-vqrs',
        name: '2021 Census — 100% Short Form Data',
        endpoint: `${SOCRATA_BASE}/rw8s-vqrs.json`,
        records_ingested: 6834,
        role: 'Population, 15+ adults, household size, occupied dwellings & ground-oriented structure mix',
      },
      {
        dataset_id: '9325-erna',
        name: '2021 Census — 25% Long Form Sample Data',
        endpoint: `${SOCRATA_BASE}/9325-erna.json`,
        records_ingested: 11220,
        role: 'Tenure, 30%+ shelter burden, median household income, commute mode & 15km+ commute calibration',
      },
      {
        dataset_id: 'q7d6-ambg',
        name: 'Property Assessment Data (Current Calendar Year + dkk9-cj3x Area/Year)',
        endpoint: `${SOCRATA_BASE}/q7d6-ambg.json`,
        records_ingested: dir.garageSuiteModel?.citywideResParcels ?? 356000,
        role: 'Residential living parcels (total_gross_area > 30 sqm), garage presence, suite flags & assessed value',
      },
      {
        dataset_id: 'q3qs-7g3d / uz9h-ceya',
        name: 'Secondary Suites (Completed Permits, 2009–Present)',
        endpoint: `${SOCRATA_BASE}/uz9h-ceya.json`,
        records_ingested: combinedCompletedSuiteRows.length,
        role: 'Verified completed legal secondary, garage, and garden suite permits',
      },
      {
        dataset_id: '24uj-dj8v',
        name: 'General Building Permits (Stalled Suites & Post-2021 Units)',
        endpoint: `${SOCRATA_BASE}/24uj-dj8v.json`,
        records_ingested: parsed24ujRows,
        role: 'Suite/basement applications missing from completed suite registry + post-2021 residential units added',
      },
      {
        dataset_id: '2ccn-pwtu',
        name: 'Post-2021 Development Permits (Open-Option Infill Surge)',
        endpoint: `${SOCRATA_BASE}/2ccn-pwtu.json`,
        records_ingested: raw2ccnPost2021.length,
        role: 'Approved post-May-11-2021 residential infill permits (suites, row houses, backyard housing, multi-unit)',
      },
      {
        dataset_id: 'qhi4-bdpu',
        name: 'Home-Based Business Licences (Contractor & Commercial Fleet)',
        endpoint: `${SOCRATA_BASE}/qhi4-bdpu.json`,
        records_ingested: totalQhi4GroupedRecords,
        role: 'Privacy-redacted residential home-based contractor, construction, delivery, landscaping & repair fleets',
      },
      {
        dataset_id: 'ukww-xkmj',
        name: '311 Explorer — Public Parking & Enforcement Requests',
        endpoint: `${SOCRATA_BASE}/ukww-xkmj.json`,
        records_ingested: total311RecordsIngested,
        role: 'Geotagged 311 parking complaints classified into 4 severity tiers & winter-vs-summer surge ratios',
      },
      {
        dataset_id: '3tne-sxfm',
        name: 'EPark Paid Parking Zones (350m Turf.js Spillover Buffer)',
        endpoint: `${SOCRATA_BASE}/3tne-sxfm.geojson`,
        records_ingested: rawEpark.length,
        role: 'Paid commercial curb zones buffered by 350m to measure commuter hide-and-ride spillover',
      },
      {
        dataset_id: '8pdx-hfxi',
        name: 'Snow and Ice Clearing Route Status (Priority 1–4)',
        endpoint: `${SOCRATA_BASE}/8pdx-hfxi.geojson`,
        records_ingested: rawSnow.length,
        role: 'Phase 1 arterial/collector snow ban routes, Phase 2 residential routes & live snow clearing status',
      },
      {
        dataset_id: '7f8n-igfx',
        name: 'ETS Bus Schedule GTFS Data Feed — Route Shapes',
        endpoint: `${SOCRATA_BASE}/7f8n-igfx.geojson`,
        records_ingested: rawEts.length,
        role: `Deduplicated across ${bestEtsByRoute.size} distinct ETS transit routes subject to Phase 1 winter parking bans`,
      },
      {
        dataset_id: '5bk4-5txu',
        name: '2021 Neighbourhood Boundaries GeoJSON',
        endpoint: `${SOCRATA_BASE}/5bk4-5txu.geojson`,
        records_ingested: raw5bk4.length,
        role: 'Official 2021 neighbourhood boundary polygons for Turf.js clipping & choropleth rendering',
      },
    ];

    const citywidePayload: CitywidePressurePayload = {
      neighbourhoods: candidates,
      epark350mPolygons,
      dataSources,
      filteringSummary: {
        min_population_2021: 100,
        min_residential_parcels: 50,
        min_parcel_gross_area_sqm: 30,
        total_boundaries_evaluated: dir.neighbourhoods.length,
        included_residential_neighbourhoods: candidates.length,
        excluded_non_residential_or_suppressed: excludedCount,
      },
      snowClearingStatus,
      fetchedAt: new Date().toISOString(),
    };

    try {
      await fs.mkdir(path.dirname(CITYWIDE_PRESSURE_CACHE_PATH), { recursive: true });
      await fs.writeFile(
        CITYWIDE_PRESSURE_CACHE_PATH,
        JSON.stringify({ savedAt: Date.now(), citywidePayload }),
        'utf8'
      );
    } catch {
      // Non-blocking cache persistence
    }

    const built: RuntimeSpatialCache = {
      citywidePayload,
      snowSegments,
      busShapes,
      eparkLines,
      completedSuiteAddrSet,
    };
    runtimeSpatialCache = built;
    return built;
  })();

  try {
    return await runtimeSpatialPromise;
  } finally {
    runtimeSpatialPromise = null;
  }
}

function medianOf(nums: number[]): number {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Step 4: Builds Street-by-Street Parcel Risk Scores, Post-2021 Infill Permits,
 * Geotagged 311 Incidents, and Local Phase 1 / Phase 2 / EPark Geometries for a Selected Neighbourhood.
 */
async function buildNeighbourhoodPressureDetail(
  rawId: string,
  loadDirectory: () => Promise<DirectoryPayload>
): Promise<NeighbourhoodPressureDetailPayload> {
  const runtime = await ensureCitywideRuntime(loadDirectory);
  const nid = normalizeNbhdKey(rawId);

  const matched =
    runtime.citywidePayload.neighbourhoods.find(
      (n) =>
        n.neighbourhood_id === nid ||
        normalizeNbhdTextName(n.neighbourhood_name) === normalizeNbhdTextName(rawId) ||
        normalizeNbhdTextName(n.descriptive_name) === normalizeNbhdTextName(rawId)
    ) || runtime.citywidePayload.neighbourhoods[0];

  if (!matched) {
    throw new Error(`Neighbourhood ${rawId} not found in residential pressure directory.`);
  }

  const cacheKey = matched.neighbourhood_id;
  const hit = detailCache.get(cacheKey);
  if (hit) return hit;

  const inflight = detailInFlight.get(cacheKey);
  if (inflight) return inflight;

  const task = (async () => {
    const idCandidates =
      cacheKey === '1151'
        ? ["'1151'", "'1150'"]
        : cacheKey === '2671'
        ? ["'2671'", "'2691'"]
        : [`'${cacheKey}'`];
    const idInClause = idCandidates.join(',');

    const nameCandidates = new Set<string>([
      matched.neighbourhood_name.toUpperCase().replace(/'/g, "''"),
      matched.descriptive_name.toUpperCase().replace(/'/g, "''"),
    ]);
    if (cacheKey === '1151') {
      nameCandidates.add('OLIVER');
      nameCandidates.add('WIHKWENTOWIN');
      nameCandidates.add('WÎHKWÊNTÔWIN');
    }
    const nameInClause = Array.from(nameCandidates)
      .map((s) => `'${s}'`)
      .join(',');

    const bbox = matched.bbox;
    const pad = 0.0025;

    const [
      rawQ7Parcels,
      rawDkkInfo,
      rawUzLocal,
      raw24ujLocal,
      raw2ccnLocal,
      raw311Local,
    ] = await Promise.all([
      fetchSocrataJsonSafe(
        PRESSURE_DATASETS.PROPERTY_ASSESSMENT,
        {
          $select:
            'account_number,house_number,street_name,suite,garage,assessed_value,latitude,longitude',
          $where: `tax_class = 'Residential' AND neighbourhood_id in (${idInClause})`,
          $limit: '25000',
        },
        20000
      ),
      fetchSocrataJsonSafe(
        PRESSURE_DATASETS.PROPERTY_INFO,
        {
          $select: 'account_number,total_gross_area,year_built',
          $where: `neighbourhood_id in (${idInClause})`,
          $limit: '30000',
        },
        20000
      ),
      fetchSocrataJsonSafe(
        PRESSURE_DATASETS.SECONDARY_SUITES_LIVE,
        {
          $select: 'job_number,address,permit_issued_date,latitude,longitude',
          $where: `neighbourhood_number in (${idInClause}) OR upper(neighbourhood) in (${nameInClause})`,
          $limit: '5000',
        },
        15000
      ),
      fetchSocrataJsonSafe(
        PRESSURE_DATASETS.GENERAL_BUILDING_PERMITS,
        {
          $select:
            'row_id,permit_number,permit_date,address,job_description,work_type,units_added,latitude,longitude',
          $where: `(neighbourhood_numberr in (${idInClause}) OR upper(neighbourhood) in (${nameInClause})) AND (lower(job_description) like '%suite%' OR lower(job_description) like '%basement%' OR permit_date > '2021-05-11T00:00:00')`,
          $limit: '10000',
        },
        18000
      ),
      fetchSocrataJsonSafe(
        PRESSURE_DATASETS.DEV_PERMITS,
        {
          $select:
            'city_file_number,permit_date,status,address,description_of_development,latitude,longitude',
          $where: `(neighbourhood_id in (${idInClause}) OR upper(neighbourhood) in (${nameInClause})) AND permit_date > '2021-05-11T00:00:00' AND status = 'Approved'`,
          $limit: '5000',
        },
        16000
      ),
      fetchSocrataJsonSafe(
        PRESSURE_DATASETS.THREE11_EXPLORER,
        {
          $select:
            'ticket_id,ticket_created_date_time,issue_type,issue_description,status_detail,street_address,lat,long,calendar_year',
          $where: `(upper(display_name) in (${nameInClause}) OR (lat::number between ${bbox.minLat - pad} and ${bbox.maxLat + pad} AND long::number between ${bbox.minLng - pad} and ${bbox.maxLng + pad})) AND (lower(issue_type) like '%parking%' OR lower(issue_description) like '%parking%') AND lat IS NOT NULL AND long IS NOT NULL`,
          $order: 'ticket_created_date_time DESC',
          $limit: '2500',
        },
        20000
      ),
    ]);

    // Extract local Phase 1 (Snow P1/P2 + ETS Bus) & Phase 2 (Snow P4) polylines overlapping neighbourhood bbox
    const phase1Lines: SpatialRouteLine[] = [];
    const phase2Lines: SpatialRouteLine[] = [];
    let localActiveSnow = 0;
    let localCompletedSnow = 0;
    let localNaSnow = 0;

    for (const seg of runtime.snowSegments) {
      if (!boxesOverlap(seg.bbox, bbox, 0.003)) continue;
      const stU = seg.status.toUpperCase();
      if (stU.includes('PROGRESS') || stU.includes('ACTIVE')) localActiveSnow++;
      else if (stU.includes('COMPLETE')) localCompletedSnow++;
      else localNaSnow++;

      const lenKm = Number(
        (
          seg.coords.reduce(
            (acc, pt, idx) => (idx === 0 ? 0 : acc + distanceMetres(seg.coords[idx - 1], pt)),
            0
          ) / 1000
        ).toFixed(2)
      );

      if (seg.priority === '1' || seg.priority === '2') {
        phase1Lines.push({
          id: seg.id,
          kind: 'phase_1_snow',
          priority: `Priority ${seg.priority}`,
          label: seg.label,
          status: seg.status,
          length_km: lenKm,
          coords: seg.coords,
        });
      } else if (seg.priority === '4') {
        phase2Lines.push({
          id: seg.id,
          kind: 'phase_2_snow',
          priority: 'Priority 4 (Phase 2 Residential)',
          label: seg.label,
          status: seg.status,
          length_km: lenKm,
          coords: seg.coords,
        });
      }
    }

    for (const bs of runtime.busShapes) {
      if (!boxesOverlap(bs.bbox, bbox, 0.002)) continue;
      // Clip ETS polyline vertices to expanded neighbourhood bounding box so full-city bus routes don't clutter outside
      const clipped: [number, number][] = [];
      for (const pt of bs.coords) {
        if (
          pt[0] >= bbox.minLat - 0.004 &&
          pt[0] <= bbox.maxLat + 0.004 &&
          pt[1] >= bbox.minLng - 0.004 &&
          pt[1] <= bbox.maxLng + 0.004
        ) {
          clipped.push(pt);
        } else if (clipped.length >= 2) {
          phase1Lines.push({
            id: `ets-${bs.routeId}-${phase1Lines.length}`,
            kind: 'phase_1_ets_bus',
            priority: `ETS Route ${bs.routeId}`,
            label: bs.headsign ? `ETS Route ${bs.routeId} — ${bs.headsign}` : `ETS Route ${bs.routeId}`,
            status: 'Transit Corridor (Phase 1 Ban)',
            length_km: Number(
              (
                clipped.reduce(
                  (acc, p, idx) => (idx === 0 ? 0 : acc + distanceMetres(clipped[idx - 1], p)),
                  0
                ) / 1000
              ).toFixed(2)
            ),
            coords: [...clipped],
          });
          clipped.length = 0;
        } else {
          clipped.length = 0;
        }
      }
      if (clipped.length >= 2) {
        phase1Lines.push({
          id: `ets-${bs.routeId}-${phase1Lines.length}`,
          kind: 'phase_1_ets_bus',
          priority: `ETS Route ${bs.routeId}`,
          label: bs.headsign ? `ETS Route ${bs.routeId} — ${bs.headsign}` : `ETS Route ${bs.routeId}`,
          status: 'Transit Corridor (Phase 1 Ban)',
          length_km: Number(
            (
              clipped.reduce(
                (acc, p, idx) => (idx === 0 ? 0 : acc + distanceMetres(clipped[idx - 1], p)),
                0
              ) / 1000
            ).toFixed(2)
          ),
          coords: clipped,
        });
      }
    }

    const localEparkPolygons = runtime.citywidePayload.epark350mPolygons.filter((poly) => {
      const { bbox: pb } = computeBBoxFromRings(poly.rings);
      return boxesOverlap(pb, bbox, 0.005);
    });

    const localEparkLines = runtime.eparkLines.filter((l) => boxesOverlap(l.bbox, bbox, 0.006));
    const localPhase1Grid = createPointSpatialGrid(
      phase1Lines.map((l) => ({ coords: l.coords, bbox: computeLineBBox(l.coords) })),
      100
    );
    const localPhase2Grid = createPointSpatialGrid(
      phase2Lines.map((l) => ({ coords: l.coords, bbox: computeLineBBox(l.coords) })),
      100
    );
    const localEparkGrid = createPointSpatialGrid(localEparkLines, 100);

    const classifyPointFrontage = (lat: number, lng: number): {
      winterBanFrontage: WinterBanFrontage;
      insideEpark350m: boolean;
    } => {
      const dP1 = minDistanceToIndexedLinesM(lat, lng, localPhase1Grid, 100, 1);
      const dP2 = minDistanceToIndexedLinesM(lat, lng, localPhase2Grid, 100, 1);
      const winterBanFrontage: WinterBanFrontage =
        dP1 <= 30 ? 'Phase 1' : dP2 <= 30 ? 'Phase 2' : 'Off-Ban';
      const dEp = minDistanceToIndexedLinesM(lat, lng, localEparkGrid, 100, 1);
      const insideEpark350m = dEp <= 350 && dEp > 25;
      return { winterBanFrontage, insideEpark350m };
    };

    // Index dkk9-cj3x total_gross_area & year_built by account_number
    const infoByAcc = new Map<string, { area: number | null; yearBuilt: number | null }>();
    for (const row of rawDkkInfo) {
      const acc = String(row.account_number || '').trim();
      if (!acc) continue;
      const areaRaw = Number(row.total_gross_area);
      const yrRaw = parseInt(String(row.year_built || ''), 10);
      infoByAcc.set(acc, {
        area: Number.isFinite(areaRaw) ? areaRaw : null,
        yearBuilt: Number.isFinite(yrRaw) && yrRaw >= 1880 && yrRaw <= 2030 ? yrRaw : null,
      });
    }

    // Index local completed suite permits & stalled suite permits
    const localCompletedAddrs = new Set<string>(runtime.completedSuiteAddrSet);
    for (const row of rawUzLocal) {
      const norm = normalizeFullStreetAddress(String(row.address || ''));
      if (norm.fullKey) localCompletedAddrs.add(norm.fullKey);
      if (norm.baseKey) localCompletedAddrs.add(norm.baseKey);
    }

    const stalledPermitDescByAddr = new Map<string, string>();
    for (const row of raw24ujLocal) {
      const desc = String(row.job_description || '').trim();
      const descLower = desc.toLowerCase();
      if (!descLower.includes('suite') && !descLower.includes('basement')) continue;
      const norm = normalizeFullStreetAddress(String(row.address || ''));
      if (!norm.baseKey) continue;
      if (!localCompletedAddrs.has(norm.fullKey) && !localCompletedAddrs.has(norm.baseKey)) {
        stalledPermitDescByAddr.set(norm.baseKey, desc.slice(0, 120));
      }
    }

    // Pre-pass over valid residential parcels (total_gross_area > 30) to build street-level peer stats & multi-address counts
    interface RawParcelWork {
      acc: string;
      house: string;
      baseHouse: string;
      streetRaw: string;
      streetStd: string;
      fullAddrKey: string;
      baseAddrKey: string;
      lat: number;
      lng: number;
      hasGarage: boolean;
      hasSuiteFlag: boolean;
      hasUnitSuiteText: boolean;
      assessedValue: number;
      areaSqm: number | null;
      yearBuilt: number | null;
    }

    const validParcels: RawParcelWork[] = [];
    const baseAddrAccountCount = new Map<string, number>();
    const garageByBaseAddr = new Map<string, boolean>();
    const byStreetPeers = new Map<string, RawParcelWork[]>();

    for (const row of rawQ7Parcels) {
      const acc = String(row.account_number || '').trim();
      const lat = Number(row.latitude);
      const lng = Number(row.longitude);
      if (!acc || Number.isNaN(lat) || Number.isNaN(lng)) continue;

      const info = infoByAcc.get(acc);
      if (info && info.area !== null && info.area <= 30) {
        continue; // Exclude minor titled parking stalls & vacant land (<= 30 sqm)
      }

      const house = String(row.house_number || '').trim().toUpperCase();
      const streetRaw = String(row.street_name || '').trim().toUpperCase();
      const streetStd = normalizeEdmontonStreetTokens(streetRaw);
      if (!house || !streetStd) continue;

      const baseHouse = house.replace(/[A-Z]+$/, '') || house;
      const fullAddrKey = `${house} ${streetStd}`;
      const baseAddrKey = `${baseHouse} ${streetStd}`;

      const suiteRaw = String(row.suite || '').trim().toUpperCase();
      const hasSuiteFlag = suiteRaw === 'Y';
      const hasUnitSuiteText = suiteRaw.length > 0 && suiteRaw !== 'Y' && suiteRaw !== 'N';
      const hasGarage = String(row.garage || '').trim().toUpperCase() === 'Y';
      const assessedValue = Math.max(0, Number(row.assessed_value) || 0);

      const rec: RawParcelWork = {
        acc,
        house,
        baseHouse,
        streetRaw,
        streetStd,
        fullAddrKey,
        baseAddrKey,
        lat,
        lng,
        hasGarage,
        hasSuiteFlag,
        hasUnitSuiteText,
        assessedValue,
        areaSqm: info?.area ?? null,
        yearBuilt: info?.yearBuilt ?? null,
      };
      validParcels.push(rec);

      baseAddrAccountCount.set(baseAddrKey, (baseAddrAccountCount.get(baseAddrKey) || 0) + 1);
      if (hasGarage) garageByBaseAddr.set(baseAddrKey, true);

      let peers = byStreetPeers.get(streetStd);
      if (!peers) {
        peers = [];
        byStreetPeers.set(streetStd, peers);
      }
      peers.push(rec);
    }

    // Score each parcel using Step 4 Unregistered Suite & Curb Spillover Risk Model (0–100)
    const allScoredParcels: StreetParcelPoint[] = [];
    let verifiedLegalSuiteCount = 0;
    let highRiskCount = 0;

    for (const p of validParcels) {
      const completedPermit =
        localCompletedAddrs.has(p.fullAddrKey) || localCompletedAddrs.has(p.baseAddrKey);
      const isVerifiedLegal = p.hasSuiteFlag || completedPermit;
      const stalledDesc = stalledPermitDescByAddr.get(p.baseAddrKey);
      const hasStalledPermit = Boolean(stalledDesc) && !isVerifiedLegal;

      let riskScore = 0;
      const riskSignals: string[] = [];

      if (isVerifiedLegal) {
        verifiedLegalSuiteCount++;
        if (!p.hasGarage) {
          riskSignals.push('Verified Legal Suite without On-Site Garage (Direct Curb Demand)');
        } else {
          riskSignals.push('Verified Legal Suite with On-Site Garage');
        }
      } else {
        // 1. Stalled / Expired Suite or Basement Permit (+45 pts)
        if (hasStalledPermit) {
          riskScore += 45;
          riskSignals.push('Stalled/Unfinalized Suite or Basement Building Permit (+45)');
        }

        // 2. Assessed Area / Valuation Outlier > 1.20x median of same-era (±5 yrs) on same street (+30 pts)
        const streetPeers = byStreetPeers.get(p.streetStd) || [];
        const eraPeers =
          p.yearBuilt !== null
            ? streetPeers.filter(
                (q) => q.yearBuilt !== null && Math.abs(q.yearBuilt - p.yearBuilt!) <= 5
              )
            : [];
        const refPeers = eraPeers.length >= 3 ? eraPeers : streetPeers;

        let isOutlier = false;
        if (refPeers.length >= 3) {
          const peerAreas = refPeers
            .map((q) => q.areaSqm)
            .filter((v): v is number => v !== null && v > 30);
          const medArea = medianOf(peerAreas);
          const peerVals = refPeers.map((q) => q.assessedValue).filter((v) => v > 50000);
          const medVal = medianOf(peerVals);

          if (p.areaSqm !== null && medArea > 0 && p.areaSqm > 1.2 * medArea) {
            isOutlier = true;
          } else if (p.assessedValue > 0 && medVal > 0 && p.assessedValue > 1.2 * medVal) {
            isOutlier = true;
          }
        }
        if (isOutlier) {
          riskScore += 30;
          riskSignals.push('>1.20x Same-Era Street Area/Assessment Outlier (+30)');
        }

        // 3. Multi-Address / Unit Suffix Anomaly on Low-Density Parcel (+35 pts, exclude >6-unit apartment buildings)
        const lotAccCount = baseAddrAccountCount.get(p.baseAddrKey) || 1;
        const hasAlphaHouseSuffix = /[A-Z]$/.test(p.house);
        if ((lotAccCount >= 2 && lotAccCount <= 6 && !p.hasUnitSuiteText) || hasAlphaHouseSuffix) {
          riskScore += 35;
          riskSignals.push('Multi-Address / Alpha Unit Suffix Anomaly (+35)');
        }

        // 4. Un-Garaged Pre-1985 Structure (+15 pts)
        if (!p.hasGarage && p.yearBuilt !== null && p.yearBuilt < 1985) {
          riskScore += 15;
          riskSignals.push(`Un-Garaged Pre-1985 Dwelling (${p.yearBuilt}) (+15)`);
        }

        riskScore = Math.min(100, riskScore);
        if (riskScore >= 45) {
          highRiskCount++;
        }
      }

      const { winterBanFrontage, insideEpark350m } = classifyPointFrontage(p.lat, p.lng);
      const markerCategory: StreetParcelPoint['marker_category'] = isVerifiedLegal
        ? 'verified_legal_suite'
        : riskScore >= 45
        ? 'high_risk_unregistered'
        : 'standard_parcel';

      allScoredParcels.push({
        account_number: p.acc,
        address: `${p.house} ${p.streetRaw}`,
        house_number: p.house,
        street_name: p.streetRaw,
        latitude: p.lat,
        longitude: p.lng,
        garage: p.hasGarage,
        suite_flag: p.hasSuiteFlag,
        completed_suite_permit: completedPermit,
        stalled_suite_permit: hasStalledPermit,
        ...(stalledDesc ? { stalled_permit_description: stalledDesc } : {}),
        assessed_value: p.assessedValue,
        total_gross_area_sqm: p.areaSqm !== null ? Number(p.areaSqm.toFixed(1)) : null,
        year_built: p.yearBuilt,
        unregistered_suite_risk_score: riskScore,
        risk_signals: riskSignals,
        marker_category: markerCategory,
        winter_ban_frontage: winterBanFrontage,
        inside_epark_350m_buffer: insideEpark350m,
      });
    }

    // Prioritize Verified Legal Suites + High/Moderate Risk Unregistered Parcels (up to 1,800 pins so Leaflet stays buttery smooth)
    allScoredParcels.sort((a, b) => {
      const rankCat = (m: StreetParcelPoint['marker_category']) =>
        m === 'high_risk_unregistered' ? 2 : m === 'verified_legal_suite' ? 1 : 0;
      const diff = rankCat(b.marker_category) - rankCat(a.marker_category);
      if (diff !== 0) return diff;
      return b.unregistered_suite_risk_score - a.unregistered_suite_risk_score;
    });
    const mapAndExportParcels = allScoredParcels.filter(
      (p, idx) => p.marker_category !== 'standard_parcel' || p.unregistered_suite_risk_score >= 30 || idx < 600
    ).slice(0, 1800);

    // Build Geotagged Post-2021 Infill Permits (2ccn-pwtu + 24uj-dj8v)
    const infillPermits: InfillPermitPoint[] = [];
    const seenInfillAddr = new Set<string>();

    for (const row of raw2ccnLocal) {
      const desc = String(row.description_of_development || '').trim();
      const dLow = desc.toLowerCase();
      const isInfill =
        dLow.includes('suite') ||
        dLow.includes('multi-unit') ||
        dLow.includes('row house') ||
        dLow.includes('backyard') ||
        dLow.includes('garden') ||
        dLow.includes('semi-detached') ||
        dLow.includes('duplex') ||
        dLow.includes('dwellings');
      if (!isInfill) continue;

      const lat = Number(row.latitude);
      const lng = Number(row.longitude);
      if (Number.isNaN(lat) || Number.isNaN(lng)) continue;

      const addr = String(row.address || '').trim();
      const norm = normalizeFullStreetAddress(addr);
      if (norm.fullKey && seenInfillAddr.has(norm.fullKey)) continue;
      if (norm.fullKey) seenInfillAddr.add(norm.fullKey);

      const { winterBanFrontage, insideEpark350m } = classifyPointFrontage(lat, lng);
      const hasGarageOnParcel = norm.baseKey ? Boolean(garageByBaseAddr.get(norm.baseKey)) : false;

      infillPermits.push({
        permit_number: String(row.city_file_number || `DP-${infillPermits.length + 1}`),
        permit_date: String(row.permit_date || '').slice(0, 10),
        source_dataset: '2ccn-pwtu',
        address: addr || 'Residential Infill Parcel',
        description: desc.slice(0, 180),
        units_added: inferUnitsFromDevDescription(desc),
        latitude: lat,
        longitude: lng,
        has_garage_on_parcel: hasGarageOnParcel,
        winter_ban_frontage: winterBanFrontage,
        inside_epark_350m_buffer: insideEpark350m,
      });
    }

    for (const row of raw24ujLocal) {
      const pDate = String(row.permit_date || '');
      const units = Math.round(Number(row.units_added) || 0);
      if (pDate <= '2021-05-11' || units < 1) continue;
      const lat = Number(row.latitude);
      const lng = Number(row.longitude);
      if (Number.isNaN(lat) || Number.isNaN(lng)) continue;

      const addr = String(row.address || '').trim();
      const norm = normalizeFullStreetAddress(addr);
      if (norm.fullKey && seenInfillAddr.has(norm.fullKey)) continue;
      if (norm.fullKey) seenInfillAddr.add(norm.fullKey);

      const { winterBanFrontage, insideEpark350m } = classifyPointFrontage(lat, lng);
      const hasGarageOnParcel = norm.baseKey ? Boolean(garageByBaseAddr.get(norm.baseKey)) : false;

      infillPermits.push({
        permit_number: String(row.permit_number || row.row_id || `BP-${infillPermits.length + 1}`),
        permit_date: pDate.slice(0, 10),
        source_dataset: '24uj-dj8v',
        address: addr || 'Residential Building Permit',
        description: String(row.job_description || '').trim().slice(0, 180),
        units_added: units,
        latitude: lat,
        longitude: lng,
        has_garage_on_parcel: hasGarageOnParcel,
        winter_ban_frontage: winterBanFrontage,
        inside_epark_350m_buffer: insideEpark350m,
      });
    }

    // Build Geotagged 311 Parking Incidents inside neighbourhood polygon (or matching display_name)
    const three11Incidents: Three11IncidentPoint[] = [];
    for (const row of raw311Local) {
      const lat = Number(row.lat);
      const lng = Number(row.long);
      if (Number.isNaN(lat) || Number.isNaN(lng)) continue;
      if (!pointInMultiRings([lat, lng], matched.rings)) {
        // Keep if display_name explicitly matched and within 100m of boundary, otherwise filter strictly to polygon
        continue;
      }

      const created = String(row.ticket_created_date_time || '');
      const dt = created ? new Date(created) : new Date();
      const month = Number.isNaN(dt.getTime()) ? 6 : dt.getUTCMonth() + 1;
      const calYear = parseInt(String(row.calendar_year || dt.getUTCFullYear()), 10) || 2023;
      const serviceCategory = String(row.issue_type || 'Public Parking Complaints').trim();
      const serviceDetails = String(row.issue_description || 'Parking Complaint').trim();
      const statusDetail = String(row.status_detail || '').trim();
      const tier = classifyThree11SeverityTier(serviceCategory, serviceDetails, month);
      const { winterBanFrontage, insideEpark350m } = classifyPointFrontage(lat, lng);

      three11Incidents.push({
        ticket_number: String(row.ticket_id || `311-${three11Incidents.length + 1}`),
        ticket_created_date_time: created.slice(0, 10),
        calendar_year: calYear,
        month,
        service_category: serviceCategory,
        service_details: serviceDetails,
        status_detail: statusDetail,
        severity_tier: tier,
        address: String(row.street_address || 'Curbside Location').trim(),
        latitude: lat,
        longitude: lng,
        winter_ban_frontage: winterBanFrontage,
        inside_epark_350m_buffer: insideEpark350m,
      });
    }

    const detailPayload: NeighbourhoodPressureDetailPayload = {
      neighbourhood_id: matched.neighbourhood_id,
      neighbourhood_name: matched.neighbourhood_name,
      descriptive_name: matched.descriptive_name,
      ward_name: matched.ward_name,
      boundary_rings: matched.rings,
      bbox: matched.bbox,
      total_parcels_evaluated: validParcels.length,
      verified_legal_suite_count: verifiedLegalSuiteCount,
      high_risk_unregistered_parcel_count: highRiskCount,
      parcels: mapAndExportParcels,
      infill_permits: infillPermits,
      three11_incidents: three11Incidents,
      phase_1_lines: phase1Lines,
      phase_2_lines: phase2Lines,
      local_epark_polygons: localEparkPolygons,
      snow_status_summary: {
        total_segments: phase1Lines.filter((l) => l.kind === 'phase_1_snow').length + phase2Lines.length,
        active_or_in_progress_segments: localActiveSnow,
        completed_segments: localCompletedSnow,
        na_or_scheduled_segments: localNaSnow,
        status_note: runtime.citywidePayload.snowClearingStatus.status_note,
      },
      fetched_at: new Date().toISOString(),
    };

    if (detailCache.size > 120) {
      const oldest = detailCache.keys().next().value;
      if (oldest) detailCache.delete(oldest);
    }
    detailCache.set(cacheKey, detailPayload);
    return detailPayload;
  })();

  detailInFlight.set(cacheKey, task);
  try {
    return await task;
  } finally {
    detailInFlight.delete(cacheKey);
  }
}

export function registerPressureExplorerRoutes(
  app: express.Express,
  loadDirectory: () => Promise<DirectoryPayload>
): void {
  app.get('/api/pressure/citywide', async (_req, res) => {
    try {
      const runtime = await ensureCitywideRuntime(loadDirectory);
      res.json(runtime.citywidePayload);
    } catch (err) {
      console.error('Error building citywide pressure matrix:', err);
      res.status(500).json({
        error: `Failed to ingest live City of Edmonton Socrata pressure datasets: ${(err as Error).message}`,
      });
    }
  });

  app.get('/api/pressure/neighbourhood/:id', async (req, res) => {
    try {
      const detail = await buildNeighbourhoodPressureDetail(
        String(req.params.id || ''),
        loadDirectory
      );
      res.json(detail);
    } catch (err) {
      console.error('Error building neighbourhood pressure detail:', err);
      res.status(500).json({
        error: `Failed to fetch street-level parcels and 311 points: ${(err as Error).message}`,
      });
    }
  });
}
