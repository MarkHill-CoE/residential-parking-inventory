import crypto from 'crypto';
import express from 'express';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import type {
  AlleySegment,
  BBox,
  CarOwnershipModelCitySummary,
  Census2021Summary,
  CensusCarOwnershipEstimate,
  CensusCommutingSummary,
  CensusDwellingStructuralTypes,
  CensusDwellingSummary,
  CensusHousingAndHouseholdSummary,
  DatasetFeedStat,
  DirectoryPayload,
  ExcludedRoadSegment,
  GarageSuiteCitySummary,
  GarageSuiteTypology,
  MapPointFeature,
  NeighbourhoodInventoryPayload,
  NeighbourhoodSummary,
  PropertyGarageSuiteSummary,
  RawCurbFeature,
  RoadClassCategory,
  RoadSegmentRaw,
  StatCanCityCommuteDistanceSummary,
  TrafficStationPoint,
  TrafficVolumeSummary,
  WardInventoryPayload,
  WardSummary,
} from './src/types/parking.ts';
import {
  computeBBoxFromRings,
  distanceMetres,
  getCurbCompassLabels,
  pointAlongPolyline,
  pointInMultiRings,
  polylineLengthMetres,
  projectPointOntoPolyline,
} from './src/lib/geo.ts';
import { registerPressureExplorerRoutes } from './server/pressurePipeline.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SEARCH_LOG_PATH = path.join(__dirname, 'data', 'search_queries.log');
const STATCAN_DWELLINGS_CACHE_PATH = path.join(
  __dirname,
  'data',
  'statcan_dwellings_2021.cache.json'
);
const STATCAN_COMMUTE_CACHE_PATH = path.join(
  __dirname,
  'data',
  'statcan_commute_2021.cache.json'
);

interface SearchQueryLogEntry {
  id: string;
  timestamp: string;
  searchType: 'address' | 'neighbourhood' | 'address_select';
  query: string;
  resultCount: number;
  selectedNeighbourhoodId?: string;
  selectedNeighbourhoodName?: string;
  ipAddress: string;
  deviceType: 'Mobile' | 'Tablet' | 'Desktop' | 'CLI / Bot';
  browser: string;
  userAgent: string;
}

function extractClientIp(req: express.Request): string {
  const xff = req.headers['x-forwarded-for'];
  let raw = '';
  if (typeof xff === 'string' && xff.trim()) {
    raw = xff.split(',')[0].trim();
  } else if (Array.isArray(xff) && xff.length > 0) {
    raw = String(xff[0]).split(',')[0].trim();
  } else if (typeof req.headers['x-real-ip'] === 'string' && req.headers['x-real-ip'].trim()) {
    raw = req.headers['x-real-ip'].trim();
  } else {
    raw = req.ip || req.socket.remoteAddress || 'unknown';
  }
  return raw.replace(/^::ffff:/, '');
}

function parseUserAgentDetails(
  uaRaw: string,
  chMobile?: string
): {
  deviceType: 'Mobile' | 'Tablet' | 'Desktop' | 'CLI / Bot';
  browser: string;
} {
  const ua = uaRaw || '';
  const lower = ua.toLowerCase();

  let deviceType: 'Mobile' | 'Tablet' | 'Desktop' | 'CLI / Bot' = 'Desktop';
  if (/bot|crawl|spider|curl|wget|python-requests|postman|insomnia|httpie/i.test(ua)) {
    deviceType = 'CLI / Bot';
  } else if (/ipad|tablet|playbook|silk|(android(?!.*mobile))/i.test(ua)) {
    deviceType = 'Tablet';
  } else if (
    chMobile === '?1' ||
    /mobile|iphone|ipod|android.*mobile|blackberry|iemobile|opera mini/i.test(ua)
  ) {
    deviceType = 'Mobile';
  }

  let browser = 'Unknown';
  const edg = ua.match(/Edg(?:A|iOS)?\/(\d+[\d.]*)/);
  const opr = ua.match(/(?:OPR|Opera)\/(\d+[\d.]*)/);
  const samsung = ua.match(/SamsungBrowser\/(\d+[\d.]*)/);
  const firefox = ua.match(/(?:Firefox|FxiOS)\/(\d+[\d.]*)/);
  const chrome = ua.match(/(?:Chrome|CriOS)\/(\d+[\d.]*)/);
  const safari = ua.match(/Version\/(\d+[\d.]*).*Safari/);
  const curl = ua.match(/curl\/(\d+[\d.]*)/i);

  if (edg) browser = `Edge ${edg[1]}`;
  else if (opr) browser = `Opera ${opr[1]}`;
  else if (samsung) browser = `Samsung Internet ${samsung[1]}`;
  else if (firefox) browser = `Firefox ${firefox[1]}`;
  else if (chrome) browser = `Chrome ${chrome[1]}`;
  else if (safari) browser = `Safari ${safari[1]}`;
  else if (lower.includes('safari')) browser = 'Safari';
  else if (curl) browser = `curl ${curl[1]}`;
  else if (ua.trim()) browser = ua.slice(0, 60);

  return { deviceType, browser };
}

async function appendSearchQueryLog(
  req: express.Request,
  details: {
    searchType: 'address' | 'neighbourhood' | 'address_select';
    query: string;
    resultCount: number;
    selectedNeighbourhoodId?: string;
    selectedNeighbourhoodName?: string;
  }
): Promise<void> {
  try {
    const ua = String(req.headers['user-agent'] || '');
    const chMobile =
      typeof req.headers['sec-ch-ua-mobile'] === 'string'
        ? req.headers['sec-ch-ua-mobile']
        : undefined;
    const { deviceType, browser } = parseUserAgentDetails(ua, chMobile);
    const entry: SearchQueryLogEntry = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      searchType: details.searchType,
      query: details.query,
      resultCount: details.resultCount,
      ...(details.selectedNeighbourhoodId
        ? { selectedNeighbourhoodId: details.selectedNeighbourhoodId }
        : {}),
      ...(details.selectedNeighbourhoodName
        ? { selectedNeighbourhoodName: details.selectedNeighbourhoodName }
        : {}),
      ipAddress: extractClientIp(req),
      deviceType,
      browser,
      userAgent: ua,
    };
    await fs.mkdir(path.dirname(SEARCH_LOG_PATH), { recursive: true });
    await fs.appendFile(SEARCH_LOG_PATH, `${JSON.stringify(entry)}\n`, 'utf8');
  } catch (err) {
    console.warn('Could not persist search query log:', (err as Error).message);
  }
}

const SOCRATA_BASE = 'https://data.edmonton.ca/resource';

// City of Edmonton Open Data Socrata 4x4 Resource IDs
const DATASETS = {
  WARDS: 'b4er-5rp2',
  NEIGHBOURHOODS: '65fr-66s6',
  MATURE_NBHDS: 'gnzw-67i5',
  ROAD_NETWORK: '9j8t-zm52',
  SPEED_ZONES: '6vjs-shqe',
  INTERSECTIONS: 'b75n-4qt9',
  FIRE_HYDRANTS: 'x4n2-2ke2',
  ETS_BUS_STOPS: '4vt2-8zrq',
  PARKING_ZONES: '3tne-sxfm',
  CURB_SIDEWALK: '4feb-tv8p',
  PROPERTY_ASSESSMENT: 'q7d6-ambg',
  PROPERTY_INFO: 'dkk9-cj3x',
  SECONDARY_SUITES: 'uz9h-ceya',
  PARCEL_TITLES: '9tyx-zfd4',
  DEV_PERMITS: '2ccn-pwtu',
  VACANT_LAND: 'svsw-2ub7',
  TRAFFIC_VOLUMES: 'b58q-nxjr',
  CENSUS_2021_POPULATION: 'eg3i-f4bj',
  CENSUS_2021_SHORT_FORM: 'rw8s-vqrs',
  CENSUS_2021_LONG_FORM: '9325-erna',
};

interface TrafficStationRaw {
  siteNumber: string;
  siteName: string;
  primaryStreetNorm: string;
  volume: number;
  year: number;
  lat: number;
  lng: number;
}

let directoryCache: DirectoryPayload | null = null;
let directoryPromise: Promise<DirectoryPayload> | null = null;
let trafficStationsCache: TrafficStationRaw[] = [];
let censusFeedCountsCache = {
  populationRows: 0,
  shortFormRows: 0,
  longFormCommutingRows: 0,
  statCanCommuteCells: 0,
  statCanDwellingTracts: 0,
  propertyLivingParcels: 0,
  secondarySuitePermits: 0,
};
let statCanCommuteCache: StatCanCityCommuteDistanceSummary | null = null;

const inventoryCache = new Map<string, NeighbourhoodInventoryPayload>();
const inFlightInventory = new Map<string, Promise<NeighbourhoodInventoryPayload>>();
const MAX_INVENTORY_CACHE = 450;

const STREET_TOKEN_EXPANSIONS: Record<string, string> = {
  ST: 'STREET',
  AVE: 'AVENUE',
  DR: 'DRIVE',
  BLVD: 'BOULEVARD',
  RD: 'ROAD',
  CRES: 'CRESCENT',
  CR: 'CRESCENT',
  PL: 'PLACE',
  TERR: 'TERRACE',
  TER: 'TERRACE',
  CT: 'COURT',
  CRT: 'COURT',
  LN: 'LANE',
  CL: 'CLOSE',
  GT: 'GATE',
  WY: 'WAY',
  PKWY: 'PARKWAY',
  TRL: 'TRAIL',
  CIR: 'CIRCLE',
  PT: 'POINT',
  HTS: 'HEIGHTS',
  SQ: 'SQUARE',
  GR: 'GREEN',
  VW: 'VIEW',
  WK: 'WALK',
  CMN: 'COMMON',
  PK: 'PARK',
};

function normalizeStreetName(raw: string): string {
  const cleaned = raw
    .toUpperCase()
    .replace(/[.,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';

  const tokens = cleaned
    .split(' ')
    .filter(
      (t) =>
        t &&
        t !== 'EASTBOUND' &&
        t !== 'WESTBOUND' &&
        t !== 'NORTHBOUND' &&
        t !== 'SOUTHBOUND' &&
        t !== 'EB' &&
        t !== 'WB' &&
        t !== 'NB' &&
        t !== 'SB' &&
        t !== 'NW' &&
        t !== 'NE' &&
        t !== 'SW' &&
        t !== 'SE'
    )
    .map((t) => STREET_TOKEN_EXPANSIONS[t] || t);

  return tokens.join(' ');
}

function extractTrafficPrimaryStreet(siteName: string): string {
  const s = siteName.trim();
  if (!s) return '';
  const splitRel = s.split(/\s+(?:north|south|east|west|n|s|e|w)\s+of\s+/i);
  const head =
    splitRel.length > 1 ? splitRel[0] : s.split(/\s+at\s+/i)[0] || s;
  return normalizeStreetName(head);
}

function summarizeTrafficStations(
  stations: TrafficStationRaw[]
): TrafficVolumeSummary | null {
  if (stations.length === 0) return null;
  const vols = stations.map((s) => s.volume).sort((a, b) => a - b);
  const sum = vols.reduce((acc, v) => acc + v, 0);
  const mid =
    vols.length % 2 === 1
      ? vols[(vols.length - 1) / 2]
      : Math.round((vols[vols.length / 2 - 1] + vols[vols.length / 2]) / 2);
  let maxYear = 2022;
  for (const s of stations) {
    if (s.year > maxYear) maxYear = s.year;
  }

  return {
    totalWeekdayVolume: sum,
    avgWeekdayVolume: Math.round(sum / vols.length),
    medianWeekdayVolume: mid,
    minWeekdayVolume: vols[0],
    maxWeekdayVolume: vols[vols.length - 1],
    stationCount: stations.length,
    year: maxYear,
  };
}

async function fetchSocrataJson<T = any>(
  datasetId: string,
  params: Record<string, string>,
  timeoutMs = 14000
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
        console.warn(`[Socrata Warning] ${datasetId} failed:`, (err as Error).message);
        return [];
      }
      await new Promise((r) => setTimeout(r, 350));
    }
  }
  return [];
}

interface StatCanCommuteCalibration {
  summary: StatCanCityCommuteDistanceSummary | null;
  cellCount: number;
  durAvgKm: Record<number, number>; // dur member 2..6 -> avg straight-line km in Edmonton
  modeAvgKm: {
    all: number;
    carTruckVan: number;
    publicTransit: number;
    activeTransport: number;
    otherMethod: number;
  };
  durShare15KmPlus: Record<number, number>; // dur member 2..6 -> P(distance >= 15 km | dur) in Edmonton
  modeShare15KmPlus: {
    all: number;
    carTruckVan: number;
    publicTransit: number;
    activeTransport: number;
    otherMethod: number;
  };
}

async function fetchStatCanCommuteDistance2021(): Promise<StatCanCommuteCalibration> {
  try {
    const cachedRaw = await fs.readFile(STATCAN_COMMUTE_CACHE_PATH, 'utf8');
    const cached = JSON.parse(cachedRaw) as StatCanCommuteCalibration;
    if (cached && cached.summary && cached.cellCount > 0) {
      return cached;
    }
  } catch {
    // Cache miss — proceed to live StatCan WDS fetch
  }

  const STATCAN_WDS_URL =
    'https://www150.statcan.gc.ca/t1/wds/rest/getDataFromCubePidCoordAndLatestNPeriods';
  const PRODUCT_ID = 98100461; // Table 98-10-0461-01
  const EDMONTON_GEO = 4372; // Edmonton (CSD 4811061)
  const CANADA_GEO = 1; // Canada

  const coords: { productId: number; coordinate: string; latestN: number }[] = [];
  for (const mode of [1, 2, 9, 10, 11]) {
    for (let dist = 1; dist <= 12; dist++) {
      coords.push({
        productId: PRODUCT_ID,
        coordinate: `${EDMONTON_GEO}.${dist}.1.1.${mode}.1.0.0.0.0`,
        latestN: 1,
      });
    }
    coords.push({
      productId: PRODUCT_ID,
      coordinate: `${EDMONTON_GEO}.1.1.1.${mode}.7.0.0.0.0`,
      latestN: 1,
    });
  }
  for (let dur = 2; dur <= 6; dur++) {
    for (let dist = 1; dist <= 12; dist++) {
      coords.push({
        productId: PRODUCT_ID,
        coordinate: `${EDMONTON_GEO}.${dist}.1.1.1.${dur}.0.0.0.0`,
        latestN: 1,
      });
    }
  }
  for (let dist = 1; dist <= 12; dist++) {
    coords.push({
      productId: PRODUCT_ID,
      coordinate: `${CANADA_GEO}.${dist}.1.1.1.1.0.0.0.0`,
      latestN: 1,
    });
  }
  coords.push({
    productId: PRODUCT_ID,
    coordinate: `${CANADA_GEO}.1.1.1.1.7.0.0.0.0`,
    latestN: 1,
  });

  const midpointsKm: Record<number, number> = {
    2: 0.5, // < 1 km
    3: 2.0, // 1 to 2.9 km
    4: 4.0, // 3 to 4.9 km
    5: 6.0, // 5 to 6.9 km
    6: 8.5, // 7 to 9.9 km
    7: 12.5, // 10 to 14.9 km
    8: 17.5, // 15 to 19.9 km
    9: 22.5, // 20 to 24.9 km
    10: 27.5, // 25 to 29.9 km
    11: 32.5, // 30 to 34.9 km
    12: 42.5, // 35 km or more
  };
  const boundsKm: Record<number, [number, number]> = {
    2: [0, 1],
    3: [1, 3],
    4: [3, 5],
    5: [5, 7],
    6: [7, 10],
    7: [10, 15],
    8: [15, 20],
    9: [20, 25],
    10: [25, 30],
    11: [30, 35],
    12: [35, 50],
  };

  for (let attempt = 0; attempt < 3; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
      const res = await fetch(STATCAN_WDS_URL, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(coords),
      });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`StatCan WDS HTTP ${res.status}`);
      const json = await res.json();
      if (!Array.isArray(json)) throw new Error('Unexpected StatCan WDS payload');

      const valMap = new Map<string, number>();
      let loadedCells = 0;
      for (const item of json) {
        if (item?.status === 'SUCCESS' && item?.object?.coordinate) {
          const v = Number(item.object.vectorDataPoint?.[0]?.value ?? 0);
          if (Number.isFinite(v)) {
            valMap.set(String(item.object.coordinate), v);
            loadedCells++;
          }
        }
      }

      const computeDistStats = (prefix: string, suffix: string) => {
        let weighted = 0;
        let totalBins = 0;
        for (let d = 2; d <= 12; d++) {
          const cnt = valMap.get(`${prefix}.${d}.${suffix}`) ?? 0;
          weighted += cnt * midpointsKm[d];
          totalBins += cnt;
        }
        let cum = 0;
        let medianKm = 0;
        for (let d = 2; d <= 12; d++) {
          const cnt = valMap.get(`${prefix}.${d}.${suffix}`) ?? 0;
          if (totalBins > 0 && cum + cnt >= totalBins / 2) {
            const [lo, hi] = boundsKm[d];
            medianKm = lo + ((totalBins / 2 - cum) / Math.max(1, cnt)) * (hi - lo);
            break;
          }
          cum += cnt;
        }
        return {
          avgKm: totalBins > 0 ? weighted / totalBins : 0,
          medianKm,
          totalBins,
        };
      };

      const edmAll = computeDistStats(String(EDMONTON_GEO), '1.1.1.1.0.0.0.0');
      const edmCar = computeDistStats(String(EDMONTON_GEO), '1.1.2.1.0.0.0.0');
      const edmTransit = computeDistStats(String(EDMONTON_GEO), '1.1.9.1.0.0.0.0');
      const edmActive = computeDistStats(String(EDMONTON_GEO), '1.1.10.1.0.0.0.0');
      const edmOther = computeDistStats(String(EDMONTON_GEO), '1.1.11.1.0.0.0.0');
      const canAll = computeDistStats(String(CANADA_GEO), '1.1.1.1.0.0.0.0');

      const durAvgKm: Record<number, number> = {};
      for (let dur = 2; dur <= 6; dur++) {
        const st = computeDistStats(String(EDMONTON_GEO), `1.1.1.${dur}.0.0.0.0`);
        durAvgKm[dur] = st.avgKm > 0 ? st.avgKm : edmAll.avgKm;
      }

      const edmTotal =
        valMap.get(`${EDMONTON_GEO}.1.1.1.1.1.0.0.0.0`) ?? edmAll.totalBins;
      const edmAvgDur = valMap.get(`${EDMONTON_GEO}.1.1.1.1.7.0.0.0.0`) ?? 22.4;
      const canAvgDur = valMap.get(`${CANADA_GEO}.1.1.1.1.7.0.0.0.0`) ?? 22.2;

      const bUnder5 =
        (valMap.get(`${EDMONTON_GEO}.2.1.1.1.1.0.0.0.0`) ?? 0) +
        (valMap.get(`${EDMONTON_GEO}.3.1.1.1.1.0.0.0.0`) ?? 0) +
        (valMap.get(`${EDMONTON_GEO}.4.1.1.1.1.0.0.0.0`) ?? 0);
      const b5To10 =
        (valMap.get(`${EDMONTON_GEO}.5.1.1.1.1.0.0.0.0`) ?? 0) +
        (valMap.get(`${EDMONTON_GEO}.6.1.1.1.1.0.0.0.0`) ?? 0);
      const b10To15 = valMap.get(`${EDMONTON_GEO}.7.1.1.1.1.0.0.0.0`) ?? 0;
      const b15To25 =
        (valMap.get(`${EDMONTON_GEO}.8.1.1.1.1.0.0.0.0`) ?? 0) +
        (valMap.get(`${EDMONTON_GEO}.9.1.1.1.1.0.0.0.0`) ?? 0);
      const b25Plus =
        (valMap.get(`${EDMONTON_GEO}.10.1.1.1.1.0.0.0.0`) ?? 0) +
        (valMap.get(`${EDMONTON_GEO}.11.1.1.1.1.0.0.0.0`) ?? 0) +
        (valMap.get(`${EDMONTON_GEO}.12.1.1.1.1.0.0.0.0`) ?? 0);
      const denom = Math.max(1, edmTotal);

      const summary: StatCanCityCommuteDistanceSummary = {
        tableId: '98-10-0461-01',
        edmontonTotalUsualWorkplaceCommuters: Math.round(edmTotal),
        edmontonAvgDistanceKm: Number(edmAll.avgKm.toFixed(1)),
        edmontonMedianDistanceKm: Number(edmAll.medianKm.toFixed(1)),
        edmontonAvgDurationMin: Number(edmAvgDur.toFixed(1)),
        canadaAvgDistanceKm: Number(canAll.avgKm.toFixed(1)),
        canadaAvgDurationMin: Number(canAvgDur.toFixed(1)),
        byModeAvgDistanceKm: {
          carTruckVan: Number(edmCar.avgKm.toFixed(1)),
          publicTransit: Number(edmTransit.avgKm.toFixed(1)),
          activeTransport: Number(edmActive.avgKm.toFixed(1)),
          otherMethod: Number(edmOther.avgKm.toFixed(1)),
        },
        brackets: [
          {
            label: '< 5 km',
            commuters: bUnder5,
            sharePct: Number(((bUnder5 / denom) * 100).toFixed(1)),
          },
          {
            label: '5–9.9 km',
            commuters: b5To10,
            sharePct: Number(((b5To10 / denom) * 100).toFixed(1)),
          },
          {
            label: '10–14.9 km',
            commuters: b10To15,
            sharePct: Number(((b10To15 / denom) * 100).toFixed(1)),
          },
          {
            label: '15–24.9 km',
            commuters: b15To25,
            sharePct: Number(((b15To25 / denom) * 100).toFixed(1)),
          },
          {
            label: '25 km+',
            commuters: b25Plus,
            sharePct: Number(((b25Plus / denom) * 100).toFixed(1)),
          },
        ],
      };

      const computeShare15KmPlus = (prefix: string, suffix: string): number => {
        const tot = valMap.get(`${prefix}.1.${suffix}`) ?? 0;
        if (tot <= 0) return 0;
        const d15To29 =
          (valMap.get(`${prefix}.8.${suffix}`) ?? 0) +
          (valMap.get(`${prefix}.9.${suffix}`) ?? 0) +
          (valMap.get(`${prefix}.10.${suffix}`) ?? 0);
        const d30Plus =
          (valMap.get(`${prefix}.11.${suffix}`) ?? 0) +
          (valMap.get(`${prefix}.12.${suffix}`) ?? 0);
        return (d15To29 + d30Plus) / tot;
      };

      const edmShareAll = computeShare15KmPlus(String(EDMONTON_GEO), '1.1.1.1.0.0.0.0');
      const durShare15KmPlus: Record<number, number> = {};
      for (let dur = 2; dur <= 6; dur++) {
        durShare15KmPlus[dur] = computeShare15KmPlus(
          String(EDMONTON_GEO),
          `1.1.1.${dur}.0.0.0.0`
        );
      }

      const result: StatCanCommuteCalibration = {
        summary,
        cellCount: loadedCells,
        durAvgKm,
        modeAvgKm: {
          all: edmAll.avgKm,
          carTruckVan: edmCar.avgKm,
          publicTransit: edmTransit.avgKm,
          activeTransport: edmActive.avgKm,
          otherMethod: edmOther.avgKm,
        },
        durShare15KmPlus,
        modeShare15KmPlus: {
          all: edmShareAll > 0 ? edmShareAll : 0.1787,
          carTruckVan: computeShare15KmPlus(String(EDMONTON_GEO), '1.1.2.1.0.0.0.0'),
          publicTransit: computeShare15KmPlus(String(EDMONTON_GEO), '1.1.9.1.0.0.0.0'),
          activeTransport: computeShare15KmPlus(String(EDMONTON_GEO), '1.1.10.1.0.0.0.0'),
          otherMethod: computeShare15KmPlus(String(EDMONTON_GEO), '1.1.11.1.0.0.0.0'),
        },
      };
      try {
        await fs.mkdir(path.dirname(STATCAN_COMMUTE_CACHE_PATH), { recursive: true });
        await fs.writeFile(STATCAN_COMMUTE_CACHE_PATH, JSON.stringify(result), 'utf8');
      } catch {
        // Non-blocking cache write
      }
      return result;
    } catch (err) {
      clearTimeout(timer);
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
      }
    }
  }

  return {
    summary: null,
    cellCount: 0,
    durAvgKm: { 2: 4.79, 3: 9.46, 4: 14.13, 5: 17.52, 6: 18.01 },
    modeAvgKm: {
      all: 9.9,
      carTruckVan: 10.4,
      publicTransit: 8.4,
      activeTransport: 3.0,
      otherMethod: 11.6,
    },
    durShare15KmPlus: { 2: 0.0443, 3: 0.1249, 4: 0.3869, 5: 0.4237, 6: 0.3646 },
    modeShare15KmPlus: {
      all: 0.1787,
      carTruckVan: 0.1947,
      publicTransit: 0.0913,
      activeTransport: 0.0325,
      otherMethod: 0.2511,
    },
  };
}

function computeShoelaceCentroid(
  rings: [number, number][][],
  fallback: [number, number]
): [number, number] {
  let totalArea2 = 0;
  let cxAcc = 0;
  let cyAcc = 0;
  for (const ring of rings) {
    if (ring.length < 3) continue;
    let ringArea2 = 0;
    let rCx = 0;
    let rCy = 0;
    for (let i = 0; i < ring.length; i++) {
      const j = (i + 1) % ring.length;
      const y0 = ring[i][0];
      const x0 = ring[i][1];
      const y1 = ring[j][0];
      const x1 = ring[j][1];
      const cross = x0 * y1 - x1 * y0;
      ringArea2 += cross;
      rCx += (x0 + x1) * cross;
      rCy += (y0 + y1) * cross;
    }
    const w = Math.abs(ringArea2);
    if (w > 1e-12) {
      const sign = ringArea2 < 0 ? -1 : 1;
      totalArea2 += w;
      cxAcc += sign * rCx;
      cyAcc += sign * rCy;
    }
  }
  if (totalArea2 > 1e-12) {
    return [cyAcc / (3 * totalArea2), cxAcc / (3 * totalArea2)];
  }
  return fallback;
}

interface StatCanCensusTractDwelling {
  ctuid: string;
  totalPrivateDwellings: number;
  occupiedByUsualResidents: number;
  bbox: BBox;
  centroid: [number, number];
  rings: [number, number][][];
}

interface StatCanDwellingsData {
  edmontonTotalPrivateDwellings: number;
  edmontonOccupiedByUsualResidents: number;
  edmontonVacancyRatePct: number;
  tracts: StatCanCensusTractDwelling[];
}

async function fetchWithStatCanRetry<T>(
  url: string,
  init: Omit<RequestInit, 'signal'>,
  parseAs: 'json' | 'text',
  timeoutMs = 35000,
  retries = 2
): Promise<T | null> {
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...init, signal: controller.signal });
      if (!res.ok) {
        clearTimeout(timer);
        if (attempt < retries) {
          await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
          continue;
        }
        return null;
      }
      const payload = (parseAs === 'text' ? await res.text() : await res.json()) as T;
      clearTimeout(timer);
      return payload;
    } catch {
      clearTimeout(timer);
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
      }
    }
  }
  return null;
}

async function fetchStatCanDwellings2021(): Promise<StatCanDwellingsData> {
  try {
    const cachedRaw = await fs.readFile(STATCAN_DWELLINGS_CACHE_PATH, 'utf8');
    const cached = JSON.parse(cachedRaw) as StatCanDwellingsData;
    if (cached && Array.isArray(cached.tracts) && cached.tracts.length > 0) {
      return cached;
    }
  } catch {
    // Cache miss — proceed to live StatCan WDS & Geo fetch
  }

  const WDS_CUBE_META_URL = 'https://www150.statcan.gc.ca/t1/wds/rest/getCubeMetadata';
  const WDS_DATA_URL =
    'https://www150.statcan.gc.ca/t1/wds/rest/getDataFromCubePidCoordAndLatestNPeriods';
  const CT_BOUNDARY_URL =
    "https://geo.statcan.gc.ca/geo_wa/rest/services/2021/Cartographic_boundary_files/MapServer/11/query?where=CTUID%20LIKE%20'835%25'&outFields=CTUID&returnGeometry=true&outSR=4326&f=json";

  const CT_PRODUCT_ID = 98100014; // Table 98-10-0014-01 (CMA & Census Tract 100% dwelling counts)
  const CSD_PRODUCT_ID = 98100002; // Table 98-10-0002-01 (Municipality / CSD 100% dwelling counts)
  const EDMONTON_CSD_MEMBER = 4348; // City of Edmonton CSD (4811061)

  let edmTotal = 428857;
  let edmOccupied = 396404;

  try {
    // Phase 1: Independent per-request timeouts + raw text slice extraction on 24.5 MB metadata
    const [metaText, mapRes, csdRes] = await Promise.all([
      fetchWithStatCanRetry<string>(
        WDS_CUBE_META_URL,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify([{ productId: CT_PRODUCT_ID }]),
        },
        'text',
        40000,
        2
      ),
      fetchWithStatCanRetry<any>(
        CT_BOUNDARY_URL,
        {
          headers: { Accept: 'application/json' },
        },
        'json',
        35000,
        2
      ),
      fetchWithStatCanRetry<any[]>(
        WDS_DATA_URL,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify([
            {
              productId: CSD_PRODUCT_ID,
              coordinate: `${EDMONTON_CSD_MEMBER}.4.0.0.0.0.0.0.0.0`,
              latestN: 1,
            },
            {
              productId: CSD_PRODUCT_ID,
              coordinate: `${EDMONTON_CSD_MEMBER}.7.0.0.0.0.0.0.0.0`,
              latestN: 1,
            },
          ]),
        },
        'json',
        25000,
        2
      ),
    ]);

    if (Array.isArray(csdRes)) {
      for (const item of csdRes) {
        if (item?.status === 'SUCCESS' && item?.object?.coordinate) {
          const v = Number(item.object.vectorDataPoint?.[0]?.value ?? 0);
          if (Number.isFinite(v) && v > 0) {
            if (String(item.object.coordinate).startsWith(`${EDMONTON_CSD_MEMBER}.4.`)) {
              edmTotal = Math.round(v);
            } else if (String(item.object.coordinate).startsWith(`${EDMONTON_CSD_MEMBER}.7.`)) {
              edmOccupied = Math.round(v);
            }
          }
        }
      }
    }

    const ctMemberByUid = new Map<string, number>();
    const allCoords: { productId: number; coordinate: string; latestN: number }[] = [];

    if (typeof metaText === 'string' && metaText.length > 0) {
      const firstIdx = metaText.indexOf('"835');
      const lastIdx = metaText.lastIndexOf('"835');
      const slice =
        firstIdx >= 0
          ? metaText.slice(
              Math.max(0, firstIdx - 250),
              Math.min(metaText.length, lastIdx + 250)
            )
          : '';
      const re =
        /\{"memberId":(\d+),[^{}]*?"(?:classificationCode|memberNameEn)":"(835\d{4}\.\d{2})"/g;
      let match: RegExpExecArray | null;
      while ((match = re.exec(slice)) !== null) {
        const mid = Number(match[1]);
        const uid = match[2];
        if (uid && Number.isFinite(mid) && !ctMemberByUid.has(uid)) {
          ctMemberByUid.set(uid, mid);
          allCoords.push({
            productId: CT_PRODUCT_ID,
            coordinate: `${mid}.4.0.0.0.0.0.0.0.0`,
            latestN: 1,
          });
          allCoords.push({
            productId: CT_PRODUCT_ID,
            coordinate: `${mid}.5.0.0.0.0.0.0.0.0`,
            latestN: 1,
          });
        }
      }
    }

    const chunks: { productId: number; coordinate: string; latestN: number }[][] = [];
    const chunkSize = 250;
    for (let i = 0; i < allCoords.length; i += chunkSize) {
      chunks.push(allCoords.slice(i, i + chunkSize));
    }

    // Phase 2: Sequential batching with independent timeouts to respect StatCan WDS rate limits
    const valMap = new Map<string, number>();
    for (const chunk of chunks) {
      const batch = await fetchWithStatCanRetry<any[]>(
        WDS_DATA_URL,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(chunk),
        },
        'json',
        30000,
        2
      );
      if (!Array.isArray(batch)) continue;
      for (const item of batch) {
        if (item?.status === 'SUCCESS' && item?.object?.coordinate) {
          const v = Number(item.object.vectorDataPoint?.[0]?.value ?? 0);
          if (Number.isFinite(v) && v >= 0) {
            valMap.set(String(item.object.coordinate), Math.round(v));
          }
        }
      }
    }

    const tracts: StatCanCensusTractDwelling[] = [];
    const features: any[] = mapRes?.features ?? [];
    for (const f of features) {
      const ctuid = String(f?.attributes?.CTUID || '').trim();
      const mid = ctMemberByUid.get(ctuid);
      const rawRings: number[][][] = f?.geometry?.rings ?? [];
      if (!ctuid || mid === undefined || !Array.isArray(rawRings) || rawRings.length === 0) {
        continue;
      }
      const rings: [number, number][][] = [];
      for (const r of rawRings) {
        if (Array.isArray(r) && r.length >= 3) {
          rings.push(r.map((c: number[]) => [Number(c[1]), Number(c[0])]));
        }
      }
      if (rings.length === 0) continue;

      const { bbox, centroid: rawCentroid } = computeBBoxFromRings(rings);
      const centroid = computeShoelaceCentroid(rings, rawCentroid);
      const totalPrivateDwellings = valMap.get(`${mid}.4.0.0.0.0.0.0.0.0`) ?? 0;
      const occupiedByUsualResidents = valMap.get(`${mid}.5.0.0.0.0.0.0.0.0`) ?? 0;

      tracts.push({
        ctuid,
        totalPrivateDwellings,
        occupiedByUsualResidents,
        bbox,
        centroid,
        rings,
      });
    }

    const edmVacancy =
      edmTotal > 0 ? Number((((edmTotal - edmOccupied) / edmTotal) * 100).toFixed(1)) : 7.6;

    const result: StatCanDwellingsData = {
      edmontonTotalPrivateDwellings: edmTotal,
      edmontonOccupiedByUsualResidents: edmOccupied,
      edmontonVacancyRatePct: edmVacancy,
      tracts,
    };

    if (tracts.length > 0) {
      try {
        await fs.mkdir(path.dirname(STATCAN_DWELLINGS_CACHE_PATH), { recursive: true });
        await fs.writeFile(STATCAN_DWELLINGS_CACHE_PATH, JSON.stringify(result), 'utf8');
      } catch {
        // Non-blocking cache write
      }
    }

    return result;
  } catch {
    const edmVacancy =
      edmTotal > 0 ? Number((((edmTotal - edmOccupied) / edmTotal) * 100).toFixed(1)) : 7.6;
    return {
      edmontonTotalPrivateDwellings: edmTotal,
      edmontonOccupiedByUsualResidents: edmOccupied,
      edmontonVacancyRatePct: edmVacancy,
      tracts: [],
    };
  }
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

function extractLineStringsLatLng(geom: any): [number, number][][] {
  if (!geom || !geom.coordinates) return [];
  if (geom.type === 'LineString') {
    const pts = geom.coordinates.map((c: number[]) => [Number(c[1]), Number(c[0])] as [number, number]);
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

interface RawNbhdGarageAccum {
  nbhdId: string;
  assessmentName: string;
  totalResParcels: number;
  parcelsWithGarage: number;
  legalSuites: number;
  suitesNoGarage: number;
}

interface RawPropertyGarageSuitePayload {
  byNbhdId: Map<string, RawNbhdGarageAccum>;
  validLivingParcelsCount: number;
  secondarySuitePermitRows: number;
  excludedSmallGrossAreaRecordCount: number;
  excludedNullNbhdRecordCount: number;
  excludedNullNbhdTractCount: number;
}

function parseSocrataCsvRow(line: string): string[] {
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

async function fetchSocrataCsvChunk(
  datasetId: string,
  params: Record<string, string>,
  timeoutMs = 22000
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
      if (!res.ok) {
        throw new Error(`Socrata CSV ${datasetId} HTTP ${res.status}`);
      }
      return await res.text();
    } catch (err) {
      clearTimeout(timer);
      if (attempt === 1) {
        console.warn(`[Socrata CSV Warning] ${datasetId} failed:`, (err as Error).message);
        return '';
      }
      await new Promise((r) => setTimeout(r, 400));
    }
  }
  return '';
}

async function fetchPropertyGarageSuiteRaw(): Promise<RawPropertyGarageSuitePayload> {
  const CHUNK_LIMIT = 75000;
  const q7Select =
    'account_number,house_number,street_name,suite,neighbourhood_id,neighbourhood,garage';
  const q7Where = "tax_class='Residential'";

  const [c0, c1, c2, c3, c4, c5, dkkSmallCsv, uzPermits] = await Promise.all([
    fetchSocrataCsvChunk(DATASETS.PROPERTY_ASSESSMENT, {
      $select: q7Select,
      $where: q7Where,
      $order: ':id',
      $limit: String(CHUNK_LIMIT),
      $offset: '0',
    }),
    fetchSocrataCsvChunk(DATASETS.PROPERTY_ASSESSMENT, {
      $select: q7Select,
      $where: q7Where,
      $order: ':id',
      $limit: String(CHUNK_LIMIT),
      $offset: String(CHUNK_LIMIT),
    }),
    fetchSocrataCsvChunk(DATASETS.PROPERTY_ASSESSMENT, {
      $select: q7Select,
      $where: q7Where,
      $order: ':id',
      $limit: String(CHUNK_LIMIT),
      $offset: String(CHUNK_LIMIT * 2),
    }),
    fetchSocrataCsvChunk(DATASETS.PROPERTY_ASSESSMENT, {
      $select: q7Select,
      $where: q7Where,
      $order: ':id',
      $limit: String(CHUNK_LIMIT),
      $offset: String(CHUNK_LIMIT * 3),
    }),
    fetchSocrataCsvChunk(DATASETS.PROPERTY_ASSESSMENT, {
      $select: q7Select,
      $where: q7Where,
      $order: ':id',
      $limit: String(CHUNK_LIMIT),
      $offset: String(CHUNK_LIMIT * 4),
    }),
    fetchSocrataCsvChunk(DATASETS.PROPERTY_ASSESSMENT, {
      $select: q7Select,
      $where: q7Where,
      $order: ':id',
      $limit: String(CHUNK_LIMIT),
      $offset: String(CHUNK_LIMIT * 5),
    }),
    fetchSocrataCsvChunk(DATASETS.PROPERTY_INFO, {
      $select: 'account_number',
      $where: 'total_gross_area::number <= 30 OR total_gross_area IS NULL',
      $order: ':id',
      $limit: '100000',
      $offset: '0',
    }),
    fetchSocrataJson(
      DATASETS.SECONDARY_SUITES,
      {
        $select: 'address,neighbourhood_number,neighbourhood,permit_type,permit_description',
        $limit: '50000',
      },
      20000
    ),
  ]);

  // Exact set of accounts where total_gross_area <= 30 m² (vacant lots & minor titled underground parking stalls)
  const smallOrVacantAccountSet = new Set<string>();
  const dkkLines = dkkSmallCsv.split('\n');
  for (let i = 1; i < dkkLines.length; i++) {
    const acc = dkkLines[i].replace(/"/g, '').trim();
    if (acc) smallOrVacantAccountSet.add(acc);
  }

  interface IndexedParcel {
    acc: string;
    nbhdId: string;
    hasGarage: boolean;
    hasUnitLabel: boolean;
  }

  const byNbhdId = new Map<string, RawNbhdGarageAccum>();
  const addrMap = new Map<string, IndexedParcel>();
  const nullNbhdNames = new Set<string>();
  const suiteCountedAccounts = new Set<string>();

  let validLivingParcelsCount = 0;
  let excludedSmallGrossAreaRecordCount = 0;
  let excludedNullNbhdRecordCount = 0;

  for (const chunk of [c0, c1, c2, c3, c4, c5]) {
    if (!chunk) continue;
    const lines = chunk.split('\n');
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      if (!line) continue;
      const [accRaw, houseRaw, streetRaw, suiteRaw, nbhdIdRaw, nbhdNameRaw, garageRaw] =
        parseSocrataCsvRow(line);
      const acc = (accRaw || '').trim();
      if (!acc) continue;

      if (smallOrVacantAccountSet.has(acc)) {
        excludedSmallGrossAreaRecordCount++;
        continue;
      }

      const nbhdId = (nbhdIdRaw || '').trim().replace(/^0+/, '');
      if (!nbhdId) {
        excludedNullNbhdRecordCount++;
        const nName = (nbhdNameRaw || '').trim().toUpperCase();
        if (nName) nullNbhdNames.add(nName);
        continue;
      }

      validLivingParcelsCount++;
      let st = byNbhdId.get(nbhdId);
      if (!st) {
        st = {
          nbhdId,
          assessmentName: (nbhdNameRaw || '').trim(),
          totalResParcels: 0,
          parcelsWithGarage: 0,
          legalSuites: 0,
          suitesNoGarage: 0,
        };
        byNbhdId.set(nbhdId, st);
      }

      st.totalResParcels++;
      const hasGarage = (garageRaw || '').trim().toUpperCase() === 'Y';
      if (hasGarage) st.parcelsWithGarage++;

      const suiteVal = (suiteRaw || '').trim().toUpperCase();
      if (suiteVal === 'Y' && !suiteCountedAccounts.has(acc)) {
        suiteCountedAccounts.add(acc);
        st.legalSuites++;
        if (!hasGarage) st.suitesNoGarage++;
      }

      const house = (houseRaw || '').trim().toUpperCase();
      const streetNorm = normalizeStreetName(streetRaw || '');
      if (house && streetNorm) {
        const baseHouse = house.replace(/[A-Z]+$/, '');
        const rec: IndexedParcel = {
          acc,
          nbhdId,
          hasGarage,
          hasUnitLabel: Boolean(suiteVal),
        };
        const registerKey = (k: string) => {
          const prev = addrMap.get(k);
          // Prefer principal lot account (empty suite unit) or garaged primary structure on multi-account lots
          if (
            !prev ||
            (!rec.hasUnitLabel && prev.hasUnitLabel) ||
            (rec.hasUnitLabel === prev.hasUnitLabel && rec.hasGarage && !prev.hasGarage)
          ) {
            addrMap.set(k, rec);
          }
        };

        registerKey(`${nbhdId}|${house}|${streetNorm}`);
        registerKey(`${house}|${streetNorm}`);
        if (baseHouse && baseHouse !== house) {
          registerKey(`${nbhdId}|${baseHouse}|${streetNorm}`);
          registerKey(`${baseHouse}|${streetNorm}`);
        }
      }
    }
  }

  // Match completed legal Secondary / Garage / Garden Suite permits (uz9h-ceya) to residential tax parcels
  for (const row of uzPermits) {
    const rawAddr = String(row.address || '').trim().toUpperCase();
    if (!rawAddr) continue;
    const nbhdNum = String(row.neighbourhood_number || '').trim().replace(/^0+/, '');

    // Strip unit prefix before comma (e.g. "BSMT, 11923 - 64 STREET NW", "2FL, 4076 - ...", "G1, 12148 - ...")
    const afterComma = rawAddr.includes(',')
      ? rawAddr.split(',').pop()!.trim()
      : rawAddr;
    const dashParts = afterComma.split(/\s*-\s*/);
    let house = '';
    let streetRaw = '';
    if (dashParts.length >= 2) {
      house = dashParts[0].trim();
      streetRaw = dashParts.slice(1).join(' ').trim();
    } else {
      const m = afterComma.match(/^(\d+[A-Z]?)\s+(.+)$/);
      if (m) {
        house = m[1];
        streetRaw = m[2].trim();
      }
    }

    const baseHouse = house.replace(/[A-Z]+$/, '');
    const streetNorm = normalizeStreetName(streetRaw);
    if (!house || !streetNorm) continue;

    const matchedParcel =
      (nbhdNum ? addrMap.get(`${nbhdNum}|${house}|${streetNorm}`) : undefined) ||
      (nbhdNum && baseHouse && baseHouse !== house
        ? addrMap.get(`${nbhdNum}|${baseHouse}|${streetNorm}`)
        : undefined) ||
      addrMap.get(`${house}|${streetNorm}`) ||
      (baseHouse && baseHouse !== house
        ? addrMap.get(`${baseHouse}|${streetNorm}`)
        : undefined);

    if (matchedParcel) {
      if (suiteCountedAccounts.has(matchedParcel.acc)) continue;
      suiteCountedAccounts.add(matchedParcel.acc);
      const st = byNbhdId.get(matchedParcel.nbhdId);
      if (st && st.legalSuites < st.totalResParcels) {
        st.legalSuites++;
        if (!matchedParcel.hasGarage) {
          st.suitesNoGarage++;
        }
      }
    }
  }

  return {
    byNbhdId,
    validLivingParcelsCount,
    secondarySuitePermitRows: uzPermits.length,
    excludedSmallGrossAreaRecordCount,
    excludedNullNbhdRecordCount,
    excludedNullNbhdTractCount: nullNbhdNames.size,
  };
}

function classifyGarageSuiteTypology(params: {
  legalSuites: number;
  suitePenetrationPct: number;
  ungaragedSuitePct: number;
  householdsPerGarage: number | null;
}): GarageSuiteTypology {
  const { legalSuites, suitePenetrationPct, ungaragedSuitePct, householdsPerGarage } = params;
  if (
    legalSuites >= 200 &&
    householdsPerGarage != null &&
    householdsPerGarage <= 1.2
  ) {
    return 'High-Volume Greenfield Suite Zone';
  }
  if (
    ungaragedSuitePct >= 3.0 ||
    householdsPerGarage == null ||
    householdsPerGarage > 1.35
  ) {
    return 'Acute Curb-Spillover Core/Transit Zone';
  }
  if (suitePenetrationPct >= 4.0) {
    return 'Moderate Infill / Transitional Zone';
  }
  return 'Low-Density Single-Household Zone';
}

function buildGarageSuiteAnalyticalBriefing(params: {
  suitesNoGarage: number;
  ungaragedSuitePct: number;
  legalSuites: number;
  suitePenetrationPct: number;
  householdsPerGarage: number | null;
  typology: GarageSuiteTypology;
}): string {
  const {
    suitesNoGarage,
    ungaragedSuitePct,
    legalSuites,
    suitePenetrationPct,
    householdsPerGarage,
    typology,
  } = params;
  const volNote =
    suitesNoGarage >= 30
      ? `${suitesNoGarage} un-garaged suites (${ungaragedSuitePct.toFixed(1)}% of parcels; ${legalSuites} total suites at ${suitePenetrationPct.toFixed(1)}%) generate concentrated multi-household curb demand`
      : suitesNoGarage > 0
      ? `${suitesNoGarage} un-garaged suites (${ungaragedSuitePct.toFixed(1)}% of parcels; ${legalSuites} total suites)`
      : `0 un-garaged suites (${legalSuites} garaged suites at ${suitePenetrationPct.toFixed(1)}%)`;

  const ratioStr = householdsPerGarage != null ? householdsPerGarage.toFixed(2) : 'N/A';
  const deficitNote =
    householdsPerGarage == null || householdsPerGarage > 1.35
      ? `acute ${ratioStr} HH/garage deficit (>1.35 threshold)`
      : householdsPerGarage > 1.25
      ? `elevated ${ratioStr} HH/garage deficit (>1.25 off-street threshold)`
      : `${ratioStr} HH/garage off-street capacity`;

  const actionNote =
    typology === 'Acute Curb-Spillover Core/Transit Zone'
      ? 'priority candidate for time-limited curb turnover, LPR enforcement, or targeted RPP review.'
      : typology === 'High-Volume Greenfield Suite Zone'
      ? 'rear pads/garages absorb base demand, but front/collector curb pinch points warrant winter windrow monitoring.'
      : typology === 'Moderate Infill / Transitional Zone'
      ? 'monitor infill block faces near transit stops and hydrants for localized evening spillover.'
      : 'ample off-street garage supply keeps baseline residential curb pressure low.';

  return `${volNote}; ${deficitNote}; ${actionNote}`;
}

async function loadDirectory(): Promise<DirectoryPayload> {
  if (directoryCache) return directoryCache;
  if (directoryPromise) return directoryPromise;

  directoryPromise = (async () => {
    const [
      rawWards,
      rawNbhds,
      rawMature,
      rawDevPermitsClass,
      rawVacantLandTypology,
      rawTraffic,
      rawHighSpeeds,
      rawExcludedRoads,
      rawCensusPop,
      rawCensusShortForm,
      rawCensusLongForm,
      statCanCommute,
      statCanDwellings,
      rawPropertyGarageSuite,
    ] = await Promise.all([
      fetchSocrataJson(DATASETS.WARDS, { $limit: '50' }, 15000),
      fetchSocrataJson(DATASETS.NEIGHBOURHOODS, { $limit: '600' }, 18000),
      fetchSocrataJson(DATASETS.MATURE_NBHDS, { $select: 'number,neighbourh', $limit: '300' }, 10000),
      fetchSocrataJson(
        DATASETS.DEV_PERMITS,
        {
          $select: 'neighbourhood_id,neighbourhood,neighbourhood_classification,count(*)',
          $where: 'neighbourhood_classification IS NOT NULL',
          $group: 'neighbourhood_id,neighbourhood,neighbourhood_classification',
          $limit: '2000',
        },
        15000
      ).catch(() => []),
      fetchSocrataJson(
        DATASETS.VACANT_LAND,
        {
          $select: 'typology,neighbourhood_name',
          $group: 'typology,neighbourhood_name',
          $limit: '500',
        },
        12000
      ).catch(() => []),
      fetchSocrataJson(
        DATASETS.TRAFFIC_VOLUMES,
        {
          $select: 'site_number,site_name,year,average_daily_volume,latitude,longitude',
          $where: "year='2022'",
          $limit: '5000',
        },
        16000
      ),
      fetchSocrataJson(
        DATASETS.SPEED_ZONES,
        {
          $select: 'street_name_full,on_street,speed,geometry_line',
          $where: 'speed > 40',
          $limit: '5000',
        },
        18000
      ),
      fetchSocrataJson(
        DATASETS.ROAD_NETWORK,
        {
          $select: 'street_name_full,functional_class_code,geometry',
          $where:
            "functional_class_code like 'Arterial%' OR functional_class_code like '%Industrial%' OR functional_class_code like '%Private%'",
          $limit: '15000',
        },
        22000
      ),
      fetchSocrataJson(
        DATASETS.CENSUS_2021_POPULATION,
        {
          $select: 'neighbourhood_number,neighbourhood,total_population',
          $limit: '1000',
        },
        15000
      ),
      fetchSocrataJson(
        DATASETS.CENSUS_2021_SHORT_FORM,
        {
          $select: 'neighbourhood_number,neighbourhood_name,characteristics_code,total_gender',
          $where:
            "characteristics_code in('1','2','6','17','34','35','36','37','38','39','40','41','42','43','49','50','51')",
          $limit: '10000',
        },
        18000
      ),
      fetchSocrataJson(
        DATASETS.CENSUS_2021_LONG_FORM,
        {
          $select: 'neighbourhood_number,neighbourhood_name,characteristics_code,total_gender',
          $where:
            "characteristics_code in('241','242','244','297','298','299','358','360','2567','2568','2569','2570','2571','2572','2573','2574','2575','2576','2577','2578','2579','2580','2581','2582','2583','2584','2585','2586')",
          $limit: '20000',
        },
        20000
      ),
      fetchStatCanCommuteDistance2021(),
      fetchStatCanDwellings2021(),
      fetchPropertyGarageSuiteRaw(),
    ]);

    statCanCommuteCache = statCanCommute.summary;
    censusFeedCountsCache = {
      populationRows: rawCensusPop.length,
      shortFormRows: rawCensusShortForm.length,
      longFormCommutingRows: rawCensusLongForm.length,
      statCanCommuteCells: statCanCommute.cellCount,
      statCanDwellingTracts: statCanDwellings.tracts.length,
      propertyLivingParcels: rawPropertyGarageSuite.validLivingParcelsCount,
      secondarySuitePermits: rawPropertyGarageSuite.secondarySuitePermitRows,
    };

    interface CensusAccum {
      popEg3i?: number;
      shortFormCodes: Record<string, number>;
      longFormCodes: Record<string, number>;
      suppressedLongFormCodes: Set<string>;
    }

    const normNbhdNum = (raw: unknown): string =>
      String(raw ?? '')
        .trim()
        .replace(/^0+/, '');
    const normNbhdName = (raw: unknown): string =>
      String(raw ?? '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, ' ')
        .trim();

    const censusByNum = new Map<string, CensusAccum>();
    const censusByName = new Map<string, CensusAccum>();

    const getOrCreateCensusAccum = (numRaw: unknown, nameRaw: unknown): CensusAccum | null => {
      const numKey = normNbhdNum(numRaw);
      const nameKey = normNbhdName(nameRaw);
      if (
        !numKey &&
        (!nameKey || nameKey === 'CITY OF EDMONTON' || nameKey === 'EDMONTON')
      ) {
        return null;
      }
      let rec =
        (numKey ? censusByNum.get(numKey) : undefined) ||
        (nameKey ? censusByName.get(nameKey) : undefined);
      if (!rec) {
        rec = {
          shortFormCodes: {},
          longFormCodes: {},
          suppressedLongFormCodes: new Set<string>(),
        };
      }
      if (numKey) censusByNum.set(numKey, rec);
      if (nameKey && nameKey !== 'CITY OF EDMONTON' && nameKey !== 'EDMONTON') {
        censusByName.set(nameKey, rec);
      }
      return rec;
    };

    for (const row of rawCensusPop) {
      const rec = getOrCreateCensusAccum(row.neighbourhood_number, row.neighbourhood);
      if (!rec) continue;
      const val = Number(String(row.total_population ?? '').replace(/,/g, '').trim());
      if (Number.isFinite(val) && val >= 0) {
        rec.popEg3i = Math.round(val);
      }
    }

    for (const row of rawCensusShortForm) {
      const rec = getOrCreateCensusAccum(row.neighbourhood_number, row.neighbourhood_name);
      if (!rec) continue;
      const code = String(row.characteristics_code ?? '').trim();
      const rawVal = String(row.total_gender ?? '').replace(/,/g, '').trim();
      const val = Number(rawVal);
      if (!Number.isFinite(val) || val < 0) continue;
      rec.shortFormCodes[code] = code === '49' ? Number(val.toFixed(2)) : Math.round(val);
    }

    for (const row of rawCensusLongForm) {
      const rec = getOrCreateCensusAccum(row.neighbourhood_number, row.neighbourhood_name);
      if (!rec) continue;
      const code = String(row.characteristics_code ?? '').trim();
      const rawVal = String(row.total_gender ?? '').replace(/,/g, '').trim();
      if (!rawVal) continue;
      if (/^[xXfF.]+$/.test(rawVal)) {
        rec.suppressedLongFormCodes.add(code);
        continue;
      }
      const val = Number(rawVal);
      if (Number.isFinite(val) && val >= 0) {
        rec.longFormCodes[code] = Math.round(val);
      }
    }

    const COMMUTING_CODES = ['2573', '2574', '2575', '2576', '2577', '2578', '2579', '2580'];

    // Post-2021 municipal neighbourhood renames/renumberings (65fr-66s6 -> 2021 Census IDs)
    const CENSUS_2021_NUM_ALIASES: Record<string, string> = {
      '1151': '1150', // Wîhkwêntôwin -> Oliver (2021 Census #1150)
      '2671': '2691', // Marquis -> Horse Hill Neighbourhood (2021 Census #2691)
    };

    const resolveCensusRec = (
      numRaw: string,
      nameRaw: string,
      descNameRaw: string
    ): CensusAccum | undefined => {
      const nKey = normNbhdNum(numRaw);
      const aliasNum = CENSUS_2021_NUM_ALIASES[nKey];
      return (
        censusByNum.get(nKey) ||
        (aliasNum ? censusByNum.get(aliasNum) : undefined) ||
        censusByName.get(normNbhdName(nameRaw)) ||
        censusByName.get(normNbhdName(descNameRaw))
      );
    };

    const buildNbhdCensusSummary = (
      numRaw: string,
      nameRaw: string,
      descNameRaw: string,
      nbhdRings: [number, number][][],
      nbhdBBox: BBox,
      nbhdCentroid: [number, number]
    ): Census2021Summary | null => {
      const rec = resolveCensusRec(numRaw, nameRaw, descNameRaw);
      if (!rec) return null;

      const totalPopulation = rec.popEg3i ?? rec.shortFormCodes['1'];
      const workingAge15To64 = rec.shortFormCodes['6'] ?? 0;
      const hasAnyShortForm = Object.keys(rec.shortFormCodes).length > 0;
      const hasAnyLongForm = Object.keys(rec.longFormCodes).length > 0;
      const commutingSuppressed = COMMUTING_CODES.some((c) => rec.suppressedLongFormCodes.has(c));
      const hasCommuting = COMMUTING_CODES.some((c) => rec.longFormCodes[c] !== undefined);

      if (
        totalPopulation === undefined &&
        !hasAnyShortForm &&
        !hasAnyLongForm &&
        rec.suppressedLongFormCodes.size === 0
      ) {
        return null;
      }

      const finalPop = totalPopulation ?? 0;
      const sharePct =
        finalPop > 0
          ? Math.min(100, Number(((workingAge15To64 / finalPop) * 100).toFixed(1)))
          : 0;

      const privateHouseholds100Pct = rec.shortFormCodes['43'] ?? 0;
      const personsInPrivateHouseholds = rec.shortFormCodes['50'] ?? 0;
      const children0To14 = rec.shortFormCodes['2'] ?? 0;
      const seniors65Plus = rec.shortFormCodes['17'] ?? 0;
      const pop15Plus = rec.shortFormCodes['51'] ?? workingAge15To64 + seniors65Plus;
      const adults15PlusInHouseholds =
        personsInPrivateHouseholds > 0
          ? Math.max(0, personsInPrivateHouseholds - children0To14)
          : pop15Plus;

      const avgAdultsPerHousehold =
        privateHouseholds100Pct > 0
          ? Number((adults15PlusInHouseholds / privateHouseholds100Pct).toFixed(2))
          : null;

      const avgHouseholdSize =
        rec.shortFormCodes['49'] !== undefined
          ? Number(rec.shortFormCodes['49'].toFixed(2))
          : privateHouseholds100Pct > 0 && personsInPrivateHouseholds > 0
          ? Number((personsInPrivateHouseholds / privateHouseholds100Pct).toFixed(2))
          : null;

      const medianHouseholdIncome = rec.longFormCodes['242'] ?? null;
      const medianAfterTaxHouseholdIncome = rec.longFormCodes['244'] ?? null;
      const incomeSampleHouseholds = rec.longFormCodes['241'] ?? 0;

      const tenureTotalHouseholds = rec.longFormCodes['297'] ?? 0;
      const ownerHouseholds = rec.longFormCodes['298'] ?? 0;
      const renterHouseholds = rec.longFormCodes['299'] ?? 0;
      const ownerPct =
        tenureTotalHouseholds > 0
          ? Math.min(100, Number(((ownerHouseholds / tenureTotalHouseholds) * 100).toFixed(1)))
          : null;
      const renterPct =
        tenureTotalHouseholds > 0
          ? Math.min(100, Number(((renterHouseholds / tenureTotalHouseholds) * 100).toFixed(1)))
          : null;

      const shelterEvaluatedHouseholds = rec.longFormCodes['358'] ?? 0;
      const spending30PctPlusHouseholds = rec.longFormCodes['360'] ?? 0;
      const spending30PctPlusPct =
        shelterEvaluatedHouseholds > 0
          ? Math.min(
              100,
              Number(((spending30PctPlusHouseholds / shelterEvaluatedHouseholds) * 100).toFixed(1))
            )
          : null;

      const household: CensusHousingAndHouseholdSummary = {
        privateHouseholds100Pct,
        personsInPrivateHouseholds,
        adults15PlusInHouseholds,
        avgAdultsPerHousehold,
        avgHouseholdSize,
        medianHouseholdIncome,
        medianAfterTaxHouseholdIncome,
        incomeSampleHouseholds,
        tenureTotalHouseholds,
        ownerHouseholds,
        renterHouseholds,
        ownerPct,
        renterPct,
        shelterEvaluatedHouseholds,
        spending30PctPlusHouseholds,
        spending30PctPlusPct,
      };

      const computeCalibratedCommuteMetrics = (params: {
        carTruckVan: number;
        publicTransit: number;
        walked: number;
        bicycle: number;
        otherMethod: number;
        dUnder15: number;
        d15To29: number;
        d30To44: number;
        d45To59: number;
        d60Plus: number;
      }): { avgDistanceKm: number | null; avgDurationMin: number | null } => {
        const durSum =
          params.dUnder15 +
          params.d15To29 +
          params.d30To44 +
          params.d45To59 +
          params.d60Plus;
        const modeSum =
          params.carTruckVan +
          params.publicTransit +
          params.walked +
          params.bicycle +
          params.otherMethod;

        const avgDurationMin =
          durSum > 0
            ? Number(
                (
                  (params.dUnder15 * 9.5 +
                    params.d15To29 * 21.5 +
                    params.d30To44 * 36.0 +
                    params.d45To59 * 51.0 +
                    params.d60Plus * 68.0) /
                  durSum
                ).toFixed(1)
              )
            : null;

        const durEstKm =
          durSum > 0
            ? (params.dUnder15 * statCanCommute.durAvgKm[2] +
                params.d15To29 * statCanCommute.durAvgKm[3] +
                params.d30To44 * statCanCommute.durAvgKm[4] +
                params.d45To59 * statCanCommute.durAvgKm[5] +
                params.d60Plus * statCanCommute.durAvgKm[6]) /
              durSum
            : null;

        const modeEstKm =
          modeSum > 0
            ? (params.carTruckVan * statCanCommute.modeAvgKm.carTruckVan +
                params.publicTransit * statCanCommute.modeAvgKm.publicTransit +
                (params.walked + params.bicycle) * statCanCommute.modeAvgKm.activeTransport +
                params.otherMethod * statCanCommute.modeAvgKm.otherMethod) /
              modeSum
            : null;

        let avgDistanceKm: number | null = null;
        if (durEstKm != null && modeEstKm != null && statCanCommute.modeAvgKm.all > 0) {
          avgDistanceKm = Number(
            ((durEstKm * modeEstKm) / statCanCommute.modeAvgKm.all).toFixed(1)
          );
        } else if (durEstKm != null) {
          avgDistanceKm = Number(durEstKm.toFixed(1));
        } else if (modeEstKm != null) {
          avgDistanceKm = Number(modeEstKm.toFixed(1));
        }

        return { avgDistanceKm, avgDurationMin };
      };

      let commuting: CensusCommutingSummary | null = null;
      if (hasCommuting && !commutingSuppressed) {
        const driver = rec.longFormCodes['2575'] ?? 0;
        const passenger = rec.longFormCodes['2576'] ?? 0;
        const carTruckVanTotal = rec.longFormCodes['2574'] ?? driver + passenger;
        const publicTransit = rec.longFormCodes['2577'] ?? 0;
        const walked = rec.longFormCodes['2578'] ?? 0;
        const bicycle = rec.longFormCodes['2579'] ?? 0;
        const otherMethod = rec.longFormCodes['2580'] ?? 0;
        const totalCommuters =
          rec.longFormCodes['2573'] ??
          carTruckVanTotal + publicTransit + walked + bicycle + otherMethod;
        const usualPlaceOfWork = rec.longFormCodes['2567'] ?? 0;
        const durationUnder15Min = rec.longFormCodes['2582'] ?? 0;
        const duration15To29Min = rec.longFormCodes['2583'] ?? 0;
        const duration30To44Min = rec.longFormCodes['2584'] ?? 0;
        const duration45To59Min = rec.longFormCodes['2585'] ?? 0;
        const duration60PlusMin = rec.longFormCodes['2586'] ?? 0;

        const { avgDistanceKm, avgDurationMin } = computeCalibratedCommuteMetrics({
          carTruckVan: carTruckVanTotal,
          publicTransit,
          walked,
          bicycle,
          otherMethod,
          dUnder15: durationUnder15Min,
          d15To29: duration15To29Min,
          d30To44: duration30To44Min,
          d45To59: duration45To59Min,
          d60Plus: duration60PlusMin,
        });

        commuting = {
          totalCommuters,
          usualPlaceOfWork,
          avgCommuteDistanceKm: avgDistanceKm,
          avgCommuteDurationMin: avgDurationMin,
          durationUnder15Min,
          duration15To29Min,
          duration30To44Min,
          duration45To59Min,
          duration60PlusMin,
          carTruckVanTotal,
          driver,
          passenger,
          publicTransit,
          walked,
          bicycle,
          otherMethod,
        };
      }

      const structuralTypes: CensusDwellingStructuralTypes = {
        singleDetached: rec.shortFormCodes['35'] ?? 0,
        semiDetached: rec.shortFormCodes['36'] ?? 0,
        rowHouse: rec.shortFormCodes['37'] ?? 0,
        apartmentDuplex: rec.shortFormCodes['38'] ?? 0,
        apartmentUnder5Storeys: rec.shortFormCodes['39'] ?? 0,
        apartment5PlusStoreys: rec.shortFormCodes['40'] ?? 0,
        otherSingleAttached: rec.shortFormCodes['41'] ?? 0,
        movableDwelling: rec.shortFormCodes['42'] ?? 0,
      };
      const sumStructuralParts =
        structuralTypes.singleDetached +
        structuralTypes.semiDetached +
        structuralTypes.rowHouse +
        structuralTypes.apartmentDuplex +
        structuralTypes.apartmentUnder5Storeys +
        structuralTypes.apartment5PlusStoreys +
        structuralTypes.otherSingleAttached +
        structuralTypes.movableDwelling;
      const occupiedByStructuralTypeTotal =
        rec.shortFormCodes['34'] ??
        (sumStructuralParts > 0 ? sumStructuralParts : privateHouseholds100Pct);

      const nbhdOccBase = occupiedByStructuralTypeTotal || privateHouseholds100Pct;
      const edmRatio =
        statCanDwellings.edmontonOccupiedByUsualResidents > 0
          ? statCanDwellings.edmontonTotalPrivateDwellings /
            statCanDwellings.edmontonOccupiedByUsualResidents
          : 1.0819;

      let totalPrivateDwellings: number | null = null;
      let occupiedByUsualResidents: number | null = null;
      let isExactTractMatch = false;
      let matchedCtIds: string[] = [];

      if (nbhdOccBase > 0 && statCanDwellings.tracts.length > 0) {
        const ctsInNbhd = statCanDwellings.tracts.filter(
          (ct) =>
            ct.centroid[0] >= nbhdBBox.minLat &&
            ct.centroid[0] <= nbhdBBox.maxLat &&
            ct.centroid[1] >= nbhdBBox.minLng &&
            ct.centroid[1] <= nbhdBBox.maxLng &&
            pointInMultiRings(ct.centroid, nbhdRings)
        );
        const sumCtTot = ctsInNbhd.reduce((acc, c) => acc + c.totalPrivateDwellings, 0);
        const sumCtOcc = ctsInNbhd.reduce((acc, c) => acc + c.occupiedByUsualResidents, 0);

        if (
          ctsInNbhd.length > 0 &&
          sumCtOcc > 0 &&
          Math.abs(sumCtOcc - nbhdOccBase) <= Math.max(15, nbhdOccBase * 0.04)
        ) {
          totalPrivateDwellings = sumCtTot;
          occupiedByUsualResidents = sumCtOcc;
          isExactTractMatch = true;
          matchedCtIds = ctsInNbhd.map((c) => c.ctuid);
        } else {
          const samplePts: [number, number][] = [
            computeShoelaceCentroid(nbhdRings, nbhdCentroid),
          ];
          const latSpan = nbhdBBox.maxLat - nbhdBBox.minLat;
          const lngSpan = nbhdBBox.maxLng - nbhdBBox.minLng;
          for (let r = 1; r <= 5; r++) {
            for (let c = 1; c <= 5; c++) {
              const pt: [number, number] = [
                nbhdBBox.minLat + (latSpan * r) / 6,
                nbhdBBox.minLng + (lngSpan * c) / 6,
              ];
              if (pointInMultiRings(pt, nbhdRings)) {
                samplePts.push(pt);
              }
            }
          }

          const ctHits = new Map<StatCanCensusTractDwelling, number>();
          for (const pt of samplePts) {
            for (const ct of statCanDwellings.tracts) {
              if (
                pt[0] >= ct.bbox.minLat &&
                pt[0] <= ct.bbox.maxLat &&
                pt[1] >= ct.bbox.minLng &&
                pt[1] <= ct.bbox.maxLng &&
                pointInMultiRings(pt, ct.rings)
              ) {
                ctHits.set(ct, (ctHits.get(ct) || 0) + 1);
                break;
              }
            }
          }

          let ratioNumer = 0;
          let ratioDenom = 0;
          for (const [ct, hits] of ctHits.entries()) {
            if (ct.occupiedByUsualResidents > 0 && ct.totalPrivateDwellings >= ct.occupiedByUsualResidents) {
              ratioNumer += hits * (ct.totalPrivateDwellings / ct.occupiedByUsualResidents);
              ratioDenom += hits;
              matchedCtIds.push(ct.ctuid);
            }
          }

          const localRatio = ratioDenom > 0 ? ratioNumer / ratioDenom : edmRatio;
          occupiedByUsualResidents = nbhdOccBase;
          totalPrivateDwellings = Math.max(
            occupiedByUsualResidents,
            Math.round(occupiedByUsualResidents * localRatio)
          );
        }
      } else if (nbhdOccBase > 0) {
        occupiedByUsualResidents = nbhdOccBase;
        totalPrivateDwellings = Math.max(
          occupiedByUsualResidents,
          Math.round(occupiedByUsualResidents * edmRatio)
        );
      } else if (hasAnyShortForm) {
        occupiedByUsualResidents = 0;
        totalPrivateDwellings = 0;
      }

      const unoccupiedPrivateDwellings =
        totalPrivateDwellings != null && occupiedByUsualResidents != null
          ? Math.max(0, totalPrivateDwellings - occupiedByUsualResidents)
          : null;
      const vacancyRatePct =
        totalPrivateDwellings != null &&
        totalPrivateDwellings > 0 &&
        unoccupiedPrivateDwellings != null
          ? Number(((unoccupiedPrivateDwellings / totalPrivateDwellings) * 100).toFixed(1))
          : null;

      const dwellings: CensusDwellingSummary = {
        occupiedByStructuralTypeTotal,
        structuralTypes,
        totalPrivateDwellings,
        occupiedByUsualResidents,
        unoccupiedPrivateDwellings,
        vacancyRatePct,
        ...(matchedCtIds.length > 0 ? { censusTractIds: matchedCtIds } : {}),
        ...(isExactTractMatch ? { isExactTractMatch: true } : {}),
        edmontonTotalPrivateDwellings: statCanDwellings.edmontonTotalPrivateDwellings,
        edmontonOccupiedByUsualResidents: statCanDwellings.edmontonOccupiedByUsualResidents,
        edmontonVacancyRatePct: statCanDwellings.edmontonVacancyRatePct,
      };

      return {
        year: 2021,
        totalPopulation: finalPop,
        pop15Plus,
        workingAge15To64,
        workingAgeSharePct: sharePct,
        household,
        dwellings,
        commuting,
        ...(commutingSuppressed ? { commutingSuppressed: true } : {}),
      };
    };

    interface ExcludedTrafficSeg {
      streetNorm: string;
      coords: [number, number][];
    }

    const excludedGrid = new Map<string, ExcludedTrafficSeg[]>();
    const addExcludedSeg = (streetRaw: unknown, coords: [number, number][]) => {
      if (coords.length < 2) return;
      const seg: ExcludedTrafficSeg = {
        streetNorm: normalizeStreetName(String(streetRaw || '')),
        coords,
      };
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
      const r0 = Math.floor(minLat * 100);
      const r1 = Math.floor(maxLat * 100);
      const c0 = Math.floor(minLng * 100);
      const c1 = Math.floor(maxLng * 100);
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          const key = `${r}:${c}`;
          const bucket = excludedGrid.get(key);
          if (bucket) bucket.push(seg);
          else excludedGrid.set(key, [seg]);
        }
      }
    };

    for (const sp of rawHighSpeeds) {
      const speedVal = parseInt(String(sp.speed || ''), 10);
      if (Number.isNaN(speedVal) || speedVal <= 40) continue;
      for (const line of extractLineStringsLatLng(sp.geometry_line)) {
        addExcludedSeg(sp.street_name_full || sp.on_street, line);
      }
    }

    for (const rd of rawExcludedRoads) {
      for (const line of extractLineStringsLatLng(rd.geometry)) {
        addExcludedSeg(rd.street_name_full, line);
      }
    }

    const isStationExcluded = (st: TrafficStationRaw): boolean => {
      const cr = Math.floor(st.lat * 100);
      const cc = Math.floor(st.lng * 100);
      const seen = new Set<ExcludedTrafficSeg>();
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const bucket = excludedGrid.get(`${cr + dr}:${cc + dc}`);
          if (!bucket) continue;
          for (const seg of bucket) {
            if (seen.has(seg)) continue;
            seen.add(seg);
            const proj = projectPointOntoPolyline([st.lat, st.lng], seg.coords);
            if (
              proj.distanceM <= 18 ||
              (st.primaryStreetNorm &&
                seg.streetNorm === st.primaryStreetNorm &&
                proj.distanceM <= 60)
            ) {
              return true;
            }
          }
        }
      }
      return false;
    };

    const parsedStations: TrafficStationRaw[] = [];
    for (const row of rawTraffic) {
      const lat = Number(row.latitude);
      const lng = Number(row.longitude);
      const volume = Number(row.average_daily_volume);
      const year = parseInt(String(row.year || '2022'), 10) || 2022;
      if (
        Number.isNaN(lat) ||
        Number.isNaN(lng) ||
        Number.isNaN(volume) ||
        volume <= 0
      ) {
        continue;
      }
      const siteName = String(row.site_name || '').trim();
      const station: TrafficStationRaw = {
        siteNumber: String(row.site_number || '').trim(),
        siteName,
        primaryStreetNorm: extractTrafficPrimaryStreet(siteName),
        volume,
        year,
        lat,
        lng,
      };
      if (!isStationExcluded(station)) {
        parsedStations.push(station);
      }
    }
    trafficStationsCache = parsedStations;

    const matureSet = new Set(
      rawMature.map((m: any) => String(m.neighbourh || '').trim().toUpperCase())
    );
    const matureNumSet = new Set(
      rawMature
        .map((m: any) => String(m.number || '').trim())
        .filter((v: string) => v.length > 0)
    );
    const coreNameSet = new Set(
      (Array.isArray(rawVacantLandTypology) ? rawVacantLandTypology : [])
        .filter((v: any) => String(v.typology || '').trim() === 'Central Core')
        .map((v: any) => String(v.neighbourhood_name || '').trim().toUpperCase())
    );
    coreNameSet.add('WÎHKWÊNTÔWIN');
    coreNameSet.add('WIHKWENTOWIN');
    coreNameSet.add('OLIVER');

    const cityPlanClassByNum = new Map<string, { cls: string; cnt: number }>();
    const cityPlanClassByName = new Map<string, { cls: string; cnt: number }>();
    for (const row of Array.isArray(rawDevPermitsClass) ? rawDevPermitsClass : []) {
      const cls = String(row.neighbourhood_classification || '').split(',')[0].trim();
      if (!cls) continue;
      const cnt = Number(row.count || 0);
      const idVal = String(row.neighbourhood_id || '').trim();
      const nmVal = String(row.neighbourhood || '').trim().toUpperCase();
      if (idVal && !idVal.includes(',')) {
        const prev = cityPlanClassByNum.get(idVal);
        if (!prev || cnt > prev.cnt) cityPlanClassByNum.set(idVal, { cls, cnt });
      }
      if (nmVal && !nmVal.includes(',')) {
        const prev = cityPlanClassByName.get(nmVal);
        if (!prev || cnt > prev.cnt) cityPlanClassByName.set(nmVal, { cls, cnt });
      }
    }

    const neighbourhoods: NeighbourhoodSummary[] = [];
    const wardNbhdCounts = new Map<string, number>();

    for (const row of rawNbhds) {
      const rings = extractOuterRingsLatLng(row.geometry_multipolygon);
      if (rings.length === 0) continue;

      const rawName = String(row.name || '').trim();
      const rawUpper = rawName.toUpperCase();
      const descriptiveName = String(row.descriptive_name || rawName).trim();
      const number = String(row.neighbourhood_number || row.name || '').trim();
      const wardName = String(row.civic_ward_name || 'Unassigned').trim();
      const district = String(row.district || '').trim();
      const isMature = matureSet.has(rawUpper) || matureNumSet.has(number);
      const isCore =
        coreNameSet.has(rawUpper) ||
        coreNameSet.has(descriptiveName.toUpperCase()) ||
        number === '1151';
      const cpClass =
        (cityPlanClassByNum.get(number) || cityPlanClassByName.get(rawUpper))?.cls || '';
      let neighbourhoodCategory: string;
      if (isCore) {
        neighbourhoodCategory = 'Core Neighbourhood';
      } else if (isMature) {
        neighbourhoodCategory = 'Mature Neighbourhood';
      } else if (cpClass === 'Redeveloping') {
        neighbourhoodCategory = 'Established Neighbourhood';
      } else if (cpClass === 'Developing') {
        neighbourhoodCategory = 'Developing Neighbourhood';
      } else if (cpClass === 'Future Growth Area') {
        neighbourhoodCategory = 'Future Growth Area';
      } else if (cpClass === 'Industrial') {
        neighbourhoodCategory = 'Industrial';
      } else if (cpClass === 'River Valley') {
        neighbourhoodCategory = 'River Valley';
      } else if (cpClass.startsWith('TUC')) {
        neighbourhoodCategory = 'Transportation Utility Corridor';
      } else {
        neighbourhoodCategory = 'Developing Neighbourhood';
      }
      const { bbox, centroid } = computeBBoxFromRings(rings);

      const nbhdStations = parsedStations.filter(
        (st) =>
          st.lat >= bbox.minLat &&
          st.lat <= bbox.maxLat &&
          st.lng >= bbox.minLng &&
          st.lng <= bbox.maxLng &&
          pointInMultiRings([st.lat, st.lng], rings)
      );

      wardNbhdCounts.set(wardName, (wardNbhdCounts.get(wardName) || 0) + 1);

      neighbourhoods.push({
        id: number || rawName.toLowerCase().replace(/\s+/g, '-'),
        number,
        name: rawName,
        descriptiveName,
        wardName,
        district,
        isMature,
        neighbourhoodCategory,
        bbox,
        centroid,
        rings,
        trafficVolume: summarizeTrafficStations(nbhdStations),
        census2021: buildNbhdCensusSummary(
          number,
          rawName,
          descriptiveName,
          rings,
          bbox,
          centroid
        ),
      });
    }

    neighbourhoods.sort((a, b) => a.descriptiveName.localeCompare(b.descriptiveName));

    // =========================================================================
    // 7-VARIABLE COMPOSITE CAR OWNERSHIP MODEL (2021 CANADIAN CENSUS)
    // =========================================================================
    const V_MIN = 0.30; // Dense core high-rise floor (Edmonton CMA)
    const V_MAX = 1.05; // Outer suburban ceiling (Edmonton CMA)
    const REQUIRED_LF_MODEL_CODES = [
      '242',
      '297',
      '298',
      '358',
      '360',
      '2567',
      '2573',
      '2575',
      '2576',
      '2581',
    ];

    interface ModelCandidate {
      nbhd: NeighbourhoodSummary;
      pop15Plus: number;
      occStructTot: number;
      usualWorkplaceTotal: number;
      D: number; // 1. Car Driver Share
      rawL: number; // Un-raked Long-Commute Share 15km+
      L: number; // 2. Long-Commute Share 15km+
      G: number; // 3. Ground-Oriented Dwelling Share
      O: number; // 4. Homeownership Rate
      I: number; // 5. Log Adult-Equivalized Income
      B: number; // 6. Shelter Cost Burden 30%+ (0..1)
      S: number; // 7. Vehicle-Sharing Drag (Passenger Share)
      rawIndex: number;
      score: number;
      vAdult: number;
      estTotalCars: number;
      estCarsPerHh: number;
    }

    const modelCandidates: ModelCandidate[] = [];
    let excludedLowPopOrNonResCount = 0;
    let excludedSuppressedCount = 0;
    const excludedSuppressedNames: string[] = [];

    for (const nb of neighbourhoods) {
      const rec = resolveCensusRec(nb.number, nb.name, nb.descriptiveName);
      if (!rec) {
        excludedLowPopOrNonResCount++;
        continue;
      }
      const totalPop = rec.popEg3i ?? rec.shortFormCodes['1'] ?? 0;
      if (totalPop < 100) {
        excludedLowPopOrNonResCount++;
        continue;
      }

      const hasSuppression = REQUIRED_LF_MODEL_CODES.some(
        (c) => rec.suppressedLongFormCodes.has(c) || rec.longFormCodes[c] === undefined
      );
      if (hasSuppression) {
        excludedSuppressedCount++;
        excludedSuppressedNames.push(nb.descriptiveName);
        continue;
      }

      const pop15Plus =
        rec.shortFormCodes['51'] ??
        (rec.shortFormCodes['6'] ?? 0) + (rec.shortFormCodes['17'] ?? 0);
      const avgHhSize =
        rec.shortFormCodes['49'] !== undefined && rec.shortFormCodes['49'] > 0
          ? rec.shortFormCodes['49']
          : (rec.shortFormCodes['43'] ?? 0) > 0 && (rec.shortFormCodes['50'] ?? 0) > 0
          ? rec.shortFormCodes['50'] / rec.shortFormCodes['43']
          : 0;
      const occStructTot = rec.shortFormCodes['34'] ?? 0;
      const totMode = rec.longFormCodes['2573'] ?? 0;
      const totDist = rec.longFormCodes['2567'] ?? 0;
      const totTenure = rec.longFormCodes['297'] ?? 0;
      const totShelter = rec.longFormCodes['358'] ?? 0;
      const medInc = rec.longFormCodes['242'] ?? 0;

      if (
        pop15Plus <= 0 ||
        avgHhSize <= 0 ||
        occStructTot <= 0 ||
        totMode <= 0 ||
        totDist <= 0 ||
        totTenure <= 0 ||
        totShelter <= 0 ||
        medInc <= 0
      ) {
        excludedSuppressedCount++;
        excludedSuppressedNames.push(nb.descriptiveName);
        continue;
      }

      // 1. Car Driver Share (D_i)
      const D = Math.min(1, Math.max(0, rec.longFormCodes['2575'] / totMode));

      // 2. Long-Commute Share 15km+ (L_i) calibrated with StatCan 98-10-0461-01 + out-of-CSD flows
      const d2 = rec.longFormCodes['2582'] ?? 0;
      const d3 = rec.longFormCodes['2583'] ?? 0;
      const d4 = rec.longFormCodes['2584'] ?? 0;
      const d5 = rec.longFormCodes['2585'] ?? 0;
      const d6 = rec.longFormCodes['2586'] ?? 0;
      const durSum = d2 + d3 + d4 + d5 + d6;
      const durRate15 =
        durSum > 0
          ? (d2 * statCanCommute.durShare15KmPlus[2] +
              d3 * statCanCommute.durShare15KmPlus[3] +
              d4 * statCanCommute.durShare15KmPlus[4] +
              d5 * statCanCommute.durShare15KmPlus[5] +
              d6 * statCanCommute.durShare15KmPlus[6]) /
            durSum
          : statCanCommute.modeShare15KmPlus.all;

      const carMode = rec.longFormCodes['2574'] ?? 0;
      const transitMode = rec.longFormCodes['2577'] ?? 0;
      const activeMode = (rec.longFormCodes['2578'] ?? 0) + (rec.longFormCodes['2579'] ?? 0);
      const otherMode = rec.longFormCodes['2580'] ?? 0;
      const modeRate15 =
        (carMode * statCanCommute.modeShare15KmPlus.carTruckVan +
          transitMode * statCanCommute.modeShare15KmPlus.publicTransit +
          activeMode * statCanCommute.modeShare15KmPlus.activeTransport +
          otherMode * statCanCommute.modeShare15KmPlus.otherMethod) /
        totMode;

      const outCsdFloor =
        ((rec.longFormCodes['2570'] ?? 0) * 0.7 +
          (rec.longFormCodes['2571'] ?? 0) +
          (rec.longFormCodes['2572'] ?? 0)) /
        totDist;
      const baseAll15 = Math.max(0.01, statCanCommute.modeShare15KmPlus.all);
      const rawL = Math.min(0.95, Math.max(outCsdFloor, (durRate15 * modeRate15) / baseAll15));

      // 3. Ground-Oriented Dwelling Share (G_i) — clamped to [0, 1] for StatCan base-5 rounding
      const groundDwellings =
        (rec.shortFormCodes['35'] ?? 0) +
        (rec.shortFormCodes['36'] ?? 0) +
        (rec.shortFormCodes['37'] ?? 0);
      const G = Math.min(1, Math.max(0, groundDwellings / occStructTot));

      // 4. Homeownership Rate (O_i) — clamped to [0, 1] for StatCan base-5 rounding
      const O = Math.min(1, Math.max(0, rec.longFormCodes['298'] / totTenure));

      // 5. Log Adult-Equivalized Income (I_i)
      const adultEqScale = avgHhSize * (pop15Plus / totalPop);
      const I = Math.log(medInc / adultEqScale);

      // 6. Shelter Cost Burden 30%+ (B_i, decimal 0.00..1.00)
      const B = Math.min(1, Math.max(0, rec.longFormCodes['360'] / totShelter));

      // 7. Vehicle-Sharing Drag (S_i)
      const S = Math.min(1, Math.max(0, rec.longFormCodes['2576'] / totMode));

      modelCandidates.push({
        nbhd: nb,
        pop15Plus,
        occStructTot,
        usualWorkplaceTotal: totDist,
        D,
        rawL,
        L: rawL,
        G,
        O,
        I,
        B,
        S,
        rawIndex: 0,
        score: 0,
        vAdult: 0,
        estTotalCars: 0,
        estCarsPerHh: 0,
      });
    }

    // Rake rawL so commuter-weighted citywide 15km+ share matches StatCan Table 98-10-0461-01
    const sumRawLWeighted = modelCandidates.reduce(
      (acc, c) => acc + c.rawL * c.usualWorkplaceTotal,
      0
    );
    const sumUsualWork = modelCandidates.reduce((acc, c) => acc + c.usualWorkplaceTotal, 0);
    const targetCityL = statCanCommute.modeShare15KmPlus.all || 0.1787;
    const rakeFactorL =
      sumRawLWeighted > 0 && sumUsualWork > 0
        ? (targetCityL * sumUsualWork) / sumRawLWeighted
        : 1;
    for (const c of modelCandidates) {
      c.L = Math.min(0.95, Math.max(0, c.rawL * rakeFactorL));
    }

    let carOwnershipModelSummary: CarOwnershipModelCitySummary | null = null;
    if (modelCandidates.length > 0) {
      const minMaxOf = (getter: (c: ModelCandidate) => number) => {
        let mn = Infinity;
        let mx = -Infinity;
        for (const item of modelCandidates) {
          const val = getter(item);
          if (val < mn) mn = val;
          if (val > mx) mx = val;
        }
        return { min: mn, span: mx - mn > 1e-12 ? mx - mn : 1 };
      };

      const mmD = minMaxOf((c) => c.D);
      const mmL = minMaxOf((c) => c.L);
      const mmG = minMaxOf((c) => c.G);
      const mmO = minMaxOf((c) => c.O);
      const mmI = minMaxOf((c) => c.I);
      const mmB = minMaxOf((c) => c.B);
      const mmS = minMaxOf((c) => c.S);

      let rawMin = Infinity;
      let rawMax = -Infinity;
      for (const c of modelCandidates) {
        const dStar = (c.D - mmD.min) / mmD.span;
        const lStar = (c.L - mmL.min) / mmL.span;
        const gStar = (c.G - mmG.min) / mmG.span;
        const oStar = (c.O - mmO.min) / mmO.span;
        const iStar = (c.I - mmI.min) / mmI.span;
        const bStar = (c.B - mmB.min) / mmB.span;
        const sStar = (c.S - mmS.min) / mmS.span;

        c.rawIndex =
          100 *
          (0.25 * dStar +
            0.15 * lStar +
            0.2 * gStar +
            0.15 * oStar +
            0.15 * iStar -
            0.06 * bStar -
            0.04 * sStar);
        if (c.rawIndex < rawMin) rawMin = c.rawIndex;
        if (c.rawIndex > rawMax) rawMax = c.rawIndex;
      }

      const rawSpan = rawMax - rawMin > 1e-12 ? rawMax - rawMin : 1;
      for (const c of modelCandidates) {
        c.score = ((c.rawIndex - rawMin) / rawSpan) * 100;
        c.vAdult = V_MIN + (c.score / 100) * (V_MAX - V_MIN);
        c.estTotalCars = Math.round(c.vAdult * c.pop15Plus);
        c.estCarsPerHh = c.occStructTot > 0 ? c.estTotalCars / c.occStructTot : 0;
      }

      // Sort highest to lowest Est. Cars / Adult and assign Rank 1..N
      const ranked = [...modelCandidates].sort(
        (a, b) =>
          b.vAdult - a.vAdult ||
          b.rawIndex - a.rawIndex ||
          b.estTotalCars - a.estTotalCars ||
          a.nbhd.descriptiveName.localeCompare(b.nbhd.descriptiveName)
      );

      let cityPop15Plus = 0;
      let cityOccDwellings = 0;
      let cityEstTotalCars = 0;
      const includedCount = ranked.length;

      ranked.forEach((c, idx) => {
        cityPop15Plus += c.pop15Plus;
        cityOccDwellings += c.occStructTot;
        cityEstTotalCars += c.estTotalCars;

        if (c.nbhd.census2021) {
          c.nbhd.census2021.carOwnership = {
            rank: idx + 1,
            includedCount,
            pop15Plus: c.pop15Plus,
            occupiedPrivateDwellings: c.occStructTot,
            driverPct: Number((c.D * 100).toFixed(1)),
            longCommute15KmPlusPct: Number((c.L * 100).toFixed(1)),
            groundDwellingPct: Number((c.G * 100).toFixed(1)),
            ownerPct: Number((c.O * 100).toFixed(1)),
            logAdultEqIncome: Number(c.I.toFixed(4)),
            shelterBurden30Pct: Number((c.B * 100).toFixed(1)),
            passengerPct: Number((c.S * 100).toFixed(1)),
            rawIndex: Number(c.rawIndex.toFixed(2)),
            compositeScore: Number(c.score.toFixed(1)),
            estCarsPerAdult: Number(c.vAdult.toFixed(2)),
            estTotalCars: c.estTotalCars,
            estCarsPerHousehold: Number(c.estCarsPerHh.toFixed(2)),
          };
        }
      });

      carOwnershipModelSummary = {
        vMin: V_MIN,
        vMax: V_MAX,
        totalNeighbourhoodsEvaluated: neighbourhoods.length,
        includedCount,
        excludedCount: excludedLowPopOrNonResCount + excludedSuppressedCount,
        excludedLowPopOrNonResCount,
        excludedSuppressedCount,
        excludedSuppressedNames,
        citywidePop15Plus: cityPop15Plus,
        citywideOccupiedDwellings: cityOccDwellings,
        citywideEstTotalCars: cityEstTotalCars,
        citywideAvgCarsPerAdult:
          cityPop15Plus > 0 ? Number((cityEstTotalCars / cityPop15Plus).toFixed(2)) : 0,
        citywideAvgCarsPerHousehold:
          cityOccDwellings > 0 ? Number((cityEstTotalCars / cityOccDwellings).toFixed(2)) : 0,
      };
    }

    // =========================================================================
    // PROPERTY ASSESSMENT GARAGE & SECONDARY SUITE PARKING PRESSURE (q7d6-ambg)
    // =========================================================================
    interface GarageCandidate {
      nbhd: NeighbourhoodSummary;
      totalResParcels: number;
      parcelsWithGarage: number;
      legalSuites: number;
      suitesNoGarage: number;
      garageCoveragePct: number;
      suitePenetrationPct: number;
      ungaragedSuitePct: number;
      effectiveHouseholds: number;
      householdsPerGarage: number | null;
      typology: GarageSuiteTypology;
    }

    const garageCandidates: GarageCandidate[] = [];
    let excludedZeroParcelTractCount = 0;
    let excludedUnder50ParcelCount = 0;

    for (const nb of neighbourhoods) {
      const nKey = normNbhdNum(nb.number);
      const aliasKey = CENSUS_2021_NUM_ALIASES[nKey];
      const accum =
        (nKey ? rawPropertyGarageSuite.byNbhdId.get(nKey) : undefined) ||
        (aliasKey ? rawPropertyGarageSuite.byNbhdId.get(aliasKey) : undefined);

      if (!accum || accum.totalResParcels === 0) {
        excludedZeroParcelTractCount++;
        continue;
      }
      if (accum.totalResParcels < 50) {
        excludedUnder50ParcelCount++;
        continue;
      }

      const totalResParcels = accum.totalResParcels;
      const parcelsWithGarage = accum.parcelsWithGarage;
      const legalSuites = accum.legalSuites;
      const suitesNoGarage = accum.suitesNoGarage;

      const garageCoveragePct = Number(((parcelsWithGarage / totalResParcels) * 100).toFixed(1));
      const suitePenetrationPct = Number(((legalSuites / totalResParcels) * 100).toFixed(1));
      const ungaragedSuitePct = Number(((suitesNoGarage / totalResParcels) * 100).toFixed(1));
      const effectiveHouseholds = totalResParcels + legalSuites;
      const householdsPerGarage =
        parcelsWithGarage > 0
          ? Number((effectiveHouseholds / parcelsWithGarage).toFixed(2))
          : null;

      const typology = classifyGarageSuiteTypology({
        legalSuites,
        suitePenetrationPct,
        ungaragedSuitePct,
        householdsPerGarage,
      });

      garageCandidates.push({
        nbhd: nb,
        totalResParcels,
        parcelsWithGarage,
        legalSuites,
        suitesNoGarage,
        garageCoveragePct,
        suitePenetrationPct,
        ungaragedSuitePct,
        effectiveHouseholds,
        householdsPerGarage,
        typology,
      });
    }

    // Rank highest to lowest suites_no_garage, breaking ties by Suite_Penetration_Pct descending
    garageCandidates.sort((a, b) => {
      if (b.suitesNoGarage !== a.suitesNoGarage) {
        return b.suitesNoGarage - a.suitesNoGarage;
      }
      if (b.suitePenetrationPct !== a.suitePenetrationPct) {
        return b.suitePenetrationPct - a.suitePenetrationPct;
      }
      const hA = a.householdsPerGarage ?? 999;
      const hB = b.householdsPerGarage ?? 999;
      if (hB !== hA) return hB - hA;
      return a.nbhd.descriptiveName.localeCompare(b.nbhd.descriptiveName);
    });

    const typologyCounts: Record<GarageSuiteTypology, number> = {
      'High-Volume Greenfield Suite Zone': 0,
      'Acute Curb-Spillover Core/Transit Zone': 0,
      'Moderate Infill / Transitional Zone': 0,
      'Low-Density Single-Household Zone': 0,
    };

    let cityResParcels = 0;
    let cityGaragedParcels = 0;
    let cityLegalSuites = 0;
    let citySuitesNoGarage = 0;
    const garageIncludedCount = garageCandidates.length;

    garageCandidates.forEach((c, idx) => {
      cityResParcels += c.totalResParcels;
      cityGaragedParcels += c.parcelsWithGarage;
      cityLegalSuites += c.legalSuites;
      citySuitesNoGarage += c.suitesNoGarage;
      typologyCounts[c.typology]++;

      c.nbhd.garageSuite = {
        rank: idx + 1,
        includedCount: garageIncludedCount,
        totalResParcels: c.totalResParcels,
        legalSuites: c.legalSuites,
        suitesNoGarage: c.suitesNoGarage,
        parcelsWithGarage: c.parcelsWithGarage,
        garageCoveragePct: c.garageCoveragePct,
        suitePenetrationPct: c.suitePenetrationPct,
        ungaragedSuitePct: c.ungaragedSuitePct,
        effectiveHouseholds: c.effectiveHouseholds,
        householdsPerGarage: c.householdsPerGarage,
        typology: c.typology,
        analyticalBriefing: buildGarageSuiteAnalyticalBriefing({
          suitesNoGarage: c.suitesNoGarage,
          ungaragedSuitePct: c.ungaragedSuitePct,
          legalSuites: c.legalSuites,
          suitePenetrationPct: c.suitePenetrationPct,
          householdsPerGarage: c.householdsPerGarage,
          typology: c.typology,
        }),
      };
    });

    const cityEffHouseholds = cityResParcels + cityLegalSuites;
    const garageSuiteModelSummary: GarageSuiteCitySummary = {
      totalMunicipalNeighbourhoods: neighbourhoods.length,
      totalAssessmentTractsEvaluated:
        rawPropertyGarageSuite.byNbhdId.size + rawPropertyGarageSuite.excludedNullNbhdTractCount,
      includedCount: garageIncludedCount,
      excludedMunicipalCount: neighbourhoods.length - garageIncludedCount,
      excludedZeroParcelTractCount: Math.max(
        0,
        excludedZeroParcelTractCount - rawPropertyGarageSuite.excludedNullNbhdTractCount
      ),
      excludedUnder50ParcelCount,
      excludedNullNeighbourhoodIdTractCount: rawPropertyGarageSuite.excludedNullNbhdTractCount,
      excludedNullNeighbourhoodIdRecordCount: rawPropertyGarageSuite.excludedNullNbhdRecordCount,
      excludedSmallGrossAreaRecordCount: rawPropertyGarageSuite.excludedSmallGrossAreaRecordCount,
      citywideResParcels: cityResParcels,
      citywideParcelsWithGarage: cityGaragedParcels,
      citywideLegalSuites: cityLegalSuites,
      citywideSuitesNoGarage: citySuitesNoGarage,
      citywideSuitePenetrationPct:
        cityResParcels > 0 ? Number(((cityLegalSuites / cityResParcels) * 100).toFixed(1)) : 0,
      citywideUngaragedSuitePct:
        cityResParcels > 0 ? Number(((citySuitesNoGarage / cityResParcels) * 100).toFixed(1)) : 0,
      citywideEffectiveHouseholds: cityEffHouseholds,
      citywideHouseholdsPerGarage:
        cityGaragedParcels > 0
          ? Number((cityEffHouseholds / cityGaragedParcels).toFixed(2))
          : 0,
      typologyCounts,
    };

    const summarizeWardGarageSuite = (wardNameTarget: string): PropertyGarageSuiteSummary | null => {
      const wardNbhds = neighbourhoods.filter(
        (n) => n.wardName.toLowerCase() === wardNameTarget.toLowerCase() && n.garageSuite != null
      );
      if (wardNbhds.length === 0) return null;

      let totalResParcels = 0;
      let parcelsWithGarage = 0;
      let legalSuites = 0;
      let suitesNoGarage = 0;
      for (const n of wardNbhds) {
        const gs = n.garageSuite!;
        totalResParcels += gs.totalResParcels;
        parcelsWithGarage += gs.parcelsWithGarage;
        legalSuites += gs.legalSuites;
        suitesNoGarage += gs.suitesNoGarage;
      }
      if (totalResParcels === 0) return null;

      const garageCoveragePct = Number(((parcelsWithGarage / totalResParcels) * 100).toFixed(1));
      const suitePenetrationPct = Number(((legalSuites / totalResParcels) * 100).toFixed(1));
      const ungaragedSuitePct = Number(((suitesNoGarage / totalResParcels) * 100).toFixed(1));
      const effectiveHouseholds = totalResParcels + legalSuites;
      const householdsPerGarage =
        parcelsWithGarage > 0
          ? Number((effectiveHouseholds / parcelsWithGarage).toFixed(2))
          : null;
      const typology = classifyGarageSuiteTypology({
        legalSuites,
        suitePenetrationPct,
        ungaragedSuitePct,
        householdsPerGarage,
      });

      return {
        rank: null,
        includedCount: garageIncludedCount,
        totalResParcels,
        legalSuites,
        suitesNoGarage,
        parcelsWithGarage,
        garageCoveragePct,
        suitePenetrationPct,
        ungaragedSuitePct,
        effectiveHouseholds,
        householdsPerGarage,
        typology,
      };
    };

    const summarizeWardCensus = (wardNameTarget: string): Census2021Summary | null => {
      const wardNbhdsWithCensus = neighbourhoods.filter(
        (n) => n.wardName.toLowerCase() === wardNameTarget.toLowerCase() && n.census2021 != null
      );
      if (wardNbhdsWithCensus.length === 0) return null;

      let totalPopulation = 0;
      let wardPop15Plus = 0;
      let workingAge15To64 = 0;
      let privateHouseholds100Pct = 0;
      let personsInPrivateHouseholds = 0;
      let adults15PlusInHouseholds = 0;
      let weightedIncomeNumer = 0;
      let weightedIncomeDenom = 0;
      let weightedAfterTaxNumer = 0;
      let weightedAfterTaxDenom = 0;
      let incomeSampleHouseholds = 0;
      let tenureTotalHouseholds = 0;
      let ownerHouseholds = 0;
      let renterHouseholds = 0;
      let shelterEvaluatedHouseholds = 0;
      let spending30PctPlusHouseholds = 0;

      let occupiedByStructuralTypeTotal = 0;
      const wardStructuralTypes: CensusDwellingStructuralTypes = {
        singleDetached: 0,
        semiDetached: 0,
        rowHouse: 0,
        apartmentDuplex: 0,
        apartmentUnder5Storeys: 0,
        apartment5PlusStoreys: 0,
        otherSingleAttached: 0,
        movableDwelling: 0,
      };
      let wardTotalPrivateDwellings = 0;
      let wardOccupiedByUsualResidents = 0;
      let hasAnyWardDwellings = false;

      let wardCarPop15Plus = 0;
      let wardCarOccDwellings = 0;
      let wardEstTotalCars = 0;
      let wardWeightedScoreNumer = 0;
      let wardWeightedLongCommuteNumer = 0;
      let hasAnyWardCarModel = false;

      let totalCommuters = 0;
      let usualPlaceOfWork = 0;
      let durationUnder15Min = 0;
      let duration15To29Min = 0;
      let duration30To44Min = 0;
      let duration45To59Min = 0;
      let duration60PlusMin = 0;
      let weightedCommuteDistNumer = 0;
      let weightedCommuteDistDenom = 0;
      let weightedCommuteDurNumer = 0;
      let weightedCommuteDurDenom = 0;
      let carTruckVanTotal = 0;
      let driver = 0;
      let passenger = 0;
      let publicTransit = 0;
      let walked = 0;
      let bicycle = 0;
      let otherMethod = 0;
      let hasAnyCommuting = false;

      for (const n of wardNbhdsWithCensus) {
        const c = n.census2021!;
        const h = c.household;
        totalPopulation += c.totalPopulation;
        wardPop15Plus += c.pop15Plus ?? h.adults15PlusInHouseholds;
        workingAge15To64 += c.workingAge15To64;
        privateHouseholds100Pct += h.privateHouseholds100Pct;
        personsInPrivateHouseholds += h.personsInPrivateHouseholds;
        adults15PlusInHouseholds += h.adults15PlusInHouseholds;
        incomeSampleHouseholds += h.incomeSampleHouseholds;
        tenureTotalHouseholds += h.tenureTotalHouseholds;
        ownerHouseholds += h.ownerHouseholds;
        renterHouseholds += h.renterHouseholds;
        shelterEvaluatedHouseholds += h.shelterEvaluatedHouseholds;
        spending30PctPlusHouseholds += h.spending30PctPlusHouseholds;

        if (c.dwellings) {
          occupiedByStructuralTypeTotal += c.dwellings.occupiedByStructuralTypeTotal;
          wardStructuralTypes.singleDetached += c.dwellings.structuralTypes.singleDetached;
          wardStructuralTypes.semiDetached += c.dwellings.structuralTypes.semiDetached;
          wardStructuralTypes.rowHouse += c.dwellings.structuralTypes.rowHouse;
          wardStructuralTypes.apartmentDuplex += c.dwellings.structuralTypes.apartmentDuplex;
          wardStructuralTypes.apartmentUnder5Storeys +=
            c.dwellings.structuralTypes.apartmentUnder5Storeys;
          wardStructuralTypes.apartment5PlusStoreys +=
            c.dwellings.structuralTypes.apartment5PlusStoreys;
          wardStructuralTypes.otherSingleAttached +=
            c.dwellings.structuralTypes.otherSingleAttached;
          wardStructuralTypes.movableDwelling += c.dwellings.structuralTypes.movableDwelling;
          if (
            c.dwellings.totalPrivateDwellings != null &&
            c.dwellings.occupiedByUsualResidents != null
          ) {
            hasAnyWardDwellings = true;
            wardTotalPrivateDwellings += c.dwellings.totalPrivateDwellings;
            wardOccupiedByUsualResidents += c.dwellings.occupiedByUsualResidents;
          }
        }

        if (c.carOwnership) {
          hasAnyWardCarModel = true;
          wardCarPop15Plus += c.carOwnership.pop15Plus;
          wardCarOccDwellings += c.carOwnership.occupiedPrivateDwellings;
          wardEstTotalCars += c.carOwnership.estTotalCars;
          if (c.carOwnership.compositeScore != null) {
            wardWeightedScoreNumer += c.carOwnership.compositeScore * c.carOwnership.pop15Plus;
          }
          wardWeightedLongCommuteNumer +=
            c.carOwnership.longCommute15KmPlusPct * c.carOwnership.pop15Plus;
        }

        const hhWeight = h.incomeSampleHouseholds || h.privateHouseholds100Pct;
        if (h.medianHouseholdIncome != null && hhWeight > 0) {
          weightedIncomeNumer += h.medianHouseholdIncome * hhWeight;
          weightedIncomeDenom += hhWeight;
        }
        if (h.medianAfterTaxHouseholdIncome != null && hhWeight > 0) {
          weightedAfterTaxNumer += h.medianAfterTaxHouseholdIncome * hhWeight;
          weightedAfterTaxDenom += hhWeight;
        }

        if (c.commuting) {
          hasAnyCommuting = true;
          totalCommuters += c.commuting.totalCommuters;
          usualPlaceOfWork += c.commuting.usualPlaceOfWork ?? 0;
          durationUnder15Min += c.commuting.durationUnder15Min ?? 0;
          duration15To29Min += c.commuting.duration15To29Min ?? 0;
          duration30To44Min += c.commuting.duration30To44Min ?? 0;
          duration45To59Min += c.commuting.duration45To59Min ?? 0;
          duration60PlusMin += c.commuting.duration60PlusMin ?? 0;
          const cmWeight = c.commuting.usualPlaceOfWork || c.commuting.totalCommuters;
          if (c.commuting.avgCommuteDistanceKm != null && cmWeight > 0) {
            weightedCommuteDistNumer += c.commuting.avgCommuteDistanceKm * cmWeight;
            weightedCommuteDistDenom += cmWeight;
          }
          if (c.commuting.avgCommuteDurationMin != null && c.commuting.totalCommuters > 0) {
            weightedCommuteDurNumer +=
              c.commuting.avgCommuteDurationMin * c.commuting.totalCommuters;
            weightedCommuteDurDenom += c.commuting.totalCommuters;
          }
          carTruckVanTotal += c.commuting.carTruckVanTotal;
          driver += c.commuting.driver;
          passenger += c.commuting.passenger;
          publicTransit += c.commuting.publicTransit;
          walked += c.commuting.walked;
          bicycle += c.commuting.bicycle;
          otherMethod += c.commuting.otherMethod;
        }
      }

      const workingAgeSharePct =
        totalPopulation > 0
          ? Math.min(100, Number(((workingAge15To64 / totalPopulation) * 100).toFixed(1)))
          : 0;

      const household: CensusHousingAndHouseholdSummary = {
        privateHouseholds100Pct,
        personsInPrivateHouseholds,
        adults15PlusInHouseholds,
        avgAdultsPerHousehold:
          privateHouseholds100Pct > 0
            ? Number((adults15PlusInHouseholds / privateHouseholds100Pct).toFixed(2))
            : null,
        avgHouseholdSize:
          privateHouseholds100Pct > 0 && personsInPrivateHouseholds > 0
            ? Number((personsInPrivateHouseholds / privateHouseholds100Pct).toFixed(2))
            : null,
        medianHouseholdIncome:
          weightedIncomeDenom > 0
            ? Math.round(weightedIncomeNumer / weightedIncomeDenom / 100) * 100
            : null,
        medianAfterTaxHouseholdIncome:
          weightedAfterTaxDenom > 0
            ? Math.round(weightedAfterTaxNumer / weightedAfterTaxDenom / 100) * 100
            : null,
        incomeSampleHouseholds,
        tenureTotalHouseholds,
        ownerHouseholds,
        renterHouseholds,
        ownerPct:
          tenureTotalHouseholds > 0
            ? Math.min(100, Number(((ownerHouseholds / tenureTotalHouseholds) * 100).toFixed(1)))
            : null,
        renterPct:
          tenureTotalHouseholds > 0
            ? Math.min(100, Number(((renterHouseholds / tenureTotalHouseholds) * 100).toFixed(1)))
            : null,
        shelterEvaluatedHouseholds,
        spending30PctPlusHouseholds,
        spending30PctPlusPct:
          shelterEvaluatedHouseholds > 0
            ? Math.min(
                100,
                Number(
                  ((spending30PctPlusHouseholds / shelterEvaluatedHouseholds) * 100).toFixed(1)
                )
              )
            : null,
      };

      const wardUnoccupied = hasAnyWardDwellings
        ? Math.max(0, wardTotalPrivateDwellings - wardOccupiedByUsualResidents)
        : null;
      const wardVacancyPct =
        hasAnyWardDwellings && wardTotalPrivateDwellings > 0 && wardUnoccupied != null
          ? Number(((wardUnoccupied / wardTotalPrivateDwellings) * 100).toFixed(1))
          : null;

      const wardGroundSum =
        wardStructuralTypes.singleDetached +
        wardStructuralTypes.semiDetached +
        wardStructuralTypes.rowHouse;

      const wardCarOwnership: CensusCarOwnershipEstimate | null =
        hasAnyWardCarModel && wardCarPop15Plus > 0 && wardCarOccDwellings > 0
          ? {
              rank: null,
              includedCount: carOwnershipModelSummary?.includedCount ?? 0,
              pop15Plus: wardCarPop15Plus,
              occupiedPrivateDwellings: wardCarOccDwellings,
              driverPct:
                totalCommuters > 0 ? Number(((driver / totalCommuters) * 100).toFixed(1)) : 0,
              longCommute15KmPlusPct: Number(
                (wardWeightedLongCommuteNumer / wardCarPop15Plus).toFixed(1)
              ),
              groundDwellingPct:
                occupiedByStructuralTypeTotal > 0
                  ? Number(((wardGroundSum / occupiedByStructuralTypeTotal) * 100).toFixed(1))
                  : 0,
              ownerPct: household.ownerPct ?? 0,
              logAdultEqIncome: null,
              shelterBurden30Pct: household.spending30PctPlusPct ?? 0,
              passengerPct:
                totalCommuters > 0 ? Number(((passenger / totalCommuters) * 100).toFixed(1)) : 0,
              rawIndex: null,
              compositeScore: Number((wardWeightedScoreNumer / wardCarPop15Plus).toFixed(1)),
              estCarsPerAdult: Number((wardEstTotalCars / wardCarPop15Plus).toFixed(2)),
              estTotalCars: wardEstTotalCars,
              estCarsPerHousehold: Number((wardEstTotalCars / wardCarOccDwellings).toFixed(2)),
            }
          : null;

      return {
        year: 2021,
        totalPopulation,
        pop15Plus: wardPop15Plus,
        workingAge15To64,
        workingAgeSharePct,
        household,
        dwellings: {
          occupiedByStructuralTypeTotal,
          structuralTypes: wardStructuralTypes,
          totalPrivateDwellings: hasAnyWardDwellings ? wardTotalPrivateDwellings : null,
          occupiedByUsualResidents: hasAnyWardDwellings ? wardOccupiedByUsualResidents : null,
          unoccupiedPrivateDwellings: wardUnoccupied,
          vacancyRatePct: wardVacancyPct,
          edmontonTotalPrivateDwellings: statCanDwellings.edmontonTotalPrivateDwellings,
          edmontonOccupiedByUsualResidents: statCanDwellings.edmontonOccupiedByUsualResidents,
          edmontonVacancyRatePct: statCanDwellings.edmontonVacancyRatePct,
        },
        carOwnership: wardCarOwnership,
        commuting: hasAnyCommuting
          ? {
              totalCommuters,
              usualPlaceOfWork,
              avgCommuteDistanceKm:
                weightedCommuteDistDenom > 0
                  ? Number((weightedCommuteDistNumer / weightedCommuteDistDenom).toFixed(1))
                  : null,
              avgCommuteDurationMin:
                weightedCommuteDurDenom > 0
                  ? Number((weightedCommuteDurNumer / weightedCommuteDurDenom).toFixed(1))
                  : null,
              durationUnder15Min,
              duration15To29Min,
              duration30To44Min,
              duration45To59Min,
              duration60PlusMin,
              carTruckVanTotal,
              driver,
              passenger,
              publicTransit,
              walked,
              bicycle,
              otherMethod,
            }
          : null,
        reportedNeighbourhoodCount: wardNbhdsWithCensus.length,
      };
    };

    const wards: WardSummary[] = [];
    for (const row of rawWards) {
      const rings = extractOuterRingsLatLng(row.geometry_multipolygon);
      if (rings.length === 0) continue;
      const name = String(row.name_1 || '').trim();
      const fullName = String(row.name_2 || `${name} Ward`).trim();
      const councillor = String(row.councillor || '').trim();
      const { bbox, centroid } = computeBBoxFromRings(rings);

      const wardStations = parsedStations.filter(
        (st) =>
          st.lat >= bbox.minLat &&
          st.lat <= bbox.maxLat &&
          st.lng >= bbox.minLng &&
          st.lng <= bbox.maxLng &&
          pointInMultiRings([st.lat, st.lng], rings)
      );

      wards.push({
        id: name.toLowerCase().replace(/\s+/g, '-'),
        name,
        fullName,
        councillor,
        neighbourhoodCount: wardNbhdCounts.get(name) || 0,
        bbox,
        centroid,
        rings,
        trafficVolume: summarizeTrafficStations(wardStations),
        census2021: summarizeWardCensus(name),
        garageSuite: summarizeWardGarageSuite(name),
      });
    }

    wards.sort((a, b) => a.name.localeCompare(b.name));

    const payload: DirectoryPayload = {
      wards,
      neighbourhoods,
      cityCommuteDistance: statCanCommute.summary,
      carOwnershipModel: carOwnershipModelSummary,
      garageSuiteModel: garageSuiteModelSummary,
      fetchedAt: new Date().toISOString(),
    };
    directoryCache = payload;
    directoryPromise = null;
    return payload;
  })();

  return directoryPromise;
}

function classifyRoadSegment(row: any): {
  isAlley: boolean;
  eligibleCategory: RoadClassCategory | null;
  functionalClass: string;
  exclusionReason?: string;
} {
  const cType = String(row.centerline_type || '').trim();
  const fClass = String(row.functional_class_code || '').trim();
  const segDesc = String(row.road_segment_type_description || '').trim();

  if (cType === 'Railway' || segDesc.toLowerCase().includes('rail')) {
    return {
      isAlley: false,
      eligibleCategory: null,
      functionalClass: fClass || cType,
      exclusionReason: 'Railway corridor',
    };
  }

  if (
    cType === 'Alley' ||
    fClass.toLowerCase().startsWith('alley') ||
    segDesc.toLowerCase().startsWith('alley')
  ) {
    return {
      isAlley: true,
      eligibleCategory: null,
      functionalClass: fClass || 'Alley',
      exclusionReason: 'Alley (no curbside parking)',
    };
  }

  const lowerClass = fClass.toLowerCase();
  const lowerDesc = segDesc.toLowerCase();

  if (lowerClass.includes('arterial') || lowerClass.includes('highway') || lowerDesc.includes('ramp')) {
    return {
      isAlley: false,
      eligibleCategory: null,
      functionalClass: fClass || segDesc,
      exclusionReason: 'Arterial / Highway classification',
    };
  }

  if (lowerClass.includes('private') || lowerClass.includes('industrial')) {
    return {
      isAlley: false,
      eligibleCategory: null,
      functionalClass: fClass || segDesc,
      exclusionReason: fClass || 'Private / Industrial road',
    };
  }

  if (lowerDesc.includes('service') || lowerClass.includes('service')) {
    return {
      isAlley: false,
      eligibleCategory: 'Service',
      functionalClass: fClass || 'Service Road',
    };
  }

  if (lowerClass.includes('collector')) {
    return {
      isAlley: false,
      eligibleCategory: 'Collector',
      functionalClass: fClass,
    };
  }

  if (lowerClass.includes('local') || cType === 'Road') {
    return {
      isAlley: false,
      eligibleCategory: 'Local',
      functionalClass: fClass || 'Local-Residential',
    };
  }

  return {
    isAlley: false,
    eligibleCategory: null,
    functionalClass: fClass || cType,
    exclusionReason: 'Non-curbside segment',
  };
}

function formatBlockLabel(row: any): string {
  const leftRange = String(row.address_range_left || '').trim();
  const rightRange = String(row.address_range_right || '').trim();
  const nums: number[] = [];

  for (const r of [leftRange, rightRange]) {
    if (!r || r === '-') continue;
    for (const part of r.split('-')) {
      const n = parseInt(part.trim(), 10);
      if (!Number.isNaN(n) && n > 0) nums.push(n);
    }
  }

  if (nums.length > 0) {
    const minAddr = Math.min(...nums);
    const maxAddr = Math.max(...nums);
    return minAddr === maxAddr ? `${minAddr} Block` : `${minAddr}–${maxAddr} Block`;
  }

  return `Segment ${String(row.centerlineid || '').replace('RD-', '')}`;
}

async function buildNeighbourhoodInventory(
  nbhd: NeighbourhoodSummary
): Promise<NeighbourhoodInventoryPayload> {
  const cached = inventoryCache.get(nbhd.id);
  if (cached) return cached;

  const existingJob = inFlightInventory.get(nbhd.id);
  if (existingJob) return existingJob;

  const job = (async (): Promise<NeighbourhoodInventoryPayload> => {
    const t0 = Date.now();
  // Expand bbox slightly (~60m) to catch perimeter collector streets, hydrants, and bus stops
  const padLat = 0.0006;
  const padLng = 0.001;
  const north = (nbhd.bbox.maxLat + padLat).toFixed(6);
  const south = (nbhd.bbox.minLat - padLat).toFixed(6);
  const west = (nbhd.bbox.minLng - padLng).toFixed(6);
  const east = (nbhd.bbox.maxLng + padLng).toFixed(6);

  const boxGeom = (col: string) => `within_box(${col}, ${north}, ${west}, ${south}, ${east})`;

  const [
    rawRoads,
    rawSpeeds,
    rawIntersections,
    rawHydrants,
    rawBusStops,
    rawParkingZones,
    rawCurbs,
    rawProperties,
    rawParcelTitles,
  ] = await Promise.all([
    fetchSocrataJson(DATASETS.ROAD_NETWORK, {
      $where: boxGeom('geometry'),
      $limit: '5000',
    }),
    fetchSocrataJson(DATASETS.SPEED_ZONES, {
      $where: boxGeom('geometry_line'),
      $limit: '3000',
    }),
    fetchSocrataJson(DATASETS.INTERSECTIONS, {
      $where: boxGeom('geometry'),
      $limit: '3000',
    }),
    fetchSocrataJson(DATASETS.FIRE_HYDRANTS, {
      $where: boxGeom('location'),
      $limit: '2500',
    }),
    fetchSocrataJson(DATASETS.ETS_BUS_STOPS, {
      $where: `stop_lat between ${south} and ${north} and stop_lon between ${west} and ${east}`,
      $limit: '1500',
    }),
    fetchSocrataJson(DATASETS.PARKING_ZONES, {
      $where: boxGeom('the_geom'),
      $limit: '1500',
    }),
    fetchSocrataJson(DATASETS.CURB_SIDEWALK, {
      $where: boxGeom('the_geom'),
      $limit: '8000',
    }),
    fetchSocrataJson(DATASETS.PROPERTY_INFO, {
      $where: boxGeom('point_location'),
      $select: 'account_number,house_number,street_name,zoning,lot_size,garage,latitude,longitude',
      $limit: '8000',
    }),
    fetchSocrataJson(DATASETS.PARCEL_TITLES, {
      $where: boxGeom('geometry_point'),
      $select: 'id,area,latitude,longitude',
      $limit: '8000',
    }),
  ]);

  // Parse Speed Zones for spatial matching
  const speedSegments: {
    streetUpper: string;
    speedKmh: number;
    typeLabel: string;
    coords: [number, number][];
    mid: [number, number];
  }[] = [];

  for (const sp of rawSpeeds) {
    const speedVal = parseInt(String(sp.speed || ''), 10);
    if (Number.isNaN(speedVal) || speedVal <= 0) continue;
    const lines = extractLineStringsLatLng(sp.geometry_line);
    for (const line of lines) {
      const mid = line[Math.floor(line.length / 2)];
      speedSegments.push({
        streetUpper: String(sp.street_name_full || sp.on_street || '').trim().toUpperCase(),
        speedKmh: speedVal,
        typeLabel: String(sp.type || 'BYLAW').trim(),
        coords: line,
        mid,
      });
    }
  }

  // Separate roads inside the neighbourhood polygon into Alleys, Excluded, and Candidate Roads
  const alleys: AlleySegment[] = [];
  const excludedRoads: ExcludedRoadSegment[] = [];
  const eligibleBlocks: RoadSegmentRaw[] = [];

  for (const row of rawRoads) {
    const lines = extractLineStringsLatLng(row.geometry);
    if (lines.length === 0) continue;
    const coords = lines[0];
    const lenM = polylineLengthMetres(coords);
    if (lenM < 8) continue;

    // Keep road if midpoint OR either endpoint falls inside neighbourhood polygon
    const midPt = pointAlongPolyline(coords, lenM / 2);
    const inPoly =
      pointInMultiRings(midPt, nbhd.rings) ||
      pointInMultiRings(coords[0], nbhd.rings) ||
      pointInMultiRings(coords[coords.length - 1], nbhd.rings);

    if (!inPoly) continue;

    const id = String(row.centerlineid || `RD-${eligibleBlocks.length}`);
    const streetName = String(
      row.street_name_full || row.street_name_full_abbrev || 'Unnamed Road'
    ).trim();
    const streetAbbrev = String(row.street_name_full_abbrev || streetName).trim();

    const cls = classifyRoadSegment(row);
    if (cls.isAlley) {
      alleys.push({ id, lengthM: lenM, coords });
      continue;
    }

    if (!cls.eligibleCategory) {
      excludedRoads.push({
        id,
        streetName,
        functionalClass: cls.functionalClass,
        speedLimitKmh: 60,
        reason: cls.exclusionReason || 'Excluded classification',
        coords,
      });
      continue;
    }

    // Match Speed Limit from Speed Zones (6vjs-shqe)
    const streetUpper = streetName.toUpperCase();
    let matchedSpeed: number | null = null;
    let speedSource = 'Edmonton Statutory Residential Default (40 km/h)';
    let bestSpeedDist = 26;

    for (const sp of speedSegments) {
      // Quick bounding filter
      if (Math.abs(sp.mid[0] - midPt[0]) > 0.004 || Math.abs(sp.mid[1] - midPt[1]) > 0.006) {
        continue;
      }
      const sameName =
        sp.streetUpper && streetUpper && sp.streetUpper === streetUpper;
      const proj = projectPointOntoPolyline(midPt, sp.coords);
      const effectiveDist = sameName ? proj.distanceM * 0.65 : proj.distanceM;
      if (effectiveDist < bestSpeedDist) {
        bestSpeedDist = effectiveDist;
        matchedSpeed = sp.speedKmh;
        speedSource = `Speed Zones (6vjs-shqe · ${sp.typeLabel})`;
      }
    }

    const finalSpeedKmh = matchedSpeed ?? 40;
    if (finalSpeedKmh > 40) {
      excludedRoads.push({
        id,
        streetName,
        functionalClass: cls.functionalClass,
        speedLimitKmh: finalSpeedKmh,
        reason: `Speed limit ${finalSpeedKmh} km/h (> 40 km/h threshold)`,
        coords,
      });
      continue;
    }

    const { leftSideCompass, rightSideCompass } = getCurbCompassLabels(coords);

    eligibleBlocks.push({
      id,
      streetName,
      streetAbbrev,
      blockLabel: formatBlockLabel(row),
      addressRangeLeft: String(row.address_range_left || '-'),
      addressRangeRight: String(row.address_range_right || '-'),
      functionalClass: cls.functionalClass,
      roadClassCategory: cls.eligibleCategory,
      speedLimitKmh: finalSpeedKmh,
      speedSource,
      hasRearAlleyLeft: false,
      hasRearAlleyRight: false,
      hasRearAlley: false,
      parcelCountLeft: 0,
      parcelCountRight: 0,
      curbCutCountLeft: 0,
      curbCutCountRight: 0,
      hasSidewalkLeft: false,
      hasSidewalkRight: false,
      lengthM: lenM,
      coords,
      leftSideCompass,
      rightSideCompass,
      features: [],
    });
  }

  const mapPoints: MapPointFeature[] = [];

  // Helper to find closest eligible block within maxDistM
  function findClosestBlock(
    pt: [number, number],
    maxDistM: number
  ): { block: RoadSegmentRaw; alongM: number; side: 'left' | 'right'; distM: number } | null {
    let best: {
      block: RoadSegmentRaw;
      alongM: number;
      side: 'left' | 'right';
      distM: number;
    } | null = null;

    for (const blk of eligibleBlocks) {
      const c0 = blk.coords[0];
      if (Math.abs(c0[0] - pt[0]) > 0.005 || Math.abs(c0[1] - pt[1]) > 0.008) continue;
      const proj = projectPointOntoPolyline(pt, blk.coords);
      if (proj.distanceM <= maxDistM && (!best || proj.distanceM < best.distM)) {
        best = {
          block: blk,
          alongM: proj.alongM,
          side: proj.side,
          distM: proj.distanceM,
        };
      }
    }
    return best;
  }

  // 1. Project Fire Hydrants (x4n2-2ke2) -> ±5m either direction
  let hydrantCountInPoly = 0;
  for (const h of rawHydrants) {
    const lat = Number(h.latitude);
    const lng = Number(h.longitude);
    if (Number.isNaN(lat) || Number.isNaN(lng)) continue;
    if (!pointInMultiRings([lat, lng], nbhd.rings)) continue;
    hydrantCountInPoly++;

    const label = `Hydrant #${h.hydrant_number || 'EPCOR'}`;
    mapPoints.push({
      id: `hyd-${h.hydrant_number || hydrantCountInPoly}`,
      type: 'hydrant',
      label,
      lat,
      lng,
      sourceDataset: 'Fire Hydrants (x4n2-2ke2)',
    });

    const match = findClosestBlock([lat, lng], 22);
    if (match) {
      match.block.features.push({
        id: `hyd-${h.hydrant_number || hydrantCountInPoly}`,
        type: 'hydrant',
        side: match.side,
        centerOffsetM: match.alongM,
        sourceDataset: 'x4n2-2ke2',
        label,
        lat,
        lng,
      });
    }
  }

  // 2. Project ETS Bus Stops (4vt2-8zrq) -> 30m curbside clearance
  let busStopCountInPoly = 0;
  for (const bs of rawBusStops) {
    const lat = Number(bs.stop_lat);
    const lng = Number(bs.stop_lon);
    if (Number.isNaN(lat) || Number.isNaN(lng)) continue;
    if (!pointInMultiRings([lat, lng], nbhd.rings)) continue;
    busStopCountInPoly++;

    const label = `ETS Stop #${bs.stop_code || bs.stop_id} (${bs.stop_name || 'Transit Stop'})`;
    mapPoints.push({
      id: `ets-${bs.stop_id || busStopCountInPoly}`,
      type: 'bus_stop',
      label,
      lat,
      lng,
      sourceDataset: 'ETS GTFS Stops (4vt2-8zrq)',
    });

    const match = findClosestBlock([lat, lng], 24);
    if (match) {
      match.block.features.push({
        id: `ets-${bs.stop_id || busStopCountInPoly}`,
        type: 'bus_stop',
        side: match.side,
        centerOffsetM: match.alongM,
        sourceDataset: '4vt2-8zrq',
        label,
        lat,
        lng,
      });
    }
  }

  // 3. Project Mapped Parking Zones (3tne-sxfm): AC (Accessible 7m), LZ (Loading 10.5m), NP (No Parking)
  let parkingZoneCountInPoly = 0;
  for (const pz of rawParkingZones) {
    const lines = extractLineStringsLatLng(pz.the_geom);
    if (lines.length === 0) continue;
    const line = lines[0];
    const mid = line[Math.floor(line.length / 2)];
    if (!pointInMultiRings(mid, nbhd.rings)) continue;
    parkingZoneCountInPoly++;

    const rawType = String(pz.type || pz.parking_type || '').toUpperCase();
    const zoneLen = Math.max(6, polylineLengthMetres(line));

    let mappedType: RawCurbFeature['type'] | null = null;
    let spanOverride: number | undefined;

    if (rawType.startsWith('AC') || rawType.includes('ACCESSIBLE')) {
      mappedType = 'accessible_stall';
      spanOverride = Math.max(7.0, zoneLen);
    } else if (rawType.startsWith('LZ') || rawType.includes('LOADING')) {
      mappedType = 'loading_zone';
      spanOverride = Math.max(10.5, zoneLen);
    } else if (rawType.startsWith('NP') || rawType.includes('NO PARKING')) {
      mappedType = 'no_parking_zone';
      spanOverride = zoneLen;
    }

    if (mappedType) {
      const label = `${pz.type || mappedType} (Zone ${pz.zone_id || pz.id || ''})`.trim();
      mapPoints.push({
        id: `pz-${pz.objectid || parkingZoneCountInPoly}`,
        type: mappedType,
        label,
        lat: mid[0],
        lng: mid[1],
        sourceDataset: 'PARKING_ZONES (3tne-sxfm)',
      });

      const match = findClosestBlock(mid, 22);
      if (match) {
        match.block.features.push({
          id: `pz-${pz.objectid || parkingZoneCountInPoly}`,
          type: mappedType,
          side: match.side,
          centerOffsetM: match.alongM,
          explicitSpanM: spanOverride,
          sourceDataset: '3tne-sxfm',
          label,
          lat: mid[0],
          lng: mid[1],
        });
      }
    }
  }

  // 4. Detect Alley Junctions & Rear-Alley Lot Backing from Alley Network (9j8t-zm52)
  const seenJunctionKeys = new Set<string>();
  const alleySamplePts: [number, number][] = [];

  for (const alley of alleys) {
    // Sample points along each alley every ~20m to detect parallel rear-alley lot backing
    const steps = Math.max(2, Math.ceil(alley.lengthM / 20));
    for (let s = 0; s <= steps; s++) {
      alleySamplePts.push(pointAlongPolyline(alley.coords, (alley.lengthM * s) / steps));
    }

    // Check both endpoints of the alley for junctions where an alley meets an eligible street
    const endpoints: { pt: [number, number]; interiorPt: [number, number] }[] = [
      {
        pt: alley.coords[0],
        interiorPt: pointAlongPolyline(alley.coords, Math.min(10, alley.lengthM * 0.4)),
      },
      {
        pt: alley.coords[alley.coords.length - 1],
        interiorPt: pointAlongPolyline(
          alley.coords,
          Math.max(0, alley.lengthM - Math.min(10, alley.lengthM * 0.4))
        ),
      },
    ];

    for (const ep of endpoints) {
      const match = findClosestBlock(ep.pt, 15);
      if (!match) continue;
      // Determine which curb face the alley approaches from using the interior point of the alley
      const approachProj = projectPointOntoPolyline(ep.interiorPt, match.block.coords);
      if (approachProj.distanceM < 4) continue; // collinear continuation rather than lateral curb throat

      const side = approachProj.side;
      const bucketChainage = Math.round(match.alongM / 6) * 6;
      const dedupeKey = `${match.block.id}:${side}:${bucketChainage}`;
      if (seenJunctionKeys.has(dedupeKey)) continue;
      seenJunctionKeys.add(dedupeKey);

      mapPoints.push({
        id: `alley-jct-${alley.id}-${bucketChainage}`,
        type: 'alley_junction',
        label: `Alley Junction on ${match.block.streetAbbrev}`,
        lat: ep.pt[0],
        lng: ep.pt[1],
        sourceDataset: 'Road Network Alleys (9j8t-zm52)',
      });

      match.block.features.push({
        id: `alley-jct-${alley.id}-${bucketChainage}`,
        type: 'alley_junction',
        side,
        centerOffsetM: match.alongM,
        sourceDataset: '9j8t-zm52',
        label: 'Alley Throat (±1.5m clearance)',
        lat: ep.pt[0],
        lng: ep.pt[1],
      });
    }
  }

  // Check whether each block side backs onto a rear alley (18m..68m behind the road centreline)
  for (const blk of eligibleBlocks) {
    let leftAlleyHits = 0;
    let rightAlleyHits = 0;
    const mid = pointAlongPolyline(blk.coords, blk.lengthM / 2);

    for (const ap of alleySamplePts) {
      if (Math.abs(ap[0] - mid[0]) > 0.002 || Math.abs(ap[1] - mid[1]) > 0.003) continue;
      const proj = projectPointOntoPolyline(ap, blk.coords);
      if (
        proj.alongM >= blk.lengthM * 0.12 &&
        proj.alongM <= blk.lengthM * 0.88 &&
        proj.distanceM >= 18 &&
        proj.distanceM <= 68
      ) {
        if (proj.side === 'left') leftAlleyHits++;
        else rightAlleyHits++;
      }
    }

    blk.hasRearAlleyLeft = leftAlleyHits >= 1;
    blk.hasRearAlleyRight = rightAlleyHits >= 1;
    blk.hasRearAlley = blk.hasRearAlleyLeft || blk.hasRearAlleyRight;
  }

  // 5. Inspect Curb & Sidewalk (4feb-tv8p) for Sidewalk presence & Hidden Curbs (curb-cut breaks)
  let curbFeatureCount = 0;
  const hiddenCurbCutsBySide = new Map<string, { alongM: number; lat: number; lng: number }[]>();

  for (const cb of rawCurbs) {
    const lines = extractLineStringsLatLng(cb.the_geom);
    if (lines.length === 0) continue;
    const line = lines[0];
    const mid = line[Math.floor(line.length / 2)];
    if (!pointInMultiRings(mid, nbhd.rings)) continue;
    curbFeatureCount++;

    const cType = String(cb.type || cb.feature || '').trim();
    const match = findClosestBlock(mid, 18);
    if (!match) continue;

    if (cType === 'Sidewalks') {
      if (match.side === 'left') match.block.hasSidewalkLeft = true;
      else match.block.hasSidewalkRight = true;
    } else if (cType === 'Hidden Curbs') {
      const segLen = polylineLengthMetres(line);
      // Residential driveway curb cuts typically span 2.5m..11m (excluding wide intersection crossings near block ends)
      if (
        segLen >= 2.2 &&
        segLen <= 11.5 &&
        match.alongM > 9 &&
        match.alongM < match.block.lengthM - 9
      ) {
        const key = `${match.block.id}:${match.side}`;
        const list = hiddenCurbCutsBySide.get(key) || [];
        // Deduplicate curb cuts closer than 7m
        if (!list.some((existing) => Math.abs(existing.alongM - match.alongM) < 7)) {
          list.push({ alongM: match.alongM, lat: mid[0], lng: mid[1] });
          hiddenCurbCutsBySide.set(key, list);
        }
      }
    }
  }

  // 6. Project Residential Parcels & Property Info (dkk9-cj3x / 9tyx-zfd4) to model Front Driveways on non-alley blocks
  interface ParcelCandidate {
    lat: number;
    lng: number;
    streetUpper: string;
    houseNum: string;
    hasGarage: boolean;
  }

  const parcelsInPoly: ParcelCandidate[] = [];
  const seenAccountCoords = new Set<string>();

  for (const p of rawProperties) {
    const lat = Number(p.latitude);
    const lng = Number(p.longitude);
    if (Number.isNaN(lat) || Number.isNaN(lng)) continue;
    if (!pointInMultiRings([lat, lng], nbhd.rings)) continue;
    const coordKey = `${lat.toFixed(5)},${lng.toFixed(5)}`;
    if (seenAccountCoords.has(coordKey)) continue;
    seenAccountCoords.add(coordKey);

    parcelsInPoly.push({
      lat,
      lng,
      streetUpper: String(p.street_name || '').trim().toUpperCase(),
      houseNum: String(p.house_number || '').trim(),
      hasGarage: Boolean(p.garage),
    });
  }

  // Supplement with Title Parcels (9tyx-zfd4) if Property Assessment hasn't indexed brand-new lots yet
  let parcelTitleCount = 0;
  for (const pt of rawParcelTitles) {
    const lat = Number(pt.latitude);
    const lng = Number(pt.longitude);
    if (Number.isNaN(lat) || Number.isNaN(lng)) continue;
    if (!pointInMultiRings([lat, lng], nbhd.rings)) continue;
    parcelTitleCount++;

    const coordKey = `${lat.toFixed(5)},${lng.toFixed(5)}`;
    if (!seenAccountCoords.has(coordKey)) {
      seenAccountCoords.add(coordKey);
      parcelsInPoly.push({
        lat,
        lng,
        streetUpper: '',
        houseNum: '',
        hasGarage: true,
      });
    }
  }

  const parcelsByBlockSide = new Map<string, { alongM: number; lat: number; lng: number; label: string }[]>();

  for (const pc of parcelsInPoly) {
    let bestBlk: RoadSegmentRaw | null = null;
    let bestScore = 45;
    let bestAlong = 0;
    let bestSide: 'left' | 'right' = 'right';

    for (const blk of eligibleBlocks) {
      const c0 = blk.coords[0];
      if (Math.abs(c0[0] - pc.lat) > 0.002 || Math.abs(c0[1] - pc.lng) > 0.003) continue;
      const proj = projectPointOntoPolyline([pc.lat, pc.lng], blk.coords);
      if (proj.distanceM > 44 || proj.alongM < 4 || proj.alongM > blk.lengthM - 4) continue;

      const streetMatch =
        pc.streetUpper && blk.streetName.toUpperCase() === pc.streetUpper;
      const score = streetMatch ? proj.distanceM * 0.45 : proj.distanceM;

      if (score < bestScore) {
        bestScore = score;
        bestBlk = blk;
        bestAlong = proj.alongM;
        bestSide = proj.side;
      }
    }

    if (bestBlk) {
      const key = `${bestBlk.id}:${bestSide}`;
      const list = parcelsByBlockSide.get(key) || [];
      // Collapse condo/duplex suite points at nearly the same lot frontage (< 6.5m apart)
      if (!list.some((item) => Math.abs(item.alongM - bestAlong) < 6.5)) {
        list.push({
          alongM: bestAlong,
          lat: pc.lat,
          lng: pc.lng,
          label: pc.houseNum
            ? `Front Driveway (${pc.houseNum} ${bestBlk.streetAbbrev})`
            : `Front Driveway (${bestBlk.streetAbbrev})`,
        });
        parcelsByBlockSide.set(key, list);
      }
    }
  }

  // Synthesize Front Driveways ONLY on curb sides without rear alleys (or where explicit Hidden Curbs exist on front-access lots)
  for (const blk of eligibleBlocks) {
    for (const side of ['left', 'right'] as const) {
      const key = `${blk.id}:${side}`;
      const sideParcels = (parcelsByBlockSide.get(key) || []).sort(
        (a, b) => a.alongM - b.alongM
      );
      const sideCurbCuts = (hiddenCurbCutsBySide.get(key) || []).sort(
        (a, b) => a.alongM - b.alongM
      );

      if (side === 'left') {
        blk.parcelCountLeft = sideParcels.length;
        blk.curbCutCountLeft = sideCurbCuts.length;
      } else {
        blk.parcelCountRight = sideParcels.length;
        blk.curbCutCountRight = sideCurbCuts.length;
      }

      const hasRearAlleySide =
        side === 'left' ? blk.hasRearAlleyLeft : blk.hasRearAlleyRight;

      // Key domain rule from prompt:
      // "Neighbourhoods with Alleys have rear garages and parking pads and no front driveways.
      //  Newer neighbourhoods with no alleys have front driveways that reduce the amount of curbside parking space available."
      if (hasRearAlleySide) {
        continue;
      }

      // On non-alley residential/collector frontage with fronting parcels, place front driveways
      // anchored to mapped Hidden Curbs where present, and parcel frontage centroids otherwise.
      if (sideParcels.length > 0) {
        const usedChainages: number[] = [];
        for (let i = 0; i < sideParcels.length; i++) {
          const p = sideParcels[i];
          // Snap to nearest mapped Hidden Curb cut within 5.5m if available
          const nearCut = sideCurbCuts.find(
            (c) => Math.abs(c.alongM - p.alongM) <= 5.5
          );
          const alongM = nearCut ? nearCut.alongM : p.alongM;
          if (usedChainages.some((u) => Math.abs(u - alongM) < 7.5)) continue;
          // Skip if colliding directly with an alley throat already on this side
          const hitsAlley = blk.features.some(
            (f) =>
              f.side === side &&
              f.type === 'alley_junction' &&
              Math.abs(f.centerOffsetM - alongM) < 6
          );
          if (hitsAlley) continue;

          usedChainages.push(alongM);
          const curbPt = pointAlongPolyline(
            blk.coords,
            alongM,
            side === 'left' ? 3.5 : -3.5
          );

          blk.features.push({
            id: `dwy-${blk.id}-${side}-${i}`,
            type: 'driveway',
            side,
            centerOffsetM: alongM,
            sourceDataset: nearCut ? '4feb-tv8p + dkk9-cj3x' : 'dkk9-cj3x / 9tyx-zfd4',
            label: p.label,
            lat: curbPt[0],
            lng: curbPt[1],
            isInferred: !nearCut,
          });
        }
      }
    }
  }

  let intersectionCountInPoly = 0;
  for (const intr of rawIntersections) {
    const coords = intr.geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) continue;
    const lat = Number(coords[1]);
    const lng = Number(coords[0]);
    if (pointInMultiRings([lat, lng], nbhd.rings)) {
      intersectionCountInPoly++;
    }
  }

  // 7. Match City of Edmonton Average Annual Weekday Traffic Volumes (b58q-nxjr) to Blocks & Streets
  if (trafficStationsCache.length === 0) {
    await loadDirectory();
  }

  const southNum = Number(south);
  const northNum = Number(north);
  const westNum = Number(west);
  const eastNum = Number(east);

  const boxStations = trafficStationsCache.filter(
    (st) =>
      st.lat >= southNum &&
      st.lat <= northNum &&
      st.lng >= westNum &&
      st.lng <= eastNum
  );

  const directStationsByBlock = new Map<string, TrafficStationRaw[]>();
  const streetStationsByNorm = new Map<string, TrafficStationRaw[]>();
  const trafficStations: TrafficStationPoint[] = [];

  for (const st of boxStations) {
    const inPoly = pointInMultiRings([st.lat, st.lng], nbhd.rings);
    let bestBlk: RoadSegmentRaw | null = null;
    let bestBlkScore = 58;

    for (const blk of eligibleBlocks) {
      const c0 = blk.coords[0];
      if (Math.abs(c0[0] - st.lat) > 0.004 || Math.abs(c0[1] - st.lng) > 0.006) continue;
      const proj = projectPointOntoPolyline([st.lat, st.lng], blk.coords);
      if (proj.distanceM > 55) continue;

      const blkNorm = normalizeStreetName(blk.streetName);
      const nameMatches = Boolean(st.primaryStreetNorm && blkNorm && st.primaryStreetNorm === blkNorm);
      if (!nameMatches) continue;

      if (proj.distanceM < bestBlkScore) {
        bestBlkScore = proj.distanceM;
        bestBlk = blk;
      }
    }

    // Fallback only if no street-name match hit AND station sits directly on an eligible block (< 12m)
    // and NOT closer to an excluded >40 km/h arterial road
    if (!bestBlk && !st.primaryStreetNorm) {
      let bestAnonDist = 12;
      for (const blk of eligibleBlocks) {
        const proj = projectPointOntoPolyline([st.lat, st.lng], blk.coords);
        if (proj.distanceM < bestAnonDist) {
          bestAnonDist = proj.distanceM;
          bestBlk = blk;
        }
      }
      if (bestBlk) {
        for (const ex of excludedRoads) {
          const exProj = projectPointOntoPolyline([st.lat, st.lng], ex.coords);
          if (exProj.distanceM < bestAnonDist) {
            bestBlk = null;
            break;
          }
        }
      }
    }

    if (bestBlk) {
      const list = directStationsByBlock.get(bestBlk.id) || [];
      list.push(st);
      directStationsByBlock.set(bestBlk.id, list);

      const streetNorm = normalizeStreetName(bestBlk.streetName);
      if (streetNorm) {
        const sList = streetStationsByNorm.get(streetNorm) || [];
        if (!sList.some((x) => x.siteNumber === st.siteNumber)) {
          sList.push(st);
          streetStationsByNorm.set(streetNorm, sList);
        }
      }
    }

    if (inPoly || bestBlk) {
      trafficStations.push({
        siteNumber: st.siteNumber,
        siteName: st.siteName,
        averageDailyVolume: st.volume,
        year: st.year,
        lat: st.lat,
        lng: st.lng,
        matchedBlockId: bestBlk?.id,
        matchedStreetName: bestBlk?.streetName,
      });
    }
  }

  for (const blk of eligibleBlocks) {
    const direct = directStationsByBlock.get(blk.id) || [];
    if (direct.length > 0) {
      const sum = direct.reduce((acc, s) => acc + s.volume, 0);
      blk.trafficVolume = {
        avgWeekdayVolume: Math.round(sum / direct.length),
        stationCount: direct.length,
        matchType: 'direct',
        year: Math.max(...direct.map((s) => s.year)),
        siteNumbers: direct.map((s) => s.siteNumber),
        siteNames: direct.map((s) => s.siteName),
      };
    } else {
      const streetNorm = normalizeStreetName(blk.streetName);
      const corridor = (streetNorm ? streetStationsByNorm.get(streetNorm) : undefined) || [];
      if (corridor.length > 0) {
        const sum = corridor.reduce((acc, s) => acc + s.volume, 0);
        blk.trafficVolume = {
          avgWeekdayVolume: Math.round(sum / corridor.length),
          stationCount: corridor.length,
          matchType: 'street_corridor',
          year: Math.max(...corridor.map((s) => s.year)),
          siteNumbers: corridor.slice(0, 4).map((s) => s.siteNumber),
          siteNames: corridor.slice(0, 4).map((s) => s.siteName),
        };
      } else {
        blk.trafficVolume = null;
      }
    }
  }

  const datasetStats: DatasetFeedStat[] = [
    {
      datasetId: DATASETS.WARDS,
      name: 'Wards (Civic Boundaries & Councillors)',
      featureCount: directoryCache?.wards.length ?? 12,
      role: 'Civic ward boundary polygons, councillor names & ward-level AAWDT summaries',
      url: 'https://data.edmonton.ca/Administrative/City-of-Edmonton-Ward-Boundary-and-Council-Composi/b4er-5rp2',
    },
    {
      datasetId: DATASETS.NEIGHBOURHOODS,
      name: 'Neighbourhoods (Boundaries & Ward Assignments)',
      featureCount: directoryCache?.neighbourhoods.length ?? 1,
      role: 'Neighbourhood boundary polygons, ward lookup & spatial inventory clipping',
      url: 'https://data.edmonton.ca/City-Administration/City-of-Edmonton-Neighbourhoods/65fr-66s6',
    },
    {
      datasetId: DATASETS.ROAD_NETWORK,
      name: 'Road Network (Centrelines, Classes & Alleys)',
      featureCount: eligibleBlocks.length + alleys.length + excludedRoads.length,
      role: `${eligibleBlocks.length} eligible ≤40 km/h blocks · ${alleys.length} alleys (0 curb parking)`,
      url: 'https://data.edmonton.ca/Transportation-Infrastructure/Road-Network/9j8t-zm52',
    },
    {
      datasetId: DATASETS.TRAFFIC_VOLUMES,
      name: 'Average Annual Weekday Traffic Volumes (AAWDT)',
      featureCount: trafficStations.length,
      role: '≤40 km/h non-arterial weekday counts (2022) aggregated by Ward, Neighbourhood, Street & Block',
      url: 'https://data.edmonton.ca/Transportation/Average-Annual-Weekday-Traffic-Volumes-2011-2022-/b58q-nxjr',
    },
    {
      datasetId: DATASETS.SPEED_ZONES,
      name: 'Speed Zones (Bylaw 6894)',
      featureCount: speedSegments.length,
      role: 'Filters Local, Collector & Service segments ≤ 40 km/h',
      url: 'https://data.edmonton.ca/Transportation-Infrastructure/Speed-Zones/6vjs-shqe',
    },
    {
      datasetId: DATASETS.CURB_SIDEWALK,
      name: 'Curb And Sidewalk LL-WGS84',
      featureCount: curbFeatureCount,
      role: 'Sidewalk presence & Hidden Curb crossing detection',
      url: 'https://data.edmonton.ca/dataset/Curb-And-Sidewalk-LL-WGS84/4feb-tv8p',
    },
    {
      datasetId: DATASETS.FIRE_HYDRANTS,
      name: 'Fire Hydrants (EPCOR)',
      featureCount: hydrantCountInPoly,
      role: '5.0m no-parking buffer in either direction (10.0m total)',
      url: 'https://data.edmonton.ca/Externally-Sourced-Datasets/Fire-Hydrants/x4n2-2ke2',
    },
    {
      datasetId: DATASETS.ETS_BUS_STOPS,
      name: 'ETS Bus Schedule GTFS Stops',
      featureCount: busStopCountInPoly,
      role: '30.0m curbside transit stop clearance',
      url: 'https://data.edmonton.ca/Transit/ETS-Bus-Schedule-GTFS-Data-Feed-Stops/4vt2-8zrq',
    },
    {
      datasetId: DATASETS.INTERSECTIONS,
      name: 'Road Intersections',
      featureCount: intersectionCountInPoly,
      role: 'Intersection nodes & 5.0m Bylaw 5590 corner clearances',
      url: 'https://data.edmonton.ca/Transportation-Infrastructure/Road-Intersections/b75n-4qt9',
    },
    {
      datasetId: DATASETS.PARKING_ZONES,
      name: 'Curbside Parking Zones (AC / LZ / NP)',
      featureCount: parkingZoneCountInPoly,
      role: 'Accessible stalls (7.0m) & Loading zones (10.5m)',
      url: 'https://data.edmonton.ca/dataset/PARKING_ZONES/3tne-sxfm',
    },
    {
      datasetId: DATASETS.PROPERTY_INFO,
      name: 'Property Information & Parcel Titles',
      featureCount: Math.max(parcelsInPoly.length, parcelTitleCount),
      role: 'Front driveway frontage modeling on non-alley blocks & gross building area (>30 m²) filtering',
      url: 'https://data.edmonton.ca/City-Administration/Property-Information-Current-Calendar-Year-/dkk9-cj3x',
    },
    {
      datasetId: DATASETS.PROPERTY_ASSESSMENT,
      name: 'Property Assessment Data (Current Calendar Year)',
      featureCount: nbhd.garageSuite?.totalResParcels ?? censusFeedCountsCache.propertyLivingParcels,
      role: nbhd.garageSuite
        ? `${nbhd.descriptiveName}: ${nbhd.garageSuite.totalResParcels.toLocaleString()} residential living parcels · ${nbhd.garageSuite.parcelsWithGarage.toLocaleString()} garaged (${nbhd.garageSuite.garageCoveragePct.toFixed(1)}%) · ${nbhd.garageSuite.householdsPerGarage?.toFixed(2) ?? 'N/A'} HH/garage`
        : 'Residential tax accounts, garage availability & off-street parking deficit ratios',
      url: 'https://data.edmonton.ca/City-Administration/Property-Assessment-Data-Current-Calendar-Year-/q7d6-ambg',
    },
    {
      datasetId: DATASETS.SECONDARY_SUITES,
      name: 'Secondary Suites (Completed Permits)',
      featureCount: nbhd.garageSuite?.legalSuites ?? censusFeedCountsCache.secondarySuitePermits,
      role: nbhd.garageSuite
        ? `${nbhd.descriptiveName}: ${nbhd.garageSuite.legalSuites.toLocaleString()} legal suites (${nbhd.garageSuite.suitePenetrationPct.toFixed(1)}%) · ${nbhd.garageSuite.suitesNoGarage.toLocaleString()} un-garaged suites (${nbhd.garageSuite.ungaragedSuitePct.toFixed(1)}%) · ${nbhd.garageSuite.typology}`
        : 'Completed secondary, basement, garage & garden suite permits joined to residential assessment parcels',
      url: 'https://data.edmonton.ca/Urban-Planning-Economy/Secondary-Suites-Completed-Permits-/uz9h-ceya',
    },
    {
      datasetId: DATASETS.CENSUS_2021_POPULATION,
      name: '2021 Federal Census: Population (By Neighbourhood)',
      featureCount: censusFeedCountsCache.populationRows,
      role: nbhd.census2021
        ? `${nbhd.descriptiveName} 2021 Population: ${nbhd.census2021.totalPopulation.toLocaleString()} residents`
        : 'Neighbourhood 2021 Federal Census total population counts (100% data)',
      url: 'https://data.edmonton.ca/d/eg3i-f4bj',
    },
    {
      datasetId: DATASETS.CENSUS_2021_SHORT_FORM,
      name: '2021 Federal Census: 100% Data — Age, Structural Dwellings & Households',
      featureCount: censusFeedCountsCache.shortFormRows,
      role: nbhd.census2021
        ? `${nbhd.descriptiveName}: Working age 15–64 ${nbhd.census2021.workingAge15To64.toLocaleString()} (${nbhd.census2021.workingAgeSharePct.toFixed(1)}%) · Occupied dwellings by structural type ${nbhd.census2021.dwellings?.occupiedByStructuralTypeTotal.toLocaleString() ?? '—'} · Avg adults/household ${nbhd.census2021.household.avgAdultsPerHousehold?.toFixed(2) ?? '—'}`
        : 'Neighbourhood working-age population (15–64), occupied private dwellings by structural type & average adults per household (100% data)',
      url: 'https://data.edmonton.ca/d/rw8s-vqrs',
    },
    {
      datasetId: '98-10-0014-01',
      name: 'Statistics Canada 2021 Census: Total & Occupied Private Dwellings (Vacancy)',
      featureCount: censusFeedCountsCache.statCanDwellingTracts,
      role: nbhd.census2021?.dwellings?.totalPrivateDwellings != null
        ? `${nbhd.descriptiveName}: ${nbhd.census2021.dwellings.totalPrivateDwellings.toLocaleString()} total private dwellings − ${(nbhd.census2021.dwellings.occupiedByUsualResidents ?? 0).toLocaleString()} occupied = ${(nbhd.census2021.dwellings.unoccupiedPrivateDwellings ?? 0).toLocaleString()} vacant (${nbhd.census2021.dwellings.vacancyRatePct?.toFixed(1) ?? '0.0'}%)`
        : 'Statistics Canada 2021 Census 100% Total Private Dwellings & Private Dwellings Occupied by Usual Residents',
      url: 'https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=9810001401',
    },
    {
      datasetId: DATASETS.CENSUS_2021_LONG_FORM,
      name: '2021 Federal Census: 25% Sample — Income, Housing, Tenure & Commuting',
      featureCount: censusFeedCountsCache.longFormCommutingRows,
      role: nbhd.census2021
        ? `${nbhd.descriptiveName}: Median HH income ${nbhd.census2021.household.medianHouseholdIncome != null ? `$${nbhd.census2021.household.medianHouseholdIncome.toLocaleString()}` : 'x'} · 30%+ housing ${nbhd.census2021.household.spending30PctPlusPct != null ? `${nbhd.census2021.household.spending30PctPlusPct.toFixed(1)}%` : 'x'} · Own ${nbhd.census2021.household.ownerPct != null ? `${nbhd.census2021.household.ownerPct.toFixed(1)}%` : 'x'} · Avg commute ${nbhd.census2021.commuting?.avgCommuteDistanceKm != null ? `${nbhd.census2021.commuting.avgCommuteDistanceKm.toFixed(1)} km` : 'x'}`
        : 'Median household income, % spending 30%+ on housing, % homeownership, commuting duration & main mode of commuting',
      url: 'https://data.edmonton.ca/d/9325-erna',
    },
    {
      datasetId: '98-10-0461-01',
      name: 'Statistics Canada 2021 Census: Straight-Line Distance from Home to Work',
      featureCount: censusFeedCountsCache.statCanCommuteCells,
      role: statCanCommuteCache
        ? `Edmonton avg straight-line commute: ${statCanCommuteCache.edmontonAvgDistanceKm.toFixed(1)} km (median ${statCanCommuteCache.edmontonMedianDistanceKm.toFixed(1)} km · ${statCanCommuteCache.edmontonAvgDurationMin.toFixed(1)} min) · Canada avg: ${statCanCommuteCache.canadaAvgDistanceKm.toFixed(1)} km`
        : 'Statistics Canada WDS 2021 Census distance (straight-line) from home to work by mode & duration',
      url: 'https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=9810046101',
    },
  ];

  const payload: NeighbourhoodInventoryPayload = {
    neighbourhood: nbhd,
    eligibleBlocks,
    alleys,
    excludedRoads,
    mapPoints,
    trafficStations,
    datasetStats,
    queryDurationMs: Date.now() - t0,
    fetchedAt: new Date().toISOString(),
  };

    if (inventoryCache.size >= MAX_INVENTORY_CACHE) {
      const oldestKey = inventoryCache.keys().next().value;
      if (oldestKey) inventoryCache.delete(oldestKey);
    }
    inventoryCache.set(nbhd.id, payload);

    return payload;
  })();

  inFlightInventory.set(nbhd.id, job);
  try {
    return await job;
  } finally {
    inFlightInventory.delete(nbhd.id);
  }
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.set('trust proxy', true);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });
  app.use(express.json({ limit: '2mb' }));

  // Pre-warm Ward & Neighbourhood directory in the background
  loadDirectory().catch((err) =>
    console.warn('Initial directory warm-up warning:', err)
  );

  app.get('/api/directory', async (_req, res) => {
    try {
      const dir = await loadDirectory();
      res.json(dir);
    } catch (err) {
      console.error('Error loading directory:', err);
      res.status(500).json({ error: 'Failed to fetch Edmonton Ward & Neighbourhood directory.' });
    }
  });

  app.get('/api/neighbourhood/:id/inventory', async (req, res) => {
    try {
      const dir = await loadDirectory();
      const targetId = String(req.params.id || '').trim().toLowerCase();
      const nbhd = dir.neighbourhoods.find(
        (n) =>
          n.id.toLowerCase() === targetId ||
          n.name.toLowerCase() === targetId ||
          n.descriptiveName.toLowerCase() === targetId
      );

      if (!nbhd) {
        res.status(404).json({ error: `Neighbourhood '${req.params.id}' not found.` });
        return;
      }

      const inventory = await buildNeighbourhoodInventory(nbhd);
      res.json(inventory);
    } catch (err) {
      console.error('Error building neighbourhood inventory:', err);
      res.status(500).json({ error: 'Failed to build neighbourhood curbside parking inventory.' });
    }
  });

  app.get('/api/ward/:name/inventory', async (req, res) => {
    const startMs = Date.now();
    try {
      const dir = await loadDirectory();
      const targetName = String(req.params.name || '').trim().toLowerCase();
      const ward = dir.wards.find(
        (w) =>
          w.name.toLowerCase() === targetName ||
          w.fullName.toLowerCase() === targetName ||
          w.id.toLowerCase() === targetName
      );

      if (!ward) {
        res.status(404).json({ error: `Ward '${req.params.name}' not found.` });
        return;
      }

      const wardNbhds = dir.neighbourhoods
        .filter((n) => n.wardName.toLowerCase() === ward.name.toLowerCase())
        .sort((a, b) => a.descriptiveName.localeCompare(b.descriptiveName));

      const inventories = new Array<NeighbourhoodInventoryPayload>(wardNbhds.length);
      let cursor = 0;
      const concurrency = Math.min(6, Math.max(1, wardNbhds.length));

      await Promise.all(
        Array.from({ length: concurrency }, async () => {
          while (true) {
            const idx = cursor++;
            if (idx >= wardNbhds.length) break;
            inventories[idx] = await buildNeighbourhoodInventory(wardNbhds[idx]);
          }
        })
      );

      // Deduplicate perimeter collector blocks and alleys shared between adjacent neighbourhoods in the same Ward
      const seenBlockIds = new Set<string>();
      const seenAlleyIds = new Set<string>();
      let totalBlockCount = 0;
      const items = inventories.map((inv) => {
        for (const alley of inv.alleys) {
          seenAlleyIds.add(alley.id);
        }
        const uniqueBlocks = inv.eligibleBlocks.filter((blk) => {
          if (seenBlockIds.has(blk.id)) return false;
          seenBlockIds.add(blk.id);
          return true;
        });
        totalBlockCount += uniqueBlocks.length;
        return {
          neighbourhood: inv.neighbourhood,
          eligibleBlocks: uniqueBlocks,
        };
      });

      const payload: WardInventoryPayload = {
        ward,
        items,
        neighbourhoodCount: wardNbhds.length,
        totalBlockCount,
        totalAlleyCount: seenAlleyIds.size,
        queryDurationMs: Date.now() - startMs,
        fetchedAt: new Date().toISOString(),
      };

      res.json(payload);
    } catch (err) {
      console.error('Error building ward inventory:', err);
      res.status(500).json({ error: 'Failed to compile Ward curbside parking inventory.' });
    }
  });

  app.get('/api/address-search', async (req, res) => {
    try {
      const rawQuery = String(req.query.q || '')
        .replace(/['"\\;%]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (rawQuery.length < 2) {
        res.json({ results: [] });
        return;
      }

      const dir = await loadDirectory();
      const upper = rawQuery
        .toUpperCase()
        .replace(/[.,#]/g, ' ')
        .replace(/\bEDMONTON\b|\bALBERTA\b|\bAB\b/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      const matchNum = upper.match(/^(\d+[A-Z]?)(?:\s*-\s*|\s+|$)(.*)$/);

      const expandStreet = (s: string) =>
        s
          .replace(/-/g, ' ')
          .trim()
          .split(/\s+/)
          .filter(Boolean)
          .map((t) => STREET_TOKEN_EXPANSIONS[t] || t)
          .join(' ');

      let whereClause = '';
      if (matchNum) {
        const houseNum = matchNum[1];
        const streetPart = expandStreet(matchNum[2] || '');
        if (streetPart) {
          whereClause = `house_number like '${houseNum}%' AND upper(street_name) like '%${streetPart}%'`;
        } else {
          whereClause = `house_number like '${houseNum}%' AND street_name is not null`;
        }
      } else {
        const streetPart = expandStreet(upper);
        whereClause = `house_number is not null AND upper(street_name) like '%${streetPart}%'`;
      }

      const rows = await fetchSocrataJson(
        DATASETS.PROPERTY_INFO,
        {
          $select:
            'house_number,street_name,neighbourhood_id,neighbourhood,ward,latitude,longitude',
          $where: whereClause,
          $order: 'house_number ASC, street_name ASC',
          $limit: '50',
        },
        10000
      );

      const results: {
        address: string;
        houseNumber: string;
        streetName: string;
        neighbourhoodId: string;
        neighbourhoodName: string;
        wardName: string;
        lat: number;
        lng: number;
      }[] = [];
      const seen = new Set<string>();

      for (const row of rows) {
        const houseNumber = String(row.house_number || '').trim();
        const streetName = String(row.street_name || '').trim();
        const lat = Number(row.latitude);
        const lng = Number(row.longitude);
        if (!houseNumber || !streetName || Number.isNaN(lat) || Number.isNaN(lng)) {
          continue;
        }
        const dedupeKey = `${houseNumber}|${streetName}`;
        if (seen.has(dedupeKey)) continue;

        const rowNbhdId = String(row.neighbourhood_id || '').trim().toLowerCase();
        const rowNbhdName = String(row.neighbourhood || '').trim().toUpperCase();

        let matchedNbhd =
          dir.neighbourhoods.find(
            (n) =>
              (rowNbhdId && n.id.toLowerCase() === rowNbhdId) ||
              (rowNbhdName && n.name.toUpperCase() === rowNbhdName)
          ) ||
          dir.neighbourhoods.find(
            (n) =>
              lat >= n.bbox.minLat &&
              lat <= n.bbox.maxLat &&
              lng >= n.bbox.minLng &&
              lng <= n.bbox.maxLng &&
              pointInMultiRings([lat, lng], n.rings)
          );

        if (!matchedNbhd) continue;

        seen.add(dedupeKey);
        results.push({
          address: `${houseNumber} ${streetName}`,
          houseNumber,
          streetName,
          neighbourhoodId: matchedNbhd.id,
          neighbourhoodName: matchedNbhd.descriptiveName,
          wardName: matchedNbhd.wardName,
          lat,
          lng,
        });

        if (results.length >= 12) break;
      }

      await appendSearchQueryLog(req, {
        searchType: 'address',
        query: rawQuery,
        resultCount: results.length,
      });

      res.json({ results });
    } catch (err) {
      console.error('Error searching Edmonton addresses:', err);
      res.status(500).json({ error: 'Failed to search street addresses.' });
    }
  });

  app.post('/api/search-log', async (req, res) => {
    try {
      const body = req.body || {};
      const searchType =
        body.searchType === 'neighbourhood' || body.searchType === 'address_select'
          ? body.searchType
          : 'address';
      const query = String(body.query || '').trim().slice(0, 240);
      if (query.length < 2) {
        res.status(204).end();
        return;
      }
      const resultCount = Math.max(0, Number(body.resultCount) || 0);
      await appendSearchQueryLog(req, {
        searchType,
        query,
        resultCount,
        selectedNeighbourhoodId:
          typeof body.selectedNeighbourhoodId === 'string'
            ? body.selectedNeighbourhoodId.slice(0, 64)
            : undefined,
        selectedNeighbourhoodName:
          typeof body.selectedNeighbourhoodName === 'string'
            ? body.selectedNeighbourhoodName.slice(0, 120)
            : undefined,
      });
      res.status(201).json({ ok: true });
    } catch (err) {
      console.warn('Error logging search query:', (err as Error).message);
      res.status(500).json({ error: 'Failed to record search log.' });
    }
  });

  app.get('/api/search-logs', async (req, res) => {
    try {
      const limit = Math.min(500, Math.max(1, parseInt(String(req.query.limit || '100'), 10) || 100));
      let raw = '';
      try {
        raw = await fs.readFile(SEARCH_LOG_PATH, 'utf8');
      } catch (err: any) {
        if (err?.code === 'ENOENT') {
          res.json({ count: 0, logs: [] });
          return;
        }
        throw err;
      }
      const lines = raw.trim().split('\n').filter(Boolean);
      const parsed: SearchQueryLogEntry[] = [];
      for (let i = lines.length - 1; i >= 0 && parsed.length < limit; i--) {
        try {
          parsed.push(JSON.parse(lines[i]));
        } catch {
          // Skip malformed lines
        }
      }
      res.json({ count: lines.length, logs: parsed });
    } catch (err) {
      console.error('Error reading search logs:', err);
      res.status(500).json({ error: 'Failed to read search logs.' });
    }
  });

  registerPressureExplorerRoutes(app, loadDirectory);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Edmonton Curbside Parking Inventory server running at http://0.0.0.0:${PORT}`);
  });
}

startServer();
