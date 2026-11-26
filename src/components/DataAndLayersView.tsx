import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, ExternalLink, Loader2, Trash2, Upload } from 'lucide-react';
import type {
  CustomPinOverride,
  DatasetFeedStat,
  EvaluatedBlock,
  NeighbourhoodSummary,
  RestrictionType,
  RoadSegmentRaw,
  RuleConfig,
  WardInventoryPayload,
  WardSummary,
} from '../types/parking';
import {
  RESTRICTION_META,
  evaluateNeighbourhoodBlocks,
  exportCompiledSelectionCsv,
} from '../lib/curbSolver';
import {
  fetchWardInventoryCached,
  getCachedWardInventory,
} from '../lib/wardInventoryClient';

// Displays connected City of Edmonton Open Data datasets and lets citizens upload custom CSV/GeoJSON files
interface DataAndLayersViewProps {
  ward: WardSummary | null;
  neighbourhood: NeighbourhoodSummary | null;
  blocks: EvaluatedBlock[];
  selectedBlock: EvaluatedBlock | null;
  rules: RuleConfig;
  datasetStats: DatasetFeedStat[];
  queryDurationMs: number;
  customPins: CustomPinOverride[];
  onImportCustomPins: (pins: CustomPinOverride[]) => void;
  onDeleteCustomPin: (id: string) => void;
  onClearCustomPins: () => void;
}

const VALID_TYPES: RestrictionType[] = [
  'dats_stop',
  'accessible_stall',
  'loading_zone',
  'hydrant',
  'bus_stop',
  'driveway',
  'alley_junction',
];

function normalizeRestrictionType(raw: string, fallback: RestrictionType): RestrictionType {
  const s = raw.trim().toLowerCase();
  if (s.includes('dats')) return 'dats_stop';
  if (s.includes('access') || s === 'ac') return 'accessible_stall';
  if (s.includes('load') || s === 'lz') return 'loading_zone';
  if (s.includes('hydrant')) return 'hydrant';
  if (s.includes('bus') || s.includes('ets')) return 'bus_stop';
  if (s.includes('drive')) return 'driveway';
  if (s.includes('alley')) return 'alley_junction';
  if ((VALID_TYPES as string[]).includes(s)) return s as RestrictionType;
  return fallback;
}

export const DataAndLayersView: React.FC<DataAndLayersViewProps> = ({
  ward,
  neighbourhood,
  blocks,
  selectedBlock,
  rules,
  datasetStats,
  queryDurationMs: _queryDurationMs,
  customPins,
  onImportCustomPins,
  onDeleteCustomPin,
  onClearCustomPins,
}) => {
  void _queryDurationMs;
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [defaultUploadType, setDefaultUploadType] = useState<RestrictionType>('dats_stop');
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [compiledScope, setCompiledScope] = useState<
    'ward' | 'neighbourhood' | 'street' | 'block'
  >('neighbourhood');
  const [wardPayload, setWardPayload] = useState<WardInventoryPayload | null>(null);
  const [wardLoading, setWardLoading] = useState(false);
  const [wardDownloading, setWardDownloading] = useState(false);
  const [wardError, setWardError] = useState<string | null>(null);

  const streetBlocks = useMemo(() => {
    if (!selectedBlock) return [];
    return blocks
      .filter((b) => b.streetName === selectedBlock.streetName)
      .sort((a, b) => a.blockLabel.localeCompare(b.blockLabel, undefined, { numeric: true }));
  }, [blocks, selectedBlock]);

  const effectiveScope: 'ward' | 'neighbourhood' | 'street' | 'block' =
    compiledScope === 'ward'
      ? ward
        ? 'ward'
        : 'neighbourhood'
      : !selectedBlock && compiledScope !== 'neighbourhood'
      ? 'neighbourhood'
      : compiledScope;

  useEffect(() => {
    if (!ward) {
      setWardPayload(null);
      setWardError(null);
      setWardLoading(false);
      return;
    }

    const cached = getCachedWardInventory(ward.name);
    if (cached) {
      setWardPayload(cached);
      setWardError(null);
      setWardLoading(false);
      return;
    }

    if (effectiveScope !== 'ward') {
      setWardPayload(null);
      setWardError(null);
      return;
    }

    let cancelled = false;
    setWardLoading(true);
    setWardError(null);

    fetchWardInventoryCached(ward.name)
      .then((data) => {
        if (!cancelled) {
          setWardPayload(data);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setWardError((err as Error).message || 'Could not compile Ward inventory.');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setWardLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [ward, effectiveScope]);

  const wardCompiled = useMemo(() => {
    if (!ward || !wardPayload) return null;
    if (wardPayload.ward.name.toLowerCase() !== ward.name.toLowerCase()) return null;

    const rawBlocks: RoadSegmentRaw[] = [];
    const neighbourhoodByBlockId = new Map<string, NeighbourhoodSummary>();
    for (const item of wardPayload.items) {
      for (const blk of item.eligibleBlocks) {
        rawBlocks.push(blk);
        neighbourhoodByBlockId.set(blk.id, item.neighbourhood);
      }
    }

    const evaluated = evaluateNeighbourhoodBlocks(rawBlocks, customPins, rules);
    const designSpaces = evaluated.reduce((sum, b) => sum + b.totalDesignStalls, 0);

    return {
      blocks: evaluated,
      neighbourhoodByBlockId,
      designSpaces,
      neighbourhoodCount: wardPayload.neighbourhoodCount,
    };
  }, [ward, wardPayload, customPins, rules]);

  const targetCompiledBlocks = useMemo(() => {
    if (effectiveScope === 'ward') return wardCompiled ? wardCompiled.blocks : [];
    if (effectiveScope === 'block') return selectedBlock ? [selectedBlock] : [];
    if (effectiveScope === 'street') return streetBlocks;
    return blocks;
  }, [effectiveScope, wardCompiled, selectedBlock, streetBlocks, blocks]);

  const targetDesignSpaces = useMemo(
    () => targetCompiledBlocks.reduce((sum, b) => sum + b.totalDesignStalls, 0),
    [targetCompiledBlocks]
  );

  const handleDownloadCompiledCsv = async () => {
    const slugify = (raw: string) =>
      raw
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');

    if (effectiveScope === 'ward') {
      if (!ward || wardDownloading) return;
      try {
        setWardDownloading(true);
        setWardError(null);

        let compiled = wardCompiled;
        let payloadWard = wardPayload?.ward ?? ward;

        if (!compiled) {
          const fetched = await fetchWardInventoryCached(ward.name);
          setWardPayload(fetched);
          payloadWard = fetched.ward;
          const rawBlocks: RoadSegmentRaw[] = [];
          const neighbourhoodByBlockId = new Map<string, NeighbourhoodSummary>();
          for (const item of fetched.items) {
            for (const blk of item.eligibleBlocks) {
              rawBlocks.push(blk);
              neighbourhoodByBlockId.set(blk.id, item.neighbourhood);
            }
          }
          const evaluated = evaluateNeighbourhoodBlocks(rawBlocks, customPins, rules);
          compiled = {
            blocks: evaluated,
            neighbourhoodByBlockId,
            designSpaces: evaluated.reduce((sum, b) => sum + b.totalDesignStalls, 0),
            neighbourhoodCount: fetched.neighbourhoodCount,
          };
        }

        if (compiled.blocks.length === 0) return;

        const csv = exportCompiledSelectionCsv({
          scope: 'ward',
          ward: payloadWard,
          neighbourhood,
          blocks: compiled.blocks,
          rules,
          neighbourhoodByBlockId: compiled.neighbourhoodByBlockId,
        });

        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `edmonton_compiled_curb_data_ward_${slugify(payloadWard.name)}.csv`;
        a.click();
        URL.revokeObjectURL(url);
      } catch (err) {
        setWardError((err as Error).message || 'Could not compile Ward CSV.');
      } finally {
        setWardDownloading(false);
      }
      return;
    }

    if (!neighbourhood || targetCompiledBlocks.length === 0) return;
    const csv = exportCompiledSelectionCsv({
      scope: effectiveScope,
      ward,
      neighbourhood,
      blocks: targetCompiledBlocks,
      rules,
    });

    let suffix = slugify(neighbourhood.descriptiveName || neighbourhood.name);
    if (effectiveScope === 'street' && selectedBlock) {
      suffix = `${suffix}_${slugify(selectedBlock.streetName)}`;
    } else if (effectiveScope === 'block' && selectedBlock) {
      suffix = `${suffix}_${slugify(selectedBlock.streetName)}_${slugify(
        selectedBlock.blockLabel
      )}`;
    }

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `edmonton_compiled_curb_data_${effectiveScope}_${suffix}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Reads a citizen-provided CSV or GeoJSON file and snaps each pin to the nearest residential street curb
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      const imported: CustomPinOverride[] = [];

      if (file.name.toLowerCase().endsWith('.geojson') || text.trim().startsWith('{')) {
        const geo = JSON.parse(text);
        const features = Array.isArray(geo.features) ? geo.features : [];
        for (let i = 0; i < features.length; i++) {
          const f = features[i];
          const geom = f?.geometry;
          const props = f?.properties || {};
          let lat = NaN;
          let lng = NaN;
          if (geom?.type === 'Point' && Array.isArray(geom.coordinates)) {
            lng = Number(geom.coordinates[0]);
            lat = Number(geom.coordinates[1]);
          } else if (geom?.type === 'LineString' && Array.isArray(geom.coordinates?.[0])) {
            const mid = geom.coordinates[Math.floor(geom.coordinates.length / 2)];
            lng = Number(mid[0]);
            lat = Number(mid[1]);
          }
          if (Number.isNaN(lat) || Number.isNaN(lng)) continue;
          const rType = normalizeRestrictionType(
            String(props.type || props.restriction_type || ''),
            defaultUploadType
          );
          imported.push({
            id: `upload-${Date.now()}-${i}`,
            type: rType,
            lat,
            lng,
            label: String(props.label || props.name || `${RESTRICTION_META[rType].label} #${i + 1}`),
            explicitSpanM: props.length_m ? Number(props.length_m) : undefined,
            neighbourhoodId: neighbourhood?.id,
            createdAt: new Date().toISOString(),
          });
        }
      } else {
        const lines = text
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        if (lines.length >= 2) {
          const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
          const latIdx = headers.findIndex(
            (h) => h === 'lat' || h === 'latitude' || h === 'stop_lat'
          );
          const lngIdx = headers.findIndex(
            (h) => h === 'lng' || h === 'lon' || h === 'longitude' || h === 'stop_lon'
          );
          const typeIdx = headers.findIndex((h) => h.includes('type'));
          const labelIdx = headers.findIndex(
            (h) => h.includes('label') || h.includes('name') || h.includes('desc')
          );
          const spanIdx = headers.findIndex((h) => h.includes('length') || h.includes('span'));

          if (latIdx !== -1 && lngIdx !== -1) {
            for (let r = 1; r < lines.length; r++) {
              const cols = lines[r].split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
              const lat = Number(cols[latIdx]);
              const lng = Number(cols[lngIdx]);
              if (Number.isNaN(lat) || Number.isNaN(lng)) continue;
              const rType =
                typeIdx !== -1
                  ? normalizeRestrictionType(cols[typeIdx] || '', defaultUploadType)
                  : defaultUploadType;
              imported.push({
                id: `csv-${Date.now()}-${r}`,
                type: rType,
                lat,
                lng,
                label:
                  (labelIdx !== -1 && cols[labelIdx]) ||
                  `${RESTRICTION_META[rType].label} #${r}`,
                explicitSpanM:
                  spanIdx !== -1 && cols[spanIdx] ? Number(cols[spanIdx]) : undefined,
                neighbourhoodId: neighbourhood?.id,
                createdAt: new Date().toISOString(),
              });
            }
          }
        }
      }

      if (imported.length === 0) {
        setUploadStatus(
          'No valid map coordinates were found. Make sure your CSV file has latitude and longitude columns, or upload a Point/LineString GeoJSON file.'
        );
      } else {
        onImportCustomPins(imported);
        setUploadStatus(
          `Added ${imported.length} custom curb restriction locations and matched them to the closest ≤40 km/h street blocks.`
        );
      }
    } catch (err) {
      setUploadStatus(`Could not read file: ${(err as Error).message}`);
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDownloadSampleTemplate = () => {
    const center = neighbourhood?.centroid || [53.5152, -113.4882];
    const sampleCsv = [
      'type,label,latitude,longitude,length_m',
      `dats_stop,DATS Senior Residence Pickup,${(center[0] + 0.0004).toFixed(6)},${(
        center[1] - 0.0005
      ).toFixed(6)},10.5`,
      `accessible_stall,Residential Accessible Sign,${(center[0] - 0.0003).toFixed(6)},${(
        center[1] + 0.0004
      ).toFixed(6)},7.0`,
      `loading_zone,Community League Loading Zone,${center[0].toFixed(6)},${center[1].toFixed(
        6
      )},10.5`,
    ].join('\n');

    const blob = new Blob([sampleCsv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `edmonton_custom_curb_restrictions_template.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="max-w-[1380px] mx-auto px-4 sm:px-6 py-6 space-y-6 text-[#0E2730] dark:text-[#F4F2F1]">
      {/* Page Header */}
      <div className="border-b border-[#DDE3E6] dark:border-[#1F4480] pb-4 flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-[70ch]">
          <h1 className="font-display text-[1.85rem] sm:text-[2.25rem] leading-[1.1] font-bold text-[#0E2730] dark:text-white">
            City of Edmonton Open Data &amp; Custom Signs
          </h1>
          <p className="text-base text-[#193A5A] dark:text-[#ECEFF0] mt-1 leading-relaxed">
            Live City of Edmonton Open Data records loaded for{' '}
            <strong className="text-[#0E2730] dark:text-white">
              {neighbourhood?.descriptiveName || 'Selected Neighbourhood'}
            </strong>
            . You can also upload a spreadsheet or map file for missing DATS pickup stops, accessible stalls, or loading signs.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 7 Cols: Connected Open Data Feeds */}
        <section
          aria-label="Connected City of Edmonton Open Data feeds"
          className="lg:col-span-7 bg-white dark:bg-[#193A5A] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md overflow-hidden"
        >
          <div className="px-4 py-3 border-b border-[#DDE3E6] dark:border-[#1F4480] bg-[#ECEFF0] dark:bg-[#0E2730] flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#0E2730] dark:text-white">
              Live City of Edmonton Data Sources
            </h2>
          </div>

          <div
            role="region"
            aria-label="Open Data dataset counts table"
            tabIndex={0}
            className="max-h-[calc(100vh-365px)] min-h-[280px] overflow-auto"
          >
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 z-10 bg-white dark:bg-[#193A5A]">
                <tr className="bg-white dark:bg-[#193A5A] text-xs font-bold text-[#0E2730] dark:text-white">
                  <th scope="col" className="sticky top-0 z-10 bg-white dark:bg-[#193A5A] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-4">Dataset Name &amp; ID</th>
                  <th scope="col" className="sticky top-0 z-10 bg-white dark:bg-[#193A5A] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3">How It Is Used</th>
                  <th scope="col" className="sticky top-0 z-10 bg-white dark:bg-[#193A5A] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-4 text-right">Records Loaded</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DDE3E6] dark:divide-[#1F4480] text-xs">
                {datasetStats.map((ds) => (
                  <tr
                    key={ds.datasetId}
                    className="hover:bg-[#F4F2F1] dark:hover:bg-[#0E2730] transition-colors"
                  >
                    <td className="py-3 px-4">
                      <div className="font-semibold text-[#0E2730] dark:text-white">
                        <a
                          href={ds.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[#005087] dark:text-[#D3ECEF] hover:underline inline-flex items-center gap-1"
                        >
                          <span>{ds.name}</span>
                          <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                        </a>
                      </div>
                      <a
                        href={ds.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[26px] inline-flex items-center gap-1 text-xs font-mono text-[#005087] dark:text-[#D3ECEF] hover:underline"
                      >
                        <span>{ds.datasetId}</span>
                        <ExternalLink className="w-3 h-3" aria-hidden="true" />
                      </a>
                    </td>
                    <td className="py-3 px-3 text-[#193A5A] dark:text-[#ECEFF0]">{ds.role}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-bold text-[#0E2730] dark:text-white">
                      {ds.featureCount.toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Compiled Data CSV Download for Active Map Explorer Selection */}
          <div className="px-4 py-3.5 border-t border-[#DDE3E6] dark:border-[#1F4480] bg-[#ECEFF0] dark:bg-[#0E2730] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold text-[#0E2730] dark:text-white">
                  Download Parking &amp; Curb Data (Spreadsheet CSV)
                </h3>
                <p className="text-[11px] text-[#193A5A] dark:text-[#D3ECEF] mt-0.5">
                  {effectiveScope === 'ward' && (
                    <>
                      Ward:{' '}
                      <strong className="text-[#0E2730] dark:text-white">
                        {ward?.name || 'None'}
                      </strong>{' '}
                      {wardError ? (
                        <span className="text-[#89231D] dark:text-[#F9D41B]">({wardError})</span>
                      ) : wardCompiled ? (
                        <>
                          ({wardCompiled.neighbourhoodCount} neighbourhoods ·{' '}
                          {wardCompiled.blocks.length.toLocaleString()} blocks ·{' '}
                          {wardCompiled.designSpaces.toLocaleString()} on-paper spots)
                        </>
                      ) : (
                        <>
                          (
                          {wardLoading
                            ? `Loading ${ward?.neighbourhoodCount ?? ''} neighbourhoods…`
                            : `${ward?.neighbourhoodCount ?? 0} neighbourhoods`}
                          )
                        </>
                      )}
                    </>
                  )}
                  {effectiveScope === 'neighbourhood' && (
                    <>
                      Neighbourhood:{' '}
                      <strong className="text-[#0E2730] dark:text-white">
                        {neighbourhood?.descriptiveName || 'None'}
                      </strong>{' '}
                      ({targetCompiledBlocks.length} blocks · {targetDesignSpaces.toLocaleString()} on-paper spots)
                    </>
                  )}
                  {effectiveScope === 'street' && selectedBlock && (
                    <>
                      Street:{' '}
                      <strong className="text-[#0E2730] dark:text-white">
                        {selectedBlock.streetName}
                      </strong>{' '}
                      ({targetCompiledBlocks.length}{' '}
                      {targetCompiledBlocks.length === 1 ? 'block' : 'blocks'} ·{' '}
                      {targetDesignSpaces.toLocaleString()} on-paper spots)
                    </>
                  )}
                  {effectiveScope === 'block' && selectedBlock && (
                    <>
                      Block:{' '}
                      <strong className="text-[#0E2730] dark:text-white">
                        {selectedBlock.streetName} · {selectedBlock.blockLabel}
                      </strong>{' '}
                      (1 block · {selectedBlock.totalDesignStalls.toLocaleString()} on-paper spots)
                    </>
                  )}
                </p>
              </div>

              <button
                type="button"
                disabled={
                  effectiveScope === 'ward'
                    ? !ward || wardDownloading
                    : !neighbourhood || targetCompiledBlocks.length === 0
                }
                onClick={handleDownloadCompiledCsv}
                className="min-h-[38px] inline-flex items-center gap-2 px-3.5 py-1.5 bg-[#005087] hover:bg-[#0071AD] disabled:opacity-50 text-white text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {wardDownloading ? (
                  <Loader2 className="w-4 h-4 shrink-0 animate-spin" aria-hidden="true" />
                ) : (
                  <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
                )}
                <span>{wardDownloading ? 'Building Ward Spreadsheet…' : 'Download Spreadsheet (CSV)'}</span>
              </button>
            </div>

            <div
              role="group"
              aria-label="Choose Map Explorer selection scope for compiled CSV download"
              className="grid grid-cols-2 sm:grid-cols-4 gap-1.5"
            >
              <button
                type="button"
                disabled={!ward}
                aria-pressed={effectiveScope === 'ward'}
                onClick={() => setCompiledScope('ward')}
                className={`min-h-[36px] px-2.5 py-1.5 rounded border text-left text-xs transition-colors truncate cursor-pointer disabled:opacity-50 ${
                  effectiveScope === 'ward'
                    ? 'bg-[#005087] text-white border-[#0081BC] font-semibold'
                    : 'bg-white dark:bg-[#193A5A] text-[#0E2730] dark:text-[#F4F2F1] border-[#C7D0D4] dark:border-[#1F4480] hover:bg-[#F4F2F1] dark:hover:bg-[#1F4480]'
                }`}
              >
                Ward{ward ? `: ${ward.name}` : ''}
              </button>
              <button
                type="button"
                aria-pressed={effectiveScope === 'neighbourhood'}
                onClick={() => setCompiledScope('neighbourhood')}
                className={`min-h-[36px] px-2.5 py-1.5 rounded border text-left text-xs transition-colors truncate cursor-pointer ${
                  effectiveScope === 'neighbourhood'
                    ? 'bg-[#005087] text-white border-[#0081BC] font-semibold'
                    : 'bg-white dark:bg-[#193A5A] text-[#0E2730] dark:text-[#F4F2F1] border-[#C7D0D4] dark:border-[#1F4480] hover:bg-[#F4F2F1] dark:hover:bg-[#1F4480]'
                }`}
              >
                Neighbourhood ({blocks.length})
              </button>
              <button
                type="button"
                disabled={!selectedBlock}
                aria-pressed={effectiveScope === 'street'}
                onClick={() => setCompiledScope('street')}
                className={`min-h-[36px] px-2.5 py-1.5 rounded border text-left text-xs transition-colors truncate cursor-pointer disabled:opacity-50 ${
                  effectiveScope === 'street'
                    ? 'bg-[#005087] text-white border-[#0081BC] font-semibold'
                    : 'bg-white dark:bg-[#193A5A] text-[#0E2730] dark:text-[#F4F2F1] border-[#C7D0D4] dark:border-[#1F4480] hover:bg-[#F4F2F1] dark:hover:bg-[#1F4480]'
                }`}
              >
                Street{selectedBlock ? `: ${selectedBlock.streetAbbrev} (${streetBlocks.length})` : ''}
              </button>
              <button
                type="button"
                disabled={!selectedBlock}
                aria-pressed={effectiveScope === 'block'}
                onClick={() => setCompiledScope('block')}
                className={`min-h-[36px] px-2.5 py-1.5 rounded border text-left text-xs transition-colors truncate cursor-pointer disabled:opacity-50 ${
                  effectiveScope === 'block'
                    ? 'bg-[#005087] text-white border-[#0081BC] font-semibold'
                    : 'bg-white dark:bg-[#193A5A] text-[#0E2730] dark:text-[#F4F2F1] border-[#C7D0D4] dark:border-[#1F4480] hover:bg-[#F4F2F1] dark:hover:bg-[#1F4480]'
                }`}
              >
                Block{selectedBlock ? `: ${selectedBlock.blockLabel}` : ''}
              </button>
            </div>
          </div>
        </section>

        {/* Right 5 Cols: Custom CSV / GeoJSON Layer Upload */}
        <section
          aria-label="Upload custom curb restriction files"
          className="lg:col-span-5 bg-white dark:bg-[#193A5A] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md p-5 space-y-4"
        >
          <div>
            <h2 className="text-base font-bold text-[#0E2730] dark:text-white">
              Upload Extra Curb Restrictions (CSV / GeoJSON)
            </h2>
            <p className="text-sm text-[#193A5A] dark:text-[#ECEFF0] mt-1 leading-relaxed">
              Public Open Data includes DATS ridership totals rather than individual DATS pickup coordinates. Upload a CSV or GeoJSON file here to add DATS stops (10.5m), residential accessible signs (7.0m), or loading zones (10.5m).
            </p>
          </div>

          <div className="space-y-3">
            <div>
              <label
                htmlFor="default-upload-type"
                className="block text-xs font-bold text-[#0E2730] dark:text-[#ECEFF0] mb-1"
              >
                Default Restriction Type (if file has no &ldquo;type&rdquo; column)
              </label>
              <select
                id="default-upload-type"
                value={defaultUploadType}
                onChange={(e) => setDefaultUploadType(e.target.value as RestrictionType)}
                className="w-full min-h-[40px] px-3 py-1.5 text-sm bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md text-[#0E2730] dark:text-[#F4F2F1]"
              >
                <option value="dats_stop">DATS Bus Stop (10.5m no parking)</option>
                <option value="accessible_stall">Accessible Parking Stall (7.0m no parking)</option>
                <option value="loading_zone">Loading Zone (10.5m no parking)</option>
                <option value="driveway">Front Driveway (Width + ±1.5m)</option>
                <option value="hydrant">Fire Hydrant (±5.0m)</option>
                <option value="bus_stop">ETS Bus Stop (30.0m)</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <input
                id="curb-file-upload"
                ref={fileInputRef}
                type="file"
                accept=".csv,.geojson,.json"
                onChange={handleFileUpload}
                className="sr-only"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 bg-[#005087] hover:bg-[#0071AD] text-white text-xs font-semibold rounded-md transition-colors cursor-pointer"
              >
                <Upload className="w-4 h-4" aria-hidden="true" />
                <span>Choose CSV or GeoJSON File</span>
              </button>

              <button
                type="button"
                onClick={handleDownloadSampleTemplate}
                className="min-h-[42px] inline-flex items-center gap-2 px-3.5 py-2 bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#C7D0D4] dark:border-[#1F4480] text-[#0E2730] dark:text-[#F4F2F1] text-xs font-semibold rounded-md hover:bg-[#ECEFF0] dark:hover:bg-[#1F4480] transition-colors cursor-pointer"
              >
                <Download className="w-4 h-4" aria-hidden="true" />
                <span>Download Sample CSV</span>
              </button>
            </div>

            {uploadStatus && (
              <div
                role="status"
                aria-live="polite"
                className="p-3 bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#C7D0D4] dark:border-[#0081BC] rounded text-xs text-[#0E2730] dark:text-[#F4F2F1]"
              >
                {uploadStatus}
              </div>
            )}
          </div>

          {/* Active Custom Pins List */}
          <div className="pt-3 border-t border-[#DDE3E6] dark:border-[#1F4480] space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-bold text-[#0E2730] dark:text-white">
                Added Custom Restrictions ({customPins.length})
              </h3>
              {customPins.length > 0 && (
                <button
                  type="button"
                  onClick={onClearCustomPins}
                  className="min-h-[32px] px-2 text-xs font-semibold text-[#89231D] dark:text-[#F9D41B] hover:underline cursor-pointer"
                >
                  Clear All
                </button>
              )}
            </div>

            {customPins.length === 0 ? (
              <p className="text-xs text-[#193A5A] dark:text-[#D3ECEF]">
                No custom pins added yet. Upload a file above or use &ldquo;Add Missing Sign or Stop on Map&rdquo; in the Map Explorer sidebar.
              </p>
            ) : (
              <div className="max-h-56 overflow-y-auto divide-y divide-[#DDE3E6] dark:divide-[#1F4480] border border-[#C7D0D4] dark:border-[#1F4480] rounded bg-[#F4F2F1] dark:bg-[#0E2730]">
                {customPins.map((pin) => (
                  <div
                    key={pin.id}
                    className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="truncate">
                      <div className="font-semibold text-[#0E2730] dark:text-white truncate">
                        {pin.label}
                      </div>
                      <div className="text-[11px] text-[#193A5A] dark:text-[#D3ECEF] font-mono">
                        {RESTRICTION_META[pin.type].shortLabel} · {pin.lat.toFixed(5)},{' '}
                        {pin.lng.toFixed(5)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDeleteCustomPin(pin.id)}
                      aria-label={`Remove ${pin.label}`}
                      className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded text-[#89231D] dark:text-[#F9D41B] hover:bg-[#DDE3E6] dark:hover:bg-[#193A5A] cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
