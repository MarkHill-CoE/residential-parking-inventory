import React, { useEffect, useMemo, useRef, useState } from 'react';
import type {
  CurbSideEvaluation,
  EvaluatedBlock,
  RestrictionType,
  RuleConfig,
} from '../types/parking';
import { RESTRICTION_META } from '../lib/curbSolver';
import { analyzeFirstCarPlacement } from '../lib/renyi';
import {
  mapRestrictionToSpriteKind,
  prepareHiDpiCanvas,
  renderFullBlockRetroScene,
  renderSingleCurbLabScene,
  type CurbPackingMode,
  type HoverHitRegion,
} from '../lib/retroCurbRenderer';
import { RetroSpriteBadge } from './RetroSpriteBadge';

const PIN_TYPES: RestrictionType[] = [
  'dats_stop',
  'accessible_stall',
  'loading_zone',
  'driveway',
  'hydrant',
  'bus_stop',
];

// Modern mobile-game procedural overhead street & curbside inspector for the selected Edmonton block
interface BlockCurbStripInspectorProps {
  block: EvaluatedBlock | null;
  rules: RuleConfig;
  pinModeType: RestrictionType | null;
  onChangePinModeType: (t: RestrictionType | null) => void;
  customPinCount: number;
  onClearCustomPins: () => void;
  onOpenRenyiLabWithIsland?: (islandLengthM: number, label: string) => void;
}

export const BlockCurbStripInspector: React.FC<BlockCurbStripInspectorProps> = ({
  block,
  rules,
  pinModeType,
  onChangePinModeType,
  customPinCount,
  onClearCustomPins,
  onOpenRenyiLabWithIsland,
}) => {
  const [packingMode, setPackingMode] = useState<CurbPackingMode>('design_7m');
  const [activeSide, setActiveSide] = useState<'left' | 'right'>('left');
  const [selectedIslandIdx, setSelectedIslandIdx] = useState<number>(0);
  const [firstCarRatio, setFirstCarRatio] = useState<number>(0.42);
  const [hoveredHit, setHoveredHit] = useState<HoverHitRegion | null>(null);

  // When switching to a new block, auto-select the first side/island that fits >= 1 car
  useEffect(() => {
    if (!block) return;
    const leftBest = block.leftCurb.usableIslands.findIndex((i) => i.designStalls7m > 0);
    const rightBest = block.rightCurb.usableIslands.findIndex((i) => i.designStalls7m > 0);
    if (leftBest >= 0) {
      setActiveSide('left');
      setSelectedIslandIdx(leftBest);
    } else if (rightBest >= 0) {
      setActiveSide('right');
      setSelectedIslandIdx(rightBest);
    } else {
      setActiveSide('left');
      setSelectedIslandIdx(0);
    }
  }, [block?.id]);

  const streetCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const zoomCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const hitRegionsRef = useRef<HoverHitRegion[]>([]);
  const [streetSize, setStreetSize] = useState<{ w: number; h: number }>({ w: 720, h: 256 });
  const [zoomSize, setZoomSize] = useState<{ w: number; h: number }>({ w: 460, h: 112 });
  const [dprTick, setDprTick] = useState<number>(0);

  const inspectedCurb: CurbSideEvaluation | null = useMemo(() => {
    if (!block) return null;
    return activeSide === 'left' ? block.leftCurb : block.rightCurb;
  }, [block, activeSide]);

  const clampedIslandIdx = useMemo(() => {
    if (!inspectedCurb || inspectedCurb.usableIslands.length === 0) return 0;
    return Math.min(inspectedCurb.usableIslands.length - 1, Math.max(0, selectedIslandIdx));
  }, [inspectedCurb, selectedIslandIdx]);

  const activeIsland = useMemo(() => {
    if (!inspectedCurb || inspectedCurb.usableIslands.length === 0) return null;
    return inspectedCurb.usableIslands[clampedIslandIdx];
  }, [inspectedCurb, clampedIslandIdx]);

  // Calculates how many cars still fit after the first parked car picks its spot
  const firstCarAnalysis = useMemo(() => {
    if (!activeIsland) return null;
    const maxStart = Math.max(0, activeIsland.lengthM - rules.designStallLengthM);
    return analyzeFirstCarPlacement(
      activeIsland.lengthM,
      maxStart * firstCarRatio,
      rules.designStallLengthM,
      rules.conservativeStallLengthM
    );
  }, [activeIsland, firstCarRatio, rules.designStallLengthM, rules.conservativeStallLengthM]);

  // Track logical CSS canvas dimensions and devicePixelRatio changes for crisp Retina rendering
  useEffect(() => {
    const canvas = streetCanvasRef.current;
    if (!canvas) return;

    const syncStreetSize = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const nextW = Math.max(240, Math.round(rect.width));
        const nextH = Math.max(140, Math.round(rect.height));
        setStreetSize((prev) =>
          Math.abs(prev.w - nextW) >= 1 || Math.abs(prev.h - nextH) >= 1
            ? { w: nextW, h: nextH }
            : prev
        );
      }
    };

    const onWindowResize = () => {
      syncStreetSize();
      setDprTick((t) => t + 1);
    };

    syncStreetSize();
    const ro = new ResizeObserver(syncStreetSize);
    ro.observe(canvas);
    window.addEventListener('resize', onWindowResize);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', onWindowResize);
    };
  }, [block?.id]);

  // Measure zoomed-in single-curb canvas when First-Car Test mode is open
  useEffect(() => {
    if (packingMode !== 'renyi_first_car') return;
    const canvas = zoomCanvasRef.current;
    if (!canvas) return;

    const syncZoomSize = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const nextW = Math.max(200, Math.round(rect.width));
        const nextH = Math.max(88, Math.round(rect.height));
        setZoomSize((prev) =>
          Math.abs(prev.w - nextW) >= 1 || Math.abs(prev.h - nextH) >= 1
            ? { w: nextW, h: nextH }
            : prev
        );
      }
    };

    syncZoomSize();
    const ro = new ResizeObserver(syncZoomSize);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [packingMode, activeIsland?.index]);

  // Draw the full HiDPI modern mobile-game overhead street diorama matched 1:1 to block math
  useEffect(() => {
    if (!block) return;
    const canvas = streetCanvasRef.current;
    if (!canvas) return;
    const ctx = prepareHiDpiCanvas(canvas, streetSize.w, streetSize.h);
    if (!ctx) return;

    hitRegionsRef.current = renderFullBlockRetroScene(
      ctx,
      streetSize.w,
      streetSize.h,
      block,
      rules,
      packingMode,
      activeSide,
      clampedIslandIdx,
      firstCarAnalysis
    );
  }, [
    block,
    rules,
    packingMode,
    activeSide,
    clampedIslandIdx,
    firstCarAnalysis,
    streetSize.w,
    streetSize.h,
    dprTick,
  ]);

  // Draw zoomed-in HiDPI single-curb island view when testing Car #1 placement
  useEffect(() => {
    if (packingMode !== 'renyi_first_car' || !activeIsland || !firstCarAnalysis) return;
    const canvas = zoomCanvasRef.current;
    if (!canvas) return;
    const ctx = prepareHiDpiCanvas(canvas, zoomSize.w, zoomSize.h);
    if (!ctx) return;

    renderSingleCurbLabScene(
      ctx,
      zoomSize.w,
      zoomSize.h,
      activeIsland.lengthM,
      rules,
      firstCarAnalysis
    );
  }, [packingMode, activeIsland, firstCarAnalysis, rules, zoomSize.w, zoomSize.h, dprTick]);

  const renderManualPinDropper = () => (
    <div className="px-3 py-2 rounded border border-[#DDE3E6] dark:border-[#1F4480] bg-[#F4F2F1] dark:bg-[#0E2730] space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-[#0E2730] dark:text-[#ECEFF0]">
          Add Missing Sign or Stop on Map
        </span>
        {customPinCount > 0 && (
          <button
            type="button"
            onClick={onClearCustomPins}
            className="min-h-[30px] px-2 text-xs font-semibold text-[#89231D] dark:text-[#F9D41B] hover:underline cursor-pointer"
          >
            Clear All ({customPinCount})
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-1.5">
        {PIN_TYPES.map((t) => {
          const active = pinModeType === t;
          return (
            <button
              key={t}
              type="button"
              aria-pressed={active}
              onClick={() => onChangePinModeType(active ? null : t)}
              className={`min-h-[36px] px-2.5 py-1.5 text-xs rounded border text-left transition-colors truncate cursor-pointer ${
                active
                  ? 'bg-[#005087] text-white border-[#0081BC] font-semibold'
                  : 'bg-white dark:bg-[#193A5A] text-[#0E2730] dark:text-[#F4F2F1] border-[#C7D0D4] dark:border-[#1F4480] hover:bg-[#ECEFF0] dark:hover:bg-[#1F4480]'
              }`}
            >
              + {RESTRICTION_META[t].shortLabel}
            </button>
          );
        })}
      </div>
    </div>
  );

  if (!block) {
    return (
      <section
        aria-label="Block curb inspector"
        className="border-t border-[#DDE3E6] dark:border-[#1F4480] bg-white dark:bg-[#193A5A] px-5 py-4 space-y-3 text-base text-[#193A5A] dark:text-[#ECEFF0]"
      >
        {renderManualPinDropper()}
        <div>
          Select any street block on the map or table to inspect its overhead street view, Left and Right curbs, no-parking zones, and parked car counts.
        </div>
      </section>
    );
  }

  const findHitAtPointer = (e: React.MouseEvent<HTMLCanvasElement>): HoverHitRegion | null => {
    const canvas = streetCanvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    const px = ((e.clientX - rect.left) / rect.width) * streetSize.w;
    const py = ((e.clientY - rect.top) / rect.height) * streetSize.h;

    const matches = hitRegionsRef.current.filter(
      (h) => px >= h.x && px <= h.x + h.w && py >= h.y && py <= h.y + h.h
    );
    if (matches.length === 0) return null;
    // Prefer the narrowest / most specific curb feature under the cursor
    matches.sort((a, b) => a.w - b.w);
    return matches[0];
  };

  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    setHoveredHit(findHitAtPointer(e));
  };

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const hit = findHitAtPointer(e);
    if (!hit) return;
    setActiveSide(hit.side);
    if (hit.kind === 'island' && typeof hit.islandIndex === 'number') {
      setSelectedIslandIdx(hit.islandIndex);
    }
  };

  const renderCurbSummaryBar = (curb: CurbSideEvaluation, positionLabel: string) => (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs px-2.5 py-1.5 bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#C7D0D4] dark:border-[#1F4480] rounded">
      <div className="flex flex-wrap items-center gap-2 text-[#0E2730] dark:text-[#F4F2F1]">
        <span className="font-mono text-xs font-bold text-[#0E2730] dark:text-[#D3ECEF]">
          {positionLabel}
        </span>
        <span aria-hidden="true" className="text-[#839899]">
          ·
        </span>
        <button
          type="button"
          onClick={() => {
            setActiveSide(curb.side);
            setSelectedIslandIdx(0);
          }}
          className={`min-h-[28px] px-1.5 font-bold rounded transition-colors cursor-pointer ${
            activeSide === curb.side
              ? 'text-[#005087] dark:text-[#D3ECEF] underline underline-offset-4'
              : 'text-[#0E2730] dark:text-white hover:text-[#005087] dark:hover:text-[#D3ECEF]'
          }`}
        >
          {curb.compassLabel}
        </button>
        <span aria-hidden="true" className="text-[#839899]">
          ·
        </span>
        <span className="text-[#193A5A] dark:text-[#D3ECEF]">
          {curb.hasRearAlley ? 'Rear Alley Access (No Front Driveways)' : 'Front-Driveway Lots'}
        </span>
        <span aria-hidden="true" className="text-[#839899]">
          ·
        </span>
        <span className="text-[#193A5A] dark:text-[#ECEFF0]">
          {rules.seasonMode === 'winter'
            ? curb.hasSidewalk
              ? 'Shoveled Walk + Snow Windrow'
              : 'Snow-Covered Boulevard'
            : curb.hasSidewalk
            ? 'Concrete Sidewalk'
            : 'Grassy Boulevard Shoulder'}
        </span>
      </div>

      <div className="font-mono tabular-nums text-[#0E2730] dark:text-[#F4F2F1] flex flex-wrap items-center gap-2.5">
        <span>
          Usable: <strong>{curb.usableLengthM.toFixed(1)}m</strong> / {curb.grossLengthM.toFixed(1)}m
        </span>
        <span aria-hidden="true" className="text-[#839899]">
          |
        </span>
        <span className="text-[#027648] dark:text-[#D8EBCF]">
          <strong>{curb.designStalls}</strong> On Paper ({rules.designStallLengthM}m)
        </span>
        <span aria-hidden="true" className="text-[#839899]">
          ·
        </span>
        <span className="text-[#0E2730] dark:text-[#F9D41B]">
          <strong>{curb.conservativeStalls}</strong> Everyday ({rules.conservativeStallLengthM}m)
        </span>
        <span aria-hidden="true" className="text-[#839899]">
          ·
        </span>
        <span className="text-[#193A5A] dark:text-[#D3ECEF]">
          Random Avg (~75%): <strong>{curb.renyiExpectedStalls.toFixed(1)}</strong>
        </span>
      </div>
    </div>
  );

  return (
    <section
      aria-label="Selected street block overhead curbside view"
      className="border-t border-[#DDE3E6] dark:border-[#1F4480] bg-white dark:bg-[#193A5A] text-[#0E2730] dark:text-[#F4F2F1] px-4 sm:px-5 py-3.5 space-y-2.5"
    >
      {/* Header Row: Street Name + Measure Mode Buttons */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-bold text-[#0E2730] dark:text-white">
            {block.streetName} · {block.blockLabel}
          </h3>
          <span aria-hidden="true" className="text-[#839899]">
            ·
          </span>
          <span className="text-xs text-[#193A5A] dark:text-[#D3ECEF]">
            {block.roadClassCategory} ({block.speedLimitKmh} km/h) ·{' '}
            {block.hasRearAlley ? 'Alley-Backed Street' : 'Front-Driveway Street'} ·{' '}
            {block.lengthM.toFixed(0)}m Block ·{' '}
            <span className="font-mono tabular-nums font-semibold text-[#0E2730] dark:text-[#F9D41B]">
              {block.trafficVolume
                ? `${block.trafficVolume.avgWeekdayVolume.toLocaleString()} cars/day${
                    block.trafficVolume.matchType === 'direct' ? '' : ' (Street Avg)'
                  }`
                : 'No traffic counter'}
            </span>
            {rules.seasonMode === 'winter' && block.winterCurbLossM > 0.05
              ? ` · Winter (${rules.winterClearedWidthM.toFixed(1)}m Cleared): −${block.winterCurbLossM.toFixed(1)}m curb (−${block.winterStallLoss} spaces)`
              : ''}
          </span>
        </div>

        {/* Mode Switcher with >=34px accessible targets */}
        <div
          role="group"
          aria-label="Choose parking calculation mode"
          className="flex flex-wrap items-center gap-1 p-1 bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md"
        >
          <button
            type="button"
            aria-pressed={packingMode === 'design_7m'}
            onClick={() => setPackingMode('design_7m')}
            className={`min-h-[34px] px-3 py-1 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              packingMode === 'design_7m'
                ? 'bg-[#005087] text-white'
                : 'text-[#0E2730] dark:text-[#F4F2F1] hover:bg-[#ECEFF0] dark:hover:bg-[#193A5A]'
            }`}
          >
            On Paper ({rules.designStallLengthM}m): {block.totalDesignStalls}
          </button>
          <button
            type="button"
            aria-pressed={packingMode === 'conservative_10_5m'}
            onClick={() => setPackingMode('conservative_10_5m')}
            className={`min-h-[34px] px-3 py-1 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              packingMode === 'conservative_10_5m'
                ? 'bg-[#005087] text-white'
                : 'text-[#0E2730] dark:text-[#F4F2F1] hover:bg-[#ECEFF0] dark:hover:bg-[#193A5A]'
            }`}
          >
            Everyday Fit ({rules.conservativeStallLengthM}m): {block.totalConservativeStalls}
          </button>
        </div>
      </div>

      {/* Overhead Procedural Street Diorama: Top Curb Bar -> HiDPI Canvas -> Bottom Curb Bar */}
      <div className="space-y-1.5">
        {renderCurbSummaryBar(block.leftCurb, 'Top Curb')}

        <div className="w-full rounded-md border border-[#839899] dark:border-[#1F4480] overflow-hidden bg-[#2E3742] shadow-xs">
          <canvas
            ref={streetCanvasRef}
            onMouseMove={handleCanvasMouseMove}
            onMouseLeave={() => setHoveredHit(null)}
            onClick={handleCanvasClick}
            role="img"
            aria-label={`Overhead street diagram of ${block.streetName} (${block.blockLabel}, ${block.lengthM.toFixed(0)} metres). Top curb (${block.leftCurb.compassLabel}) has ${block.leftCurb.usableLengthM.toFixed(1)} metres usable and ${block.leftCurb.designStalls} design spaces; Bottom curb (${block.rightCurb.compassLabel}) has ${block.rightCurb.usableLengthM.toFixed(1)} metres usable and ${block.rightCurb.designStalls} design spaces.`}
            className="w-full h-[228px] sm:h-[264px] block cursor-crosshair"
          />
        </div>

        {renderCurbSummaryBar(block.rightCurb, 'Bottom Curb')}

        {/* Manual Restriction Pin Dropper */}
        {renderManualPinDropper()}

        {/* Live Overhead Feature Readout Bar */}
        <div
          aria-live="polite"
          className="min-h-[32px] px-3 py-1.5 rounded border border-[#DDE3E6] dark:border-[#1F4480] bg-[#F4F2F1] dark:bg-[#0E2730] flex flex-wrap items-center justify-between gap-2 text-xs"
        >
          {hoveredHit ? (
            <>
              <div className="flex flex-wrap items-center gap-2 font-semibold text-[#0E2730] dark:text-white">
                <span
                  className={`font-mono font-bold ${
                    hoveredHit.kind === 'restriction'
                      ? 'text-[#89231D] dark:text-[#FCA5A5]'
                      : 'text-[#027648] dark:text-[#D8EBCF]'
                  }`}
                >
                  {hoveredHit.kind === 'restriction' ? 'No Parking' : 'Open Curb'}
                </span>
                <span aria-hidden="true" className="text-[#839899]">
                  ·
                </span>
                <span>{hoveredHit.title}</span>
              </div>
              <span className="font-mono tabular-nums text-[#193A5A] dark:text-[#D3ECEF]">
                {hoveredHit.subtitle}
              </span>
            </>
          ) : (
            <span className="text-[#193A5A] dark:text-[#D3ECEF]">
              Overhead Curbside View (0m to {block.lengthM.toFixed(0)}m): Hover over any parked vehicle,{' '}
              {rules.seasonMode === 'winter' ? 'snow windrow mound, ' : ''}EPCOR fire hydrant, ETS bus shelter, driveway apron, or alley throat to inspect exact curb clearances — click any green parking bay to select it.
            </span>
          )}
        </div>
      </div>

      {/* Interactive First-Car Test Panel with Zoomed HiDPI Single-Curb Preview */}
      {packingMode === 'renyi_first_car' && inspectedCurb && activeIsland && firstCarAnalysis && (
        <div className="pt-3 border-t border-[#DDE3E6] dark:border-[#1F4480] grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
          <div className="lg:col-span-7 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <label
                  htmlFor="inspector-island-select"
                  className="font-bold text-[#0E2730] dark:text-white"
                >
                  Inspect Curb Space:
                </label>
                <select
                  id="inspector-island-select"
                  value={`${activeSide}:${clampedIslandIdx}`}
                  onChange={(e) => {
                    const [side, idxStr] = e.target.value.split(':');
                    setActiveSide(side === 'right' ? 'right' : 'left');
                    setSelectedIslandIdx(parseInt(idxStr, 10) || 0);
                  }}
                  className="min-h-[32px] px-2 py-1 rounded border border-[#C7D0D4] dark:border-[#1F4480] bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-white font-mono text-xs"
                >
                  {block.leftCurb.usableIslands.map((isl, idx) => (
                    <option key={`left-${isl.index}`} value={`left:${idx}`}>
                      Top ({block.leftCurb.compassLabel}) · Space #{isl.index} ({isl.lengthM.toFixed(1)}m)
                    </option>
                  ))}
                  {block.rightCurb.usableIslands.map((isl, idx) => (
                    <option key={`right-${isl.index}`} value={`right:${idx}`}>
                      Bottom ({block.rightCurb.compassLabel}) · Space #{isl.index} ({isl.lengthM.toFixed(1)}m)
                    </option>
                  ))}
                </select>
              </div>
              <span className="font-mono tabular-nums text-[#193A5A] dark:text-[#D3ECEF]">
                Car #1 at {firstCarAnalysis.firstCarStartM.toFixed(1)}m–{firstCarAnalysis.firstCarEndM.toFixed(1)}m
              </span>
            </div>

            {activeIsland.lengthM >= rules.designStallLengthM ? (
              <>
                <div className="w-full rounded-md border border-[#839899] dark:border-[#1F4480] overflow-hidden bg-[#2E3742]">
                  <canvas
                    ref={zoomCanvasRef}
                    role="img"
                    aria-label={`Close-up overhead curb view of ${activeIsland.lengthM.toFixed(1)} metre space with Car 1 parked at ${firstCarAnalysis.firstCarStartM.toFixed(1)} metres`}
                    className="w-full h-[116px] block"
                  />
                </div>

                {/* Single-pointer step buttons + range slider (WCAG 2.2 SC 2.5.7) */}
                <div className="flex items-center gap-2">
                  <label htmlFor="inspector-first-car-range" className="sr-only">
                    Position of first parked car along selected curb space
                  </label>
                  <button
                    type="button"
                    aria-label="Move first parked car 5 percent closer to start of curb"
                    onClick={() =>
                      setFirstCarRatio((r) => Math.max(0, Number((r - 0.05).toFixed(2))))
                    }
                    className="min-w-[34px] min-h-[34px] border border-[#C7D0D4] dark:border-[#1F4480] rounded bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-white font-mono font-bold cursor-pointer"
                  >
                    -
                  </button>
                  <input
                    id="inspector-first-car-range"
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={firstCarRatio}
                    onChange={(e) => setFirstCarRatio(parseFloat(e.target.value))}
                    className="flex-1 accent-[#005087] cursor-pointer"
                  />
                  <button
                    type="button"
                    aria-label="Move first parked car 5 percent closer to end of curb"
                    onClick={() =>
                      setFirstCarRatio((r) => Math.min(1, Number((r + 0.05).toFixed(2))))
                    }
                    className="min-w-[34px] min-h-[34px] border border-[#C7D0D4] dark:border-[#1F4480] rounded bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-white font-mono font-bold cursor-pointer"
                  >
                    +
                  </button>
                </div>
              </>
            ) : (
              <div className="text-xs text-[#89231D] dark:text-[#F9D41B] font-mono">
                This curb space ({activeIsland.lengthM.toFixed(1)}m) is shorter than {rules.designStallLengthM}m — 0 cars fit legally.
              </div>
            )}
          </div>

          <div className="lg:col-span-5 flex flex-wrap items-center justify-between gap-3 text-xs bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md px-3.5 py-2.5">
            <div className="space-y-0.5 font-mono tabular-nums">
              <div className="text-[#0E2730] dark:text-[#F4F2F1]">
                Max Possible: <strong>{firstCarAnalysis.designMaxTotalCars}</strong> · Fit Now:{' '}
                <strong
                  className={
                    firstCarAnalysis.carsLostByFirstCarChoice > 0
                      ? 'text-[#89231D] dark:text-[#F9D41B]'
                      : 'text-[#027648] dark:text-[#D8EBCF]'
                  }
                >
                  {firstCarAnalysis.bestCaseAfterFirstCar} cars
                </strong>
              </div>
              <div className="text-[#193A5A] dark:text-[#D3ECEF] text-[11px]">
                Left gap {firstCarAnalysis.leftGapM.toFixed(1)}m · Right gap{' '}
                {firstCarAnalysis.rightGapM.toFixed(1)}m · Wasted-space risk:{' '}
                {(firstCarAnalysis.deadZoneProbability * 100).toFixed(0)}%
              </div>
            </div>

            {onOpenRenyiLabWithIsland && (
              <button
                type="button"
                onClick={() =>
                  onOpenRenyiLabWithIsland(
                    activeIsland.lengthM,
                    `${block.streetAbbrev} (${inspectedCurb.compassLabel} Space #${activeIsland.index})`
                  )
                }
                className="min-h-[36px] px-3.5 py-1.5 bg-[#005087] hover:bg-[#0071AD] text-white rounded text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Open in Parking Lab
              </button>
            )}
          </div>
        </div>
      )}

      {/* Procedural Curbside Legend Pairing Overhead Graphics with Plain Labels */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-[#193A5A] dark:text-[#D3ECEF]">
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5">
          <span className="inline-flex items-center gap-1.5">
            <RetroSpriteBadge kind="available_car" />
            <span>On Paper ({rules.designStallLengthM}m)</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <RetroSpriteBadge kind="conservative_car" />
            <span>Everyday Fit ({rules.conservativeStallLengthM}m)</span>
          </span>
          {(
            [
              'snow_windrow',
              'hydrant',
              'bus_stop',
              'alley_junction',
              'driveway',
              'dats_stop',
              'accessible_stall',
              'loading_zone',
              'intersection_setback',
              'no_parking_zone',
            ] as const
          )
            .filter((t) => block.restrictionBreakdownM[t] > 0)
            .map((t) => (
              <span key={t} className="inline-flex items-center gap-1.5">
                <RetroSpriteBadge kind={mapRestrictionToSpriteKind(t)} />
                <span>
                  {RESTRICTION_META[t].shortLabel} ({block.restrictionBreakdownM[t].toFixed(0)}m)
                </span>
              </span>
            ))}
        </div>
      </div>
    </section>
  );
};
