import type { BBox } from '../types/parking';

const EARTH_RADIUS_M = 6371008.8;
const DEG_TO_RAD = Math.PI / 180;

/**
 * Geodesic Haversine distance in metres between two [lat, lng] coordinates.
 */
export function distanceMetres(a: [number, number], b: [number, number]): number {
  const dLat = (b[0] - a[0]) * DEG_TO_RAD;
  const dLng = (b[1] - a[1]) * DEG_TO_RAD;
  const lat1 = a[0] * DEG_TO_RAD;
  const lat2 = b[0] * DEG_TO_RAD;

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Total geodesic length in metres of a polyline of [lat, lng] coordinates.
 */
export function polylineLengthMetres(coords: [number, number][]): number {
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    total += distanceMetres(coords[i - 1], coords[i]);
  }
  return total;
}

/**
 * Convert local planar metre offsets (eastM, northM) around a reference latitude back to [lat, lng].
 */
export function offsetPointMetres(
  origin: [number, number],
  eastM: number,
  northM: number
): [number, number] {
  const dLat = (northM / EARTH_RADIUS_M) / DEG_TO_RAD;
  const cosLat = Math.max(0.1, Math.cos(origin[0] * DEG_TO_RAD));
  const dLng = (eastM / (EARTH_RADIUS_M * cosLat)) / DEG_TO_RAD;
  return [origin[0] + dLat, origin[1] + dLng];
}

/**
 * Convert point `p` relative to `ref` into local planar (eastM, northM) coordinates.
 */
export function toLocalMetres(
  ref: [number, number],
  p: [number, number]
): { eastM: number; northM: number } {
  const northM = (p[0] - ref[0]) * DEG_TO_RAD * EARTH_RADIUS_M;
  const eastM =
    (p[1] - ref[1]) * DEG_TO_RAD * EARTH_RADIUS_M * Math.cos(ref[0] * DEG_TO_RAD);
  return { eastM, northM };
}

export interface PolylineProjection {
  distanceM: number; // perpendicular distance from polyline in metres
  alongM: number; // chainage along polyline [0..lengthM]
  side: 'left' | 'right'; // left or right relative to digitizing direction
  snappedPoint: [number, number];
}

/**
 * Project a point [lat, lng] onto a polyline [lat, lng][], returning perpendicular distance (m),
 * chainage along the polyline (m), and which side ('left' or 'right' of digitizing vector) it lies on.
 */
export function projectPointOntoPolyline(
  point: [number, number],
  coords: [number, number][]
): PolylineProjection {
  if (coords.length === 0) {
    return { distanceM: Infinity, alongM: 0, side: 'right', snappedPoint: point };
  }
  if (coords.length === 1) {
    return {
      distanceM: distanceMetres(point, coords[0]),
      alongM: 0,
      side: 'right',
      snappedPoint: coords[0],
    };
  }

  const ref = coords[0];
  const pt = toLocalMetres(ref, point);

  let bestDistSq = Infinity;
  let bestAlongM = 0;
  let bestSide: 'left' | 'right' = 'right';
  let bestEast = 0;
  let bestNorth = 0;
  let cumulativeM = 0;

  for (let i = 0; i < coords.length - 1; i++) {
    const a = toLocalMetres(ref, coords[i]);
    const b = toLocalMetres(ref, coords[i + 1]);
    const dx = b.eastM - a.eastM;
    const dy = b.northM - a.northM;
    const segLenSq = dx * dx + dy * dy;
    const segLen = Math.sqrt(segLenSq);

    if (segLen < 1e-6) continue;

    const rawT = ((pt.eastM - a.eastM) * dx + (pt.northM - a.northM) * dy) / segLenSq;
    const t = Math.max(0, Math.min(1, rawT));

    const projEast = a.eastM + t * dx;
    const projNorth = a.northM + t * dy;
    const errX = pt.eastM - projEast;
    const errY = pt.northM - projNorth;
    const distSq = errX * errX + errY * errY;

    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestAlongM = cumulativeM + t * segLen;
      // 2D cross product: v_seg x v_pt = dx * (pt.y - a.y) - dy * (pt.x - a.x)
      // > 0 means point is to the LEFT of the forward segment vector; <= 0 means RIGHT
      const cross = dx * (pt.northM - a.northM) - dy * (pt.eastM - a.eastM);
      bestSide = cross >= 0 ? 'left' : 'right';
      bestEast = projEast;
      bestNorth = projNorth;
    }

    cumulativeM += segLen;
  }

  return {
    distanceM: Math.sqrt(bestDistSq),
    alongM: bestAlongM,
    side: bestSide,
    snappedPoint: offsetPointMetres(ref, bestEast, bestNorth),
  };
}

/**
 *Interpolate a [lat, lng] coordinate at exact chainage `targetM` along a polyline, with optional lateral offset.
 */
export function pointAlongPolyline(
  coords: [number, number][],
  targetM: number,
  lateralSideOffsetM = 0 // positive = left, negative = right
): [number, number] {
  if (coords.length === 0) return [53.5461, -113.4938];
  if (coords.length === 1) return coords[0];

  const ref = coords[0];
  let acc = 0;

  for (let i = 0; i < coords.length - 1; i++) {
    const a = toLocalMetres(ref, coords[i]);
    const b = toLocalMetres(ref, coords[i + 1]);
    const dx = b.eastM - a.eastM;
    const dy = b.northM - a.northM;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;

    if (targetM <= acc + len || i === coords.length - 2) {
      const t = Math.max(0, Math.min(1, (targetM - acc) / len));
      const baseEast = a.eastM + t * dx;
      const baseNorth = a.northM + t * dy;
      // Unit left normal of (dx, dy) is (-dy/len, dx/len)
      const leftNx = -dy / len;
      const leftNy = dx / len;
      return offsetPointMetres(
        ref,
        baseEast + lateralSideOffsetM * leftNx,
        baseNorth + lateralSideOffsetM * leftNy
      );
    }
    acc += len;
  }

  return coords[coords.length - 1];
}

/**
 * Shift an entire polyline laterally by `lateralM` metres (positive = left curb, negative = right curb)
 * so both curb faces can be rendered cleanly on the GIS map without overlapping.
 */
export function offsetPolylineMetres(
  coords: [number, number][],
  lateralM: number
): [number, number][] {
  if (coords.length < 2 || Math.abs(lateralM) < 0.01) return coords;

  const ref = coords[0];
  const pts = coords.map((c) => toLocalMetres(ref, c));
  const out: [number, number][] = [];

  for (let i = 0; i < pts.length; i++) {
    let nx = 0;
    let ny = 0;
    let count = 0;

    if (i > 0) {
      const dx = pts[i].eastM - pts[i - 1].eastM;
      const dy = pts[i].northM - pts[i - 1].northM;
      const len = Math.hypot(dx, dy);
      if (len > 1e-6) {
        nx += -dy / len;
        ny += dx / len;
        count++;
      }
    }
    if (i < pts.length - 1) {
      const dx = pts[i + 1].eastM - pts[i].eastM;
      const dy = pts[i + 1].northM - pts[i].northM;
      const len = Math.hypot(dx, dy);
      if (len > 1e-6) {
        nx += -dy / len;
        ny += dx / len;
        count++;
      }
    }

    if (count > 0) {
      const normLen = Math.hypot(nx, ny) || 1;
      nx /= normLen;
      ny /= normLen;
    }

    out.push(
      offsetPointMetres(ref, pts[i].eastM + lateralM * nx, pts[i].northM + lateralM * ny)
    );
  }

  return out;
}

/**
 * Extract sub-polyline between [startM, endM] chainage with optional lateral offset.
 */
export function slicePolylineMetres(
  coords: [number, number][],
  startM: number,
  endM: number,
  lateralM = 0
): [number, number][] {
  if (coords.length < 2 || endM <= startM) return [];
  const total = polylineLengthMetres(coords);
  const s = Math.max(0, startM);
  const e = Math.min(total, endM);
  if (e <= s) return [];

  const steps = Math.max(2, Math.ceil((e - s) / 12));
  const pts: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const m = s + ((e - s) * i) / steps;
    pts.push(pointAlongPolyline(coords, m, lateralM));
  }
  return pts;
}

/**
 * Determine human-readable compass labels (e.g. North / South Curb or West / East Curb)
 * based on overall road segment bearing.
 */
export function getCurbCompassLabels(coords: [number, number][]): {
  leftSideCompass: string;
  rightSideCompass: string;
} {
  if (coords.length < 2) {
    return { leftSideCompass: 'Left Curb', rightSideCompass: 'Right Curb' };
  }
  const start = coords[0];
  const end = coords[coords.length - 1];
  const { eastM, northM } = toLocalMetres(start, end);
  // Bearing angle in degrees: 0 = North, 90 = East, 180 = South, 270 = West
  const bearing = ((Math.atan2(eastM, northM) * 180) / Math.PI + 360) % 360;

  if (bearing >= 45 && bearing < 135) {
    // Digitized roughly West -> East: Left is North, Right is South
    return { leftSideCompass: 'North Curb', rightSideCompass: 'South Curb' };
  }
  if (bearing >= 135 && bearing < 225) {
    // Digitized roughly North -> South: Left is East, Right is West
    return { leftSideCompass: 'East Curb', rightSideCompass: 'West Curb' };
  }
  if (bearing >= 225 && bearing < 315) {
    // Digitized roughly East -> West: Left is South, Right is North
    return { leftSideCompass: 'South Curb', rightSideCompass: 'North Curb' };
  }
  // Digitized roughly South -> North: Left is West, Right is East
  return { leftSideCompass: 'West Curb', rightSideCompass: 'East Curb' };
}

/**
 * Ray-casting point-in-ring test for [lat, lng] coordinates.
 */
export function pointInRing(pt: [number, number], ring: [number, number][]): boolean {
  const [lat, lng] = pt;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const yi = ring[i][0];
    const xi = ring[i][1];
    const yj = ring[j][0];
    const xj = ring[j][1];
    const intersect =
      yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function pointInMultiRings(
  pt: [number, number],
  rings: [number, number][][]
): boolean {
  for (const ring of rings) {
    if (pointInRing(pt, ring)) return true;
  }
  return false;
}

export function computeBBoxFromRings(rings: [number, number][][]): {
  bbox: BBox;
  centroid: [number, number];
} {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  let sumLat = 0;
  let sumLng = 0;
  let count = 0;

  for (const ring of rings) {
    for (const [lat, lng] of ring) {
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      sumLat += lat;
      sumLng += lng;
      count++;
    }
  }

  if (count === 0) {
    return {
      bbox: { minLat: 53.5, maxLat: 53.6, minLng: -113.6, maxLng: -113.4 },
      centroid: [53.5461, -113.4938],
    };
  }

  return {
    bbox: { minLat, maxLat, minLng, maxLng },
    centroid: [sumLat / count, sumLng / count],
  };
}
