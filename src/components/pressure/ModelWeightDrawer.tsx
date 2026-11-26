import React from 'react';
import { RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import type { ModelParameters } from '../../types/pressureExplorer';
import { DEFAULT_MODEL_PARAMETERS } from '../../types/pressureExplorer';

interface ModelWeightDrawerProps {
  open: boolean;
  onClose: () => void;
  params: ModelParameters;
  onChangeParams: (next: ModelParameters) => void;
}

const COMPOSITE_SLIDER_DEFS: Array<{
  key: keyof ModelParameters['composite_weights'];
  label: string;
  defaultPct: number;
  formulaNote: string;
}> = [
  {
    key: 'weighted_311_friction',
    label: '311 Parking Complaints',
    defaultPct: 22,
    formulaNote: 'City 311 parking complaints per 100 homes (snow bans and blocked driveways count more)',
  },
  {
    key: 'ungaraged_suite_and_garage_deficit',
    label: 'Suites Without Garages & Shared Garages',
    defaultPct: 18,
    formulaNote: 'Share of approved suites with no garage plus households per garage',
  },
  {
    key: 'unregistered_suite_gap_and_stalled_permits',
    label: 'Possible Unrecorded Suites & Unfinished Permits',
    defaultPct: 16,
    formulaNote: 'Extra homes seen in the Census compared to City records, plus unfinished suite permits',
  },
  {
    key: 'post_2021_infill_surge',
    label: 'New Homes Built Since May 2021',
    defaultPct: 14,
    formulaNote: 'New infill units approved per 100 homes after parking minimums ended on May 11, 2021',
  },
  {
    key: 'census_baseline_fleet_demand',
    label: '2021 Census Estimated Resident Cars',
    defaultPct: 12,
    formulaNote: 'Estimated cars per adult and per home from 7 Census housing and travel facts',
  },
  {
    key: 'winter_ban_curb_loss_and_displacement',
    label: 'Winter Snow-Ban Road Loss',
    defaultPct: 10,
    formulaNote: 'Share of main roads cleared first in snow bans and side streets without off-street spots',
  },
  {
    key: 'epark_spillover_and_contractor_fleet',
    label: 'Paid Parking Spillover & Work Trucks',
    defaultPct: 8,
    formulaNote: 'Homes within a 350m walk of paid EPark stalls plus home-based trade licences',
  },
];

export const ModelWeightDrawer: React.FC<ModelWeightDrawerProps> = ({
  open,
  onClose,
  params,
  onChangeParams,
}) => {
  if (!open) return null;

  const cw = params.composite_weights;
  const sumRawWeights = Math.max(
    1e-6,
    Object.values(cw).reduce((acc, v) => acc + v, 0)
  );

  const updateCompositeWeight = (
    key: keyof ModelParameters['composite_weights'],
    val: number
  ) => {
    onChangeParams({
      ...params,
      composite_weights: {
        ...params.composite_weights,
        [key]: val,
      },
    });
  };

  const updateMultiplier = (
    key: keyof ModelParameters['three11_severity_multipliers'],
    val: number
  ) => {
    onChangeParams({
      ...params,
      three11_severity_multipliers: {
        ...params.three11_severity_multipliers,
        [key]: val,
      },
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="model-weight-drawer-title"
      className="fixed inset-0 z-[800] flex justify-end bg-black/45"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md h-full bg-white dark:bg-[#193A5A] border-l border-[#C7D0D4] dark:border-[#1F4480] flex flex-col shadow-xl">
        {/* Drawer Header */}
        <div className="px-5 py-4 border-b border-[#DDE3E6] dark:border-[#1F4480] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-[#0081BC]" aria-hidden="true" />
            <h2
              id="model-weight-drawer-title"
              className="text-base font-bold text-[#0E2730] dark:text-white"
            >
              Adjust How Scores Are Calculated
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close score settings drawer"
            className="p-1.5 rounded-md text-[#4B636E] dark:text-[#CBD5E1] hover:bg-[#F4F2F1] dark:hover:bg-[#0E2730] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Controls */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-6 text-xs">
          <p className="text-[#4B636E] dark:text-[#CBD5E1] leading-relaxed">
            Move any slider below to see how car ownership estimates, 311 complaint points, citywide
            neighbourhood rankings, and parking pressure scores (0–100) change right away.
          </p>

          {/* Section 1: Overall Pressure Score Weights */}
          <section className="space-y-3">
            <div className="flex items-center justify-between border-b border-[#DDE3E6] dark:border-[#1F4480] pb-1.5">
              <h3 className="font-bold text-sm text-[#0E2730] dark:text-white">
                How Much Each Factor Counts
              </h3>
              <span className="font-mono tabular-nums text-[11px] text-[#005087] dark:text-[#7DD3FC]">
                Always adds to 100%
              </span>
            </div>

            {COMPOSITE_SLIDER_DEFS.map((item) => {
              const rawVal = cw[item.key];
              const normalizedPct = ((rawVal / sumRawWeights) * 100).toFixed(1);
              return (
                <div key={item.key} className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor={`slider-${item.key}`}
                      className="font-semibold text-[#0E2730] dark:text-[#F4F2F1]"
                    >
                      {item.label}
                    </label>
                    <span className="font-mono tabular-nums font-semibold text-[#005087] dark:text-[#7DD3FC]">
                      {normalizedPct}%{' '}
                      <span className="text-[10px] font-normal text-[#64748B] dark:text-[#94A3B8]">
                        (def {item.defaultPct}%)
                      </span>
                    </span>
                  </div>
                  <input
                    id={`slider-${item.key}`}
                    type="range"
                    min={0}
                    max={0.5}
                    step={0.01}
                    value={rawVal}
                    onChange={(e) => updateCompositeWeight(item.key, Number(e.target.value))}
                    className="w-full accent-[#005087] dark:accent-[#38BDF8] cursor-pointer"
                  />
                  <div className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                    {item.formulaNote}
                  </div>
                </div>
              );
            })}
          </section>

          {/* Section 2: 311 Complaint Weights */}
          <section className="space-y-3 pt-2">
            <div className="border-b border-[#DDE3E6] dark:border-[#1F4480] pb-1.5">
              <h3 className="font-bold text-sm text-[#0E2730] dark:text-white">
                Extra Weight for Serious 311 Complaints
              </h3>
            </div>

            {(
              [
                {
                  key: 'tier_1_snow_ban',
                  label: 'Snow-Route & Seasonal Ban Tickets',
                  min: 1.0,
                  max: 5.0,
                  def: '3.0x',
                },
                {
                  key: 'tier_2_blocked_access_safety',
                  label: 'Blocked Driveway, Alley, or Hydrant',
                  min: 1.0,
                  max: 4.0,
                  def: '2.0x',
                },
                {
                  key: 'tier_3_winter_routine',
                  label: 'Everyday Winter Complaints (Nov–Mar)',
                  min: 0.5,
                  max: 3.0,
                  def: '1.5x',
                },
                {
                  key: 'tier_4_summer_routine',
                  label: 'Everyday Summer Complaints (Apr–Oct)',
                  min: 0.5,
                  max: 2.5,
                  def: '1.0x',
                },
              ] as const
            ).map((t) => {
              const val = params.three11_severity_multipliers[t.key];
              return (
                <div key={t.key} className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor={`mult-${t.key}`}
                      className="font-semibold text-[#0E2730] dark:text-[#F4F2F1]"
                    >
                      {t.label}
                    </label>
                    <span className="font-mono tabular-nums font-semibold text-[#005087] dark:text-[#7DD3FC]">
                      {val.toFixed(1)}x{' '}
                      <span className="text-[10px] font-normal text-[#64748B] dark:text-[#94A3B8]">
                        (def {t.def})
                      </span>
                    </span>
                  </div>
                  <input
                    id={`mult-${t.key}`}
                    type="range"
                    min={t.min}
                    max={t.max}
                    step={0.1}
                    value={val}
                    onChange={(e) => updateMultiplier(t.key, Number(e.target.value))}
                    className="w-full accent-[#005087] dark:accent-[#38BDF8] cursor-pointer"
                  />
                </div>
              );
            })}
          </section>

          {/* Section 3: Census Car Ownership Range */}
          <section className="space-y-3 pt-2">
            <div className="border-b border-[#DDE3E6] dark:border-[#1F4480] pb-1.5">
              <h3 className="font-bold text-sm text-[#0E2730] dark:text-white">
                Cars per Adult Range (Downtown to Suburbs)
              </h3>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="anchor-vmin"
                  className="font-semibold text-[#0E2730] dark:text-[#F4F2F1]"
                >
                  Lowest Rate (Downtown / Transit Core, Cars per Adult 15+)
                </label>
                <span className="font-mono tabular-nums font-semibold text-[#005087] dark:text-[#7DD3FC]">
                  {params.census_car_ownership_anchors.v_min.toFixed(2)}
                </span>
              </div>
              <input
                id="anchor-vmin"
                type="range"
                min={0.15}
                max={0.6}
                step={0.01}
                value={params.census_car_ownership_anchors.v_min}
                onChange={(e) => {
                  const nextMin = Number(e.target.value);
                  onChangeParams({
                    ...params,
                    census_car_ownership_anchors: {
                      ...params.census_car_ownership_anchors,
                      v_min: Math.min(nextMin, params.census_car_ownership_anchors.v_max - 0.05),
                    },
                  });
                }}
                className="w-full accent-[#005087] dark:accent-[#38BDF8] cursor-pointer"
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="anchor-vmax"
                  className="font-semibold text-[#0E2730] dark:text-[#F4F2F1]"
                >
                  Highest Rate (Outer Suburbs, Cars per Adult 15+)
                </label>
                <span className="font-mono tabular-nums font-semibold text-[#005087] dark:text-[#7DD3FC]">
                  {params.census_car_ownership_anchors.v_max.toFixed(2)}
                </span>
              </div>
              <input
                id="anchor-vmax"
                type="range"
                min={0.75}
                max={1.35}
                step={0.01}
                value={params.census_car_ownership_anchors.v_max}
                onChange={(e) => {
                  const nextMax = Number(e.target.value);
                  onChangeParams({
                    ...params,
                    census_car_ownership_anchors: {
                      ...params.census_car_ownership_anchors,
                      v_max: Math.max(nextMax, params.census_car_ownership_anchors.v_min + 0.05),
                    },
                  });
                }}
                className="w-full accent-[#005087] dark:accent-[#38BDF8] cursor-pointer"
              />
            </div>
          </section>
        </div>

        {/* Footer Reset */}
        <div className="px-5 py-3.5 border-t border-[#DDE3E6] dark:border-[#1F4480] flex items-center justify-between gap-3 bg-[#F4F2F1] dark:bg-[#0E2730]">
          <button
            type="button"
            onClick={() => onChangeParams(DEFAULT_MODEL_PARAMETERS)}
            className="min-h-[38px] px-3 py-1.5 inline-flex items-center gap-1.5 text-xs font-semibold rounded-md border border-[#C7D0D4] dark:border-[#0081BC] bg-white dark:bg-[#193A5A] text-[#0E2730] dark:text-white hover:bg-[#ECEFF0] dark:hover:bg-[#1F4480] cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Reset Defaults</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] px-4 py-1.5 text-xs font-semibold rounded-md bg-[#005087] hover:bg-[#0071AD] text-white cursor-pointer"
          >
            Apply &amp; Close
          </button>
        </div>
      </div>
    </div>
  );
};
