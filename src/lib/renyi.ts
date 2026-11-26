/**
 * Alfréd Rényi's Parking Problem (1958) — Random Sequential Adsorption (RSA) on 1D Curb Segments
 *
 * When vehicles of effective unit length `l` (e.g. 7.0m Design Standard) arrive sequentially and park
 * at uniformly random positions along an unmarked legal curb island of length `L`, poor placement by
 * early arrivals (especially the very first car!) leaves stranded gaps < `l` that can never fit another car.
 *
 * Rényi's Parking Constant: C = 0.7475979202534114...
 * For large x = L / l: E[N(x)] ~ C * x + (C - 1)
 */

export const RENYI_CONSTANT = 0.7475979202534114;

const STEP = 0.02; // High-precision 0.02 car-unit grid (0.14m resolution at 7m stall)
const MAX_TABULATED_X = 35;
const GRID_SIZE = Math.round(MAX_TABULATED_X / STEP) + 1;

// Precompute exact Rényi expectation M(x) via trapezoidal integral recurrence:
// M(x) = 0                            for 0 <= x < 1
// M(x) = 1                            for 1 <= x < 2
// M(x) = 1 + (2 / (x - 1)) * \int_0^{x - 1} M(t) dt   for x >= 2
const M_TABLE = new Float64Array(GRID_SIZE);
const PREFIX_INTEGRAL = new Float64Array(GRID_SIZE);

(function buildRenyiTable() {
  for (let i = 0; i < GRID_SIZE; i++) {
    const x = i * STEP;
    if (x < 1 - 1e-9) {
      M_TABLE[i] = 0;
    } else if (x < 2 - 1e-9) {
      M_TABLE[i] = 1;
    } else {
      // x - 1 corresponds to index i - (1 / STEP)
      const upperIdx = i - Math.round(1 / STEP);
      const integralVal = PREFIX_INTEGRAL[upperIdx];
      M_TABLE[i] = 1 + (2 / (x - 1)) * integralVal;
    }

    if (i > 0) {
      PREFIX_INTEGRAL[i] =
        PREFIX_INTEGRAL[i - 1] + 0.5 * STEP * (M_TABLE[i - 1] + M_TABLE[i]);
    }
  }
})();

/**
 * Exact expected number of parked cars M(L / carLen) under Rényi Random Sequential Adsorption.
 */
export function renyiExpectedCars(curbLengthM: number, carLengthM = 7.0): number {
  if (curbLengthM <= 0 || carLengthM <= 0) return 0;
  const x = curbLengthM / carLengthM;
  if (x < 1) return 0;
  if (x <= 2) return 1;
  if (x <= 3) {
    // Exact closed-form analytical solution on [2, 3]: 1 + 2*(x - 2)/(x - 1)
    return 1 + (2 * (x - 2)) / (x - 1);
  }
  if (x < MAX_TABULATED_X) {
    const exactIdx = x / STEP;
    const lo = Math.floor(exactIdx);
    const hi = Math.min(GRID_SIZE - 1, lo + 1);
    const frac = exactIdx - lo;
    return M_TABLE[lo] * (1 - frac) + M_TABLE[hi] * frac;
  }
  // Rényi's exact super-exponentially convergent asymptotic law for x >= 35
  return RENYI_CONSTANT * x + (RENYI_CONSTANT - 1);
}

export interface FirstCarPlacementAnalysis {
  islandLengthM: number;
  carLengthM: number;
  firstCarStartM: number;
  firstCarEndM: number;
  leftGapM: number;
  rightGapM: number;
  leftCarsCount: number;
  rightCarsCount: number;
  designMaxTotalCars: number;
  conservativeTotalCars: number;
  bestCaseAfterFirstCar: number; // 1 + leftCarsCount + rightCarsCount
  renyiExpectedAfterFirstCar: number; // 1 + M(leftGap/l) + M(rightGap/l)
  carsLostByFirstCarChoice: number; // designMaxTotalCars - bestCaseAfterFirstCar
  wastedLeftM: number;
  wastedRightM: number;
  deadZoneIntervals: { startM: number; endM: number }[]; // firstCarStartM zones that lose >= 1 car
  deadZoneProbability: number; // fraction of valid first-car placements that immediately destroy >= 1 stall
}

/**
 * Evaluates the exact geometric and stochastic impact of where the FIRST driver chooses to park
 * on an unmarked continuous curb island of length `islandLengthM`.
 */
export function analyzeFirstCarPlacement(
  islandLengthM: number,
  firstCarStartM: number,
  carLengthM = 7.0,
  conservativeLengthM = 10.5
): FirstCarPlacementAnalysis {
  const designMaxTotalCars = Math.floor((islandLengthM + 1e-4) / carLengthM);
  const conservativeTotalCars = Math.floor((islandLengthM + 1e-4) / conservativeLengthM);

  if (islandLengthM + 1e-4 < carLengthM) {
    return {
      islandLengthM,
      carLengthM,
      firstCarStartM: 0,
      firstCarEndM: 0,
      leftGapM: islandLengthM,
      rightGapM: 0,
      leftCarsCount: 0,
      rightCarsCount: 0,
      designMaxTotalCars: 0,
      conservativeTotalCars: 0,
      bestCaseAfterFirstCar: 0,
      renyiExpectedAfterFirstCar: 0,
      carsLostByFirstCarChoice: 0,
      wastedLeftM: islandLengthM,
      wastedRightM: 0,
      deadZoneIntervals: [],
      deadZoneProbability: 0,
    };
  }

  const maxStart = Math.max(0, islandLengthM - carLengthM);
  const clampedStart = Math.max(0, Math.min(maxStart, firstCarStartM));
  const firstCarEndM = Math.min(islandLengthM, clampedStart + carLengthM);
  const leftGapM = clampedStart;
  const rightGapM = Math.max(0, islandLengthM - firstCarEndM);

  const leftDesign = Math.floor((leftGapM + 1e-4) / carLengthM);
  const rightDesign = Math.floor((rightGapM + 1e-4) / carLengthM);
  const bestCaseAfterFirstCar = 1 + leftDesign + rightDesign;

  const renyiExpectedAfterFirstCar =
    1 + renyiExpectedCars(leftGapM, carLengthM) + renyiExpectedCars(rightGapM, carLengthM);

  // Sample [0, maxStart] to locate exact "Dead Zones" where 1 + floor(u/l) + floor((L-l-u)/l) < designMaxTotalCars
  const deadZoneIntervals: { startM: number; endM: number }[] = [];
  let deadZoneTotalM = 0;

  if (maxStart > 0.05 && designMaxTotalCars >= 2) {
    const steps = 400;
    let inDead = false;
    let segStart = 0;

    for (let i = 0; i <= steps; i++) {
      const u = (maxStart * i) / steps;
      const cap =
        1 +
        Math.floor((u + 1e-4) / carLengthM) +
        Math.floor((maxStart - u + 1e-4) / carLengthM);
      const losesStall = cap < designMaxTotalCars;

      if (losesStall && !inDead) {
        inDead = true;
        segStart = u;
      } else if (!losesStall && inDead) {
        inDead = false;
        deadZoneIntervals.push({ startM: segStart, endM: u });
        deadZoneTotalM += u - segStart;
      }
    }
    if (inDead) {
      deadZoneIntervals.push({ startM: segStart, endM: maxStart });
      deadZoneTotalM += maxStart - segStart;
    }
  }

  return {
    islandLengthM,
    carLengthM,
    firstCarStartM: clampedStart,
    firstCarEndM,
    leftGapM,
    rightGapM,
    leftCarsCount: leftDesign,
    rightCarsCount: rightDesign,
    designMaxTotalCars,
    conservativeTotalCars,
    bestCaseAfterFirstCar,
    renyiExpectedAfterFirstCar,
    carsLostByFirstCarChoice: Math.max(0, designMaxTotalCars - bestCaseAfterFirstCar),
    wastedLeftM: Math.max(0, leftGapM - leftDesign * carLengthM),
    wastedRightM: Math.max(0, rightGapM - rightDesign * carLengthM),
    deadZoneIntervals,
    deadZoneProbability: maxStart > 0.01 ? Math.min(1, deadZoneTotalM / maxStart) : 0,
  };
}

export interface MonteCarloTrialResult {
  trials: number;
  meanOccupancy: number;
  stdDevOccupancy: number;
  minOccupancy: number;
  maxOccupancy: number;
  histogram: { cars: number; count: number; probability: number }[];
  samplePlacement: { startM: number; endM: number; arrivalOrder: number }[];
  reelPlacements: { startM: number; endM: number; arrivalOrder: number }[][];
}

/**
 * Simulates `trials` days of uncoordinated Random Sequential Adsorption parking along a curb island
 * (or array of curb islands) of vehicle footprint `carLengthM`.
 */
export function simulateRenyiMonteCarlo(
  islandLengthsM: number[],
  carLengthM = 7.0,
  trials = 500
): MonteCarloTrialResult {
  const counts = new Map<number, number>();
  let sum = 0;
  let minOcc = Infinity;
  let maxOcc = 0;
  let samplePlacement: { startM: number; endM: number; arrivalOrder: number }[] = [];
  const spinDayPlacements: { startM: number; endM: number; arrivalOrder: number }[][] = [];
  const REEL_STOP_COUNT = 25;

  function packSingleIslandRandomly(
    lengthM: number,
    recordPositions: boolean
  ): { count: number; cars: { startM: number; endM: number; arrivalOrder: number }[] } {
    if (lengthM < carLengthM) return { count: 0, cars: [] };
    const gaps: { s: number; e: number }[] = [{ s: 0, e: lengthM }];
    const placed: { startM: number; endM: number; arrivalOrder: number }[] = [];
    let order = 1;

    while (gaps.length > 0) {
      // Weight gap selection by available placement span (gapLen - carLengthM)
      let totalSpan = 0;
      for (const g of gaps) {
        totalSpan += Math.max(0, g.e - g.s - carLengthM);
      }

      let chosenIdx = 0;
      let chosenStart = gaps[0].s;

      if (totalSpan <= 1e-6) {
        // Exact tight fit of 1 car in first eligible gap
        chosenIdx = 0;
        chosenStart = gaps[0].s;
      } else {
        let r = Math.random() * totalSpan;
        for (let i = 0; i < gaps.length; i++) {
          const span = Math.max(0, gaps[i].e - gaps[i].s - carLengthM);
          if (r <= span || i === gaps.length - 1) {
            chosenIdx = i;
            chosenStart = gaps[i].s + Math.min(span, Math.max(0, r));
            break;
          }
          r -= span;
        }
      }

      const gap = gaps[chosenIdx];
      gaps.splice(chosenIdx, 1);

      const carEnd = chosenStart + carLengthM;
      if (recordPositions) {
        placed.push({ startM: chosenStart, endM: carEnd, arrivalOrder: order++ });
      } else {
        order++;
      }

      if (chosenStart - gap.s >= carLengthM) {
        gaps.push({ s: gap.s, e: chosenStart });
      }
      if (gap.e - carEnd >= carLengthM) {
        gaps.push({ s: carEnd, e: gap.e });
      }
    }

    return { count: order - 1, cars: placed };
  }

  for (let t = 0; t < trials; t++) {
    let dayTotal = 0;
    const recordFirstIsland = t < REEL_STOP_COUNT;
    for (let k = 0; k < islandLengthsM.length; k++) {
      const res = packSingleIslandRandomly(islandLengthsM[k], recordFirstIsland && k === 0);
      dayTotal += res.count;
      if (k === 0 && recordFirstIsland) {
        if (t === 0) {
          samplePlacement = res.cars;
        } else {
          spinDayPlacements.push(res.cars);
        }
      }
    }
    sum += dayTotal;
    if (dayTotal < minOcc) minOcc = dayTotal;
    if (dayTotal > maxOcc) maxOcc = dayTotal;
    counts.set(dayTotal, (counts.get(dayTotal) || 0) + 1);
  }

  if (minOcc === Infinity) minOcc = 0;

  const meanOccupancy = trials > 0 ? sum / trials : 0;
  let sumSqDiff = 0;

  const histogram: { cars: number; count: number; probability: number }[] = [];
  for (let c = minOcc; c <= maxOcc; c++) {
    const cnt = counts.get(c) || 0;
    sumSqDiff += cnt * (c - meanOccupancy) * (c - meanOccupancy);
    histogram.push({
      cars: c,
      count: cnt,
      probability: trials > 0 ? cnt / trials : 0,
    });
  }

  const variance = trials > 1 ? sumSqDiff / (trials - 1) : 0;
  const stdDevOccupancy = Math.sqrt(Math.max(0, variance));
  const reelPlacements = [...spinDayPlacements, samplePlacement];

  return {
    trials,
    meanOccupancy,
    stdDevOccupancy,
    minOccupancy: minOcc,
    maxOccupancy: maxOcc,
    histogram,
    samplePlacement,
    reelPlacements,
  };
}
