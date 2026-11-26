import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Download, Printer, X } from 'lucide-react';
import type { NeighbourhoodSummary } from '../types/parking';
import {
  type CurbPressureTier,
  type MitigationPriority,
  type NeighbourhoodParkingBriefing,
  formatParkingBriefingMarkdown,
} from '../lib/demandMitigationPlanner';

interface DemandMitigationModalProps {
  open: boolean;
  onClose: () => void;
  neighbourhood: NeighbourhoodSummary | null;
  briefing: NeighbourhoodParkingBriefing | null;
  onOpenFullMethodology?: () => void;
}

function tierColorClass(tier: CurbPressureTier): string {
  if (tier === 'Acute Curb Deficit') {
    return 'text-[#89231D] dark:text-[#F9D41B]';
  }
  if (tier === 'Elevated Evening Spillover') {
    return 'text-[#B54708] dark:text-[#F9D41B]';
  }
  if (tier === 'Balanced / Localized Pinch') {
    return 'text-[#005087] dark:text-[#7DD3FC]';
  }
  return 'text-[#027648] dark:text-[#D8EBCF]';
}

function tierDisplayLabel(tier: CurbPressureTier): string {
  switch (tier) {
    case 'Acute Curb Deficit':
      return 'High Curb Squeeze';
    case 'Elevated Evening Spillover':
      return 'Growing Evening Spillover';
    case 'Balanced / Localized Pinch':
      return 'Mostly Balanced (Some Tight Blocks)';
    case 'Surplus Curb Capacity':
    default:
      return 'Room to Spare';
  }
}

function priorityColorClass(priority: MitigationPriority): string {
  if (priority === 'High Priority') {
    return 'text-[#89231D] dark:text-[#F9D41B]';
  }
  if (priority === 'Moderate Priority') {
    return 'text-[#005087] dark:text-[#7DD3FC]';
  }
  return 'text-[#193A5A] dark:text-[#839899]';
}

export const DemandMitigationModal: React.FC<DemandMitigationModalProps> = ({
  open,
  onClose,
  neighbourhood,
  briefing,
  onOpenFullMethodology,
}) => {
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const [methodologyOpen, setMethodologyOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    closeBtnRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open || !neighbourhood || !briefing) return null;

  const { supply, balance } = briefing;
  const c = neighbourhood.census2021;
  const gs = neighbourhood.garageSuite;

  // Compute proportional bar segments for the visual data table
  const surplusCurbStalls = Math.max(
    0,
    supply.summerConservativeStalls - balance.estCurbSpilloverCars
  );
  const winterBufferStalls = Math.max(
    0,
    supply.winterConservativeStalls - balance.estCurbSpilloverCars
  );
  const envelopeMax = Math.max(
    1,
    balance.estOffStreetCapacity + Math.max(balance.estCurbSpilloverCars, supply.summerConservativeStalls)
  );
  const offStreetBarW = Math.min(100, (balance.estOffStreetCapacity / envelopeMax) * 100);
  const spilloverBarW = Math.min(
    100 - offStreetBarW,
    (balance.estCurbSpilloverCars / envelopeMax) * 100
  );
  const bufferBarW = Math.max(
    0,
    Math.min(100 - offStreetBarW - spilloverBarW, (surplusCurbStalls / envelopeMax) * 100)
  );

  const fleetAbsorbedW =
    balance.estTotalCars > 0
      ? Math.min(
          100,
          (Math.min(balance.estTotalCars, balance.estOffStreetCapacity) / balance.estTotalCars) * 100
        )
      : 0;
  const fleetSpillW = Math.max(0, 100 - fleetAbsorbedW);

  const garagedShareW =
    balance.estOffStreetCapacity > 0
      ? Math.min(100, (balance.garagedParcelCapacity / balance.estOffStreetCapacity) * 100)
      : 0;
  const parkadeShareW = Math.max(0, 100 - garagedShareW);

  const suiteSpillShareW =
    balance.estCurbSpilloverCars > 0
      ? Math.min(100, (balance.unGaragedSuiteSpillover / balance.estCurbSpilloverCars) * 100)
      : 0;
  const baseSpillShareW = Math.max(0, 100 - suiteSpillShareW);

  const summerUsedW = Math.min(100, Math.max(0, balance.summerSaturationPct ?? 0));
  const summerBufW = Math.max(0, 100 - summerUsedW);

  const winterUsedW = Math.min(100, Math.max(0, balance.winterSaturationPct ?? 0));
  const winterBufW = Math.max(0, 100 - winterUsedW);

  const alleyBlockW = Math.min(100, Math.max(0, supply.alleyBlockSharePct));
  const frontDriveBlockW = Math.max(0, 100 - alleyBlockW);

  const workingAgeW = Math.min(100, Math.max(0, c?.workingAgeSharePct ?? 0));
  const ownerW = Math.min(100, Math.max(0, c?.household.ownerPct ?? 0));
  const renterW = c?.household.ownerPct != null ? Math.max(0, 100 - ownerW) : 0;
  const shelterBurdenW = Math.min(100, Math.max(0, c?.household.spending30PctPlusPct ?? 0));
  const vacancyW = Math.min(100, Math.max(0, c?.dwellings?.vacancyRatePct ?? 0));
  const occupiedW = c?.dwellings?.vacancyRatePct != null ? Math.max(0, 100 - vacancyW) : 0;
  const garageCovW = Math.min(100, Math.max(0, gs?.garageCoveragePct ?? 0));
  const ungaragedSuiteBarW = Math.min(
    100 - garageCovW,
    Math.max(0, gs?.ungaragedSuitePct ?? 0)
  );

  const handleDownloadMarkdown = () => {
    const md = formatParkingBriefingMarkdown(briefing, neighbourhood);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `edmonton_parking_briefing_${neighbourhood.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handlePrintBriefing = () => {
    document.body.classList.add('printing-parking-brief');
    const cleanup = () => {
      document.body.classList.remove('printing-parking-brief');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
    window.setTimeout(cleanup, 1200);
  };

  return (
    <div
      id="parking-demand-brief-print-root"
      role="dialog"
      aria-modal="true"
      aria-labelledby="demand-mitigation-modal-title"
      className="fixed inset-0 z-[920] bg-black/60 flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="parking-brief-dialog w-full max-w-4xl bg-white dark:bg-[#193A5A] text-[#0E2730] dark:text-[#F4F2F1] border border-[#C7D0D4] dark:border-[#1F4480] rounded-lg shadow-xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        {/* Modal Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-[#DDE3E6] dark:border-[#1F4480] bg-[#F4F2F1] dark:bg-[#0E2730]">
          <div className="min-w-0">
            <h2
              id="demand-mitigation-modal-title"
              className="text-base sm:text-lg font-bold text-[#0E2730] dark:text-white truncate"
            >
              Neighbourhood Parking Summary — {briefing.neighbourhoodName}
            </h2>
            <div className="text-xs text-[#193A5A] dark:text-[#D3ECEF] flex flex-wrap items-center gap-1.5 mt-0.5">
              <span>{briefing.wardName} Ward</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">#{briefing.neighbourhoodNumber}</span>
              <span aria-hidden="true">·</span>
              <span className={`font-semibold ${tierColorClass(briefing.pressureTier)}`}>
                {tierDisplayLabel(briefing.pressureTier)}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{briefing.generatedDateIso}</span>
            </div>
          </div>

          <div className="parking-brief-no-print flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleDownloadMarkdown}
              className="min-h-[40px] px-3 py-1.5 inline-flex items-center gap-1.5 text-xs font-semibold rounded-md border border-[#C7D0D4] dark:border-[#0081BC] bg-white dark:bg-[#193A5A] text-[#0E2730] dark:text-[#F4F2F1] hover:bg-[#ECEFF0] dark:hover:bg-[#1F4480] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Download Summary (.md)</span>
            </button>
            <button
              type="button"
              onClick={handlePrintBriefing}
              className="min-h-[40px] px-3.5 py-1.5 inline-flex items-center gap-1.5 text-xs font-semibold rounded-md bg-[#005087] hover:bg-[#0071AD] text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Print 1-Page Summary</span>
            </button>
            <button
              ref={closeBtnRef}
              type="button"
              onClick={onClose}
              aria-label="Close neighbourhood parking summary"
              className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-md text-[#0E2730] dark:text-[#F4F2F1] hover:bg-[#DDE3E6] dark:hover:bg-[#193A5A] cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Briefing Content */}
        <div className="parking-brief-scroll p-5 space-y-5 overflow-y-auto text-sm leading-relaxed">
          {/* Plain-Language Takeaway */}
          <div className="p-3.5 rounded-md bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#DDE3E6] dark:border-[#1F4480]">
            <div className="text-xs font-semibold text-[#193A5A] dark:text-[#D3ECEF] mb-1">
              Quick Takeaway
            </div>
            <p className="text-sm font-medium text-[#0E2730] dark:text-white leading-snug">
              {briefing.executiveHeadline}
            </p>
          </div>

          {!briefing.isResidentialEvaluated ? (
            <div className="p-4 rounded-md border border-[#DDE3E6] dark:border-[#1F4480] text-sm text-[#193A5A] dark:text-[#D3ECEF]">
              {briefing.nonResidentialReason}
            </div>
          ) : (
            <>
              {/* 01. Car Demand, Curb Space & Neighbourhood Facts */}
              <section className="space-y-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-base font-bold text-[#0E2730] dark:text-white">
                    01. Car Demand, Street Space &amp; Neighbourhood Facts
                  </h3>
                  <span className="text-xs font-mono tabular-nums text-[#193A5A] dark:text-[#839899]">
                    Everyday {briefing.rulesSnapshot.conservativeStallLengthM.toFixed(1)}m · On Paper{' '}
                    {briefing.rulesSnapshot.designStallLengthM.toFixed(1)}m · Winter{' '}
                    {briefing.rulesSnapshot.winterClearedWidthM.toFixed(1)}m
                  </span>
                </div>

                <div className="rounded-md border border-[#DDE3E6] dark:border-[#1F4480] overflow-hidden bg-white dark:bg-[#193A5A]">
                  {/* Top Overall Balance Strip */}
                  <div className="p-3.5 bg-[#F4F2F1] dark:bg-[#0E2730] border-b border-[#DDE3E6] dark:border-[#1F4480] space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-[#0E2730] dark:text-white">
                        Where Local Cars Park &amp; Summer Street Room
                      </span>
                      <span className="font-mono tabular-nums text-[#193A5A] dark:text-[#D3ECEF]">
                        {balance.estTotalCars.toLocaleString()} est. cars vs.{' '}
                        {supply.isLoaded
                          ? `${supply.summerConservativeStalls.toLocaleString()} summer spots`
                          : 'loading curb…'}
                      </span>
                    </div>

                    <svg
                      viewBox="0 0 100 8"
                      preserveAspectRatio="none"
                      aria-hidden="true"
                      className="h-3 w-full rounded-sm overflow-hidden bg-[#DDE3E6] dark:bg-[#193A5A]"
                    >
                      {offStreetBarW > 0 && (
                        <rect
                          x={0}
                          y={0}
                          width={offStreetBarW}
                          height={8}
                          className="fill-[#005087] dark:fill-[#0098D5]"
                        />
                      )}
                      {spilloverBarW > 0 && (
                        <rect
                          x={offStreetBarW}
                          y={0}
                          width={spilloverBarW}
                          height={8}
                          className="fill-[#F37727]"
                        />
                      )}
                      {bufferBarW > 0 && (
                        <rect
                          x={offStreetBarW + spilloverBarW}
                          y={0}
                          width={bufferBarW}
                          height={8}
                          className="fill-[#027648]"
                        />
                      )}
                    </svg>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs font-mono tabular-nums">
                      <div className="flex items-center gap-2 text-[#0E2730] dark:text-[#ECEFF0]">
                        <span
                          aria-hidden="true"
                          className="w-2.5 h-2.5 rounded-xs shrink-0 bg-[#005087] dark:bg-[#0098D5]"
                        />
                        <span>
                          Off-street spots:{' '}
                          <strong>{balance.estOffStreetCapacity.toLocaleString()}</strong>
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-[#0E2730] dark:text-[#ECEFF0]">
                        <span
                          aria-hidden="true"
                          className="w-2.5 h-2.5 rounded-xs shrink-0 bg-[#F37727]"
                        />
                        <span>
                          Street spillover:{' '}
                          <strong>{balance.estCurbSpilloverCars.toLocaleString()}</strong>
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-[#0E2730] dark:text-[#ECEFF0]">
                        <span
                          aria-hidden="true"
                          className="w-2.5 h-2.5 rounded-xs shrink-0 bg-[#027648]"
                        />
                        <span>
                          Summer spare spots:{' '}
                          <strong>
                            {supply.isLoaded ? `${surplusCurbStalls.toLocaleString()} spots` : '…'}
                          </strong>
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Unified Visual Metrics Table */}
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-[#F4F2F1]/70 dark:bg-[#0E2730]/70 border-b border-[#DDE3E6] dark:border-[#1F4480] text-[#193A5A] dark:text-[#D3ECEF]">
                          <th className="py-2 px-3 font-bold w-[26%]">Measure</th>
                          <th className="py-2 px-3 font-bold text-right w-[17%]">Number</th>
                          <th className="py-2 px-3 font-bold w-[25%]">Share Bar</th>
                          <th className="py-2 px-3 font-bold w-[32%]">What Makes Up This Number</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#DDE3E6] dark:divide-[#1F4480]">
                        {/* Group A Header: Parking Demand, Curb Supply & Block Layout */}
                        <tr className="bg-[#F4F2F1]/45 dark:bg-[#0E2730]/45">
                          <td
                            colSpan={4}
                            className="py-1.5 px-3 text-[11px] font-bold uppercase tracking-wider text-[#005087] dark:text-[#7DD3FC]"
                          >
                            A. Car Demand, Street Space &amp; Block Style
                          </td>
                        </tr>

                        {/* Row 1: Est. Total Cars */}
                        <tr className="align-middle">
                          <td className="py-2.5 px-3 font-semibold text-[#0E2730] dark:text-white">
                            Est. Total Cars
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-sm text-[#0E2730] dark:text-white whitespace-nowrap">
                            {balance.estTotalCars.toLocaleString()} cars
                          </td>
                          <td className="py-2.5 px-3">
                            <svg
                              viewBox="0 0 100 8"
                              preserveAspectRatio="none"
                              aria-hidden="true"
                              className="h-2 w-full rounded-xs overflow-hidden bg-[#DDE3E6] dark:bg-[#0E2730]"
                            >
                              {fleetAbsorbedW > 0 && (
                                <rect
                                  x={0}
                                  y={0}
                                  width={fleetAbsorbedW}
                                  height={8}
                                  className="fill-[#005087] dark:fill-[#0098D5]"
                                />
                              )}
                              {fleetSpillW > 0 && (
                                <rect
                                  x={fleetAbsorbedW}
                                  y={0}
                                  width={fleetSpillW}
                                  height={8}
                                  className="fill-[#F37727]"
                                />
                              )}
                            </svg>
                            <div className="mt-1 text-[11px] font-mono tabular-nums text-[#193A5A] dark:text-[#839899]">
                              {fleetAbsorbedW.toFixed(0)}% off-street · {fleetSpillW.toFixed(0)}% street
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-[#193A5A] dark:text-[#D3ECEF]">
                            {balance.estCarsPerHousehold != null
                              ? `${balance.estCarsPerHousehold.toFixed(2)} cars/home`
                              : 'Tax record est.'}
                            {balance.estCarsPerAdult != null
                              ? ` · ${balance.estCarsPerAdult.toFixed(2)} cars/adult`
                              : ''}
                          </td>
                        </tr>

                        {/* Row 2: Off-Street Parking */}
                        <tr className="align-middle">
                          <td className="py-2.5 px-3 font-semibold text-[#0E2730] dark:text-white">
                            Off-Street Spots
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-sm text-[#005087] dark:text-[#7DD3FC] whitespace-nowrap">
                            {balance.estOffStreetCapacity.toLocaleString()} spots
                          </td>
                          <td className="py-2.5 px-3">
                            <svg
                              viewBox="0 0 100 8"
                              preserveAspectRatio="none"
                              aria-hidden="true"
                              className="h-2 w-full rounded-xs overflow-hidden bg-[#DDE3E6] dark:bg-[#0E2730]"
                            >
                              {garagedShareW > 0 && (
                                <rect
                                  x={0}
                                  y={0}
                                  width={garagedShareW}
                                  height={8}
                                  className="fill-[#005087] dark:fill-[#0098D5]"
                                />
                              )}
                              {parkadeShareW > 0 && (
                                <rect
                                  x={garagedShareW}
                                  y={0}
                                  width={parkadeShareW}
                                  height={8}
                                  className="fill-[#0081BC]/65 dark:fill-[#7DD3FC]/75"
                                />
                              )}
                            </svg>
                            <div className="mt-1 text-[11px] font-mono tabular-nums text-[#193A5A] dark:text-[#839899]">
                              {garagedShareW.toFixed(0)}% garages · {parkadeShareW.toFixed(0)}% apt. lots
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-[#193A5A] dark:text-[#D3ECEF]">
                            {balance.garagedParcelCapacity.toLocaleString()} garage/drive ·{' '}
                            {balance.apartmentParkadeCapacity.toLocaleString()} apt. lot
                          </td>
                        </tr>

                        {/* Row 3: Street Spillover */}
                        <tr className="align-middle">
                          <td className="py-2.5 px-3 font-semibold text-[#0E2730] dark:text-white">
                            Street Spillover Cars
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-sm text-[#B54708] dark:text-[#F9D41B] whitespace-nowrap">
                            {balance.estCurbSpilloverCars.toLocaleString()} cars
                          </td>
                          <td className="py-2.5 px-3">
                            <svg
                              viewBox="0 0 100 8"
                              preserveAspectRatio="none"
                              aria-hidden="true"
                              className="h-2 w-full rounded-xs overflow-hidden bg-[#DDE3E6] dark:bg-[#0E2730]"
                            >
                              {baseSpillShareW > 0 && balance.estCurbSpilloverCars > 0 && (
                                <rect
                                  x={0}
                                  y={0}
                                  width={baseSpillShareW}
                                  height={8}
                                  className="fill-[#F37727]"
                                />
                              )}
                              {suiteSpillShareW > 0 && (
                                <rect
                                  x={baseSpillShareW}
                                  y={0}
                                  width={suiteSpillShareW}
                                  height={8}
                                  className="fill-[#ED2D2C]"
                                />
                              )}
                            </svg>
                            <div className="mt-1 text-[11px] font-mono tabular-nums text-[#193A5A] dark:text-[#839899]">
                              {balance.estCurbSpilloverCars > 0
                                ? `${suiteSpillShareW.toFixed(0)}% from suites without garage`
                                : '0 spillover cars'}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-[#193A5A] dark:text-[#D3ECEF]">
                            Incl. {balance.unGaragedSuiteSpillover.toLocaleString()} cars from suites without garage
                          </td>
                        </tr>

                        {/* Row 4: Summer Curb Spots & Spare Room */}
                        <tr className="align-middle">
                          <td className="py-2.5 px-3 font-semibold text-[#0E2730] dark:text-white">
                            Summer Curb Spots &amp; Room Left
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-sm text-[#027648] dark:text-[#D8EBCF] whitespace-nowrap">
                            {supply.isLoaded
                              ? `${supply.summerConservativeStalls.toLocaleString()} spots`
                              : '…'}
                          </td>
                          <td className="py-2.5 px-3">
                            <svg
                              viewBox="0 0 100 8"
                              preserveAspectRatio="none"
                              aria-hidden="true"
                              className="h-2 w-full rounded-xs overflow-hidden bg-[#DDE3E6] dark:bg-[#0E2730]"
                            >
                              {summerUsedW > 0 && (
                                <rect
                                  x={0}
                                  y={0}
                                  width={summerUsedW}
                                  height={8}
                                  className={
                                    (balance.summerSaturationPct ?? 0) >= 85
                                      ? 'fill-[#ED2D2C]'
                                      : 'fill-[#F37727]'
                                  }
                                />
                              )}
                              {summerBufW > 0 && supply.isLoaded && (
                                <rect
                                  x={summerUsedW}
                                  y={0}
                                  width={summerBufW}
                                  height={8}
                                  className="fill-[#027648]"
                                />
                              )}
                              <line
                                x1={85}
                                y1={0}
                                x2={85}
                                y2={8}
                                strokeWidth={1}
                                className="stroke-[#0E2730] dark:stroke-white"
                              />
                            </svg>
                            <div className="mt-1 text-[11px] font-mono tabular-nums text-[#193A5A] dark:text-[#839899]">
                              {balance.summerSaturationPct != null
                                ? `${balance.summerSaturationPct.toFixed(0)}% full (85% busy line)`
                                : 'Loading curb…'}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-[#193A5A] dark:text-[#D3ECEF]">
                            {supply.isLoaded
                              ? `${surplusCurbStalls.toLocaleString()} spare spots · ${supply.summerDesignStalls.toLocaleString()} on paper · ${supply.usableCurbPct.toFixed(0)}% open`
                              : 'Measuring curb…'}
                          </td>
                        </tr>

                        {/* Row 5: Winter Snow Curb Spots */}
                        <tr className="align-middle">
                          <td className="py-2.5 px-3 font-semibold text-[#0E2730] dark:text-white">
                            Winter Snow Curb Spots
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-sm text-[#0E2730] dark:text-white whitespace-nowrap">
                            {supply.isLoaded
                              ? `${supply.winterConservativeStalls.toLocaleString()} spots`
                              : '…'}
                          </td>
                          <td className="py-2.5 px-3">
                            <svg
                              viewBox="0 0 100 8"
                              preserveAspectRatio="none"
                              aria-hidden="true"
                              className="h-2 w-full rounded-xs overflow-hidden bg-[#DDE3E6] dark:bg-[#0E2730]"
                            >
                              {winterUsedW > 0 && (
                                <rect
                                  x={0}
                                  y={0}
                                  width={winterUsedW}
                                  height={8}
                                  className={
                                    (balance.winterSaturationPct ?? 0) >= 85
                                      ? 'fill-[#ED2D2C]'
                                      : 'fill-[#F37727]'
                                  }
                                />
                              )}
                              {winterBufW > 0 && supply.isLoaded && (
                                <rect
                                  x={winterUsedW}
                                  y={0}
                                  width={winterBufW}
                                  height={8}
                                  className="fill-[#027648]"
                                />
                              )}
                              <line
                                x1={85}
                                y1={0}
                                x2={85}
                                y2={8}
                                strokeWidth={1}
                                className="stroke-[#0E2730] dark:stroke-white"
                              />
                            </svg>
                            <div className="mt-1 text-[11px] font-mono tabular-nums text-[#193A5A] dark:text-[#839899]">
                              {balance.winterSaturationPct != null
                                ? `${balance.winterSaturationPct.toFixed(0)}% full (−${supply.winterLossPct.toFixed(0)}% lost to snow)`
                                : 'Loading curb…'}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-[#193A5A] dark:text-[#D3ECEF]">
                            {supply.isLoaded
                              ? `${winterBufferStalls.toLocaleString()} winter spare spots · −${supply.winterConservativeLoss.toLocaleString()} spots lost to snow`
                              : 'Checking winter curb…'}
                          </td>
                        </tr>

                        {/* Row 6: Street Block Access Split (Selector 2) */}
                        <tr className="align-middle">
                          <td className="py-2.5 px-3 font-semibold text-[#0E2730] dark:text-white">
                            Street Block Layout
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-sm text-[#0E2730] dark:text-white whitespace-nowrap">
                            {supply.isLoaded ? `${supply.blockCount.toLocaleString()} blocks` : '…'}
                          </td>
                          <td className="py-2.5 px-3">
                            <svg
                              viewBox="0 0 100 8"
                              preserveAspectRatio="none"
                              aria-hidden="true"
                              className="h-2 w-full rounded-xs overflow-hidden bg-[#DDE3E6] dark:bg-[#0E2730]"
                            >
                              {alleyBlockW > 0 && (
                                <rect
                                  x={0}
                                  y={0}
                                  width={alleyBlockW}
                                  height={8}
                                  className="fill-[#027648]"
                                />
                              )}
                              {frontDriveBlockW > 0 && (
                                <rect
                                  x={alleyBlockW}
                                  y={0}
                                  width={frontDriveBlockW}
                                  height={8}
                                  className="fill-[#0081BC]"
                                />
                              )}
                            </svg>
                            <div className="mt-1 text-[11px] font-mono tabular-nums text-[#193A5A] dark:text-[#839899]">
                              {supply.alleyBlockSharePct.toFixed(0)}% alley ·{' '}
                              {supply.frontDrivewaySharePct.toFixed(0)}% front-drive
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-[#193A5A] dark:text-[#D3ECEF]">
                            {supply.alleyBackedBlocks.toLocaleString()} alley blocks ·{' '}
                            {supply.frontDrivewayBlocks.toLocaleString()} front-driveway blocks
                          </td>
                        </tr>

                        {/* Group B Header: Census Demographics, Housing & Suite Drivers (Selector 1) */}
                        <tr className="bg-[#F4F2F1]/45 dark:bg-[#0E2730]/45">
                          <td
                            colSpan={4}
                            className="py-1.5 px-3 text-[11px] font-bold uppercase tracking-wider text-[#005087] dark:text-[#7DD3FC]"
                          >
                            B. 2021 Census &amp; City Property Tax Facts
                          </td>
                        </tr>

                        {/* Row 7: Population 2021 & Working-Age Share */}
                        <tr className="align-middle">
                          <td className="py-2.5 px-3 font-semibold text-[#0E2730] dark:text-white">
                            Population (2021 Census)
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-sm text-[#0E2730] dark:text-white whitespace-nowrap">
                            {c ? c.totalPopulation.toLocaleString() : 'N/A'}
                          </td>
                          <td className="py-2.5 px-3">
                            <svg
                              viewBox="0 0 100 8"
                              preserveAspectRatio="none"
                              aria-hidden="true"
                              className="h-2 w-full rounded-xs overflow-hidden bg-[#DDE3E6] dark:bg-[#0E2730]"
                            >
                              {workingAgeW > 0 && (
                                <rect
                                  x={0}
                                  y={0}
                                  width={workingAgeW}
                                  height={8}
                                  className="fill-[#005087] dark:fill-[#0098D5]"
                                />
                              )}
                            </svg>
                            <div className="mt-1 text-[11px] font-mono tabular-nums text-[#193A5A] dark:text-[#839899]">
                              {c ? `${c.workingAgeSharePct.toFixed(1)}% aged 15–64` : '—'}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-[#193A5A] dark:text-[#D3ECEF]">
                            {c ? `${c.workingAge15To64.toLocaleString()} working-age` : 'N/A'}
                            {c?.household.avgAdultsPerHousehold != null
                              ? ` · ${c.household.avgAdultsPerHousehold.toFixed(2)} adults/HH`
                              : ''}
                          </td>
                        </tr>

                        {/* Row 8: Homeownership Tenure (Own vs. Rent) */}
                        <tr className="align-middle">
                          <td className="py-2.5 px-3 font-semibold text-[#0E2730] dark:text-white">
                            Homeownership Tenure
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-sm text-[#0E2730] dark:text-white whitespace-nowrap">
                            {c?.household.ownerPct != null
                              ? `${c.household.ownerPct.toFixed(1)}% Own`
                              : 'N/A'}
                          </td>
                          <td className="py-2.5 px-3">
                            <svg
                              viewBox="0 0 100 8"
                              preserveAspectRatio="none"
                              aria-hidden="true"
                              className="h-2 w-full rounded-xs overflow-hidden bg-[#DDE3E6] dark:bg-[#0E2730]"
                            >
                              {ownerW > 0 && (
                                <rect
                                  x={0}
                                  y={0}
                                  width={ownerW}
                                  height={8}
                                  className="fill-[#005087] dark:fill-[#0098D5]"
                                />
                              )}
                              {renterW > 0 && (
                                <rect
                                  x={ownerW}
                                  y={0}
                                  width={renterW}
                                  height={8}
                                  className="fill-[#F37727]"
                                />
                              )}
                            </svg>
                            <div className="mt-1 text-[11px] font-mono tabular-nums text-[#193A5A] dark:text-[#839899]">
                              {c?.household.ownerPct != null
                                ? `${c.household.ownerPct.toFixed(0)}% Own · ${(c.household.renterPct ?? 100 - c.household.ownerPct).toFixed(0)}% Rent`
                                : '—'}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-[#193A5A] dark:text-[#D3ECEF]">
                            {c?.household.renterPct != null
                              ? `${c.household.renterPct.toFixed(1)}% Renter households`
                              : 'N/A'}
                            {c?.household.medianHouseholdIncome != null
                              ? ` · $${c.household.medianHouseholdIncome.toLocaleString()} med. income`
                              : ''}
                          </td>
                        </tr>

                        {/* Row 9: Housing Cost Burden (30%+ Shelter) */}
                        <tr className="align-middle">
                          <td className="py-2.5 px-3 font-semibold text-[#0E2730] dark:text-white">
                            30%+ Shelter Cost Burden
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-sm text-[#0E2730] dark:text-white whitespace-nowrap">
                            {c?.household.spending30PctPlusPct != null
                              ? `${c.household.spending30PctPlusPct.toFixed(1)}%`
                              : 'N/A'}
                          </td>
                          <td className="py-2.5 px-3">
                            <svg
                              viewBox="0 0 100 8"
                              preserveAspectRatio="none"
                              aria-hidden="true"
                              className="h-2 w-full rounded-xs overflow-hidden bg-[#DDE3E6] dark:bg-[#0E2730]"
                            >
                              {shelterBurdenW > 0 && (
                                <rect
                                  x={0}
                                  y={0}
                                  width={shelterBurdenW}
                                  height={8}
                                  className={
                                    shelterBurdenW >= 30
                                      ? 'fill-[#F37727]'
                                      : 'fill-[#005087] dark:fill-[#0098D5]'
                                  }
                                />
                              )}
                              <line
                                x1={30}
                                y1={0}
                                x2={30}
                                y2={8}
                                strokeWidth={1}
                                className="stroke-[#0E2730] dark:stroke-white"
                              />
                            </svg>
                            <div className="mt-1 text-[11px] font-mono tabular-nums text-[#193A5A] dark:text-[#839899]">
                              {c?.household.spending30PctPlusPct != null
                                ? `${c.household.spending30PctPlusPct.toFixed(1)}% (30% benchmark)`
                                : '—'}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-[#193A5A] dark:text-[#D3ECEF]">
                            Households spending 30%+ of income on housing
                          </td>
                        </tr>

                        {/* Row 10: Dwelling Vacancy Rate */}
                        <tr className="align-middle">
                          <td className="py-2.5 px-3 font-semibold text-[#0E2730] dark:text-white">
                            Dwelling Vacancy Rate
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-sm text-[#0E2730] dark:text-white whitespace-nowrap">
                            {c?.dwellings?.vacancyRatePct != null
                              ? `${c.dwellings.vacancyRatePct.toFixed(1)}%`
                              : 'N/A'}
                          </td>
                          <td className="py-2.5 px-3">
                            <svg
                              viewBox="0 0 100 8"
                              preserveAspectRatio="none"
                              aria-hidden="true"
                              className="h-2 w-full rounded-xs overflow-hidden bg-[#DDE3E6] dark:bg-[#0E2730]"
                            >
                              {occupiedW > 0 && (
                                <rect
                                  x={0}
                                  y={0}
                                  width={occupiedW}
                                  height={8}
                                  className="fill-[#027648]"
                                />
                              )}
                              {vacancyW > 0 && (
                                <rect
                                  x={occupiedW}
                                  y={0}
                                  width={vacancyW}
                                  height={8}
                                  className="fill-[#F37727]"
                                />
                              )}
                            </svg>
                            <div className="mt-1 text-[11px] font-mono tabular-nums text-[#193A5A] dark:text-[#839899]">
                              {c?.dwellings?.vacancyRatePct != null
                                ? `${occupiedW.toFixed(1)}% occupied · ${vacancyW.toFixed(1)}% vacant`
                                : '—'}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-[#193A5A] dark:text-[#D3ECEF]">
                            {c?.dwellings
                              ? `${(c.dwellings.occupiedByUsualResidents ?? c.dwellings.occupiedByStructuralTypeTotal).toLocaleString()} occupied of ${(c.dwellings.totalPrivateDwellings ?? c.dwellings.occupiedByStructuralTypeTotal).toLocaleString()} total`
                              : 'N/A'}
                          </td>
                        </tr>

                        {/* Row 11: Secondary Suites & Garage Ratio */}
                        <tr className="align-middle">
                          <td className="py-2.5 px-3 font-semibold text-[#0E2730] dark:text-white">
                            Suites &amp; Garage Coverage
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-sm text-[#0E2730] dark:text-white whitespace-nowrap">
                            {gs ? `${gs.legalSuites.toLocaleString()} suites` : 'N/A'}
                          </td>
                          <td className="py-2.5 px-3">
                            <svg
                              viewBox="0 0 100 8"
                              preserveAspectRatio="none"
                              aria-hidden="true"
                              className="h-2 w-full rounded-xs overflow-hidden bg-[#DDE3E6] dark:bg-[#0E2730]"
                            >
                              {garageCovW > 0 && (
                                <rect
                                  x={0}
                                  y={0}
                                  width={garageCovW}
                                  height={8}
                                  className="fill-[#005087] dark:fill-[#0098D5]"
                                />
                              )}
                              {ungaragedSuiteBarW > 0 && (
                                <rect
                                  x={garageCovW}
                                  y={0}
                                  width={ungaragedSuiteBarW}
                                  height={8}
                                  className="fill-[#ED2D2C]"
                                />
                              )}
                            </svg>
                            <div className="mt-1 text-[11px] font-mono tabular-nums text-[#193A5A] dark:text-[#839899]">
                              {gs
                                ? `${gs.garageCoveragePct.toFixed(0)}% have garage · ${gs.householdsPerGarage != null ? `${gs.householdsPerGarage.toFixed(2)} Household/Garage` : 'N/A'}`
                                : 'Under 50 home lots'}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-[#193A5A] dark:text-[#D3ECEF]">
                            {gs
                              ? `${gs.suitesNoGarage.toLocaleString()} without garage (${gs.ungaragedSuitePct.toFixed(1)}%) · ${gs.parcelsWithGarage.toLocaleString()} garaged lots`
                              : 'Not scored'}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              </section>

              {/* 02. Main Curb Parking Challenges */}
              <section className="space-y-2.5 pt-3 border-t border-[#DDE3E6] dark:border-[#1F4480]">
                <h3 className="text-base font-bold text-[#0E2730] dark:text-white">
                  02. Main Street Parking Challenges
                </h3>
                <div className="divide-y divide-[#DDE3E6] dark:divide-[#1F4480] border border-[#DDE3E6] dark:border-[#1F4480] rounded-md">
                  {briefing.challenges.map((ch) => (
                    <div key={ch.id} className="p-3.5 space-y-1">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="font-bold text-sm text-[#0E2730] dark:text-white">
                          {ch.title}
                        </span>
                        <span
                          className={`text-xs font-semibold font-mono ${
                            ch.severity === 'High'
                              ? 'text-[#89231D] dark:text-[#F9D41B]'
                              : ch.severity === 'Moderate'
                              ? 'text-[#005087] dark:text-[#7DD3FC]'
                              : 'text-[#027648] dark:text-[#D8EBCF]'
                          }`}
                        >
                          {ch.severity} Impact
                        </span>
                      </div>
                      <div className="text-xs font-mono tabular-nums text-[#193A5A] dark:text-[#839899]">
                        {ch.proofMetrics}
                      </div>
                      <p className="text-xs sm:text-sm text-[#0E2730] dark:text-[#ECEFF0] leading-relaxed pt-0.5">
                        {ch.summary}
                      </p>
                    </div>
                  ))}
                </div>
              </section>

              {/* 03. Practical Street Solutions */}
              <section className="space-y-2.5 pt-3 border-t border-[#DDE3E6] dark:border-[#1F4480]">
                <h3 className="text-base font-bold text-[#0E2730] dark:text-white">
                  03. Practical Steps That Can Help
                </h3>
                <div className="divide-y divide-[#DDE3E6] dark:divide-[#1F4480] border border-[#DDE3E6] dark:border-[#1F4480] rounded-md">
                  {briefing.mitigations.map((m, idx) => (
                    <div key={m.id} className="p-3.5 space-y-1.5">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="font-bold text-sm text-[#0E2730] dark:text-white">
                          {idx + 1}. {m.trackTitle}
                        </span>
                        <span className={`text-xs font-semibold font-mono ${priorityColorClass(m.priority)}`}>
                          {m.priority}
                        </span>
                      </div>
                      <div className="text-xs text-[#193A5A] dark:text-[#D3ECEF]">
                        <span className="font-semibold">Where:</span> {m.targetSegment}{' '}
                        <span aria-hidden="true">·</span>{' '}
                        <span className="font-mono tabular-nums text-[#193A5A] dark:text-[#839899]">
                          {m.triggerEvidence}
                        </span>
                      </div>
                      <ul className="list-disc pl-5 space-y-1 text-xs sm:text-sm text-[#0E2730] dark:text-[#ECEFF0]">
                        {m.actions.map((act, i) => (
                          <li key={i}>{act}</li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </section>

              {/* 04. Plain-Language Math Check */}
              <section className="parking-brief-no-print pt-2 border-t border-[#DDE3E6] dark:border-[#1F4480] space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    aria-expanded={methodologyOpen}
                    onClick={() => setMethodologyOpen((prev) => !prev)}
                    className="min-h-[38px] inline-flex items-center gap-1.5 text-left text-xs font-semibold text-[#005087] dark:text-[#7DD3FC] hover:underline cursor-pointer"
                  >
                    <span>How These Numbers Are Calculated</span>
                    <ChevronDown
                      aria-hidden="true"
                      className={`w-4 h-4 shrink-0 transition-transform duration-150 ${
                        methodologyOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  {onOpenFullMethodology && (
                    <button
                      type="button"
                      onClick={onOpenFullMethodology}
                      className="min-h-[38px] px-2.5 py-1 text-xs font-semibold text-[#005087] dark:text-white underline hover:no-underline whitespace-nowrap cursor-pointer"
                    >
                      Read Full Plain-Language Guide &amp; Assumptions
                    </button>
                  )}
                </div>
                {methodologyOpen && (
                  <div className="p-3 rounded-md bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#DDE3E6] dark:border-[#1F4480] text-xs space-y-1.5 text-[#193A5A] dark:text-[#D3ECEF]">
                    <div>
                      <strong>1. Off-Street Spots:</strong> Garaged homes hold ~1.35 to 1.80 cars each (higher when houses have front driveways), plus ~0.70–0.85 indoor stalls per apartment unit.
                    </div>
                    <div>
                      <strong>2. Street Spillover Cars:</strong> Cars that do not fit off-street, plus ~0.85 extra street cars for each legal secondary suite that has no garage.
                    </div>
                    <div>
                      <strong>3. Street Fullness (%):</strong> Street spillover cars divided by realistic everyday street spots (10.5m per car).
                    </div>
                    <div>
                      <strong>4. Pressure Levels:</strong> High Curb Squeeze (85%+ full in winter, or 4%+ suites without a garage on tight curbs) · Growing Evening Spillover (50%+ winter full or 2%+ suites without a garage) · Mostly Balanced (25%–49%) · Room to Spare (&lt;25%).
                    </div>
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
