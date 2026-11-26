import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RotateCcw, Shuffle } from 'lucide-react';
import type { EvaluatedBlock, RuleConfig } from '../types/parking';
import {
  RENYI_CONSTANT,
  analyzeFirstCarPlacement,
  renyiExpectedCars,
  simulateRenyiMonteCarlo,
} from '../lib/renyi';
import { drawRetroTopDownCar, prepareHiDpiCanvas } from '../lib/retroCurbRenderer';

interface SideBySideCurbComparisonProps {
  isDark: boolean;
  rules: RuleConfig;
  selectedBlock: EvaluatedBlock | null;
  onOpenFullLab?: (islandLengthM: number, label: string) => void;
}

interface RealCurbPreset {
  label: string;
  lengthM: number;
  note: string;
}

const DEFAULT_PRESETS: RealCurbPreset[] = [
  { label: 'Short curb pocket (18 m)', lengthM: 18, note: 'Between two driveways or hydrants' },
  { label: 'Mid-block strip (25 m)', lengthM: 25, note: 'Room for 3 painted spots on paper' },
  { label: 'Alley-backed stretch (35 m)', lengthM: 35, note: 'Room for 5 painted spots on paper' },
  { label: 'Long open curb (50 m)', lengthM: 50, note: 'Room for 7 painted spots on paper' },
];

function drawDiagonalAmberHatch(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number
) {
  if (w <= 1 || h <= 1) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();

  ctx.fillStyle = 'rgba(243, 119, 39, 0.22)';
  ctx.fillRect(x, y, w, h);

  ctx.strokeStyle = 'rgba(249, 212, 27, 0.55)';
  ctx.lineWidth = 1.25;
  const step = 8;
  for (let d = -h; d < w + h; d += step) {
    ctx.beginPath();
    ctx.moveTo(x + d, y + h);
    ctx.lineTo(x + d + h, y);
    ctx.stroke();
  }
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = 'rgba(243, 119, 39, 0.78)';
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, Math.max(0, w - 1), Math.max(0, h - 1));
  ctx.restore();
}

function drawGreenPark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  side: 'left' | 'right',
  isDark: boolean,
  isWinter: boolean
) {
  if (w <= 1 || h <= 1) return;

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();

  // Lush park grass (or snowy winter park lawn)
  const grassGrad = ctx.createLinearGradient(0, y, 0, y + h);
  if (isWinter) {
    grassGrad.addColorStop(0, isDark ? '#2B4C3F' : '#8DB89B');
    grassGrad.addColorStop(1, isDark ? '#1F3A30' : '#6F9E7F');
  } else {
    grassGrad.addColorStop(0, isDark ? '#2E6F40' : '#52B165');
    grassGrad.addColorStop(1, isDark ? '#1E4D2B' : '#358547');
  }
  ctx.fillStyle = grassGrad;
  ctx.fillRect(x, y, w, h);

  // Subtle mowed lawn stripes
  ctx.fillStyle = isWinter ? 'rgba(255, 255, 255, 0.08)' : 'rgba(255, 255, 255, 0.07)';
  const stripeW = 14;
  for (let sx = x; sx < x + w; sx += stripeW * 2) {
    ctx.fillRect(sx, y, stripeW, h);
  }

  // Park perimeter edging & stone curb separating park from street pocket
  ctx.strokeStyle = isDark ? 'rgba(134, 239, 172, 0.28)' : 'rgba(20, 83, 45, 0.35)';
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, Math.max(0, w - 1), Math.max(0, h - 1));

  const borderX = side === 'left' ? x + w - 3 : x;
  ctx.fillStyle = isDark ? '#64748B' : '#CBD5E1';
  ctx.fillRect(borderX, y, 3, h);

  // Top-down stylized park trees spaced inside the green park
  const usableW = Math.max(0, w - 6);
  const innerLeft = side === 'left' ? x + 2 : x + 4;
  if (usableW >= 16) {
    const treeCount = Math.max(1, Math.min(5, Math.floor(usableW / 34)));
    for (let i = 0; i < treeCount; i++) {
      const tx = innerLeft + ((i + 0.5) / treeCount) * usableW;
      const ty = y + (i % 2 === 0 ? h * 0.42 : h * 0.58);
      const r = Math.min(11, Math.max(5.5, Math.min(usableW / (treeCount * 2.4), h * 0.22)));

      // Soft tree shadow
      ctx.beginPath();
      ctx.arc(tx + 1.5, ty + 2, r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.25)';
      ctx.fill();

      // Main tree canopy
      ctx.beginPath();
      ctx.arc(tx, ty, r, 0, Math.PI * 2);
      ctx.fillStyle = isWinter ? '#4A7C59' : '#256D38';
      ctx.fill();

      // Sunlit canopy highlight
      ctx.beginPath();
      ctx.arc(tx - r * 0.22, ty - r * 0.22, r * 0.58, 0, Math.PI * 2);
      ctx.fillStyle = isWinter ? '#CFE3D5' : '#65C478';
      ctx.fill();
    }
  }

  // Subtle "PARK" label when wide enough
  if (usableW >= 54) {
    ctx.font = '700 9px "Open Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = isDark ? 'rgba(220, 252, 231, 0.85)' : 'rgba(255, 255, 255, 0.9)';
    ctx.fillText('GREEN PARK', innerLeft + usableW / 2, y + h - 3);
  }

  ctx.restore();
}

export const SideBySideCurbComparison: React.FC<SideBySideCurbComparisonProps> = ({
  isDark,
  rules,
  selectedBlock,
  onOpenFullLab,
}) => {
  const blockLongestIsland = useMemo(() => {
    if (!selectedBlock) return null;
    const all = [
      ...selectedBlock.leftCurb.usableIslands.map((isl) => ({
        isl,
        sideLabel: selectedBlock.leftCurb.compassLabel,
      })),
      ...selectedBlock.rightCurb.usableIslands.map((isl) => ({
        isl,
        sideLabel: selectedBlock.rightCurb.compassLabel,
      })),
    ].filter((entry) => entry.isl.lengthM >= 7.0);

    if (all.length === 0) return null;
    all.sort((a, b) => b.isl.lengthM - a.isl.lengthM);
    const best = all[0];
    return {
      lengthM: Number(Math.min(65, Math.max(12, best.isl.lengthM)).toFixed(1)),
      label: `${selectedBlock.streetAbbrev} (${selectedBlock.blockLabel}, ${best.sideLabel} curb)`,
    };
  }, [selectedBlock]);

  const [curbLengthM, setCurbLengthM] = useState<number>(
    blockLongestIsland?.lengthM ?? 35
  );
  const [stripSourceLabel, setStripSourceLabel] = useState<string>(
    blockLongestIsland?.label ?? 'Typical Edmonton Alley-Backed Block Strip (35.0 m)'
  );
  const [firstCarStartM, setFirstCarStartM] = useState<number>(6.2);
  const [shuffleSeed, setShuffleSeed] = useState<number>(1);

  const lastBlockIdRef = useRef<string | null>(selectedBlock?.id ?? null);
  useEffect(() => {
    if (!selectedBlock || selectedBlock.id === lastBlockIdRef.current) return;
    lastBlockIdRef.current = selectedBlock.id;
    if (blockLongestIsland) {
      setCurbLengthM(blockLongestIsland.lengthM);
      setStripSourceLabel(blockLongestIsland.label);
      const maxS = Math.max(0, blockLongestIsland.lengthM - rules.designStallLengthM);
      setFirstCarStartM(Number(Math.min(maxS, maxS * 0.25).toFixed(1)));
    }
  }, [selectedBlock, blockLongestIsland, rules.designStallLengthM]);

  const stallM = rules.designStallLengthM;
  const maxFirstStart = Math.max(0, curbLengthM - stallM);
  const clampedFirstStart = Math.min(maxFirstStart, Math.max(0, firstCarStartM));

  // Row 1: Paper count (7 m painted stalls)
  const paintedCount = Math.floor((curbLengthM + 1e-4) / stallM);

  // Row 2: Real unmarked random parking (500-day Rényi simulation + one sample day)
  const randomTrial = useMemo(() => {
    void shuffleSeed;
    return simulateRenyiMonteCarlo([curbLengthM], stallM, 500);
  }, [curbLengthM, stallM, shuffleSeed]);

  const renyiAvg = useMemo(
    () => renyiExpectedCars(curbLengthM, stallM),
    [curbLengthM, stallM]
  );

  // Compute wasted (< 7 m) gaps from Row 2's sample placement
  const randomCarsSorted = useMemo(
    () => [...randomTrial.samplePlacement].sort((a, b) => a.startM - b.startM),
    [randomTrial.samplePlacement]
  );

  const randomGaps = useMemo(() => {
    const gaps: { startM: number; endM: number; lengthM: number }[] = [];
    let cursor = 0;
    for (const car of randomCarsSorted) {
      if (car.startM - cursor > 0.25) {
        gaps.push({ startM: cursor, endM: car.startM, lengthM: car.startM - cursor });
      }
      cursor = car.endM;
    }
    if (curbLengthM - cursor > 0.25) {
      gaps.push({ startM: cursor, endM: curbLengthM, lengthM: curbLengthM - cursor });
    }
    return gaps;
  }, [randomCarsSorted, curbLengthM]);

  const randomWastedM = useMemo(
    () => randomGaps.reduce((s, g) => s + g.lengthM, 0),
    [randomGaps]
  );

  // Row 3: Parking Right (first car controllable, remaining cars pack neatly from the ends)
  const tightAnalysis = useMemo(
    () =>
      analyzeFirstCarPlacement(
        curbLengthM,
        clampedFirstStart,
        stallM,
        rules.conservativeStallLengthM
      ),
    [curbLengthM, clampedFirstStart, stallM, rules.conservativeStallLengthM]
  );

  const tightCars = useMemo(() => {
    const cars: { startM: number; endM: number; isHero: boolean; variantIdx: number }[] = [];
    for (let i = 0; i < tightAnalysis.leftCarsCount; i++) {
      cars.push({
        startM: i * stallM,
        endM: (i + 1) * stallM,
        isHero: false,
        variantIdx: i + 1,
      });
    }
    cars.push({
      startM: tightAnalysis.firstCarStartM,
      endM: tightAnalysis.firstCarEndM,
      isHero: true,
      variantIdx: 0,
    });
    for (let i = 0; i < tightAnalysis.rightCarsCount; i++) {
      cars.push({
        startM: tightAnalysis.firstCarEndM + i * stallM,
        endM: tightAnalysis.firstCarEndM + (i + 1) * stallM,
        isHero: false,
        variantIdx: i + 3,
      });
    }
    return cars.sort((a, b) => a.startM - b.startM);
  }, [tightAnalysis, stallM]);

  const tightWastedGaps = useMemo(() => {
    const gaps: { startM: number; endM: number; lengthM: number }[] = [];
    let cursor = 0;
    for (const car of tightCars) {
      if (car.startM - cursor > 0.25) {
        gaps.push({ startM: cursor, endM: car.startM, lengthM: car.startM - cursor });
      }
      cursor = car.endM;
    }
    if (curbLengthM - cursor > 0.25) {
      gaps.push({ startM: cursor, endM: curbLengthM, lengthM: curbLengthM - cursor });
    }
    return gaps;
  }, [tightCars, curbLengthM]);

  // HiDPI Canvas drawing for the 3 stacked side-by-side streets
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number }>({ w: 860, h: 312 });

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const sync = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        setCanvasSize({ w: Math.max(300, Math.round(r.width)), h: Math.round(r.height) });
      }
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    window.addEventListener('resize', sync);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', sync);
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = prepareHiDpiCanvas(canvas, canvasSize.w, canvasSize.h);
    if (!ctx) return;

    const W = canvasSize.w;
    const H = canvasSize.h;
    const isNarrow = W < 620;
    const padL = isNarrow ? 16 : 24;
    const padR = isNarrow ? 16 : 24;

    // Maintain a constant street scale (pxPerM) across all curb lengths and centre the chosen curb between two green parks
    const SCALE_MAX_M = 65;
    const minParkPx = isNarrow ? 26 : 56;
    const maxCurbSpanW = Math.max(140, W - minParkPx * 2);
    const pxPerM = maxCurbSpanW / Math.max(SCALE_MAX_M, curbLengthM);
    const curbPxW = curbLengthM * pxPerM;
    const curbLeftX = (W - curbPxW) / 2;
    const curbRightX = curbLeftX + curbPxW;
    const toX = (m: number) => curbLeftX + m * pxPerM;

    // Canvas backdrop
    ctx.fillStyle = isDark ? '#0B1D26' : '#ECEFF0';
    ctx.fillRect(0, 0, W, H);

    // Top metre ruler spanning the centered curb length
    const rulerY = 18;
    ctx.strokeStyle = isDark ? '#4B636E' : '#839899';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(curbLeftX, rulerY);
    ctx.lineTo(curbRightX, rulerY);
    ctx.stroke();

    const stepM = curbLengthM <= 20 ? 5 : curbLengthM <= 45 ? 7 : 10;
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.fillStyle = isDark ? '#CBD5E1' : '#193A5A';
    ctx.textBaseline = 'bottom';
    for (let m = 0; m < curbLengthM - 0.1; m += stepM) {
      const x = toX(m);
      ctx.beginPath();
      ctx.moveTo(x, rulerY - 4);
      ctx.lineTo(x, rulerY + 3);
      ctx.stroke();
      if (m === 0 || (curbLengthM - m) * pxPerM >= 34) {
        ctx.textAlign = m === 0 ? 'left' : 'center';
        ctx.fillText(`${Math.round(m)}m`, x, rulerY - 5);
      }
    }
    ctx.beginPath();
    ctx.moveTo(curbRightX, rulerY - 4);
    ctx.lineTo(curbRightX, rulerY + 3);
    ctx.stroke();
    ctx.textAlign = 'right';
    ctx.fillText(`${curbLengthM.toFixed(1)}m`, curbRightX, rulerY - 5);

    const rows = [
      {
        title: `1. On Paper (${stallM.toFixed(0)} m Painted Stalls) — ${paintedCount} cars`,
        sub: 'Requires white painted boxes on the road',
        badgeColor: isDark ? '#34D399' : '#027648',
        yTop: 32,
      },
      {
        title: `2. Real Unmarked Curb (Random Parking) — ${randomCarsSorted.length} cars today (${renyiAvg.toFixed(1)} avg)`,
        sub: `${randomWastedM.toFixed(1)} m trapped in short gaps under ${stallM.toFixed(0)} m`,
        badgeColor: isDark ? '#F9D41B' : '#D97706',
        yTop: 126,
      },
      {
        title: `3. Parking Right (Pull Near the End) — ${tightAnalysis.bestCaseAfterFirstCar} cars`,
        sub:
          tightAnalysis.carsLostByFirstCarChoice > 0
            ? `First car in middle costs ${tightAnalysis.carsLostByFirstCarChoice} spot`
            : 'No wasted gaps — full space recovered without paint',
        badgeColor: isDark ? '#7DD3FC' : '#005087',
        yTop: 220,
      },
    ];

    const laneH = 54;
    const carVisualLenM = Math.min(4.9, stallM * 0.72);
    const carH = 24;
    const isWinter = rules.seasonMode === 'winter';

    rows.forEach((row, rIdx) => {
      // Row heading above asphalt strip
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      ctx.font = isNarrow
        ? '700 11px "Open Sans", sans-serif'
        : '700 12px "Open Sans", sans-serif';
      ctx.fillStyle = isDark ? '#FFFFFF' : '#0E2730';
      ctx.fillText(row.title, padL, row.yTop);

      if (!isNarrow) {
        ctx.textAlign = 'right';
        ctx.font = '600 11px "Open Sans", sans-serif';
        ctx.fillStyle = row.badgeColor;
        ctx.fillText(row.sub, W - padR, row.yTop + 1);
      }

      const roadY = row.yTop + 19;

      // Left & right green parks flanking the centered street curb
      drawGreenPark(ctx, 0, roadY, curbLeftX, laneH, 'left', isDark, isWinter);
      drawGreenPark(ctx, curbRightX, roadY, W - curbRightX, laneH, 'right', isDark, isWinter);

      // Centered asphalt road bed for the chosen curb length
      ctx.fillStyle = '#2B3440';
      ctx.fillRect(curbLeftX, roadY, curbPxW, laneH);

      // Concrete curb lip at top of centered lane
      ctx.fillStyle = isDark ? '#64748B' : '#CBD5E1';
      ctx.fillRect(curbLeftX, roadY, curbPxW, 6);

      // Bookend yellow no-parking curb caps (start & end edges next to the parks)
      ctx.fillStyle = '#EAB308';
      ctx.fillRect(curbLeftX, roadY, 4, 6);
      ctx.fillRect(curbRightX - 4, roadY, 4, 6);

      // Winter snow shelf along curb edge if Winter Mode is active
      if (isWinter) {
        ctx.fillStyle = 'rgba(226, 240, 249, 0.85)';
        ctx.fillRect(curbLeftX, roadY + 6, curbPxW, 5);
      }

      const carY = roadY + (isWinter ? 16 : 14);

      if (rIdx === 0) {
        // Painted stall lines every 7.0 m
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.lineWidth = 1.4;
        ctx.setLineDash([4, 3]);
        for (let i = 0; i <= paintedCount; i++) {
          const sx = toX(i * stallM);
          ctx.beginPath();
          ctx.moveTo(sx, roadY + 6);
          ctx.lineTo(sx, roadY + laneH - 4);
          ctx.stroke();
        }
        ctx.setLineDash([]);

        // Remainder at right end
        const remStartM = paintedCount * stallM;
        if (curbLengthM - remStartM > 0.3) {
          drawDiagonalAmberHatch(
            ctx,
            toX(remStartM),
            roadY + 7,
            toX(curbLengthM) - toX(remStartM),
            laneH - 11
          );
        }

        // Neatly parked cars inside painted lines
        for (let i = 0; i < paintedCount; i++) {
          const carStartM = i * stallM + (stallM - carVisualLenM) / 2;
          const x = toX(carStartM);
          const w = carVisualLenM * pxPerM;
          drawRetroTopDownCar(ctx, x, carY, w, carH, true, i + 1, false);
        }
      } else if (rIdx === 1) {
        // Amber hatched wasted gaps on unmarked random curb
        for (const g of randomGaps) {
          const gx = toX(g.startM);
          const gw = (g.endM - g.startM) * pxPerM;
          drawDiagonalAmberHatch(ctx, gx, roadY + 7, gw, laneH - 11);
          if (gw >= 42) {
            ctx.fillStyle = '#FEF08A';
            ctx.font = '700 10px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(`${g.lengthM.toFixed(1)}m gap`, gx + gw / 2, roadY + laneH / 2 + 2);
          }
        }

        // Random cars
        randomCarsSorted.forEach((car, idx) => {
          const pad = (stallM - carVisualLenM) / 2;
          const x = toX(car.startM + pad);
          const w = carVisualLenM * pxPerM;
          drawRetroTopDownCar(ctx, x, carY, w, carH, true, idx + 2, false);
        });
      } else {
        // Row 3: Parking Right / controllable Car #1
        for (const g of tightWastedGaps) {
          const gx = toX(g.startM);
          const gw = (g.endM - g.startM) * pxPerM;
          drawDiagonalAmberHatch(ctx, gx, roadY + 7, gw, laneH - 11);
          if (gw >= 42) {
            ctx.fillStyle = '#FEF08A';
            ctx.font = '700 10px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(`${g.lengthM.toFixed(1)}m gap`, gx + gw / 2, roadY + laneH / 2 + 2);
          }
        }

        tightCars.forEach((car) => {
          const pad = (stallM - carVisualLenM) / 2;
          const x = toX(car.startM + pad);
          const w = carVisualLenM * pxPerM;
          drawRetroTopDownCar(ctx, x, carY, w, carH, true, car.variantIdx, car.isHero);
          if (car.isHero && w >= 24) {
            ctx.fillStyle = '#FEF08A';
            ctx.font = '700 9px "Open Sans", sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'bottom';
            ctx.fillText('Car #1', x + w / 2, roadY + laneH - 2);
          }
        });
      }
    });
  }, [
    canvasSize,
    curbLengthM,
    stallM,
    paintedCount,
    randomCarsSorted,
    randomGaps,
    randomWastedM,
    renyiAvg,
    tightAnalysis,
    tightCars,
    tightWastedGaps,
    rules.seasonMode,
    isDark,
  ]);

  const savedByParkingRight = Math.max(
    0,
    tightAnalysis.bestCaseAfterFirstCar - Math.round(renyiAvg)
  );

  return (
    <div className="bg-white dark:bg-[#193A5A] border border-[#C7D0D4] dark:border-[#1F4480] rounded-lg p-5 sm:p-6 space-y-5">
      {/* Strip Context & Preset Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DDE3E6] dark:border-[#1F4480] pb-4">
        <div className="space-y-1">
          <div className="text-xs font-semibold text-[#005087] dark:text-[#7DD3FC]">
            Side-by-Side Street Test · {stripSourceLabel}
            {rules.seasonMode === 'winter'
              ? ` · Winter Snow (${rules.winterClearedWidthM.toFixed(1)} m plowed width)`
              : ''}
          </div>
          <h3 className="text-lg sm:text-xl font-bold text-[#0E2730] dark:text-white">
            Same {curbLengthM.toFixed(1)} m Curb, Three Very Different Car Counts
          </h3>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShuffleSeed((s) => s + 1)}
            className="min-h-[38px] px-3.5 py-1.5 inline-flex items-center gap-1.5 text-xs font-semibold rounded-md border border-[#C7D0D4] dark:border-[#0081BC] bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-white hover:bg-[#ECEFF0] dark:hover:bg-[#1F4480] transition-colors cursor-pointer"
          >
            <Shuffle className="w-3.5 h-3.5 text-[#0081BC]" aria-hidden="true" />
            <span>Try Another Random Day</span>
          </button>

          <button
            type="button"
            onClick={() => setFirstCarStartM(0)}
            className="min-h-[38px] px-3.5 py-1.5 inline-flex items-center gap-1.5 text-xs font-semibold rounded-md bg-[#005087] hover:bg-[#0071AD] text-white transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Park Car #1 Tight at Edge</span>
          </button>
        </div>
      </div>

      {/* Curb Strip Length Picker */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-semibold text-[#193A5A] dark:text-[#D3ECEF]">
          Pick a curb length:
        </span>
        {blockLongestIsland && (
          <button
            type="button"
            onClick={() => {
              setCurbLengthM(blockLongestIsland.lengthM);
              setStripSourceLabel(blockLongestIsland.label);
              setFirstCarStartM(0);
            }}
            className={`min-h-[34px] px-3 py-1 rounded-md border font-semibold transition-colors cursor-pointer ${
              Math.abs(curbLengthM - blockLongestIsland.lengthM) < 0.15
                ? 'bg-[#005087] border-[#005087] text-white'
                : 'bg-[#F4F2F1] dark:bg-[#0E2730] border-[#C7D0D4] dark:border-[#1F4480] text-[#0E2730] dark:text-[#F4F2F1] hover:bg-[#ECEFF0]'
            }`}
          >
            Selected Block ({blockLongestIsland.lengthM.toFixed(1)} m)
          </button>
        )}
        {DEFAULT_PRESETS.map((p) => (
          <button
            key={p.label}
            type="button"
            onClick={() => {
              setCurbLengthM(p.lengthM);
              setStripSourceLabel(p.note);
              setFirstCarStartM(Number(((p.lengthM - stallM) * 0.25).toFixed(1)));
            }}
            className={`min-h-[34px] px-3 py-1 rounded-md border font-semibold transition-colors cursor-pointer ${
              Math.abs(curbLengthM - p.lengthM) < 0.15
                ? 'bg-[#005087] border-[#005087] text-white'
                : 'bg-[#F4F2F1] dark:bg-[#0E2730] border-[#C7D0D4] dark:border-[#1F4480] text-[#0E2730] dark:text-[#F4F2F1] hover:bg-[#ECEFF0]'
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>

      {/* Interactive Stacked 3-Row HiDPI Street Canvas */}
      <div className="w-full rounded-md border border-[#839899] dark:border-[#1F4480] overflow-hidden">
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={`Three-row comparison of a ${curbLengthM.toFixed(1)} metre curb: ${paintedCount} cars with 7 metre painted lines, ${randomCarsSorted.length} cars under random unmarked parking, and ${tightAnalysis.bestCaseAfterFirstCar} cars when parking tight to the curb end`}
          className="w-full h-[312px] block"
        />
      </div>

      {/* First-Car Slider for Row 3 ("Parking Right") */}
      {maxFirstStart > 0.2 && (
        <div className="p-3.5 rounded-md bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#DDE3E6] dark:border-[#1F4480] space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <label
              htmlFor="story-car1-slider"
              className="font-bold text-[#0E2730] dark:text-white"
            >
              Row 3 Test — Slide Car #1 along the curb (0.0 m to {maxFirstStart.toFixed(1)} m):
            </label>
            <span className="font-mono tabular-nums font-semibold text-[#005087] dark:text-[#7DD3FC]">
              Car #1 starts at {clampedFirstStart.toFixed(1)} m ·{' '}
              {tightAnalysis.carsLostByFirstCarChoice > 0
                ? `${tightAnalysis.carsLostByFirstCarChoice} space lost to leftover gaps`
                : '0 spaces lost'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label="Move Car 1 half a metre closer to the start"
              onClick={() => setFirstCarStartM((v) => Math.max(0, Number((v - 0.5).toFixed(1))))}
              className="min-w-[36px] min-h-[36px] rounded border border-[#C7D0D4] dark:border-[#1F4480] bg-white dark:bg-[#193A5A] font-mono font-bold cursor-pointer"
            >
              -
            </button>
            <input
              id="story-car1-slider"
              type="range"
              min={0}
              max={maxFirstStart}
              step={0.1}
              value={clampedFirstStart}
              onChange={(e) => setFirstCarStartM(parseFloat(e.target.value))}
              className="flex-1 hero-car-slider cursor-pointer"
            />
            <button
              type="button"
              aria-label="Move Car 1 half a metre toward the end"
              onClick={() =>
                setFirstCarStartM((v) => Math.min(maxFirstStart, Number((v + 0.5).toFixed(1))))
              }
              className="min-w-[36px] min-h-[36px] rounded border border-[#C7D0D4] dark:border-[#1F4480] bg-white dark:bg-[#193A5A] font-mono font-bold cursor-pointer"
            >
              +
            </button>
          </div>
        </div>
      )}

      {/* 3-Column Plain-English Outcome Comparison */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
        <div className="p-4 rounded-md bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#DDE3E6] dark:border-[#1F4480] space-y-1">
          <div className="text-xs font-bold text-[#027648] dark:text-[#34D399]">
            Row 1 · On Paper (7 m Painted Lines)
          </div>
          <div className="font-mono tabular-nums text-2xl font-bold text-[#0E2730] dark:text-white">
            {paintedCount} cars
          </div>
          <p className="text-xs text-[#193A5A] dark:text-[#D3ECEF] leading-relaxed">
            Assumes every driver lands inside painted white lines. Without paint, this count is too high.
          </p>
        </div>

        <div className="p-4 rounded-md bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#DDE3E6] dark:border-[#1F4480] space-y-1">
          <div className="text-xs font-bold text-[#B54708] dark:text-[#F9D41B]">
            Row 2 · Real Unmarked Curb (Rényi ~{(RENYI_CONSTANT * 100).toFixed(1)}%)
          </div>
          <div className="font-mono tabular-nums text-2xl font-bold text-[#0E2730] dark:text-white">
            {randomTrial.meanOccupancy.toFixed(1)} cars on average
          </div>
          <p className="text-xs text-[#193A5A] dark:text-[#D3ECEF] leading-relaxed">
            Across 500 random days, drivers fit {randomTrial.minOccupancy} to {randomTrial.maxOccupancy} cars because short gaps get trapped between vehicles.
          </p>
        </div>

        <div className="p-4 rounded-md bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#DDE3E6] dark:border-[#1F4480] space-y-1">
          <div className="text-xs font-bold text-[#005087] dark:text-[#7DD3FC]">
            Row 3 · Parking Right (Tight to Curb Ends)
          </div>
          <div className="font-mono tabular-nums text-2xl font-bold text-[#0E2730] dark:text-white">
            {tightAnalysis.bestCaseAfterFirstCar} cars{' '}
            {savedByParkingRight > 0 && tightAnalysis.carsLostByFirstCarChoice === 0 && (
              <span className="text-xs font-sans font-bold text-[#027648] dark:text-[#34D399]">
                (+{savedByParkingRight} saved)
              </span>
            )}
          </div>
          <p className="text-xs text-[#193A5A] dark:text-[#D3ECEF] leading-relaxed">
            Pulling cleanly up to the yellow edge or next bumper stops wasted gaps—and gains back space for free.
          </p>
        </div>
      </div>

      {onOpenFullLab && (
        <div className="pt-1 flex justify-end">
          <button
            type="button"
            onClick={() => onOpenFullLab(curbLengthM, stripSourceLabel)}
            className="text-xs font-semibold text-[#005087] dark:text-[#7DD3FC] hover:underline cursor-pointer"
          >
            Open the full 500-day Rényi Parking Lab with probability charts →
          </button>
        </div>
      )}
    </div>
  );
};
