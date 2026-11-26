import React from 'react';
import { Map as MapIcon, Ruler } from 'lucide-react';
import type {
  EvaluatedBlock,
  NeighbourhoodSummary,
  RuleConfig,
} from '../types/parking';
import { SideBySideCurbComparison } from './SideBySideCurbComparison';

interface StallSizeViewProps {
  isDark: boolean;
  rules: RuleConfig;
  activeNeighbourhood: NeighbourhoodSummary | null;
  evaluatedBlocks: EvaluatedBlock[];
  selectedBlock: EvaluatedBlock | null;
  onSelectBlock: (blockId: string) => void;
  onJumpToMap: () => void;
}

export const StallSizeView: React.FC<StallSizeViewProps> = ({
  isDark,
  rules,
  activeNeighbourhood,
  evaluatedBlocks,
  selectedBlock,
  onSelectBlock,
  onJumpToMap,
}) => {
  return (
    <div className="flex-1 bg-[#F4F2F1] dark:bg-[#0E2730]">
      <div className="max-w-[1380px] mx-auto px-4 sm:px-6 py-8 space-y-6">
        <section aria-labelledby="stall-size-title" className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="max-w-[68ch] space-y-1.5">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#005087] dark:text-[#7DD3FC]">
                <Ruler className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Why &ldquo;7 m Stalls&rdquo; Overcount &amp; Rényi&apos;s Parking Constant</span>
              </div>
              <h1
                id="stall-size-title"
                style={{ textWrap: 'balance' }}
                className="font-display text-[1.9rem] sm:text-[2.25rem] leading-[1.1] font-bold text-[#0E2730] dark:text-white"
              >
                No Painted Lines Means &ldquo;7 m Stalls&rdquo; Do Not Match Real Life
              </h1>
              <p className="text-sm sm:text-base text-[#193A5A] dark:text-[#ECEFF0] leading-relaxed">
                Dividing open curb by 7 metres assumes every driver parks inside painted lines. On Edmonton&apos;s unmarked residential streets, the first car often stops a few metres from the end. In 1958, mathematician Alfréd Rényi proved that random parking without lines fills only about{' '}
                <strong className="text-[#0E2730] dark:text-white">74.8% (about 3 out of 4 spots)</strong>{' '}
                because short gaps under 7 metres get wasted. Pulling neatly to the edge fixes this without painting a single line.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {evaluatedBlocks.length > 0 && (
                <label className="flex items-center gap-2 text-xs font-semibold text-[#193A5A] dark:text-[#D3ECEF]">
                  <span className="whitespace-nowrap">
                    {activeNeighbourhood ? `${activeNeighbourhood.descriptiveName} Block:` : 'Block:'}
                  </span>
                  <select
                    value={selectedBlock?.id || ''}
                    onChange={(e) => onSelectBlock(e.target.value)}
                    aria-label="Select street block for stall size comparison"
                    className="min-h-[38px] max-w-[260px] px-2.5 py-1.5 rounded-md border border-[#C7D0D4] dark:border-[#1F4480] bg-white dark:bg-[#193A5A] text-xs font-semibold text-[#0E2730] dark:text-white"
                  >
                    {evaluatedBlocks.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.blockLabel} ({Math.round(b.totalUsableCurbM)}m open)
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <button
                type="button"
                onClick={onJumpToMap}
                className="min-h-[38px] px-3.5 py-1.5 inline-flex items-center gap-1.5 text-xs font-semibold rounded-md bg-[#005087] hover:bg-[#0071AD] text-white cursor-pointer whitespace-nowrap"
              >
                <MapIcon className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Inspect Block on Street Map</span>
              </button>
            </div>
          </div>

          <SideBySideCurbComparison
            isDark={isDark}
            rules={rules}
            selectedBlock={selectedBlock}
          />
        </section>
      </div>
    </div>
  );
};
