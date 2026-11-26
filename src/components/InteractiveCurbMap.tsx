import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { ChevronLeft, ChevronRight, Flame, Layers } from 'lucide-react';
import type {
  AlleySegment,
  BBox,
  CustomPinOverride,
  EvaluatedBlock,
  ExcludedRoadSegment,
  MapColorMode,
  MapFocusRequest,
  MapPointFeature,
  NeighbourhoodSummary,
  RestrictionType,
  TrafficStationPoint,
  WardSummary,
} from '../types/parking';
import { EFFICIENCY_TIER_META, RESTRICTION_META } from '../lib/curbSolver';
import { pointAlongPolyline, slicePolylineMetres } from '../lib/geo';

// Defines the data and controls passed into the interactive street map
interface InteractiveCurbMapProps {
  isDark: boolean;
  activeWard: WardSummary | null;
  activeNeighbourhood: NeighbourhoodSummary | null;
  mapFocusRequest?: MapFocusRequest | null;
  blocks: EvaluatedBlock[];
  alleys: AlleySegment[];
  excludedRoads: ExcludedRoadSegment[];
  mapPoints: MapPointFeature[];
  trafficStations?: TrafficStationPoint[];
  customPins: CustomPinOverride[];
  selectedBlockId: string | null;
  onSelectBlock: (blockId: string) => void;
  colorMode: MapColorMode;
  onChangeColorMode?: (mode: MapColorMode) => void;
  showEfficiencyHeatmap: boolean;
  onToggleEfficiencyHeatmap?: (visible: boolean) => void;
  heatmapIntensity: number; // 0.35 .. 1.0
  isolateCongestedOnly?: boolean;
  onToggleIsolateCongestedOnly?: (isolated: boolean) => void;
  showAlleys: boolean;
  showExcludedRoads: boolean;
  showPointMarkers: boolean;
  showTrafficStations?: boolean;
  pinModeType: RestrictionType | null;
  onAddCustomPin: (lat: number, lng: number, type: RestrictionType) => void;
  onDeleteCustomPin: (id: string) => void;
  loading: boolean;
}

interface HeatSamplePoint {
  lat: number;
  lng: number;
  congestionWeight: number; // 0 = 100% open curb, 1 = 0% usable / severely congested
  efficiencyRatio: number;
}

type CameraTarget =
  | { kind: 'address'; lat: number; lng: number }
  | { kind: 'neighbourhood'; bbox: BBox }
  | { kind: 'block'; bbox: BBox };

type BaseMapStyle = 'osm' | 'theme';

const OSM_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const LIGHT_TILE_URL = 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png';
const DARK_TILE_URL = 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png';

// Protects citizens from unsafe script text if a custom CSV or GeoJSON label contains special HTML characters
function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Converts a congestion score (0 to 1) into approved City of Edmonton map colours:
// Low congestion uses Process Blue (#0081BC) and Teal (#289E9B).
// Moderate pressure uses Caution Gold (#F8AA1A).
// High congestion hotspots use Warning Orange (#F37727) and Critical Red (#E01F27).
function sampleThermalPalette(t: number, masterOpacity: number): [number, number, number, number] {
  const clamped = Math.min(1, Math.max(0, t));
  if (clamped < 0.08) return [0, 0, 0, 0];

  let r = 0;
  let g = 129;
  let b = 188;

  if (clamped < 0.35) {
    const u = (clamped - 0.08) / 0.27;
    r = Math.round(0 + u * 40);
    g = Math.round(129 + u * 29);
    b = Math.round(188 - u * 33);
  } else if (clamped < 0.62) {
    const u = (clamped - 0.35) / 0.27;
    r = Math.round(40 + u * 208);
    g = Math.round(158 + u * 12);
    b = Math.round(155 - u * 129);
  } else if (clamped < 0.82) {
    const u = (clamped - 0.62) / 0.2;
    r = Math.round(248 - u * 5);
    g = Math.round(170 - u * 51);
    b = Math.round(26 + u * 13);
  } else {
    const u = (clamped - 0.82) / 0.18;
    r = Math.round(243 - u * 19);
    g = Math.round(119 - u * 88);
    b = 39;
  }

  const alpha = Math.round(
    Math.min(220, (48 + clamped * 172) * Math.min(1, Math.max(0.25, masterOpacity)))
  );
  return [r, g, b, alpha];
}

export const InteractiveCurbMap: React.FC<InteractiveCurbMapProps> = ({
  isDark,
  activeWard,
  activeNeighbourhood,
  mapFocusRequest = null,
  blocks,
  alleys,
  excludedRoads,
  mapPoints,
  trafficStations = [],
  customPins,
  selectedBlockId,
  onSelectBlock,
  colorMode,
  onChangeColorMode,
  showEfficiencyHeatmap,
  onToggleEfficiencyHeatmap,
  heatmapIntensity,
  isolateCongestedOnly: isolateCongestedOnlyProp,
  onToggleIsolateCongestedOnly,
  showAlleys,
  showExcludedRoads,
  showPointMarkers,
  showTrafficStations = true,
  pinModeType,
  onAddCustomPin,
  onDeleteCustomPin,
  loading,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const heatCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const layersRef = useRef<L.LayerGroup | null>(null);
  const rendererRef = useRef<L.Canvas | null>(null);
  const lastNbhdIdRef = useRef<string | null>(null);
  const lastHandledFocusSeqRef = useRef<number>(0);
  const activeCameraTargetRef = useRef<CameraTarget | null>(null);
  const userMovedCameraRef = useRef<boolean>(false);
  const programmaticMoveRef = useRef<boolean>(false);
  const programmaticTimerRef = useRef<number | null>(null);
  const lastContainerSizeRef = useRef<{ w: number; h: number }>({ w: 0, h: 0 });
  const prevLoadingRef = useRef<boolean>(loading);

  const [zoomLevel, setZoomLevel] = useState<number>(14);
  const [baseMapStyle, setBaseMapStyle] = useState<BaseMapStyle>('osm');
  const [internalIsolateCongested, setInternalIsolateCongested] = useState<boolean>(false);
  const isolateCongestedOnly = isolateCongestedOnlyProp ?? internalIsolateCongested;
  const [overlayExpanded, setOverlayExpanded] = useState<boolean>(false);
  const [hotspotCursor, setHotspotCursor] = useState<number>(0);

  // Places sample points every ~18 metres along each street block so the heatmap highlights low-parking areas
  const heatSamples: HeatSamplePoint[] = useMemo(() => {
    const pts: HeatSamplePoint[] = [];
    for (const blk of blocks) {
      if (blk.lengthM <= 0 || blk.coords.length < 2) continue;
      const zeroStallPenalty = blk.totalDesignStalls === 0 ? 0.22 : 0;
      const congestionWeight = Math.min(
        1,
        Math.max(0.08, 1 - blk.usableEfficiencyRatio + zeroStallPenalty)
      );

      const stepCount = Math.max(2, Math.ceil(blk.lengthM / 18));
      for (let i = 0; i <= stepCount; i++) {
        const chainage = (blk.lengthM * i) / stepCount;
        const [lat, lng] = pointAlongPolyline(blk.coords, chainage);
        pts.push({
          lat,
          lng,
          congestionWeight,
          efficiencyRatio: blk.usableEfficiencyRatio,
        });
      }
    }
    return pts;
  }, [blocks]);

  // Summarizes usable curb share across the neighbourhood and ranks the 6 most congested blocks
  const efficiencySummary = useMemo(() => {
    let grossM = 0;
    let usableM = 0;
    const tierCounts = { critical: 0, constrained: 0, moderate: 0, optimal: 0 };

    for (const b of blocks) {
      grossM += b.totalGrossCurbM;
      usableM += b.totalUsableCurbM;
      tierCounts[b.congestionTier]++;
    }

    const hotspots = [...blocks]
      .filter((b) => b.lengthM >= 25)
      .sort(
        (a, b) =>
          a.usableEfficiencyRatio - b.usableEfficiencyRatio ||
          a.totalDesignStalls - b.totalDesignStalls
      )
      .slice(0, 6);

    return {
      avgEfficiencyPct: grossM > 0 ? (usableM / grossM) * 100 : 0,
      congestedCount: tierCounts.critical + tierCounts.constrained,
      tierCounts,
      hotspots,
    };
  }, [blocks]);

  useEffect(() => {
    setHotspotCursor(0);
  }, [activeNeighbourhood?.id]);

  // Draws the colour-coded curb efficiency heatmap directly over the map whenever the user pans or zooms
  const drawHeatmapOverlay = useCallback(() => {
    const map = mapRef.current;
    const canvas = heatCanvasRef.current;
    if (!map || !canvas) return;

    const size = map.getSize();
    if (size.x <= 0 || size.y <= 0) return;

    if (canvas.width !== size.x || canvas.height !== size.y) {
      canvas.width = size.x;
      canvas.height = size.y;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, size.x, size.y);

    if (!showEfficiencyHeatmap || heatSamples.length === 0) return;

    const scale = 0.5;
    const w = Math.max(1, Math.floor(size.x * scale));
    const h = Math.max(1, Math.floor(size.y * scale));

    const offscreen = document.createElement('canvas');
    offscreen.width = w;
    offscreen.height = h;
    const offCtx = offscreen.getContext('2d');
    if (!offCtx) return;

    const z = Math.round(map.getZoom());
    const baseRadiusPx =
      z <= 13 ? 16 : z === 14 ? 22 : z === 15 ? 30 : z === 16 ? 38 : 46;
    const r = Math.max(6, Math.round(baseRadiusPx * scale));

    for (const sample of heatSamples) {
      if (isolateCongestedOnly && sample.efficiencyRatio >= 0.55) continue;

      const pt = map.latLngToContainerPoint([sample.lat, sample.lng]);
      const cx = pt.x * scale;
      const cy = pt.y * scale;
      if (cx < -r || cy < -r || cx > w + r || cy > h + r) continue;

      const grad = offCtx.createRadialGradient(cx, cy, r * 0.1, cx, cy, r);
      const alphaPeak = Math.min(0.55, 0.09 + sample.congestionWeight * 0.36);
      grad.addColorStop(0, `rgba(0, 0, 0, ${alphaPeak.toFixed(3)})`);
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');

      offCtx.fillStyle = grad;
      offCtx.beginPath();
      offCtx.arc(cx, cy, r, 0, Math.PI * 2);
      offCtx.fill();
    }

    const imgData = offCtx.getImageData(0, 0, w, h);
    const data = imgData.data;

    for (let idx = 0; idx < data.length; idx += 4) {
      const rawAlpha = data[idx + 3] / 255;
      if (rawAlpha < 0.04) {
        data[idx + 3] = 0;
        continue;
      }
      const [cr, cg, cb, ca] = sampleThermalPalette(rawAlpha, heatmapIntensity);
      data[idx] = cr;
      data[idx + 1] = cg;
      data[idx + 2] = cb;
      data[idx + 3] = ca;
    }

    offCtx.putImageData(imgData, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(offscreen, 0, 0, w, h, 0, 0, size.x, size.y);
  }, [showEfficiencyHeatmap, heatSamples, heatmapIntensity, isolateCongestedOnly]);

  // Applies a street-address, neighbourhood, or block camera target after syncing Leaflet's container dimensions
  const applyCameraTarget = useCallback(
    (map: L.Map, target: CameraTarget, animate: boolean) => {
      const container = containerRef.current;
      if (container) {
        const w = container.clientWidth;
        const h = container.clientHeight;
        if (w > 0 && h > 0) {
          lastContainerSizeRef.current = { w, h };
        }
      }

      if (programmaticTimerRef.current !== null) {
        window.clearTimeout(programmaticTimerRef.current);
      }
      programmaticMoveRef.current = true;

      try {
        map.stop();
        map.invalidateSize({ pan: false, animate: false });

        if (target.kind === 'address') {
          map.setView([target.lat, target.lng], 18, {
            animate,
            duration: 0.35,
          });
        } else if (target.kind === 'neighbourhood') {
          const bounds = L.latLngBounds([
            [target.bbox.minLat, target.bbox.minLng],
            [target.bbox.maxLat, target.bbox.maxLng],
          ]);
          if (bounds.isValid()) {
            map.fitBounds(bounds, {
              padding: [36, 36],
              maxZoom: 16.5,
              animate,
              duration: 0.35,
            });
          }
        } else {
          const bounds = L.latLngBounds([
            [target.bbox.minLat, target.bbox.minLng],
            [target.bbox.maxLat, target.bbox.maxLng],
          ]);
          if (bounds.isValid()) {
            map.fitBounds(bounds, {
              padding: [60, 60],
              maxZoom: 17.5,
              animate,
              duration: 0.3,
            });
          }
        }
      } finally {
        programmaticTimerRef.current = window.setTimeout(
          () => {
            programmaticMoveRef.current = false;
            programmaticTimerRef.current = null;
          },
          animate ? 450 : 60
        );
      }
    },
    []
  );

  // Sets up the base Edmonton street map once when the screen loads
  useEffect(() => {
    const container = containerRef.current;
    if (!container || mapRef.current) return;

    const canvasRenderer = L.canvas({ padding: 0.5 });
    rendererRef.current = canvasRenderer;

    const map = L.map(container, {
      center: [53.526, -113.495],
      zoom: 14,
      zoomSnap: 0.5,
      zoomDelta: 0.5,
      zoomControl: false,
      preferCanvas: true,
    });

    L.control.zoom({ position: 'topright' }).addTo(map);

    const group = L.layerGroup().addTo(map);
    layersRef.current = group;
    mapRef.current = map;
    lastContainerSizeRef.current = {
      w: container.clientWidth,
      h: container.clientHeight,
    };

    map.on('zoomend', () => {
      setZoomLevel(map.getZoom());
    });
    map.on('dragstart', () => {
      userMovedCameraRef.current = true;
    });
    map.on('zoomstart', () => {
      if (!programmaticMoveRef.current) {
        userMovedCameraRef.current = true;
      }
    });

    const handleWheel = () => {
      userMovedCameraRef.current = true;
    };
    container.addEventListener('wheel', handleWheel, { passive: true });

    const resizeObserver = new ResizeObserver(() => {
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w <= 0 || h <= 0) return;

      const prev = lastContainerSizeRef.current;
      if (Math.abs(w - prev.w) < 2 && Math.abs(h - prev.h) < 2) return;

      lastContainerSizeRef.current = { w, h };
      const target = activeCameraTargetRef.current;
      if (target && !userMovedCameraRef.current) {
        applyCameraTarget(map, target, false);
      } else {
        map.invalidateSize({ pan: false, animate: false });
      }
    });
    resizeObserver.observe(container);

    return () => {
      if (programmaticTimerRef.current !== null) {
        window.clearTimeout(programmaticTimerRef.current);
      }
      container.removeEventListener('wheel', handleWheel);
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      layersRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Switches background map tiles cleanly between OpenStreetMap Open Map Data and Light/Dark CARTO basemaps
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
      tileLayerRef.current = null;
    }

    const nextLayer =
      baseMapStyle === 'osm'
        ? L.tileLayer(OSM_TILE_URL, {
            attribution:
              '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors · City of Edmonton Open Data',
            maxNativeZoom: 19,
            maxZoom: 20,
          })
        : L.tileLayer(isDark ? DARK_TILE_URL : LIGHT_TILE_URL, {
            attribution:
              '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a> · City of Edmonton Open Data',
            subdomains: 'abcd',
            maxZoom: 20,
          });

    nextLayer.addTo(map);
    nextLayer.bringToBack();
    tileLayerRef.current = nextLayer;
  }, [baseMapStyle, isDark]);

  // Redraws the heatmap smoothly whenever the map moves or resizes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    drawHeatmapOverlay();
    const syncHandler = () => drawHeatmapOverlay();

    map.on('move', syncHandler);
    map.on('moveend', syncHandler);
    map.on('zoomend', syncHandler);
    map.on('resize', syncHandler);

    return () => {
      map.off('move', syncHandler);
      map.off('moveend', syncHandler);
      map.off('zoomend', syncHandler);
      map.off('resize', syncHandler);
    };
  }, [drawHeatmapOverlay]);

  // Lets citizens tap the map to place a custom parking restriction pin when pin mode is active
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const container = map.getContainer();
    container.style.cursor = pinModeType ? 'crosshair' : '';

    const handleClick = (e: L.LeafletMouseEvent) => {
      if (pinModeType) {
        onAddCustomPin(e.latlng.lat, e.latlng.lng, pinModeType);
      }
    };

    map.on('click', handleClick);
    return () => {
      map.off('click', handleClick);
      container.style.cursor = '';
    };
  }, [pinModeType, onAddCustomPin]);

  // Zooms to and centers the selected street address (zoom 18), neighbourhood boundary, or inspected block
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (mapFocusRequest && lastHandledFocusSeqRef.current !== mapFocusRequest.seq) {
      if (
        mapFocusRequest.kind === 'address' &&
        mapFocusRequest.lat !== undefined &&
        mapFocusRequest.lng !== undefined
      ) {
        lastHandledFocusSeqRef.current = mapFocusRequest.seq;
        if (activeNeighbourhood) {
          lastNbhdIdRef.current = activeNeighbourhood.id;
        }
        const target: CameraTarget = {
          kind: 'address',
          lat: mapFocusRequest.lat,
          lng: mapFocusRequest.lng,
        };
        userMovedCameraRef.current = false;
        activeCameraTargetRef.current = target;
        applyCameraTarget(map, target, true);
        return;
      }

      if (mapFocusRequest.kind === 'neighbourhood') {
        const bbox = mapFocusRequest.bbox || activeNeighbourhood?.bbox;
        if (bbox) {
          lastHandledFocusSeqRef.current = mapFocusRequest.seq;
          if (activeNeighbourhood) {
            lastNbhdIdRef.current = activeNeighbourhood.id;
          }
          const target: CameraTarget = { kind: 'neighbourhood', bbox };
          userMovedCameraRef.current = false;
          activeCameraTargetRef.current = target;
          applyCameraTarget(map, target, true);
          return;
        }
      }

      if (mapFocusRequest.kind === 'block' && mapFocusRequest.blockId) {
        const blk = blocks.find((b) => b.id === mapFocusRequest.blockId);
        if (blk && blk.coords.length >= 2) {
          lastHandledFocusSeqRef.current = mapFocusRequest.seq;
          if (activeNeighbourhood) {
            lastNbhdIdRef.current = activeNeighbourhood.id;
          }
          const b = L.latLngBounds(blk.coords);
          const target: CameraTarget = {
            kind: 'block',
            bbox: {
              minLat: b.getSouth(),
              maxLat: b.getNorth(),
              minLng: b.getWest(),
              maxLng: b.getEast(),
            },
          };
          userMovedCameraRef.current = false;
          activeCameraTargetRef.current = target;
          applyCameraTarget(map, target, true);
          return;
        }
      }
    }

    if (activeNeighbourhood && lastNbhdIdRef.current !== activeNeighbourhood.id) {
      lastNbhdIdRef.current = activeNeighbourhood.id;
      const target: CameraTarget = {
        kind: 'neighbourhood',
        bbox: activeNeighbourhood.bbox,
      };
      userMovedCameraRef.current = false;
      activeCameraTargetRef.current = target;
      applyCameraTarget(map, target, true);
    }
  }, [activeNeighbourhood, mapFocusRequest, blocks, applyCameraTarget]);

  // Re-centers the active street address or neighbourhood once street data finishes loading and layout height settles
  useEffect(() => {
    const wasLoading = prevLoadingRef.current;
    prevLoadingRef.current = loading;
    if (wasLoading && !loading) {
      const rafId = window.requestAnimationFrame(() => {
        const map = mapRef.current;
        const target = activeCameraTargetRef.current;
        if (map && target && !userMovedCameraRef.current) {
          applyCameraTarget(map, target, false);
        }
      });
      return () => window.cancelAnimationFrame(rafId);
    }
  }, [loading, applyCameraTarget]);

  // Draws ward boundaries, neighbourhood boundaries, alleys, street blocks, and restriction pins
  useEffect(() => {
    const group = layersRef.current;
    const renderer = rendererRef.current;
    if (!group || !renderer) return;

    group.clearLayers();

    // 1. Ward boundary outline
    if (activeWard && activeWard.rings.length > 0) {
      for (const ring of activeWard.rings) {
        L.polygon(ring, {
          renderer,
          color: '#839899',
          weight: 1,
          dashArray: '4 4',
          fillOpacity: 0,
          interactive: false,
        }).addTo(group);
      }
    }

    // 2. Selected Neighbourhood boundary (Edmonton Blue in Light Mode, Digital Blue in Dark Mode)
    if (activeNeighbourhood && activeNeighbourhood.rings.length > 0) {
      const nbhdStroke = isDark ? '#0098D5' : '#005087';
      for (const ring of activeNeighbourhood.rings) {
        L.polygon(ring, {
          renderer,
          color: nbhdStroke,
          weight: 2,
          dashArray: '6 4',
          fillColor: nbhdStroke,
          fillOpacity: isDark ? 0.05 : 0.02,
          interactive: false,
        }).addTo(group);
      }
    }

    // 3. Roads faster than 40 km/h (excluded from residential curb inventory)
    if (showExcludedRoads) {
      for (const ex of excludedRoads) {
        const line = L.polyline(ex.coords, {
          renderer,
          color: isDark ? '#839899' : '#C7D0D4',
          weight: 3,
          opacity: 0.85,
        });
        line.bindTooltip(
          `<div class="font-sans">
            <div class="font-semibold text-white">${escapeHtml(ex.streetName)}</div>
            <div class="text-[#ECEFF0] text-[11px]">Excluded · ${escapeHtml(ex.reason)}</div>
          </div>`,
          { sticky: true, className: 'curb-tooltip' }
        );
        line.addTo(group);
      }
    }

    // 4. Residential alleys (0 legal curbside parking spaces)
    if (showAlleys) {
      for (const alley of alleys) {
        const line = L.polyline(alley.coords, {
          renderer,
          color: isDark ? '#839899' : '#6D3B7D',
          weight: 1.75,
          dashArray: '3 4',
          opacity: isDark ? 0.7 : 0.55,
        });
        line.bindTooltip(
          `<div class="font-sans">
            <div class="font-semibold text-white">Residential Alley</div>
            <div class="text-[#ECEFF0] text-[11px]">0 curbside spaces · Rear garage &amp; pad access (${alley.lengthM.toFixed(0)}m)</div>
          </div>`,
          { sticky: true, className: 'curb-tooltip' }
        );
        line.addTo(group);
      }
    }

    // 5. Eligible 40 km/h and under residential, collector, and service blocks
    for (const blk of blocks) {
      const isSelected = blk.id === selectedBlockId;
      const isCongested = blk.usableEfficiencyRatio < 0.55 || blk.totalDesignStalls === 0;
      const dimmedByFilter = isolateCongestedOnly && !isCongested && !isSelected;

      let strokeColor = '#027648';
      if (colorMode === 'efficiency') {
        strokeColor = EFFICIENCY_TIER_META[blk.congestionTier].colorHex;
      } else if (colorMode === 'typology') {
        strokeColor = blk.hasRearAlley ? (isDark ? '#0098D5' : '#005087') : '#F37727';
      } else if (colorMode === 'renyi_loss') {
        const lossRatio =
          blk.totalDesignStalls > 0
            ? (blk.totalDesignStalls - blk.totalConservativeStalls) / blk.totalDesignStalls
            : 0;
        strokeColor =
          blk.totalDesignStalls === 0
            ? '#E01F27'
            : lossRatio >= 0.42
            ? '#F37727'
            : '#027648';
      } else {
        const stallsPer100m =
          blk.lengthM > 0 ? (blk.totalDesignStalls / blk.lengthM) * 100 : 0;
        if (blk.totalDesignStalls === 0) strokeColor = '#E01F27';
        else if (stallsPer100m < 10) strokeColor = '#F37727';
        else if (stallsPer100m < 18) strokeColor = '#0081BC';
        else strokeColor = '#027648';
      }

      // Outer contrast halo around the selected street block
      if (isSelected) {
        L.polyline(blk.coords, {
          renderer,
          color: isDark ? '#FFFFFF' : '#193A5A',
          weight: 11,
          opacity: isDark ? 0.38 : 0.28,
          interactive: false,
        }).addTo(group);
      }

      const effPct = (blk.usableEfficiencyRatio * 100).toFixed(1);
      const tierInfo = EFFICIENCY_TIER_META[blk.congestionTier];

      const baseLine = L.polyline(blk.coords, {
        renderer,
        color: isSelected ? (isDark ? '#F9D41B' : '#193A5A') : strokeColor,
        weight: isSelected ? 5.5 : isCongested && colorMode === 'efficiency' ? 4.75 : 4,
        opacity: dimmedByFilter ? 0.18 : isSelected ? 1 : 0.92,
      });

      const winterLossHtml =
        blk.winterCurbLossM > 0.05
          ? `<div class="pt-1 mt-1 border-t border-white/20 font-mono text-[11px] flex items-center justify-between text-[#BAE6FD]">
              <span>Winter Snow Loss:</span>
              <span class="font-semibold">−${blk.winterCurbLossM.toFixed(1)}m (−${blk.winterStallLoss} 7m spaces)</span>
            </div>`
          : '';

      const trafficHtml = blk.trafficVolume
        ? `<div class="pt-1 mt-1 border-t border-white/20 font-mono text-[11px] flex items-center justify-between text-[#FDE68A]">
            <span>Weekday Traffic:</span>
            <span class="font-semibold">${blk.trafficVolume.avgWeekdayVolume.toLocaleString()} cars/day (${
            blk.trafficVolume.matchType === 'direct' ? 'Direct' : 'Street Avg'
          })</span>
          </div>`
        : `<div class="pt-1 mt-1 border-t border-white/20 font-mono text-[11px] flex items-center justify-between text-[#CBD5E1]">
            <span>Weekday Traffic:</span>
            <span>No counter</span>
          </div>`;

      baseLine.bindTooltip(
        `<div class="font-sans min-w-[235px]">
          <div class="font-semibold text-white">${escapeHtml(blk.streetName)} · ${escapeHtml(blk.blockLabel)}</div>
          <div class="text-[#ECEFF0] text-[11px] mb-1.5">${escapeHtml(blk.roadClassCategory)} · ${blk.speedLimitKmh} km/h · ${
          blk.hasRearAlley ? 'Back Alley Homes' : 'Front Driveway Homes'
        }</div>
          <div class="py-1 border-t border-white/20 font-mono text-[11px] flex items-center justify-between">
            <span>Usable Curb Share:</span>
            <span class="font-semibold text-white">${effPct}% (${blk.totalUsableCurbM.toFixed(0)}m / ${blk.totalGrossCurbM.toFixed(0)}m)</span>
          </div>
          <div class="text-[11px] text-[#ECEFF0] pb-1">${tierInfo.label}</div>
          <div class="grid grid-cols-2 gap-2 pt-1 border-t border-white/20 font-mono text-[11px]">
            <div><span class="text-[#D8EBCF] font-semibold">${blk.totalDesignStalls}</span> On Paper (7m)</div>
            <div><span class="text-[#F9D41B] font-semibold">${blk.totalConservativeStalls}</span> Everyday (10.5m)</div>
          </div>
          ${trafficHtml}
          ${winterLossHtml}
        </div>`,
        { sticky: true, className: 'curb-tooltip' }
      );

      baseLine.on('click', (ev) => {
        if (!pinModeType) {
          L.DomEvent.stopPropagation(ev);
          onSelectBlock(blk.id);
        }
      });

      baseLine.addTo(group);

      // Draws left and right curb islands and red no-parking buffers when zoomed in or selected
      if ((isSelected || zoomLevel >= 16) && !dimmedByFilter) {
        const latOffset = zoomLevel >= 17 ? 4.5 : 3.8;

        for (const curb of [blk.leftCurb, blk.rightCurb]) {
          const sideSign = curb.side === 'left' ? latOffset : -latOffset;

          for (const isl of curb.usableIslands) {
            const sub = slicePolylineMetres(blk.coords, isl.startM, isl.endM, sideSign);
            if (sub.length >= 2) {
              const p = L.polyline(sub, {
                renderer,
                color: isl.designStalls7m > 0 ? '#027648' : '#F37727',
                weight: isSelected ? 4 : 2.75,
                opacity: 0.95,
              });
              p.bindTooltip(
                `<div class="font-sans">
                  <div class="font-semibold text-white">${curb.compassLabel} · Legal Curb Pocket</div>
                  <div class="font-mono text-[11px] text-[#D8EBCF]">${isl.lengthM.toFixed(1)}m usable · ${
                  isl.designStalls7m
                } on paper (7m) / ${isl.conservativeStalls10_5m} everyday</div>
                </div>`,
                { sticky: true, className: 'curb-tooltip' }
              );
              p.on('click', (ev) => {
                if (!pinModeType) {
                  L.DomEvent.stopPropagation(ev);
                  onSelectBlock(blk.id);
                }
              });
              p.addTo(group);
            }
          }

          for (const rest of curb.unionedRestrictions) {
            const sub = slicePolylineMetres(blk.coords, rest.startM, rest.endM, sideSign);
            if (sub.length >= 2) {
              const p = L.polyline(sub, {
                renderer,
                color: '#E01F27',
                weight: isSelected ? 4 : 2.5,
                opacity: 0.88,
              });
              p.bindTooltip(
                `<div class="font-sans">
                  <div class="font-semibold text-[#F9D41B]">${escapeHtml(curb.compassLabel)} · No Parking (${rest.lengthM.toFixed(1)}m)</div>
                  <div class="text-[11px] text-white">${escapeHtml(rest.labels.join(' + '))}</div>
                </div>`,
                { sticky: true, className: 'curb-tooltip' }
              );
              p.on('click', (ev) => {
                if (!pinModeType) {
                  L.DomEvent.stopPropagation(ev);
                  onSelectBlock(blk.id);
                }
              });
              p.addTo(group);
            }
          }
        }
      }
    }

    // 6. Mapped fire hydrants, ETS bus stops, and parking zone markers
    if (showPointMarkers && zoomLevel >= 14) {
      for (const pt of mapPoints) {
        if (pt.type === 'intersection' || pt.type === 'parcel') continue;
        const meta = RESTRICTION_META[pt.type];
        if (!meta) continue;

        const marker = L.circleMarker([pt.lat, pt.lng], {
          renderer,
          radius: zoomLevel >= 16 ? 4.5 : 3.2,
          color: isDark ? '#0E2730' : '#FFFFFF',
          weight: 1,
          fillColor: meta.colorHex,
          fillOpacity: 0.94,
        });
        marker.bindTooltip(
          `<div class="font-sans">
            <div class="font-semibold text-white">${escapeHtml(pt.label)}</div>
            <div class="text-[11px] text-[#ECEFF0]">${escapeHtml(meta.bylawRule)} · ${escapeHtml(pt.sourceDataset)}</div>
          </div>`,
          { className: 'curb-tooltip' }
        );
        marker.addTo(group);
      }
    }

    // 6b. City of Edmonton AAWDT Traffic Count Stations (b58q-nxjr)
    if (showTrafficStations && zoomLevel >= 14) {
      for (const st of trafficStations) {
        const marker = L.circleMarker([st.lat, st.lng], {
          renderer,
          radius: zoomLevel >= 16 ? 5.5 : 4.2,
          color: '#062B49',
          weight: 1.5,
          fillColor: '#F9D41B',
          fillOpacity: 0.95,
        });
        marker.bindTooltip(
          `<div class="font-sans">
            <div class="font-semibold text-[#F9D41B]">${st.averageDailyVolume.toLocaleString()} cars/day (Weekday Avg · ${st.year})</div>
            <div class="text-[11px] text-white">${escapeHtml(st.siteName)}</div>
            <div class="text-[11px] text-[#ECEFF0]">Counter #${escapeHtml(st.siteNumber)} · City Open Data</div>
          </div>`,
          { className: 'curb-tooltip' }
        );
        if (st.matchedBlockId) {
          const targetId = st.matchedBlockId;
          marker.on('click', (ev) => {
            if (!pinModeType) {
              L.DomEvent.stopPropagation(ev);
              onSelectBlock(targetId);
            }
          });
        }
        marker.addTo(group);
      }
    }

    // 7. Citizen-placed or uploaded custom parking restriction pins
    for (const pin of customPins) {
      const meta = RESTRICTION_META[pin.type];
      const safeId = escapeHtml(pin.id);
      const marker = L.circleMarker([pin.lat, pin.lng], {
        renderer,
        radius: 6.5,
        color: isDark ? '#FFFFFF' : '#193A5A',
        weight: 2,
        fillColor: meta.colorHex,
        fillOpacity: 1,
      });
      marker.bindPopup(
        `<div class="font-sans text-xs">
          <div class="font-bold mb-0.5">${escapeHtml(pin.label)}</div>
          <div class="opacity-85 mb-2">${escapeHtml(meta.bylawRule)}</div>
          <button id="del-pin-${safeId}" class="px-3 py-1.5 min-h-[36px] bg-[#E01F27] text-white rounded text-xs font-semibold hover:opacity-90 cursor-pointer">
            Remove Custom Pin
          </button>
        </div>`
      );
      marker.on('popupopen', () => {
        const btn = document.getElementById(`del-pin-${safeId}`);
        if (btn) {
          btn.onclick = () => {
            onDeleteCustomPin(pin.id);
            mapRef.current?.closePopup();
          };
        }
      });
      marker.addTo(group);
    }

    // 8. Searched street address marker
    if (
      mapFocusRequest?.kind === 'address' &&
      mapFocusRequest.lat !== undefined &&
      mapFocusRequest.lng !== undefined
    ) {
      const addrMarker = L.circleMarker([mapFocusRequest.lat, mapFocusRequest.lng], {
        renderer,
        radius: 8,
        color: '#FFFFFF',
        weight: 2.5,
        fillColor: '#005087',
        fillOpacity: 1,
      });
      if (mapFocusRequest.addressLabel) {
        addrMarker.bindTooltip(
          `<div class="font-sans text-xs font-bold text-white">${escapeHtml(
            mapFocusRequest.addressLabel
          )}</div>`,
          { permanent: true, direction: 'top', offset: [0, -8], className: 'curb-tooltip' }
        );
      }
      addrMarker.addTo(group);
    }
  }, [
    isDark,
    activeWard,
    activeNeighbourhood,
    mapFocusRequest,
    blocks,
    alleys,
    excludedRoads,
    mapPoints,
    trafficStations,
    customPins,
    selectedBlockId,
    colorMode,
    isolateCongestedOnly,
    showAlleys,
    showExcludedRoads,
    showPointMarkers,
    showTrafficStations,
    zoomLevel,
    pinModeType,
    onSelectBlock,
    onDeleteCustomPin,
  ]);

  // Steps between the most congested street blocks using single clicks (WCAG 2.2 SC 2.5.7)
  const handleCycleHotspot = (delta: number) => {
    const list = efficiencySummary.hotspots;
    if (list.length === 0) return;
    const nextIdx = (hotspotCursor + delta + list.length) % list.length;
    setHotspotCursor(nextIdx);
    const target = list[nextIdx];
    onSelectBlock(target.id);
    if (mapRef.current && target.coords.length >= 2) {
      userMovedCameraRef.current = true;
      mapRef.current.fitBounds(L.latLngBounds(target.coords), {
        padding: [60, 60],
        maxZoom: 17,
        animate: true,
        duration: 0.25,
      });
    }
  };

  return (
    <div className="relative w-full h-full min-h-[400px] bg-[#ECEFF0] dark:bg-[#0E2730] overflow-hidden">
      {/* Base Leaflet Map Canvas */}
      <div ref={containerRef} className="w-full h-full z-0" />

      {/* Synchronized 2D HTML5 Canvas Curb Efficiency Heatmap Layer */}
      <canvas
        ref={heatCanvasRef}
        aria-hidden="true"
        className={`absolute inset-0 pointer-events-none z-[250] transition-opacity duration-200 ${
          showEfficiencyHeatmap ? 'opacity-100' : 'opacity-0'
        }`}
      />

      {/* Background Map Selector (Open Map Data vs. Minimal Theme Basemap) */}
      <div
        role="group"
        aria-label="Background map style"
        className="absolute top-3 right-14 z-[450] inline-flex items-center p-0.5 bg-white dark:bg-[#193A5A] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md shadow-md text-[11px]"
      >
        <button
          type="button"
          aria-pressed={baseMapStyle === 'osm'}
          onClick={() => setBaseMapStyle('osm')}
          className={`min-h-[30px] px-2.5 py-1 rounded font-semibold transition-colors whitespace-nowrap cursor-pointer ${
            baseMapStyle === 'osm'
              ? 'bg-[#005087] text-white'
              : 'text-[#0E2730] dark:text-[#F4F2F1] hover:bg-[#ECEFF0] dark:hover:bg-[#0E2730]'
          }`}
        >
          Open Map
        </button>
        <button
          type="button"
          aria-pressed={baseMapStyle === 'theme'}
          onClick={() => setBaseMapStyle('theme')}
          className={`min-h-[30px] px-2.5 py-1 rounded font-semibold transition-colors whitespace-nowrap cursor-pointer ${
            baseMapStyle === 'theme'
              ? 'bg-[#005087] text-white'
              : 'text-[#0E2730] dark:text-[#F4F2F1] hover:bg-[#ECEFF0] dark:hover:bg-[#0E2730]'
          }`}
        >
          Minimal
        </button>
      </div>

      {/* Active Pin Placement Banner */}
      {pinModeType && (
        <div
          role="status"
          className="absolute top-3 left-3 z-[500] bg-[#005087] text-white border border-white/30 px-3.5 py-2.5 rounded-md text-xs shadow-md flex items-center gap-2"
        >
          <span className="font-semibold">
            Tap or click any street curb to add: {RESTRICTION_META[pinModeType].label}
          </span>
        </div>
      )}

      {/* Curb Tightness Overlay Panel */}
      {!pinModeType && blocks.length > 0 && (
        <section
          aria-label="Curb Tightness Map Controls"
          className="absolute top-3 left-3 z-[450] bg-white dark:bg-[#193A5A] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md shadow-md w-[292px] sm:w-[336px] text-xs text-[#0E2730] dark:text-[#F4F2F1]"
        >
          <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-[#DDE3E6] dark:border-[#1F4480]">
            <div className="flex items-center gap-1.5 font-bold text-[#193A5A] dark:text-white">
              <Flame className="w-4 h-4 text-[#E01F27] dark:text-[#F8AA1A] shrink-0" aria-hidden="true" />
              <span>Curb Tightness Map</span>
            </div>

            <div className="flex items-center gap-1.5">
              {onToggleEfficiencyHeatmap && (
                <button
                  type="button"
                  aria-pressed={showEfficiencyHeatmap}
                  onClick={() => {
                    const next = !showEfficiencyHeatmap;
                    onToggleEfficiencyHeatmap(next);
                    if (next && onChangeColorMode && colorMode !== 'efficiency') {
                      onChangeColorMode('efficiency');
                    }
                  }}
                  className={`min-h-[32px] px-2.5 py-1 rounded text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    showEfficiencyHeatmap
                      ? 'bg-[#005087] text-white border border-[#0081BC]'
                      : 'bg-[#ECEFF0] dark:bg-[#0E2730] text-[#0E2730] dark:text-[#F4F2F1] border border-[#C7D0D4] dark:border-[#1F4480] hover:bg-[#DDE3E6] dark:hover:bg-[#1F4480]'
                  }`}
                >
                  {showEfficiencyHeatmap ? 'Heatmap On' : 'Heatmap Off'}
                </button>
              )}

              <button
                type="button"
                aria-expanded={overlayExpanded}
                onClick={() => setOverlayExpanded((v) => !v)}
                className="min-h-[32px] min-w-[44px] px-2 py-1 rounded text-[11px] text-[#005087] dark:text-[#D3ECEF] hover:bg-[#ECEFF0] dark:hover:bg-[#0E2730] font-semibold cursor-pointer"
              >
                {overlayExpanded ? 'Hide' : 'Show'}
              </button>
            </div>
          </div>

          {overlayExpanded && (
            <div className="p-3 space-y-2.5">
              {/* Neighbourhood Usable Share + Tight Block Isolation Button */}
              <div className="flex items-center justify-between gap-2">
                <div className="font-mono tabular-nums">
                  <span className="font-sans text-[11px] text-[#193A5A] dark:text-[#D3ECEF]">
                    Usable Curb:{' '}
                  </span>
                  <strong className="text-sm text-[#0E2730] dark:text-white">
                    {efficiencySummary.avgEfficiencyPct.toFixed(1)}%
                  </strong>
                </div>

                <button
                  type="button"
                  aria-pressed={isolateCongestedOnly}
                  onClick={() => {
                    const nextVal = !isolateCongestedOnly;
                    setInternalIsolateCongested(nextVal);
                    onToggleIsolateCongestedOnly?.(nextVal);
                    if (onChangeColorMode) onChangeColorMode('efficiency');
                  }}
                  className={`min-h-[32px] px-2.5 py-1 rounded border text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    isolateCongestedOnly
                      ? 'bg-[#89231D] text-white border-[#ED2D2C]'
                      : 'bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-[#F4F2F1] border-[#C7D0D4] dark:border-[#1F4480] hover:bg-[#ECEFF0] dark:hover:bg-[#1F4480]'
                  }`}
                >
                  {isolateCongestedOnly
                    ? `Only Tight (${efficiencySummary.congestedCount})`
                    : `Tight Blocks (${efficiencySummary.congestedCount})`}
                </button>
              </div>

              {/* 4-Band Efficiency Legend Scale */}
              <div className="space-y-1">
                <div
                  aria-hidden="true"
                  className="h-2.5 w-full rounded-xs overflow-hidden flex border border-[#C7D0D4] dark:border-[#1F4480]"
                >
                  <div className="w-1/4 bg-[#E01F27]" title="0–34% Usable (Very Tight)" />
                  <div className="w-1/4 bg-[#F37727]" title="35–54% Usable (Busy)" />
                  <div className="w-1/4 bg-[#0081BC]" title="55–74% Usable (Moderate)" />
                  <div className="w-1/4 bg-[#027648]" title="75–100% Usable (Roomy)" />
                </div>
                <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-[#193A5A] dark:text-[#ECEFF0]">
                  <span>0% Tight</span>
                  <span>35%</span>
                  <span>55%</span>
                  <span>75%</span>
                  <span>100% Roomy</span>
                </div>
              </div>

              {/* Single-Pointer Hotspot Stepper (WCAG 2.2 SC 2.5.7) */}
              {efficiencySummary.hotspots.length > 0 && (
                <div className="pt-2 border-t border-[#DDE3E6] dark:border-[#1F4480] space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-[#193A5A] dark:text-white">
                      Tightest Blocks ({hotspotCursor + 1}/{efficiencySummary.hotspots.length})
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleCycleHotspot(-1)}
                        aria-label="Inspect previous congested street block"
                        className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded border border-[#C7D0D4] dark:border-[#1F4480] bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-[#F4F2F1] hover:bg-[#ECEFF0] dark:hover:bg-[#1F4480] cursor-pointer"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCycleHotspot(1)}
                        aria-label="Inspect next congested street block"
                        className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded border border-[#C7D0D4] dark:border-[#1F4480] bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-[#F4F2F1] hover:bg-[#ECEFF0] dark:hover:bg-[#1F4480] cursor-pointer"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1 max-h-32 overflow-y-auto pr-0.5">
                    {efficiencySummary.hotspots.slice(0, 3).map((hb, idx) => {
                      const active = hb.id === selectedBlockId;
                      return (
                        <button
                          key={hb.id}
                          type="button"
                          onClick={() => {
                            setHotspotCursor(idx);
                            onSelectBlock(hb.id);
                            if (mapRef.current && hb.coords.length >= 2) {
                              userMovedCameraRef.current = true;
                              mapRef.current.fitBounds(L.latLngBounds(hb.coords), {
                                padding: [60, 60],
                                maxZoom: 17,
                                animate: true,
                                duration: 0.25,
                              });
                            }
                          }}
                          className={`w-full text-left px-2.5 py-1.5 min-h-[32px] rounded flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#005087] text-white font-semibold'
                              : 'bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-[#F4F2F1] hover:bg-[#ECEFF0] dark:hover:bg-[#1F4480]'
                          }`}
                        >
                          <span className="truncate font-medium">
                            {hb.streetAbbrev} · {hb.blockLabel}
                          </span>
                          <span className="font-mono tabular-nums text-[11px] shrink-0">
                            {(hb.usableEfficiencyRatio * 100).toFixed(0)}% ({hb.totalDesignStalls} cars)
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Live Open Data Loading Status */}
      {loading && (
        <div
          role="status"
          aria-live="polite"
          className="absolute top-3 left-1/2 -translate-x-1/2 z-[500] bg-white dark:bg-[#193A5A] border border-[#C7D0D4] dark:border-[#0081BC] px-4 py-2 rounded-md text-xs font-semibold text-[#0E2730] dark:text-white shadow-md"
        >
          Loading City of Edmonton Open Data streets…
        </div>
      )}

      {/* Accessible Map Legend */}
      <div className="absolute bottom-3 left-3 z-[400] bg-white dark:bg-[#193A5A] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md px-3 py-2 text-[11px] text-[#0E2730] dark:text-[#F4F2F1] shadow-md max-w-[430px]">
        {colorMode === 'efficiency' ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-1 bg-[#E01F27] inline-block" aria-hidden="true" />
              <span>&lt;35% Very Tight ({efficiencySummary.tierCounts.critical})</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-1 bg-[#F37727] inline-block" aria-hidden="true" />
              <span>35–54% Busy ({efficiencySummary.tierCounts.constrained})</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-1 bg-[#0081BC] inline-block" aria-hidden="true" />
              <span>55–74% Moderate ({efficiencySummary.tierCounts.moderate})</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-1 bg-[#027648] inline-block" aria-hidden="true" />
              <span>≥75% Roomy ({efficiencySummary.tierCounts.optimal})</span>
            </span>
          </div>
        ) : colorMode === 'typology' ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-1 bg-[#005087] dark:bg-[#0098D5] inline-block" aria-hidden="true" />
              <span>Back Alley Street</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-1 bg-[#F37727] inline-block" aria-hidden="true" />
              <span>Front Driveway Street</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-0 border-t border-dashed border-[#6D3B7D] dark:border-[#839899] inline-block" aria-hidden="true" />
              <span>Alley (0 Spaces)</span>
            </span>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="inline-flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-[#005087] dark:text-[#0098D5]" aria-hidden="true" />
              <span>
                Mode: {colorMode === 'capacity' ? 'Spaces per 100m' : 'Everyday Fit Loss'}
              </span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-1 bg-[#027648] inline-block" aria-hidden="true" />
              <span>More Room</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-1 bg-[#F37727] inline-block" aria-hidden="true" />
              <span>Limited</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-1 bg-[#E01F27] inline-block" aria-hidden="true" />
              <span>0 Spaces</span>
            </span>
          </div>
        )}
        <div className="text-[11px] text-[#193A5A] dark:text-[#D3ECEF] mt-1">
          Click any street block or zoom in (16+) to see parking pockets on both sides.
        </div>
      </div>
    </div>
  );
};
