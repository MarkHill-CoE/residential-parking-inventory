import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Shuffle } from 'lucide-react';
import type { EvaluatedBlock, RuleConfig } from '../types/parking';
import {
  RENYI_CONSTANT,
  analyzeFirstCarPlacement,
  renyiExpectedCars,
  simulateRenyiMonteCarlo,
  type MonteCarloTrialResult,
} from '../lib/renyi';
import {
  prepareHiDpiCanvas,
  renderSampleArrivalRetroStrip,
  renderSingleCurbLabScene,
  type LabArrivalAnimationState,
  type LabArrivalCar,
} from '../lib/retroCurbRenderer';
import { RetroSpriteBadge } from './RetroSpriteBadge';

// Interactive parking simulator showing how the first parked car affects total street capacity
interface RenyiParkingLabViewProps {
  isDark?: boolean;
  blocks: EvaluatedBlock[];
  selectedBlock?: EvaluatedBlock | null;
  rules: RuleConfig;
  initialIslandLengthM?: number;
  initialIslandLabel?: string;
}

function getBestBlockCurbIsland(block: EvaluatedBlock | null | undefined): {
  lengthM: number;
  label: string;
} | null {
  if (!block) return null;
  const candidates = [
    ...block.leftCurb.usableIslands.map((isl) => ({
      isl,
      compassLabel: block.leftCurb.compassLabel,
    })),
    ...block.rightCurb.usableIslands.map((isl) => ({
      isl,
      compassLabel: block.rightCurb.compassLabel,
    })),
  ].filter((c) => c.isl.lengthM >= 5.0);

  if (candidates.length > 0) {
    candidates.sort((a, b) => b.isl.lengthM - a.isl.lengthM);
    const best = candidates[0];
    return {
      lengthM: Number(best.isl.lengthM.toFixed(1)),
      label: `${block.streetAbbrev} (${block.blockLabel}, ${best.compassLabel} Space #${best.isl.index})`,
    };
  }

  const fallbackCurb =
    block.leftCurb.usableLengthM >= block.rightCurb.usableLengthM
      ? block.leftCurb
      : block.rightCurb;
  if (fallbackCurb.usableLengthM >= 5.0) {
    return {
      lengthM: Number(fallbackCurb.usableLengthM.toFixed(1)),
      label: `${block.streetAbbrev} (${block.blockLabel}, ${fallbackCurb.compassLabel} Usable Curb)`,
    };
  }

  return null;
}

export const RenyiParkingLabView: React.FC<RenyiParkingLabViewProps> = ({
  isDark = false,
  blocks,
  selectedBlock = null,
  rules,
  initialIslandLengthM,
  initialIslandLabel,
}) => {
  const initialFromBlock = getBestBlockCurbIsland(selectedBlock);
  const [islandLengthM, setIslandLengthM] = useState<number>(
    initialIslandLengthM ?? initialFromBlock?.lengthM ?? 16.5
  );
  const [islandContextLabel, setIslandContextLabel] = useState<string>(
    initialIslandLabel ??
      initialFromBlock?.label ??
      'Typical Mature Residential Curb Space (16.5m)'
  );
  const [firstCarStartM, setFirstCarStartM] = useState<number>(4.5);
  const [trialSeed, setTrialSeed] = useState<number>(1);
  const lastSyncedBlockKeyRef = useRef<string | null>(
    selectedBlock ? `${selectedBlock.id}:${rules.seasonMode}:${rules.winterClearedWidthM}` : null
  );

  useEffect(() => {
    if (typeof initialIslandLengthM === 'number' && initialIslandLengthM > 0) {
      setIslandLengthM(initialIslandLengthM);
      setIslandContextLabel(
        initialIslandLabel ?? `Selected Edmonton Curb Space (${initialIslandLengthM.toFixed(1)}m)`
      );
      const maxS = Math.max(0, initialIslandLengthM - rules.designStallLengthM);
      setFirstCarStartM(Number((maxS * 0.42).toFixed(1)));
      if (selectedBlock) {
        lastSyncedBlockKeyRef.current = `${selectedBlock.id}:${rules.seasonMode}:${rules.winterClearedWidthM}`;
      }
    }
  }, [initialIslandLengthM, initialIslandLabel, rules.designStallLengthM, selectedBlock, rules.seasonMode, rules.winterClearedWidthM]);

  // Keep selected block's effective usable curbside space synced when switching blocks or winter settings
  useEffect(() => {
    if (!selectedBlock) return;
    const syncKey = `${selectedBlock.id}:${rules.seasonMode}:${rules.winterClearedWidthM}`;
    if (lastSyncedBlockKeyRef.current === syncKey) return;
    lastSyncedBlockKeyRef.current = syncKey;

    const best = getBestBlockCurbIsland(selectedBlock);
    if (best) {
      setIslandLengthM(best.lengthM);
      setIslandContextLabel(best.label);
      const maxS = Math.max(0, best.lengthM - rules.designStallLengthM);
      setFirstCarStartM(Number((maxS * 0.42).toFixed(1)));
    }
  }, [selectedBlock, rules.seasonMode, rules.winterClearedWidthM, rules.designStallLengthM]);

  const labCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sampleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [labSize, setLabSize] = useState<{ w: number; h: number }>({ w: 760, h: 168 });
  const [sampleSize, setSampleSize] = useState<{ w: number; h: number }>({ w: 380, h: 56 });
  const [dprTick, setDprTick] = useState<number>(0);
  const slotSpinStartRef = useRef<number | null>(null);
  const slotSpinIslandRef = useRef<number | null>(null);
  const [isSlotSpinning, setIsSlotSpinning] = useState<boolean>(false);
  const runIdCounterRef = useRef<number>(1);
  const [pastRunsState, setPastRunsState] = useState<{
    paramKey: string;
    entries: { id: number; result: MonteCarloTrialResult }[];
  }>({ paramKey: '', entries: [] });

  const maxFirstCarStart = Math.max(0, islandLengthM - rules.designStallLengthM);
  const clampedStart = Math.min(maxFirstCarStart, Math.max(0, firstCarStartM));

  // Computes remaining cars and wasted curb space for the chosen Car #1 position
  const placement = useMemo(
    () =>
      analyzeFirstCarPlacement(
        islandLengthM,
        clampedStart,
        rules.designStallLengthM,
        rules.conservativeStallLengthM
      ),
    [islandLengthM, clampedStart, rules.designStallLengthM, rules.conservativeStallLengthM]
  );

  // Simulates 500 days of random parking arrivals on this unmarked curb strip
  const monteCarlo = useMemo(() => {
    void trialSeed;
    return simulateRenyiMonteCarlo([islandLengthM], rules.designStallLengthM, 500);
  }, [islandLengthM, rules.designStallLengthM, trialSeed]);

  const currentRunParamKey = `${islandLengthM.toFixed(2)}:${rules.designStallLengthM.toFixed(2)}`;

  // Empty-street + 0.5s debounce + randomized sequential arrival animation for the First-Car curb canvas
  const showHeroWhileSlidingRef = useRef<boolean>(false);
  const [arrivalState, setArrivalState] = useState<LabArrivalAnimationState>({
    active: true,
    cars: [],
    allParked: false,
  });

  useEffect(() => {
    const canFitAny = islandLengthM + 1e-4 >= rules.designStallLengthM;
    const showHeroNow = showHeroWhileSlidingRef.current && canFitAny;
    showHeroWhileSlidingRef.current = false;

    const heroCar: LabArrivalCar = {
      slotStartM: placement.firstCarStartM,
      variantIdx: 0,
      isHero: true,
      arrivalOrder: 1,
      progress: 1,
    };

    setArrivalState({
      active: true,
      cars: showHeroNow ? [heroCar] : [],
      allParked: false,
    });

    let rafId: number | null = null;
    let intervalId: number | null = null;

    const timerId = window.setTimeout(() => {
      if (!canFitAny) {
        setArrivalState({ active: true, cars: [], allParked: true });
        return;
      }

      const remaining: Omit<LabArrivalCar, 'arrivalOrder' | 'progress'>[] = [];
      for (let i = 0; i < placement.leftCarsCount; i++) {
        remaining.push({
          slotStartM: i * rules.designStallLengthM,
          variantIdx: i + 1,
          isHero: false,
        });
      }
      for (let i = 0; i < placement.rightCarsCount; i++) {
        remaining.push({
          slotStartM: placement.firstCarEndM + i * rules.designStallLengthM,
          variantIdx: i + 4,
          isHero: false,
        });
      }

      // Fisher-Yates shuffle so subsequent vehicles arrive and park in random order
      for (let i = remaining.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = remaining[i];
        remaining[i] = remaining[j];
        remaining[j] = tmp;
      }

      const schedule: LabArrivalCar[] = [
        {
          slotStartM: placement.firstCarStartM,
          variantIdx: 0,
          isHero: true,
          arrivalOrder: 1,
          progress: showHeroNow ? 1 : 0,
        },
        ...remaining.map((car, idx) => ({
          ...car,
          arrivalOrder: idx + 2,
          progress: 0,
        })),
      ];

      const prefersReducedMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      if (prefersReducedMotion) {
        let count = showHeroNow ? Math.min(schedule.length, 2) : 1;
        setArrivalState({
          active: true,
          cars: schedule.slice(0, count).map((c) => ({ ...c, progress: 1 })),
          allParked: count >= schedule.length,
        });
        if (count < schedule.length) {
          intervalId = window.setInterval(() => {
            count += 1;
            const done = count >= schedule.length;
            setArrivalState({
              active: true,
              cars: schedule.slice(0, count).map((c) => ({ ...c, progress: 1 })),
              allParked: done,
            });
            if (done && intervalId !== null) {
              window.clearInterval(intervalId);
              intervalId = null;
            }
          }, 220);
        }
        return;
      }

      const STAGGER_MS = 280;
      const SLIDE_MS = 240;
      const animStart = performance.now();

      const step = (now: number) => {
        const elapsed = now - animStart;
        const visibleCars: LabArrivalCar[] = [];
        let allDone = true;

        for (let i = 0; i < schedule.length; i++) {
          if (showHeroNow && i === 0) {
            visibleCars.push(schedule[0]);
            continue;
          }
          const staggerIdx = showHeroNow ? i - 1 : i;
          const carStart = staggerIdx * STAGGER_MS;
          if (elapsed < carStart) {
            allDone = false;
            continue;
          }
          const progress = Math.min(1, (elapsed - carStart) / SLIDE_MS);
          if (progress < 1) allDone = false;
          visibleCars.push({ ...schedule[i], progress });
        }

        setArrivalState({
          active: true,
          cars: visibleCars,
          allParked: allDone,
        });

        if (!allDone) {
          rafId = window.requestAnimationFrame(step);
        } else {
          rafId = null;
        }
      };

      rafId = window.requestAnimationFrame(step);
    }, 500);

    return () => {
      window.clearTimeout(timerId);
      if (intervalId !== null) window.clearInterval(intervalId);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [
    clampedStart,
    islandLengthM,
    rules.designStallLengthM,
    rules.conservativeStallLengthM,
    rules.seasonMode,
    rules.winterClearedWidthM,
    placement,
  ]);

  // Track logical CSS dimensions and devicePixelRatio for crisp HiDPI procedural rendering
  useEffect(() => {
    const labCanvas = labCanvasRef.current;
    const sampleCanvas = sampleCanvasRef.current;

    const syncSizes = () => {
      if (labCanvas) {
        const r = labCanvas.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          const nextW = Math.max(220, Math.round(r.width));
          const nextH = Math.max(120, Math.round(r.height));
          setLabSize((prev) =>
            Math.abs(prev.w - nextW) >= 1 || Math.abs(prev.h - nextH) >= 1
              ? { w: nextW, h: nextH }
              : prev
          );
        }
      }
      if (sampleCanvas) {
        const r = sampleCanvas.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          const nextW = Math.max(180, Math.round(r.width));
          const nextH = Math.max(44, Math.round(r.height));
          setSampleSize((prev) =>
            Math.abs(prev.w - nextW) >= 1 || Math.abs(prev.h - nextH) >= 1
              ? { w: nextW, h: nextH }
              : prev
          );
        }
      }
    };

    const onWindowResize = () => {
      syncSizes();
      setDprTick((t) => t + 1);
    };

    syncSizes();
    const ro = new ResizeObserver(syncSizes);
    if (labCanvas) ro.observe(labCanvas);
    if (sampleCanvas) ro.observe(sampleCanvas);
    window.addEventListener('resize', onWindowResize);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', onWindowResize);
    };
  }, []);

  // Draw main HiDPI modern mobile-game overhead First-Car Curb Simulator
  useEffect(() => {
    const canvas = labCanvasRef.current;
    if (!canvas) return;
    const ctx = prepareHiDpiCanvas(canvas, labSize.w, labSize.h);
    if (!ctx) return;

    renderSingleCurbLabScene(
      ctx,
      labSize.w,
      labSize.h,
      islandLengthM,
      rules,
      placement,
      arrivalState
    );
  }, [labSize.w, labSize.h, islandLengthM, rules, placement, arrivalState, dprTick]);

  // Draw HiDPI modern mobile-game Sample Day Arrival Order strip (with 2.5s slot-machine reel spin on Randomize click)
  useEffect(() => {
    const canvas = sampleCanvasRef.current;
    if (!canvas) return;

    const isWinter = rules.seasonMode === 'winter';

    // Cancel any in-flight spin if curb length changed mid-spin
    if (
      slotSpinStartRef.current !== null &&
      slotSpinIslandRef.current !== null &&
      Math.abs(slotSpinIslandRef.current - islandLengthM) > 1e-4
    ) {
      slotSpinStartRef.current = null;
      slotSpinIslandRef.current = null;
      setIsSlotSpinning(false);
    }

    const drawStatic = () => {
      const ctx = prepareHiDpiCanvas(canvas, sampleSize.w, sampleSize.h);
      if (!ctx) return;
      renderSampleArrivalRetroStrip(
        ctx,
        sampleSize.w,
        sampleSize.h,
        islandLengthM,
        monteCarlo.samplePlacement,
        isWinter,
        null
      );
    };

    if (slotSpinStartRef.current === null) {
      drawStatic();
      return;
    }

    const TOTAL_DURATION_MS = 2500;
    const SPIN_PHASE_MS = 2300;
    const SETTLE_PHASE_MS = TOTAL_DURATION_MS - SPIN_PHASE_MS;
    const frames =
      monteCarlo.reelPlacements.length >= 2
        ? monteCarlo.reelPlacements
        : [monteCarlo.samplePlacement, monteCarlo.samplePlacement];
    const totalSteps = frames.length - 1;

    let rafId: number | null = null;

    const tick = (now: number) => {
      const startTime = slotSpinStartRef.current;
      if (startTime === null) {
        drawStatic();
        return;
      }

      const elapsed = Math.max(0, now - startTime);
      if (elapsed >= TOTAL_DURATION_MS) {
        slotSpinStartRef.current = null;
        slotSpinIslandRef.current = null;
        setIsSlotSpinning(false);
        drawStatic();
        return;
      }

      const ctx = prepareHiDpiCanvas(canvas, sampleSize.w, sampleSize.h);
      if (!ctx) return;

      if (elapsed < SPIN_PHASE_MS) {
        const u = elapsed / SPIN_PHASE_MS;
        // High initial reel velocity decelerating smoothly into deliberate mechanical ticks
        const eased = 0.88 * (1 - Math.pow(1 - u, 2.8)) + 0.12 * u;
        const velocityNorm = Math.min(1, Math.max(0, Math.pow(1 - u, 1.8)));
        const pos = Math.min(totalSteps - 1e-6, eased * totalSteps);
        const idx = Math.floor(pos);
        const rawFrac = pos - idx;

        // Progressive mechanical slot-detent pause as velocity drops
        const holdRatio = 0.36 * (1 - velocityNorm);
        let shapedFrac = 0;
        if (rawFrac > holdRatio) {
          const tRoll = (rawFrac - holdRatio) / Math.max(1e-6, 1 - holdRatio);
          shapedFrac = tRoll * tRoll * (3 - 2 * tRoll);
        }

        renderSampleArrivalRetroStrip(
          ctx,
          sampleSize.w,
          sampleSize.h,
          islandLengthM,
          monteCarlo.samplePlacement,
          isWinter,
          {
            active: true,
            currentCars: frames[idx],
            nextCars: frames[Math.min(frames.length - 1, idx + 1)],
            reelOffsetFrac: shapedFrac,
            settleOffsetPx: 0,
            velocityNorm,
          }
        );
      } else {
        // Final 200ms damped mechanical lock-in settle onto Sample Day Arrival Order
        const s = Math.min(1, (elapsed - SPIN_PHASE_MS) / SETTLE_PHASE_MS);
        const settleOffsetPx = 3.2 * Math.sin(Math.PI * s) * (1 - 0.35 * s);

        renderSampleArrivalRetroStrip(
          ctx,
          sampleSize.w,
          sampleSize.h,
          islandLengthM,
          monteCarlo.samplePlacement,
          isWinter,
          {
            active: true,
            currentCars: monteCarlo.samplePlacement,
            nextCars: monteCarlo.samplePlacement,
            reelOffsetFrac: 0,
            settleOffsetPx,
            velocityNorm: 0,
          }
        );
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [
    sampleSize.w,
    sampleSize.h,
    islandLengthM,
    monteCarlo.samplePlacement,
    monteCarlo.reelPlacements,
    rules.seasonMode,
    dprTick,
    trialSeed,
  ]);

  // Picks real curb strips of varied lengths from the currently selected Edmonton neighbourhood
  const realIslandSamples = useMemo(() => {
    const items: { label: string; lengthM: number; typology: string }[] = [];
    for (const blk of blocks) {
      for (const curb of [blk.leftCurb, blk.rightCurb]) {
        for (const isl of curb.usableIslands) {
          if (isl.lengthM >= 5.0 && isl.lengthM <= 85) {
            items.push({
              label: `${blk.streetAbbrev} (${blk.blockLabel}, ${curb.compassLabel})`,
              lengthM: Number(isl.lengthM.toFixed(1)),
              typology: curb.hasRearAlley ? 'Alley-Backed' : 'Front-Driveway',
            });
          }
        }
      }
      if (items.length >= 40) break;
    }

    const buckets = [6.2, 12.5, 16.5, 24.0, 38.0, 56.0];
    const picked: { label: string; lengthM: number; typology: string }[] = [];
    for (const target of buckets) {
      const closest = items.reduce<{
        item: (typeof items)[0] | null;
        diff: number;
      }>(
        (acc, cur) => {
          const d = Math.abs(cur.lengthM - target);
          if (d < acc.diff && !picked.some((p) => p.label === cur.label)) {
            return { item: cur, diff: d };
          }
          return acc;
        },
        { item: null, diff: Infinity }
      );
      if (closest.item) picked.push(closest.item);
    }
    return picked;
  }, [blocks]);

  const xAxisMaxM = Math.max(5, Number(islandLengthM.toFixed(1)));

  const designStallM = Math.max(4, rules.designStallLengthM);
  const conservStallM = Math.max(4, rules.conservativeStallLengthM);

  const maxCarsY = useMemo(() => {
    const maxDesign = Math.floor((xAxisMaxM + 1e-5) / designStallM);
    if (maxDesign <= 3) return 4;
    if (maxDesign <= 5) return 6;
    return Math.ceil((maxDesign + 1) / 2) * 2;
  }, [xAxisMaxM, designStallM]);

  const yTicks = useMemo(() => {
    const step = maxCarsY <= 6 ? 1 : maxCarsY <= 12 ? 2 : 4;
    const ticks: number[] = [];
    for (let y = 0; y <= maxCarsY; y += step) ticks.push(y);
    if (ticks[ticks.length - 1] !== maxCarsY) ticks.push(maxCarsY);
    return ticks;
  }, [maxCarsY]);

  // Builds comparison curves spanning exactly 0m to xAxisMaxM (effective usable curbside space)
  const curvePoints = useMemo(() => {
    const lValues = new Set<number>([0, xAxisMaxM]);
    const sampleStep = Math.max(0.15, xAxisMaxM / 140);
    for (let L = sampleStep; L < xAxisMaxM; L += sampleStep) {
      lValues.add(Number(L.toFixed(4)));
    }
    // Insert exact step transition vertices so vertical step risers stay razor-sharp at every X scale
    for (const stall of [designStallM, conservStallM]) {
      for (let k = 1; k * stall <= xAxisMaxM + 1e-6; k++) {
        const jump = k * stall;
        if (jump > 0.002) lValues.add(Number((jump - 0.001).toFixed(4)));
        if (jump <= xAxisMaxM) lValues.add(Number(jump.toFixed(4)));
      }
    }

    const sortedLs = Array.from(lValues).sort((a, b) => a - b);
    return sortedLs.map((L) => ({
      L,
      design: Math.floor((L + 1e-5) / designStallM),
      conservative: Math.floor((L + 1e-5) / conservStallM),
      renyi: renyiExpectedCars(L, designStallM),
    }));
  }, [xAxisMaxM, designStallM, conservStallM]);

  const svgWidth = 690;
  const svgHeight = 282;
  const padLeft = 56;
  const padRight = 82;
  const padTop = 24;
  const padBottom = 46;
  const plotW = svgWidth - padLeft - padRight;
  const plotH = svgHeight - padTop - padBottom;

  const toX = (L: number) => padLeft + (Math.min(xAxisMaxM, Math.max(0, L)) / xAxisMaxM) * plotW;
  const toY = (cars: number) => padTop + plotH - (Math.min(maxCarsY, cars) / maxCarsY) * plotH;

  const renyiAtCurbEnd = renyiExpectedCars(xAxisMaxM, designStallM);
  const renyiIntersectX = toX(xAxisMaxM);
  const renyiIntersectY = toY(renyiAtCurbEnd);
  const renyiBadgeCenterY = Math.min(
    padTop + plotH - 10,
    Math.max(padTop + 10, renyiIntersectY)
  );

  const xTicks = useMemo(() => {
    const step =
      xAxisMaxM <= 14 ? 2 : xAxisMaxM <= 36 ? 5 : xAxisMaxM <= 85 ? 10 : 20;
    const ticks: { value: number; isEndpoint: boolean }[] = [];
    for (let m = 0; m < xAxisMaxM; m += step) {
      const pxFromEnd = ((xAxisMaxM - m) / xAxisMaxM) * plotW;
      if (m === 0 || pxFromEnd >= 32) {
        ticks.push({ value: m, isEndpoint: false });
      }
    }
    ticks.push({ value: xAxisMaxM, isEndpoint: true });
    return ticks;
  }, [xAxisMaxM, plotW]);

  const buildPath = (key: 'design' | 'conservative' | 'renyi') =>
    curvePoints
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'}${toX(p.L).toFixed(1)},${toY(p[key]).toFixed(1)}`)
      .join(' ');

  // Compute flat tread midpoints along step lines up to xAxisMaxM so car & truck icons rest cleanly atop each plateau
  const designStepIcons = useMemo(() => {
    const items: { k: number; centerM: number; treadPx: number }[] = [];
    for (let k = 1; k <= maxCarsY; k++) {
      const startM = k * designStallM;
      if (startM >= xAxisMaxM - 0.25) break;
      const endM = Math.min(xAxisMaxM, (k + 1) * designStallM);
      const treadPx = ((endM - startM) / xAxisMaxM) * plotW;
      if (treadPx >= 24) {
        items.push({ k, centerM: (startM + endM) / 2, treadPx });
      }
    }
    return items;
  }, [designStallM, xAxisMaxM, maxCarsY, plotW]);

  const conservativeStepIcons = useMemo(() => {
    const items: { k: number; centerM: number; treadPx: number }[] = [];
    for (let k = 1; k <= maxCarsY; k++) {
      const startM = k * conservStallM;
      if (startM >= xAxisMaxM - 0.25) break;
      const endM = Math.min(xAxisMaxM, (k + 1) * conservStallM);
      const treadPx = ((endM - startM) / xAxisMaxM) * plotW;
      if (treadPx >= 28) {
        items.push({ k, centerM: (startM + endM) / 2, treadPx });
      }
    }
    return items;
  }, [conservStallM, xAxisMaxM, maxCarsY, plotW]);

  // Vertical column histogram + upright standard deviation bell curve with up to 4 overlaid run layers (100%, 75%, 50%, 25%)
  const outcomesChart = useMemo(() => {
    const LAYER_OPACITIES = [1.0, 0.75, 0.5, 0.25] as const;
    const validPastEntries =
      pastRunsState.paramKey === currentRunParamKey ? pastRunsState.entries.slice(0, 3) : [];

    const rawEntries: { id: number; result: MonteCarloTrialResult; opacity: number; isCurrent: boolean }[] = [
      { id: trialSeed * 10000, result: monteCarlo, opacity: LAYER_OPACITIES[0], isCurrent: true },
      ...validPastEntries.map((entry, idx) => ({
        id: entry.id,
        result: entry.result,
        opacity: LAYER_OPACITIES[idx + 1] ?? 0.25,
        isCurrent: false,
      })),
    ];

    let minPlotCars = Infinity;
    let maxPlotCars = 0;
    for (const item of rawEntries) {
      const r = item.result;
      const lo = Math.max(0, Math.min(r.minOccupancy - 1, Math.floor(r.meanOccupancy - r.stdDevOccupancy)));
      const hi = Math.max(r.maxOccupancy + 1, Math.ceil(r.meanOccupancy + r.stdDevOccupancy));
      if (lo < minPlotCars) minPlotCars = lo;
      if (hi > maxPlotCars) maxPlotCars = hi;
    }
    if (!Number.isFinite(minPlotCars)) minPlotCars = 0;
    maxPlotCars = Math.max(minPlotCars + 2, maxPlotCars);

    // Precompute per-layer discrete-normalized Gaussian helper & column histograms
    const prelimLayers = rawEntries.map((item) => {
      const r = item.result;
      const mean = r.meanOccupancy;
      const stdDev = r.stdDevOccupancy;
      const histMap = new Map<number, { count: number; probability: number }>();
      for (const h of r.histogram) {
        histMap.set(h.cars, { count: h.count, probability: h.probability });
      }

      const cols: { cars: number; count: number; probability: number }[] = [];
      for (let c = minPlotCars; c <= maxPlotCars; c++) {
        const found = histMap.get(c);
        cols.push({
          cars: c,
          count: found ? found.count : 0,
          probability: found ? found.probability : 0,
        });
      }

      const effectiveSigma = Math.max(stdDev, 0.22);
      let normZ = 0;
      const loSum = Math.floor(mean - 6 * effectiveSigma) - 2;
      const hiSum = Math.ceil(mean + 6 * effectiveSigma) + 2;
      for (let k = loSum; k <= hiSum; k++) {
        const z = (k - mean) / effectiveSigma;
        normZ += Math.exp(-0.5 * z * z);
      }
      if (normZ <= 1e-9) normZ = 1;

      const evalBellProb = (carsVal: number) => {
        const z = (carsVal - mean) / effectiveSigma;
        return Math.exp(-0.5 * z * z) / normZ;
      };

      const maxBarProb = Math.max(0.1, ...cols.map((c) => c.probability));
      const peakBellProb = evalBellProb(mean);

      return {
        id: item.id,
        opacity: item.opacity,
        isCurrent: item.isCurrent,
        mean,
        stdDev,
        cols,
        evalBellProb,
        maxBarProb,
        peakBellProb,
      };
    });

    const globalMaxProb = Math.max(
      0.1,
      ...prelimLayers.map((l) => Math.max(l.maxBarProb, l.peakBellProb))
    );
    const rawMaxProb = globalMaxProb * 1.12;

    let yMaxProb = 1.0;
    let yProbTicks = [0, 0.25, 0.5, 0.75, 1.0];
    if (rawMaxProb <= 0.5) {
      yMaxProb = 0.5;
      yProbTicks = [0, 0.1, 0.2, 0.3, 0.4, 0.5];
    } else if (rawMaxProb <= 0.6) {
      yMaxProb = 0.6;
      yProbTicks = [0, 0.15, 0.3, 0.45, 0.6];
    } else if (rawMaxProb <= 0.8) {
      yMaxProb = 0.8;
      yProbTicks = [0, 0.2, 0.4, 0.6, 0.8];
    }

    const ocWidth = 480;
    const ocHeight = 250;
    const ocPadLeft = 44;
    const ocPadRight = 14;
    const ocPadTop = 28;
    const ocPadBottom = 52;
    const ocPlotW = ocWidth - ocPadLeft - ocPadRight;
    const ocPlotH = ocHeight - ocPadTop - ocPadBottom;
    const yBaseline = ocPadTop + ocPlotH;

    const currentLayerPrelim = prelimLayers[0];
    const colCount = currentLayerPrelim.cols.length;
    const slotW = ocPlotW / Math.max(1, colCount);
    const barWidth = Math.min(46, Math.max(14, Math.round(slotW * 0.5)));

    const xMinVal = minPlotCars - 0.5;
    const xMaxVal = maxPlotCars + 0.5;

    const toOcX = (carsVal: number) =>
      ocPadLeft + ((carsVal - xMinVal) / Math.max(1e-6, xMaxVal - xMinVal)) * ocPlotW;
    const toOcY = (prob: number) =>
      ocPadTop + ocPlotH * (1 - Math.min(yMaxProb, Math.max(0, prob)) / yMaxProb);

    const curveSamples = 104;
    const layers = prelimLayers.map((layer) => {
      const curvePts: string[] = [];
      for (let i = 0; i <= curveSamples; i++) {
        const cVal = xMinVal + ((xMaxVal - xMinVal) * i) / curveSamples;
        const pVal = layer.evalBellProb(cVal);
        curvePts.push(`${i === 0 ? 'M' : 'L'}${toOcX(cVal).toFixed(1)},${toOcY(pVal).toFixed(1)}`);
      }
      const bellCurvePath = curvePts.join(' ');

      const hasSpread = layer.stdDev > 0.005;
      const minus1SigmaCars = Math.max(xMinVal, Math.max(0, layer.mean - layer.stdDev));
      const plus1SigmaCars = Math.min(xMaxVal, layer.mean + layer.stdDev);

      let sigmaBandPath = '';
      if (hasSpread && plus1SigmaCars > minus1SigmaCars + 1e-4) {
        const bandSteps = 40;
        const bandPts: string[] = [
          `M${toOcX(minus1SigmaCars).toFixed(1)},${yBaseline.toFixed(1)}`,
        ];
        for (let i = 0; i <= bandSteps; i++) {
          const cVal =
            minus1SigmaCars + ((plus1SigmaCars - minus1SigmaCars) * i) / bandSteps;
          bandPts.push(`L${toOcX(cVal).toFixed(1)},${toOcY(layer.evalBellProb(cVal)).toFixed(1)}`);
        }
        bandPts.push(`L${toOcX(plus1SigmaCars).toFixed(1)},${yBaseline.toFixed(1)} Z`);
        sigmaBandPath = bandPts.join(' ');
      }

      return {
        ...layer,
        bellCurvePath,
        hasSpread,
        minus1SigmaCars,
        plus1SigmaCars,
        sigmaBandPath,
      };
    });

    // Painter's order: oldest (25%) drawn first at back -> 50% -> 75% -> newest (100%) on top
    const layersOldestFirst = [...layers].reverse();
    const currentLayer = layers[0];

    return {
      mean: currentLayer.mean,
      stdDev: currentLayer.stdDev,
      cols: currentLayer.cols,
      layers,
      layersOldestFirst,
      colCount,
      yMaxProb,
      yProbTicks,
      ocWidth,
      ocHeight,
      ocPadLeft,
      ocPadRight,
      ocPadTop,
      ocPlotW,
      ocPlotH,
      yBaseline,
      barWidth,
      toOcX,
      toOcY,
    };
  }, [monteCarlo, pastRunsState, currentRunParamKey, trialSeed]);

  const gridStroke = isDark ? '#1F4480' : '#DDE3E6';
  const axisStroke = isDark ? '#7FA2C9' : '#4E6572';
  const tickTextFill = isDark ? '#ECEFF0' : '#193A5A';
  const axisLabelFill = isDark ? '#FFFFFF' : '#0E2730';
  const designStroke = isDark ? '#D8EBCF' : '#027648';
  const renyiStroke = isDark ? '#0098D5' : '#005087';
  const conservStroke = isDark ? '#F9D41B' : '#F37727';
  const markerStroke = isDark ? '#FFFFFF' : '#0E2730';
  const windowFill = isDark ? '#0E2730' : '#FFFFFF';
  const wheelFill = isDark ? '#0E2730' : '#0E2730';
  const wheelRimFill = isDark ? '#D3ECEF' : '#ECEFF0';

  return (
    <div className="max-w-[1380px] mx-auto px-4 sm:px-6 py-6 space-y-6 text-[#0E2730] dark:text-[#F4F2F1]">
      {/* Page Header */}
      <div className="border-b border-[#DDE3E6] dark:border-[#1F4480] pb-4">
        <div className="max-w-[70ch]">
          <h1 className="text-2xl font-bold text-[#0E2730] dark:text-white">
            Parking Lab: Why Unmarked Curbs Lose Spots (Rényi&apos;s Rule)
          </h1>
          <p className="text-base text-[#193A5A] dark:text-[#ECEFF0] mt-1.5 leading-relaxed">
            Neighbourhood streets do not have painted lines. When the first car parks near the middle of an open space instead of pulling right up to the end, small leftover gaps on both sides cannot fit another car. Math professor Alfréd Rényi proved random parking fills only about{' '}
            <strong className="font-mono text-[#0E2730] dark:text-white">
              {(RENYI_CONSTANT * 100).toFixed(1)}%
            </strong>{' '}
            of painted spots ({(rules.designStallLengthM / RENYI_CONSTANT).toFixed(2)} m per car). Add extra room to pull in and out, and real life matches our{' '}
            <strong className="font-mono text-[#0E2730] dark:text-[#F9D41B]">
              {rules.conservativeStallLengthM}m Everyday Fit
            </strong>
            .
          </p>
        </div>
      </div>

      {/* Real Neighbourhood Curb Strip Presets */}
      {realIslandSamples.length > 0 && (
        <div className="space-y-2">
          <div className="text-xs font-bold text-[#0E2730] dark:text-[#ECEFF0]">
            Test a Real Curb Space from the Selected Edmonton Neighbourhood:
          </div>
          <div className="flex flex-wrap gap-2">
            {realIslandSamples.map((s) => (
              <button
                key={s.label}
                type="button"
                onClick={() => {
                  setIslandLengthM(s.lengthM);
                  setIslandContextLabel(`${s.label} · ${s.typology}`);
                  setFirstCarStartM(
                    Math.max(0, Number(((s.lengthM - rules.designStallLengthM) * 0.45).toFixed(1)))
                  );
                }}
                className="min-h-[36px] px-3 py-1.5 bg-white dark:bg-[#193A5A] border border-[#C7D0D4] dark:border-[#1F4480] hover:bg-[#ECEFF0] dark:hover:bg-[#0E2730] rounded text-xs text-[#0E2730] dark:text-[#F4F2F1] transition-colors cursor-pointer font-mono tabular-nums"
              >
                <strong>{s.lengthM}m</strong> ·{' '}
                <span className="font-sans text-[#193A5A] dark:text-[#D3ECEF]">{s.label}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Interactive First-Car Curb Simulator (Procedural HiDPI Modern Overhead Graphics) */}
      <section
        aria-label="Interactive first car placement simulator"
        className="bg-white dark:bg-[#193A5A] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md p-5 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-xs font-semibold text-[#193A5A] dark:text-[#D3ECEF]">
              {islandContextLabel}
              {rules.seasonMode === 'winter'
                ? ` · Winter Snow Clearing (${rules.winterClearedWidthM.toFixed(1)}m Road Width)`
                : ''}
            </div>
            <h2 className="text-lg font-bold text-[#0E2730] dark:text-white mt-0.5">
              First Parked Car Placement Test (Overhead Curb View)
            </h2>
          </div>
        </div>

        {/* Procedural Overhead Curb Canvas Showing Hydrant Bookends, Amber Dead-Zones, Hero Car #1, and Remaining Cars */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#193A5A] dark:text-[#D3ECEF] font-mono tabular-nums">
            <span>0.0m (Hydrant Clearance Edge)</span>
            <span>
              Car #1 Start: <strong className="text-[#0E2730] dark:text-white">{clampedStart.toFixed(1)}m</strong> · Wasted-Space Risk:{' '}
              <strong className="text-[#0E2730] dark:text-white">{(placement.deadZoneProbability * 100).toFixed(0)}%</strong>
            </span>
            <span>{islandLengthM.toFixed(1)}m (End of Open Curb)</span>
          </div>

          {islandLengthM >= rules.designStallLengthM && (
            <div className="pb-1 space-y-1.5">
              <label
                htmlFor="lab-first-car-pos"
                className="block text-xs font-semibold text-[#0E2730] dark:text-[#ECEFF0]"
              >
                Move First Parked Car Position (0.0m to {maxFirstCarStart.toFixed(1)}m):
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Move first car 0.5 metres toward start of curb"
                  onClick={() => {
                    showHeroWhileSlidingRef.current = true;
                    setFirstCarStartM((v) => Math.max(0, Number((v - 0.5).toFixed(1))));
                  }}
                  className="min-w-[36px] min-h-[36px] border border-[#C7D0D4] dark:border-[#1F4480] rounded bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-white font-mono font-bold cursor-pointer"
                >
                  -
                </button>
                <input
                  id="lab-first-car-pos"
                  type="range"
                  min={0}
                  max={maxFirstCarStart}
                  step={0.1}
                  value={clampedStart}
                  onChange={(e) => {
                    showHeroWhileSlidingRef.current = true;
                    setFirstCarStartM(parseFloat(e.target.value));
                  }}
                  className="flex-1 hero-car-slider cursor-pointer"
                />
                <button
                  type="button"
                  aria-label="Move first car 0.5 metres toward end of curb"
                  onClick={() => {
                    showHeroWhileSlidingRef.current = true;
                    setFirstCarStartM((v) =>
                      Math.min(maxFirstCarStart, Number((v + 0.5).toFixed(1)))
                    );
                  }}
                  className="min-w-[36px] min-h-[36px] border border-[#C7D0D4] dark:border-[#1F4480] rounded bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-white font-mono font-bold cursor-pointer"
                >
                  +
                </button>
              </div>
            </div>
          )}

          <div className="w-full rounded-md border border-[#839899] dark:border-[#1F4480] overflow-hidden bg-[#2E3742] shadow-xs">
            <canvas
              ref={labCanvasRef}
              role="img"
              aria-label={`Overhead curb diagram of ${islandLengthM.toFixed(1)} metres with first car parked at ${clampedStart.toFixed(1)} metres, leaving room for ${placement.bestCaseAfterFirstCar} total cars`}
              className="w-full h-[148px] sm:h-[168px] block"
            />
          </div>

          {/* Compact Visual Key for Overhead Curb Scene */}
          <div className="flex flex-wrap items-center gap-4 text-xs text-[#193A5A] dark:text-[#D3ECEF]">
            <span className="inline-flex items-center gap-1.5">
              <RetroSpriteBadge kind="conservative_car" />
              <span>First Car (#1 · {rules.designStallLengthM}m Box)</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <RetroSpriteBadge kind="available_car" />
              <span>Other Cars That Still Fit ({placement.leftCarsCount + placement.rightCarsCount})</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <RetroSpriteBadge kind="loading_zone" />
              <span>Orange Stripes = Wasted Gap (&lt;{rules.designStallLengthM}m) · Orange Curb = Risky Zone for Car #1</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <RetroSpriteBadge kind="hydrant" />
              <span>No-Parking Edge</span>
            </span>
            {rules.seasonMode === 'winter' && (
              <span className="inline-flex items-center gap-1.5">
                <RetroSpriteBadge kind="snow_windrow" />
                <span>Winter Snowbank Edge ({rules.winterClearedWidthM.toFixed(1)}m Cleared)</span>
              </span>
            )}
          </div>
        </div>

        {/* 4-Column Outcome Summary */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-3 border-t border-[#DDE3E6] dark:border-[#1F4480] font-mono tabular-nums">
          <div className="p-3.5 bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#C7D0D4] dark:border-[#1F4480] rounded">
            <div className="font-sans text-xs font-semibold text-[#193A5A] dark:text-[#D3ECEF]">
              On Paper ({rules.designStallLengthM}m Painted)
            </div>
            <div className="text-xl font-bold text-[#027648] dark:text-[#D8EBCF] mt-0.5">
              {placement.designMaxTotalCars} cars
            </div>
            <div className="font-sans text-xs text-[#193A5A] dark:text-[#ECEFF0] mt-0.5">
              Only if everyone parks tight from the end
            </div>
          </div>

          <div className="p-3.5 bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#C7D0D4] dark:border-[#1F4480] rounded">
            <div className="font-sans text-xs font-semibold text-[#193A5A] dark:text-[#D3ECEF]">
              After Car #1 Parks
            </div>
            <div
              className={`text-xl font-bold mt-0.5 ${
                placement.carsLostByFirstCarChoice > 0
                  ? 'text-[#89231D] dark:text-[#F9D41B]'
                  : 'text-[#0E2730] dark:text-white'
              }`}
            >
              {placement.bestCaseAfterFirstCar} cars max
            </div>
            <div className="font-sans text-xs text-[#193A5A] dark:text-[#ECEFF0] mt-0.5">
              {placement.carsLostByFirstCarChoice > 0
                ? `Lost ${placement.carsLostByFirstCarChoice} spot (${(
                    placement.wastedLeftM + placement.wastedRightM
                  ).toFixed(1)}m wasted)`
                : 'No spot lost from Car #1'}
            </div>
          </div>

          <div className="p-3.5 bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#C7D0D4] dark:border-[#1F4480] rounded">
            <div className="font-sans text-xs font-semibold text-[#193A5A] dark:text-[#D3ECEF]">
              Random Parking Average
            </div>
            <div className="text-xl font-bold text-[#005087] dark:text-[#0098D5] mt-0.5">
              {renyiExpectedCars(islandLengthM, rules.designStallLengthM).toFixed(2)} cars
            </div>
            <div className="font-sans text-xs text-[#193A5A] dark:text-[#ECEFF0] mt-0.5">
              Rényi average on an unmarked curb (~74.8%)
            </div>
          </div>

          <div className="p-3.5 bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#C7D0D4] dark:border-[#1F4480] rounded">
            <div className="font-sans text-xs font-semibold text-[#193A5A] dark:text-[#D3ECEF]">
              Everyday Fit ({rules.conservativeStallLengthM}m)
            </div>
            <div className="text-xl font-bold text-[#0E2730] dark:text-[#F9D41B] mt-0.5">
              {placement.conservativeTotalCars} cars
            </div>
            <div className="font-sans text-xs text-[#193A5A] dark:text-[#ECEFF0] mt-0.5">
              Includes normal pull-in space &amp; gaps
            </div>
          </div>
        </div>
      </section>

      {/* Bottom Split: Capacity Scaling Curve + 500-Day Random Arrival Results */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <section
          aria-label="Curb length versus car capacity chart"
          className="lg:col-span-7 bg-white dark:bg-[#193A5A] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md p-5 flex flex-col justify-between"
        >
          <div>
            <h2 className="text-base font-bold text-[#0E2730] dark:text-white">
              How Many Cars Fit by Curb Length (0m–{xAxisMaxM.toFixed(1)}m)
            </h2>
            <p className="text-xs text-[#193A5A] dark:text-[#ECEFF0] mt-1">
              Compares {rules.designStallLengthM}m On-Paper stalls, Rényi&apos;s random average line, and {rules.conservativeStallLengthM}m Everyday Fit across this {xAxisMaxM.toFixed(1)}m open curb.
            </p>
          </div>

          <div className="mt-4 w-full overflow-x-auto">
            <svg
              viewBox={`0 0 ${svgWidth} ${svgHeight}`}
              className="w-full h-auto"
              role="img"
              aria-label={`Chart comparing On-Paper ${rules.designStallLengthM}m car count, Random Average, and Everyday Fit ${rules.conservativeStallLengthM}m capacity from 0 to ${xAxisMaxM.toFixed(1)} metres`}
            >
              {/* Horizontal Gridlines & Y-Axis Ticks */}
              {yTicks.map((c) => (
                <g key={c}>
                  <line
                    x1={padLeft}
                    x2={svgWidth - padRight}
                    y1={toY(c)}
                    y2={toY(c)}
                    stroke={gridStroke}
                    strokeWidth={1}
                  />
                  <text
                    x={padLeft - 7}
                    y={toY(c) + 3.5}
                    textAnchor="end"
                    fill={tickTextFill}
                    className="text-[10px] font-mono"
                  >
                    {c}
                  </text>
                </g>
              ))}

              {/* Vertical Gridlines & X-Axis Ticks Scaled Exactly to Selected Usable Curb Length */}
              {xTicks.map((t) => (
                <g key={`${t.value}-${t.isEndpoint ? 'end' : 'tick'}`}>
                  <line
                    x1={toX(t.value)}
                    x2={toX(t.value)}
                    y1={padTop}
                    y2={padTop + plotH}
                    stroke={t.isEndpoint ? markerStroke : gridStroke}
                    strokeDasharray={t.isEndpoint ? '3 3' : undefined}
                    strokeWidth={t.isEndpoint ? 1.5 : 1}
                  />
                  <text
                    x={toX(t.value)}
                    y={padTop + plotH + 15}
                    textAnchor="middle"
                    fill={t.isEndpoint ? axisLabelFill : tickTextFill}
                    className={`text-[10px] font-mono ${t.isEndpoint ? 'font-bold' : ''}`}
                  >
                    {t.isEndpoint ? `${t.value.toFixed(1)}m` : `${t.value}m`}
                  </text>
                </g>
              ))}

              {/* Crisp Primary X & Y Axis Lines */}
              <line
                x1={padLeft}
                x2={padLeft}
                y1={padTop}
                y2={padTop + plotH}
                stroke={axisStroke}
                strokeWidth={1.25}
              />
              <line
                x1={padLeft}
                x2={svgWidth - padRight}
                y1={padTop + plotH}
                y2={padTop + plotH}
                stroke={axisStroke}
                strokeWidth={1.25}
              />

              {/* Y-Axis Label (Vertical Rotated Title) */}
              <text
                x={16}
                y={padTop + plotH / 2}
                textAnchor="middle"
                fill={axisLabelFill}
                transform={`rotate(-90 16 ${padTop + plotH / 2})`}
                className="text-[11px] font-sans font-semibold"
              >
                Parked Vehicles (Cars)
              </text>

              {/* X-Axis Label */}
              <text
                x={padLeft + plotW / 2}
                y={svgHeight - 9}
                textAnchor="middle"
                fill={axisLabelFill}
                className="text-[11px] font-sans font-semibold"
              >
                Effective Usable Curbside Space (0m–{xAxisMaxM.toFixed(1)}m)
              </text>

              {/* Capacity Curves */}
              <path d={buildPath('design')} fill="none" stroke={designStroke} strokeWidth={2.25} />
              <path
                d={buildPath('renyi')}
                fill="none"
                stroke={renyiStroke}
                strokeWidth={2.25}
                strokeDasharray="5 3"
              />
              <path
                d={buildPath('conservative')}
                fill="none"
                stroke={conservStroke}
                strokeWidth={2.25}
              />

              {/* Compact Passenger Car Icons Resting on Top of Design Standard Steps */}
              <g aria-hidden="true">
                {designStepIcons.map((step) => {
                  const cx = toX(step.centerM);
                  const cy = toY(step.k) - 1.5;
                  return (
                    <g key={`design-car-${step.k}`} transform={`translate(${cx.toFixed(1)}, ${cy.toFixed(1)})`}>
                      {/* Sedan body silhouette (18x8.5 anchored at bottom center) */}
                      <path
                        d="M -8.5 -2.2 L -8.2 -4.6 L -4.8 -5.0 L -2.6 -7.8 L 3.4 -7.8 L 5.6 -4.9 L 8.3 -4.2 L 8.7 -2.2 Z"
                        fill={designStroke}
                        stroke={windowFill}
                        strokeWidth={0.6}
                        strokeLinejoin="round"
                      />
                      {/* Side cabin glass */}
                      <path
                        d="M -4.0 -5.0 L -2.1 -7.0 L 2.9 -7.0 L 4.6 -5.0 Z"
                        fill={windowFill}
                        opacity={0.9}
                      />
                      {/* Front & rear tires sitting on step line */}
                      <circle cx={-5.0} cy={-1.8} r={1.85} fill={wheelFill} />
                      <circle cx={-5.0} cy={-1.8} r={0.75} fill={wheelRimFill} />
                      <circle cx={5.0} cy={-1.8} r={1.85} fill={wheelFill} />
                      <circle cx={5.0} cy={-1.8} r={0.75} fill={wheelRimFill} />
                    </g>
                  );
                })}
              </g>

              {/* Pickup Truck Icons Resting on Top of Conservative Steps */}
              <g aria-hidden="true">
                {conservativeStepIcons.map((step) => {
                  const cx = toX(step.centerM);
                  const cy = toY(step.k) - 1.5;
                  // Skip only if custom stall lengths place a Design car at the same height & X
                  const collidesWithDesign = designStepIcons.some(
                    (d) => d.k === step.k && Math.abs(toX(d.centerM) - cx) < 23
                  );
                  if (collidesWithDesign) return null;

                  return (
                    <g key={`conserv-truck-${step.k}`} transform={`translate(${cx.toFixed(1)}, ${cy.toFixed(1)})`}>
                      {/* Pickup / utility truck profile (22x10 anchored at bottom center) */}
                      <path
                        d="M -10.5 -2.4 L -10.5 -6.2 L -2.2 -6.2 L -2.2 -9.4 L 4.4 -9.4 L 6.6 -6.2 L 10.2 -5.5 L 10.6 -2.4 Z"
                        fill={conservStroke}
                        stroke={windowFill}
                        strokeWidth={0.6}
                        strokeLinejoin="round"
                      />
                      {/* Cab window */}
                      <path
                        d="M -1.1 -6.2 L -1.1 -8.5 L 3.8 -8.5 L 5.4 -6.2 Z"
                        fill={windowFill}
                        opacity={0.9}
                      />
                      {/* Larger truck tires sitting on step line */}
                      <circle cx={-6.4} cy={-2.0} r={2.05} fill={wheelFill} />
                      <circle cx={-6.4} cy={-2.0} r={0.85} fill={wheelRimFill} />
                      <circle cx={6.3} cy={-2.0} r={2.05} fill={wheelFill} />
                      <circle cx={6.3} cy={-2.0} r={0.85} fill={wheelRimFill} />
                    </g>
                  );
                })}
              </g>

              {/* Intersection of Curbside Length Dotted Line & Random Average (Rényi) Line */}
              <g>
                <line
                  x1={renyiIntersectX + 4}
                  x2={renyiIntersectX + 8}
                  y1={renyiIntersectY}
                  y2={renyiBadgeCenterY}
                  stroke={renyiStroke}
                  strokeWidth={1.25}
                />
                <circle
                  cx={renyiIntersectX}
                  cy={renyiIntersectY}
                  r={4}
                  fill={renyiStroke}
                  stroke={windowFill}
                  strokeWidth={1.5}
                />
                <rect
                  x={renyiIntersectX + 8}
                  y={renyiBadgeCenterY - 10}
                  width={70}
                  height={20}
                  rx={3.5}
                  fill={isDark ? '#0E2730' : '#F4F2F1'}
                  stroke={renyiStroke}
                  strokeWidth={1.2}
                />
                <text
                  x={renyiIntersectX + 43}
                  y={renyiBadgeCenterY + 3.5}
                  textAnchor="middle"
                  fill={isDark ? '#FFFFFF' : '#005087'}
                  className="text-[10px] font-mono font-bold"
                >
                  {renyiAtCurbEnd.toFixed(2)} cars
                </text>
              </g>

              {/* Graph Legend (Top Left of Plot Area) */}
              <g transform={`translate(${padLeft + 10}, ${padTop + 8})`}>
                <rect
                  x={0}
                  y={0}
                  width={216}
                  height={58}
                  rx={4}
                  fill={isDark ? '#0E2730' : '#FFFFFF'}
                  fillOpacity={0.94}
                  stroke={gridStroke}
                  strokeWidth={1}
                />
                <line x1={9} x2={25} y1={13} y2={13} stroke={designStroke} strokeWidth={2.25} />
                <text
                  x={31}
                  y={16.5}
                  fill={axisLabelFill}
                  className="text-[10px] font-sans font-medium"
                >
                  On Paper ({rules.designStallLengthM}m Painted)
                </text>

                <line
                  x1={9}
                  x2={25}
                  y1={29}
                  y2={29}
                  stroke={renyiStroke}
                  strokeWidth={2.25}
                  strokeDasharray="5 3"
                />
                <text
                  x={31}
                  y={32.5}
                  fill={axisLabelFill}
                  className="text-[10px] font-sans font-medium"
                >
                  Random Average (~74.8%)
                </text>

                <line x1={9} x2={25} y1={45} y2={45} stroke={conservStroke} strokeWidth={2.25} />
                <text
                  x={31}
                  y={48.5}
                  fill={axisLabelFill}
                  className="text-[10px] font-sans font-medium"
                >
                  Everyday Fit ({rules.conservativeStallLengthM}m)
                </text>
              </g>
            </svg>
          </div>
        </section>

        {/* 500-Day Random Arrival Outcomes */}
        <section
          aria-label="500 day simulated parking outcomes"
          className="lg:col-span-5 bg-white dark:bg-[#193A5A] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md p-5 flex flex-col justify-between space-y-4"
        >
          <div>
            <h2 className="text-base font-bold text-[#0E2730] dark:text-white">
              500-Day Random Parking Outcomes ({islandLengthM.toFixed(1)}m Curb)
            </h2>
            <p className="text-xs text-[#193A5A] dark:text-[#ECEFF0] mt-1">
              Shows how many cars actually fit across 500 simulated days when drivers arrive one by one at random spots.
            </p>
          </div>

          <div className="space-y-2.5 my-auto">
            {/* Compact Legend & Standard Deviation Readout */}
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-2.5 py-1.5 rounded bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#DDE3E6] dark:border-[#1F4480] text-[11px]">
              <div className="flex flex-wrap items-center gap-3">
                <span className="inline-flex items-center gap-1.5 text-[#0E2730] dark:text-[#ECEFF0] font-medium">
                  <span
                    className="inline-block w-3 h-2.5 rounded-[2px]"
                    style={{ backgroundColor: renyiStroke }}
                    aria-hidden="true"
                  />
                  <span>500-Day Count</span>
                </span>
                <span className="inline-flex items-center gap-1.5 text-[#0E2730] dark:text-[#ECEFF0] font-medium">
                  <svg width="16" height="10" viewBox="0 0 16 10" aria-hidden="true">
                    <path
                      d="M 1 9 C 4 9, 5 1.5, 8 1.5 C 11 1.5, 12 9, 15 9"
                      fill="none"
                      stroke={conservStroke}
                      strokeWidth="2"
                    />
                  </svg>
                  <span>Spread Curve</span>
                </span>
              </div>
              <div className="font-mono tabular-nums font-semibold text-[#0E2730] dark:text-white">
                Avg {outcomesChart.mean.toFixed(2)} ± {outcomesChart.stdDev.toFixed(2)} cars
              </div>
            </div>

            {/* Vertical Column Chart + Upright Curved Standard Deviation Bell Graph (Up to 4 Overlaid Opacity Layers) */}
            <div className="w-full overflow-x-auto">
              <svg
                viewBox={`0 0 ${outcomesChart.ocWidth} ${outcomesChart.ocHeight}`}
                className="w-full h-auto min-w-[320px]"
                role="img"
                aria-label={`Bar chart of 500-day random parking outcomes overlaying ${outcomesChart.layers.length} simulation layer${outcomesChart.layers.length === 1 ? '' : 's'} at ${outcomesChart.layers.map((l) => `${Math.round(l.opacity * 100)}%`).join(', ')} opacity. Current mean ${outcomesChart.mean.toFixed(2)} cars, standard deviation plus or minus ${outcomesChart.stdDev.toFixed(2)} cars.`}
              >
                {/* Horizontal Percentage Gridlines & Left Y-Axis Ticks */}
                {outcomesChart.yProbTicks.map((probTick) => {
                  const y = outcomesChart.toOcY(probTick);
                  return (
                    <g key={`oc-ytick-${probTick}`}>
                      <line
                        x1={outcomesChart.ocPadLeft}
                        x2={outcomesChart.ocPadLeft + outcomesChart.ocPlotW}
                        y1={y}
                        y2={y}
                        stroke={gridStroke}
                        strokeWidth={1}
                      />
                      <text
                        x={outcomesChart.ocPadLeft - 6}
                        y={y + 3.5}
                        textAnchor="end"
                        fill={tickTextFill}
                        className="text-[10px] font-mono"
                      >
                        {Math.round(probTick * 100)}%
                      </text>
                    </g>
                  );
                })}

                {/* Background Column Guide Tracks & X-Axis Category Readouts (Current Run) */}
                {outcomesChart.cols.map((col) => {
                  const cx = outcomesChart.toOcX(col.cars);
                  const barLeft = cx - outcomesChart.barWidth / 2;
                  const shareText =
                    outcomesChart.colCount >= 7
                      ? `${Math.round(col.probability * 100)}% (${col.count})`
                      : `${(col.probability * 100).toFixed(1)}% (${col.count})`;

                  return (
                    <g key={`oc-col-track-${col.cars}`}>
                      <rect
                        x={barLeft}
                        y={outcomesChart.ocPadTop}
                        width={outcomesChart.barWidth}
                        height={outcomesChart.ocPlotH}
                        rx={2.5}
                        fill={isDark ? '#0E2730' : '#ECEFF0'}
                        opacity={col.count > 0 ? 0.55 : 0.3}
                      />
                      <text
                        x={cx}
                        y={outcomesChart.yBaseline + 14}
                        textAnchor="middle"
                        fill={col.count > 0 ? axisLabelFill : tickTextFill}
                        opacity={col.count > 0 ? 1 : 0.65}
                        className={
                          col.count > 0
                            ? 'text-[10px] font-mono font-semibold'
                            : 'text-[10px] font-mono'
                        }
                      >
                        {col.cars} {col.cars === 1 ? 'car' : 'cars'}
                      </text>
                      <text
                        x={cx}
                        y={outcomesChart.yBaseline + 26}
                        textAnchor="middle"
                        fill={col.count > 0 ? tickTextFill : axisStroke}
                        opacity={col.count > 0 ? 1 : 0.55}
                        className={
                          col.count > 0
                            ? 'text-[9px] font-mono font-medium'
                            : 'text-[8.5px] font-mono'
                        }
                      >
                        {shareText}
                      </text>
                    </g>
                  );
                })}

                {/* Overlaid Graph Layers: Oldest (25% -> 50% -> 75%) Behind Newest (100%) */}
                {outcomesChart.layersOldestFirst.map((layer) => {
                  const meanX = outcomesChart.toOcX(layer.mean);
                  const apexY = outcomesChart.toOcY(layer.peakBellProb);
                  const plotRight = outcomesChart.ocPadLeft + outcomesChart.ocPlotW;
                  const badgeW = 58;
                  const badgeX = Math.min(
                    plotRight - badgeW - 2,
                    Math.max(outcomesChart.ocPadLeft + 2, meanX - badgeW / 2)
                  );
                  const badgeY = Math.max(3, apexY - 21);

                  return (
                    <g key={`oc-layer-${layer.id}`} opacity={layer.opacity}>
                      {/* Layer Vertical Outcome Bars */}
                      {layer.cols.map((col) => {
                        if (col.count <= 0) return null;
                        const cx = outcomesChart.toOcX(col.cars);
                        const barLeft = cx - outcomesChart.barWidth / 2;
                        const rawBarH =
                          outcomesChart.yBaseline - outcomesChart.toOcY(col.probability);
                        const barH = Math.max(3, rawBarH);
                        const barTopY = outcomesChart.yBaseline - barH;

                        return (
                          <g key={`oc-bar-${layer.id}-${col.cars}`}>
                            <rect
                              x={barLeft}
                              y={barTopY}
                              width={outcomesChart.barWidth}
                              height={barH}
                              rx={2.5}
                              fill={renyiStroke}
                              fillOpacity={layer.isCurrent ? 0.56 : 0.28}
                              stroke={renyiStroke}
                              strokeWidth={layer.isCurrent ? 1.6 : 1.25}
                            />
                            <line
                              x1={barLeft + 1}
                              x2={barLeft + outcomesChart.barWidth - 1}
                              y1={barTopY}
                              y2={barTopY}
                              stroke={renyiStroke}
                              strokeWidth={layer.isCurrent ? 2.2 : 1.6}
                            />
                          </g>
                        );
                      })}

                      {/* Layer Shaded ±1σ Standard Deviation Envelope */}
                      {layer.sigmaBandPath && (
                        <path
                          d={layer.sigmaBandPath}
                          fill={conservStroke}
                          fillOpacity={layer.isCurrent ? 0.18 : 0.08}
                        />
                      )}

                      {/* Layer Vertical ±1σ Reference Lines & Flank Inflection Markers */}
                      {layer.hasSpread &&
                        [
                          {
                            label: `−1σ (${layer.minus1SigmaCars.toFixed(2)})`,
                            carsVal: layer.minus1SigmaCars,
                            isLeftFlank: true,
                          },
                          {
                            label: `+1σ (${layer.plus1SigmaCars.toFixed(2)})`,
                            carsVal: layer.plus1SigmaCars,
                            isLeftFlank: false,
                          },
                        ].map((bound) => {
                          const bx = outcomesChart.toOcX(bound.carsVal);
                          const by = outcomesChart.toOcY(
                            layer.evalBellProb(bound.carsVal)
                          );
                          const showTag =
                            layer.isCurrent && Math.abs(bx - meanX) >= 16;
                          const tagW = 62;
                          const rawTagX = bound.isLeftFlank ? bx - tagW - 5 : bx + 5;
                          const tagX = Math.min(
                            plotRight - tagW - 2,
                            Math.max(outcomesChart.ocPadLeft + 2, rawTagX)
                          );
                          const tagY = Math.min(
                            outcomesChart.yBaseline - 15,
                            Math.max(outcomesChart.ocPadTop + 2, by - 6)
                          );

                          return (
                            <g key={`oc-sigma-${layer.id}-${bound.isLeftFlank ? 'lo' : 'hi'}`}>
                              <line
                                x1={bx}
                                x2={bx}
                                y1={by}
                                y2={outcomesChart.yBaseline}
                                stroke={conservStroke}
                                strokeWidth={layer.isCurrent ? 1.25 : 1.0}
                                strokeDasharray="3 3"
                              />
                              <circle
                                cx={bx}
                                cy={by}
                                r={layer.isCurrent ? 2.8 : 2.2}
                                fill={conservStroke}
                                stroke={windowFill}
                                strokeWidth={1}
                              />
                              {showTag && (
                                <g>
                                  <rect
                                    x={tagX}
                                    y={tagY}
                                    width={tagW}
                                    height={13}
                                    rx={2.5}
                                    fill={isDark ? '#0E2730' : '#FFFFFF'}
                                    fillOpacity={0.92}
                                  />
                                  <text
                                    x={tagX + tagW / 2}
                                    y={tagY + 9.5}
                                    textAnchor="middle"
                                    fill={isDark ? '#F9D41B' : '#B84A00'}
                                    className="text-[9px] font-mono font-semibold"
                                  >
                                    {bound.label}
                                  </text>
                                </g>
                              )}
                            </g>
                          );
                        })}

                      {/* Layer Smooth Upright Curved Standard Deviation Bell Line */}
                      <path
                        d={layer.bellCurvePath}
                        fill="none"
                        stroke={conservStroke}
                        strokeWidth={layer.isCurrent ? 2.4 : 1.8}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />

                      {/* Layer Vertical Mean (μ) Line & Peak Marker */}
                      <line
                        x1={meanX}
                        x2={meanX}
                        y1={apexY}
                        y2={outcomesChart.yBaseline}
                        stroke={conservStroke}
                        strokeWidth={layer.isCurrent ? 1.5 : 1.15}
                        strokeDasharray="5 3"
                      />
                      <circle
                        cx={meanX}
                        cy={apexY}
                        r={layer.isCurrent ? 3.8 : 2.8}
                        fill={conservStroke}
                        stroke={windowFill}
                        strokeWidth={layer.isCurrent ? 1.4 : 1.0}
                      />

                      {/* Active (100%) Layer Mean Badge */}
                      {layer.isCurrent && (
                        <g>
                          <rect
                            x={badgeX}
                            y={badgeY}
                            width={badgeW}
                            height={15}
                            rx={3}
                            fill={isDark ? '#0E2730' : '#FFFFFF'}
                            fillOpacity={0.96}
                            stroke={conservStroke}
                            strokeWidth={1.1}
                          />
                          <text
                            x={badgeX + badgeW / 2}
                            y={badgeY + 10.5}
                            textAnchor="middle"
                            fill={isDark ? '#F9D41B' : '#0E2730'}
                            className="text-[9.5px] font-mono font-bold"
                          >
                            μ {layer.mean.toFixed(2)}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}

                {/* Plot Axes */}
                <line
                  x1={outcomesChart.ocPadLeft}
                  x2={outcomesChart.ocPadLeft}
                  y1={outcomesChart.ocPadTop}
                  y2={outcomesChart.yBaseline}
                  stroke={axisStroke}
                  strokeWidth={1.25}
                />
                <line
                  x1={outcomesChart.ocPadLeft}
                  x2={outcomesChart.ocPadLeft + outcomesChart.ocPlotW}
                  y1={outcomesChart.yBaseline}
                  y2={outcomesChart.yBaseline}
                  stroke={axisStroke}
                  strokeWidth={1.25}
                />

                {/* Left Y-Axis Header, Layer Opacity Stack Indicator & Bottom X-Axis Title */}
                <text
                  x={outcomesChart.ocPadLeft - 6}
                  y={outcomesChart.ocPadTop - 9}
                  textAnchor="end"
                  fill={tickTextFill}
                  className="text-[9px] font-sans font-semibold uppercase tracking-wide"
                >
                  Days
                </text>
                {outcomesChart.layers.length > 1 && (
                  <text
                    x={outcomesChart.ocPadLeft + outcomesChart.ocPlotW}
                    y={outcomesChart.ocPadTop - 9}
                    textAnchor="end"
                    fill={tickTextFill}
                    className="text-[8.5px] font-mono"
                  >
                    Layers ({outcomesChart.layers.length}/4):{' '}
                    {outcomesChart.layers.map((l) => `${Math.round(l.opacity * 100)}%`).join(' · ')}
                  </text>
                )}
                <text
                  x={outcomesChart.ocPadLeft + outcomesChart.ocPlotW / 2}
                  y={outcomesChart.ocHeight - 5}
                  textAnchor="middle"
                  fill={axisLabelFill}
                  className="text-[10.5px] font-sans font-semibold"
                >
                  Cars Parked Across 500 Simulated Days (% &amp; Count)
                </text>
              </svg>
            </div>
          </div>

          <div className="pt-3 border-t border-[#DDE3E6] dark:border-[#1F4480] space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#193A5A] dark:text-[#D3ECEF]">
              <span>Sample Day Arrival Order (#1 First):</span>
              <button
                type="button"
                onClick={() => {
                  const nextEntryId = runIdCounterRef.current++;
                  setPastRunsState((prev) => ({
                    paramKey: currentRunParamKey,
                    entries: [
                      { id: nextEntryId, result: monteCarlo },
                      ...(prev.paramKey === currentRunParamKey ? prev.entries : []),
                    ].slice(0, 3),
                  }));
                  slotSpinStartRef.current = performance.now();
                  slotSpinIslandRef.current = islandLengthM;
                  setIsSlotSpinning(true);
                  if (maxFirstCarStart > 0) {
                    setFirstCarStartM(Number((Math.random() * maxFirstCarStart).toFixed(1)));
                  }
                  setTrialSeed((s) => s + 1);
                }}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#005087] hover:bg-[#0071AD] text-white text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Shuffle
                  className={`w-3.5 h-3.5 ${isSlotSpinning ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>Randomize Car #1 &amp; Run 500 Days</span>
              </button>
              <span className="font-mono tabular-nums font-semibold text-[#0E2730] dark:text-white">
                500-Day Average: {monteCarlo.meanOccupancy.toFixed(2)} cars
              </span>
            </div>
            <div className="w-full rounded-md border border-[#839899] dark:border-[#1F4480] overflow-hidden bg-[#2E3742]">
              <canvas
                ref={sampleCanvasRef}
                role="img"
                aria-label={`Sample day parked car positions showing ${monteCarlo.samplePlacement.length} vehicles along ${islandLengthM.toFixed(1)} metres of curb`}
                className="w-full h-14 block"
              />
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
