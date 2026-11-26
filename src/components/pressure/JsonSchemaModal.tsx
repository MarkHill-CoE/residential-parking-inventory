import React, { useMemo, useState } from 'react';
import { Check, Code2, Copy, Download, X } from 'lucide-react';
import type { StructuredPressureExportJson } from '../../types/pressureExplorer';
import { STRICT_JSON_SCHEMA_V1_1_0 } from '../../lib/pressureModel';

interface JsonSchemaModalProps {
  open: boolean;
  onClose: () => void;
  liveExportPreview: StructuredPressureExportJson | null;
  onDownloadFullJson: () => void;
}

export const JsonSchemaModal: React.FC<JsonSchemaModalProps> = ({
  open,
  onClose,
  liveExportPreview,
  onDownloadFullJson,
}) => {
  const [tab, setTab] = useState<'schema' | 'preview'>('schema');
  const [copied, setCopied] = useState(false);

  const previewText = useMemo(() => {
    if (tab === 'schema') {
      return JSON.stringify(STRICT_JSON_SCHEMA_V1_1_0, null, 2);
    }
    if (!liveExportPreview) return '// Waiting for live City of Edmonton open data…';
    const compactSample = {
      ...liveExportPreview,
      citywide_neighbourhood_rankings: liveExportPreview.citywide_neighbourhood_rankings.slice(
        0,
        3
      ),
      selected_neighbourhood_detail: liveExportPreview.selected_neighbourhood_detail
        ? {
            ...liveExportPreview.selected_neighbourhood_detail,
            street_level_high_risk_and_suite_parcels:
              liveExportPreview.selected_neighbourhood_detail.street_level_high_risk_and_suite_parcels.slice(
                0,
                3
              ),
            post_2021_infill_permits:
              liveExportPreview.selected_neighbourhood_detail.post_2021_infill_permits.slice(0, 3),
            geotagged_311_parking_incidents:
              liveExportPreview.selected_neighbourhood_detail.geotagged_311_parking_incidents.slice(
                0,
                3
              ),
          }
        : null,
    };
    return JSON.stringify(compactSample, null, 2);
  }, [tab, liveExportPreview]);

  if (!open) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(previewText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked in restricted context
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="json-schema-modal-title"
      className="fixed inset-0 z-[850] flex items-center justify-center p-4 bg-black/55"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-4xl max-h-[88vh] bg-white dark:bg-[#193A5A] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md shadow-xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#DDE3E6] dark:border-[#1F4480] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Code2 className="w-4 h-4 text-[#0081BC]" aria-hidden="true" />
            <h2
              id="json-schema-modal-title"
              className="text-base font-bold text-[#0E2730] dark:text-white"
            >
              Data Export Format &amp; Preview (v1.1.0)
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close JSON Schema modal"
            className="p-1.5 rounded-md text-[#4B636E] dark:text-[#CBD5E1] hover:bg-[#F4F2F1] dark:hover:bg-[#0E2730] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Sub-toolbar */}
        <div className="px-5 py-2.5 bg-[#F4F2F1] dark:bg-[#0E2730] border-b border-[#DDE3E6] dark:border-[#1F4480] flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="inline-flex items-center gap-1 p-0.5 bg-white dark:bg-[#193A5A] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md">
            <button
              type="button"
              onClick={() => setTab('schema')}
              className={`px-3 py-1.5 font-semibold rounded transition-colors cursor-pointer ${
                tab === 'schema'
                  ? 'bg-[#005087] text-white'
                  : 'text-[#0E2730] dark:text-[#F4F2F1]'
              }`}
            >
              Data Blueprint (v1.1.0)
            </button>
            <button
              type="button"
              onClick={() => setTab('preview')}
              className={`px-3 py-1.5 font-semibold rounded transition-colors cursor-pointer ${
                tab === 'preview'
                  ? 'bg-[#005087] text-white'
                  : 'text-[#0E2730] dark:text-[#F4F2F1]'
              }`}
            >
              Sample Data (Top 3 Neighbourhoods)
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopy}
              className="min-h-[34px] px-3 py-1 inline-flex items-center gap-1.5 font-semibold rounded-md border border-[#C7D0D4] dark:border-[#0081BC] bg-white dark:bg-[#193A5A] text-[#0E2730] dark:text-white hover:bg-[#ECEFF0] dark:hover:bg-[#1F4480] cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[#027648]" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy Snippet</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onDownloadFullJson}
              disabled={!liveExportPreview}
              className="min-h-[34px] px-3.5 py-1 inline-flex items-center gap-1.5 font-semibold rounded-md bg-[#005087] hover:bg-[#0071AD] disabled:opacity-50 text-white cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download All Data (.JSON)</span>
            </button>
          </div>
        </div>

        {/* Code Body */}
        <pre className="flex-1 overflow-auto p-5 bg-[#0F172A] text-[#E2E8F0] font-mono text-xs leading-relaxed">
          <code>{previewText}</code>
        </pre>
      </div>
    </div>
  );
};
