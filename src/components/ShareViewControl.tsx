import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, Link2, Share2, X } from 'lucide-react';
import type {
  EvaluatedBlock,
  MapColorMode,
  NeighbourhoodSummary,
  RuleConfig,
} from '../types/parking';
import { buildShareableViewUrl } from '../lib/shareUrl';

interface ShareViewControlProps {
  selectedWardName: string;
  activeNeighbourhood: NeighbourhoodSummary | null;
  selectedBlock: EvaluatedBlock | null;
  colorMode: MapColorMode;
  showEfficiencyHeatmap: boolean;
  heatmapIntensity: number;
  isolateCongestedOnly: boolean;
  showAlleys: boolean;
  showExcludedRoads: boolean;
  showPointMarkers: boolean;
  rules: RuleConfig;
}

const MODE_LABELS: Record<MapColorMode, string> = {
  efficiency: 'Usable Curb Share (%)',
  capacity: 'Spaces per 100m',
  typology: 'Back Alley vs. Front Driveway',
  renyi_loss: 'Everyday Fit Loss',
};

// Copies text to the clipboard safely, falling back to a temporary text box if the browser restricts direct clipboard access inside an embedded frame
async function copyTextSafely(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to legacy selection copy
  }

  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', 'true');
    ta.className = 'sr-only';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

// Renders the "Share this view" button and an accessible link-copy panel in the Map Explorer
export const ShareViewControl: React.FC<ShareViewControlProps> = ({
  selectedWardName,
  activeNeighbourhood,
  selectedBlock,
  colorMode,
  showEfficiencyHeatmap,
  heatmapIntensity,
  isolateCongestedOnly,
  showAlleys,
  showExcludedRoads,
  showPointMarkers,
  rules,
}) => {
  const [open, setOpen] = useState(false);
  const [shareUrl, setShareUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const urlInputRef = useRef<HTMLInputElement | null>(null);

  // Closes the share panel if the citizen presses Escape or clicks outside
  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };

    const handlePointerDown = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('mousedown', handlePointerDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('mousedown', handlePointerDown);
    };
  }, [open]);

  const generateAndCopyLink = async () => {
    const baseUrl =
      typeof window !== 'undefined'
        ? `${window.location.origin}${window.location.pathname}`
        : 'https://edmonton.ca/';

    const nextUrl = buildShareableViewUrl({
      baseUrl,
      selectedWardName,
      activeNeighbourhood,
      selectedBlockId: selectedBlock?.id || null,
      colorMode,
      showEfficiencyHeatmap,
      heatmapIntensity,
      isolateCongestedOnly,
      showAlleys,
      showExcludedRoads,
      showPointMarkers,
      rules,
    });

    // Update browser address bar without reloading the page
    try {
      window.history.replaceState(null, '', nextUrl);
    } catch {
      // Ignore if restricted by host frame
    }

    setShareUrl(nextUrl);
    setOpen(true);

    const didCopy = await copyTextSafely(nextUrl);
    setCopied(didCopy);

    // Highlight the link text so keyboard users can also press Ctrl+C / Cmd+C immediately
    requestAnimationFrame(() => {
      urlInputRef.current?.focus();
      urlInputRef.current?.select();
    });
  };

  const handleRecopy = async () => {
    if (!shareUrl) return;
    const didCopy = await copyTextSafely(shareUrl);
    setCopied(didCopy);
    urlInputRef.current?.focus();
    urlInputRef.current?.select();
  };

  const displayWard =
    selectedWardName !== 'ALL'
      ? `${selectedWardName} Ward`
      : activeNeighbourhood?.wardName
      ? `${activeNeighbourhood.wardName} Ward`
      : 'All Wards';

  return (
    <div ref={wrapperRef} className="relative shrink-0">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={generateAndCopyLink}
        className="min-h-[38px] px-3.5 py-1.5 inline-flex items-center gap-2 text-xs font-semibold rounded-md bg-[#005087] hover:bg-[#0071AD] text-white border border-[#0081BC] transition-colors whitespace-nowrap cursor-pointer"
      >
        <Share2 className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>Share this view</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Share current street parking view"
          className="absolute right-0 mt-2 w-[310px] sm:w-[390px] z-[720] bg-white dark:bg-[#193A5A] text-[#0E2730] dark:text-[#F4F2F1] border border-[#C7D0D4] dark:border-[#0081BC] rounded-md shadow-xl p-4 space-y-3"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <Link2
                className="w-4 h-4 text-[#005087] dark:text-[#0098D5] shrink-0"
                aria-hidden="true"
              />
              <h3 className="text-sm font-bold text-[#0E2730] dark:text-white">
                Share This Street Parking View
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close share link panel"
              className="min-w-[32px] min-h-[32px] -mt-1 -mr-1 inline-flex items-center justify-center rounded text-[#0E2730] dark:text-[#F4F2F1] hover:bg-[#ECEFF0] dark:hover:bg-[#0E2730] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div
            role="status"
            aria-live="polite"
            className="text-xs font-semibold text-[#027648] dark:text-[#D8EBCF] flex items-center gap-1.5"
          >
            {copied ? (
              <>
                <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Link copied to clipboard and ready to share.</span>
              </>
            ) : (
              <span>Select Copy Link below to share this exact map view.</span>
            )}
          </div>

          <div>
            <label
              htmlFor="share-view-url-input"
              className="block text-xs font-semibold text-[#193A5A] dark:text-[#ECEFF0] mb-1"
            >
              Direct Link to Current View
            </label>
            <div className="flex items-center gap-1.5">
              <input
                ref={urlInputRef}
                id="share-view-url-input"
                type="text"
                readOnly
                value={shareUrl}
                onFocus={(e) => e.currentTarget.select()}
                className="flex-1 min-w-0 min-h-[38px] px-2.5 py-1.5 text-xs font-mono bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#C7D0D4] dark:border-[#1F4480] rounded text-[#0E2730] dark:text-white"
              />
              <button
                type="button"
                onClick={handleRecopy}
                className="min-h-[38px] px-3 py-1.5 inline-flex items-center gap-1.5 text-xs font-semibold rounded bg-[#005087] hover:bg-[#0071AD] text-white whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Copy Link</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Plain-Language Summary of Encoded View Settings */}
          <div className="p-2.5 rounded bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#DDE3E6] dark:border-[#1F4480] text-[11px] text-[#193A5A] dark:text-[#D3ECEF] space-y-1">
            <div className="font-semibold text-[#0E2730] dark:text-white">
              Included in this link:
            </div>
            <div>
              <strong>Area:</strong>{' '}
              {activeNeighbourhood?.descriptiveName || 'Selected Neighbourhood'} ({displayWard})
              {selectedBlock ? ` · ${selectedBlock.streetAbbrev} (${selectedBlock.blockLabel})` : ''}
            </div>
            <div>
              <strong>Filters:</strong> {MODE_LABELS[colorMode]} ·{' '}
              {rules.seasonMode === 'winter'
                ? `Winter (${rules.winterClearedWidthM.toFixed(1)}m Cleared)`
                : 'Summer (Bare Curb)'}{' '}
              · Heatmap{' '}
              {showEfficiencyHeatmap ? `On (${Math.round(heatmapIntensity * 100)}%)` : 'Off'}
              {isolateCongestedOnly ? ' · Tight Blocks Only' : ''} · {rules.designStallLengthM}m /{' '}
              {rules.conservativeStallLengthM}m spaces
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
