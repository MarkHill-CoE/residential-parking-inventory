import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { Layers, Loader2 } from 'lucide-react';
import type {
  EparkBufferPolygon,
  EvaluatedNeighbourhoodPressure,
  LayerToggleState,
  ModelParameters,
  NeighbourhoodPressureDetailPayload,
  SeasonalSimulationMode,
  Three11SeverityFilter,
} from '../../types/pressureExplorer';

interface PressureMapPanelProps {
  isDark: boolean;
  evaluatedList: EvaluatedNeighbourhoodPressure[];
  epark350mPolygons: EparkBufferPolygon[];
  selectedNbhd: EvaluatedNeighbourhoodPressure | null;
  detail: NeighbourhoodPressureDetailPayload | null;
  loadingDetail: boolean;
  layerToggles: LayerToggleState;
  severityFilter: Three11SeverityFilter;
  seasonalMode: SeasonalSimulationMode;
  modelParams: ModelParameters;
  onSelectNeighbourhood: (nbhdId: string) => void;
}

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function choroplethColor(score: number): string {
  if (score >= 75) return '#DC2626';
  if (score >= 58) return '#EA580C';
  if (score >= 42) return '#D97706';
  if (score >= 26) return '#0284C7';
  return '#0D9488';
}

function createPinSvgIcon(fill: string, stroke: string, size = 18): L.DivIcon {
  const h = Math.round(size * 1.28);
  return L.divIcon({
    className: '',
    iconSize: [size, h],
    iconAnchor: [Math.round(size / 2), h],
    popupAnchor: [0, -h + 2],
    html: `<svg width="${size}" height="${h}" viewBox="0 0 20 26" xmlns="http://www.w3.org/2000/svg" style="display:block;filter:drop-shadow(0 1px 2px rgba(0,0,0,0.35));">
      <path d="M10 1C5.03 1 1 5.03 1 10c0 6.4 9 14.8 9 14.8S19 16.4 19 10c0-4.97-4.03-9-9-9z" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>
      <circle cx="10" cy="9.8" r="3.4" fill="#FFFFFF"/>
    </svg>`,
  });
}

function createTriangleSvgIcon(fill: string, stroke: string, size = 15): L.DivIcon {
  return L.divIcon({
    className: '',
    iconSize: [size, size],
    iconAnchor: [Math.round(size / 2), Math.round(size / 2)],
    popupAnchor: [0, -Math.round(size / 2)],
    html: `<svg width="${size}" height="${size}" viewBox="0 0 18 18" xmlns="http://www.w3.org/2000/svg" style="display:block;filter:drop-shadow(0 1px 2px rgba(0,0,0,0.32));">
      <polygon points="9,1.5 16.8,16 1.2,16" fill="${fill}" stroke="${stroke}" stroke-width="1.6" stroke-linejoin="round"/>
    </svg>`,
  });
}

function createSquareSvgIcon(fill: string, stroke: string, size = 13): L.DivIcon {
  return L.divIcon({
    className: '',
    iconSize: [size, size],
    iconAnchor: [Math.round(size / 2), Math.round(size / 2)],
    popupAnchor: [0, -Math.round(size / 2)],
    html: `<svg width="${size}" height="${size}" viewBox="0 0 16 16" xmlns="http://www.w3.org/2000/svg" style="display:block;filter:drop-shadow(0 1px 2px rgba(0,0,0,0.32));">
      <rect x="1.8" y="1.8" width="12.4" height="12.4" rx="2" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>
    </svg>`,
  });
}

function createDotSvgIcon(fill: string, stroke: string, size = 10): L.DivIcon {
  return L.divIcon({
    className: '',
    iconSize: [size, size],
    iconAnchor: [Math.round(size / 2), Math.round(size / 2)],
    popupAnchor: [0, -Math.round(size / 2)],
    html: `<svg width="${size}" height="${size}" viewBox="0 0 12 12" xmlns="http://www.w3.org/2000/svg" style="display:block;">
      <circle cx="6" cy="6" r="4.6" fill="${fill}" stroke="${stroke}" stroke-width="1.3"/>
    </svg>`,
  });
}

export const PressureMapPanel: React.FC<PressureMapPanelProps> = ({
  isDark,
  evaluatedList,
  epark350mPolygons,
  selectedNbhd,
  detail,
  loadingDetail,
  layerToggles,
  severityFilter,
  seasonalMode,
  modelParams,
  onSelectNeighbourhood,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const choroplethGroupRef = useRef<L.LayerGroup | null>(null);
  const eparkGroupRef = useRef<L.LayerGroup | null>(null);
  const routesGroupRef = useRef<L.LayerGroup | null>(null);
  const markersGroupRef = useRef<L.LayerGroup | null>(null);
  const heatLayerRef = useRef<L.Layer | null>(null);
  const heatPluginReadyRef = useRef<boolean>(false);
  const [heatReadyTick, setHeatReadyTick] = useState(0);
  const [legendExpanded, setLegendExpanded] = useState(true);
  const lastZoomedNbhdIdRef = useRef<string>('');

  const icons = useMemo(
    () => ({
      purpleSnowPin: createPinSvgIcon('#7C3AED', '#FFFFFF', 18),
      orangeBlockedTriangle: createTriangleSvgIcon('#EA580C', '#FFFFFF', 15),
      amberRoutineDot: createDotSvgIcon('#F59E0B', '#78350F', 10),
      crimsonRiskSquare: createSquareSvgIcon('#DC2626', '#FFFFFF', 13),
      crimsonInfillDiamond: createSquareSvgIcon('#B91C1C', '#FEF08A', 14),
      tealSuitePin: createPinSvgIcon('#0D9488', '#FFFFFF', 16),
    }),
    []
  );

  // Initialize Leaflet map + leaflet.heat plugin safely in ESM
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [53.526, -113.505],
      zoom: 12,
      zoomControl: true,
      preferCanvas: true,
    });

    choroplethGroupRef.current = L.layerGroup().addTo(map);
    eparkGroupRef.current = L.layerGroup().addTo(map);
    routesGroupRef.current = L.layerGroup().addTo(map);
    markersGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    let cancelled = false;
    (async () => {
      try {
        (globalThis as any).L = L;
        if (typeof window !== 'undefined') {
          (window as any).L = L;
        }
        await import('leaflet.heat');
        if (!cancelled) {
          heatPluginReadyRef.current = true;
          setHeatReadyTick((t) => t + 1);
        }
      } catch (err) {
        console.warn('Could not initialize leaflet.heat:', err);
      }
    })();

    return () => {
      cancelled = true;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Swap Carto Positron / Dark Matter basemap tiles cleanly when Light/Dark mode toggles
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    const tileUrl = isDark
      ? 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png'
      : 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png';

    tileLayerRef.current = L.tileLayer(tileUrl, {
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/">CARTO</a> · City of Edmonton Open Data',
      maxZoom: 19,
    }).addTo(map);
  }, [isDark]);

  // Auto-zoom to selected 5bk4-5txu neighbourhood polygon boundary on selection change
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selectedNbhd) return;
    if (lastZoomedNbhdIdRef.current === selectedNbhd.neighbourhood_id) return;
    lastZoomedNbhdIdRef.current = selectedNbhd.neighbourhood_id;

    const bounds = L.latLngBounds(
      [selectedNbhd.bbox.minLat, selectedNbhd.bbox.minLng],
      [selectedNbhd.bbox.maxLat, selectedNbhd.bbox.maxLng]
    );
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [28, 28], maxZoom: 15 });
    }
  }, [selectedNbhd]);

  // Render Citywide 5bk4-5txu Neighbourhood Choropleth Polygons
  useEffect(() => {
    const group = choroplethGroupRef.current;
    if (!group) return;
    group.clearLayers();

    for (const nb of evaluatedList) {
      const isSelected = selectedNbhd?.neighbourhood_id === nb.neighbourhood_id;
      const fill = choroplethColor(nb.composite_parking_pressure_score);

      const poly = L.polygon(nb.rings as any, {
        color: isSelected ? (isDark ? '#38BDF8' : '#005087') : isDark ? '#334155' : '#94A3B8',
        weight: isSelected ? 3 : 1,
        opacity: isSelected ? 0.95 : 0.55,
        fillColor: fill,
        fillOpacity: isSelected ? 0.06 : 0.18,
      });

      poly.bindTooltip(
        `<div style="font-weight:700;">${escapeHtml(nb.descriptive_name)}</div>
         <div>Rank #${nb.rank} · Pressure Score: <strong>${nb.composite_parking_pressure_score.toFixed(1)}</strong>/100</div>
         <div>Est. Cars/HH: ${nb.est_cars_per_household.toFixed(2)} · Ungaraged Suites: ${nb.ungaraged_suites}</div>`,
        { sticky: true, className: 'curb-tooltip' }
      );

      poly.on('click', () => {
        if (!isSelected) {
          onSelectNeighbourhood(nb.neighbourhood_id);
        }
      });

      poly.addTo(group);
    }
  }, [evaluatedList, selectedNbhd, isDark, onSelectNeighbourhood]);

  // Render EPark 350m Spillover Overlay (Dashed Amber Polygon)
  useEffect(() => {
    const group = eparkGroupRef.current;
    if (!group) return;
    group.clearLayers();
    if (!layerToggles.epark350mSpillover) return;

    const polysToRender =
      detail && detail.local_epark_polygons.length > 0
        ? detail.local_epark_polygons
        : epark350mPolygons;

    for (const ep of polysToRender) {
      const poly = L.polygon(ep.rings as any, {
        color: '#D97706',
        weight: 2,
        dashArray: '6, 5',
        fillColor: '#F59E0B',
        fillOpacity: isDark ? 0.14 : 0.11,
      });
      poly.bindPopup(
        `<div style="min-width:210px;font-size:12px;">
          <div style="font-weight:700;margin-bottom:4px;color:#B45309;">Paid Parking Spillover Area (350m Walk)</div>
          <div><strong>Paid Parking Zone(s):</strong> ${escapeHtml(ep.zone_codes.join(', '))}</div>
          <div style="margin-top:4px;">Shows homes within a 350m walk of paid EPark meters, where commuters often park on free residential side streets.</div>
        </div>`
      );
      poly.addTo(group);
    }
  }, [detail, epark350mPolygons, layerToggles.epark350mSpillover, isDark]);

  // Render Phase 1 (Solid Crimson/Orange) & Phase 2 (Dashed Ice-Blue) Winter Parking Ban Polylines
  useEffect(() => {
    const group = routesGroupRef.current;
    if (!group) return;
    group.clearLayers();
    if (!detail) return;

    const showPhase2 =
      layerToggles.winterPhase2Ban || seasonalMode === 'active_winter_snow_ban';

    if (showPhase2) {
      for (const l2 of detail.phase_2_lines) {
        const line = L.polyline(l2.coords, {
          color: isDark ? '#38BDF8' : '#0284C7',
          weight: seasonalMode === 'active_winter_snow_ban' ? 3 : 2.2,
          dashArray: '6, 6',
          opacity: 0.88,
        });
        line.bindPopup(
          `<div style="min-width:210px;font-size:12px;">
            <div style="font-weight:700;color:#0284C7;margin-bottom:3px;">Side-Street Snow Route (Phase 2)</div>
            <div><strong>Street:</strong> ${escapeHtml(l2.label)}</div>
            <div><strong>Road Type:</strong> ${escapeHtml(l2.priority)} (${l2.length_km} km)</div>
            <div><strong>Clearing Status:</strong> ${escapeHtml(l2.status)}</div>
          </div>`
        );
        line.addTo(group);
      }
    }

    if (layerToggles.winterPhase1Ban) {
      for (const l1 of detail.phase_1_lines) {
        const isBus = l1.kind === 'phase_1_ets_bus';
        const line = L.polyline(l1.coords, {
          color: isBus ? '#EA580C' : '#DC2626',
          weight: isBus ? 3.2 : 4,
          opacity: 0.9,
        });
        line.bindPopup(
          `<div style="min-width:220px;font-size:12px;">
            <div style="font-weight:700;color:#DC2626;margin-bottom:3px;">Main Road Snow Route (Phase 1)</div>
            <div><strong>Street:</strong> ${escapeHtml(l1.label)}</div>
            <div><strong>Route Type:</strong> ${escapeHtml(l1.priority)} (${l1.length_km} km)</div>
            <div><strong>Clearing Status:</strong> ${escapeHtml(l1.status)}</div>
          </div>`
        );
        line.addTo(group);
      }
    }
  }, [
    detail,
    layerToggles.winterPhase1Ban,
    layerToggles.winterPhase2Ban,
    seasonalMode,
    isDark,
  ]);

  // Render Street-Level Clickable Markers (311 Tiers, High-Risk Unregistered Suites, Post-2021 Infill, Legal Suites)
  useEffect(() => {
    const group = markersGroupRef.current;
    if (!group) return;
    group.clearLayers();
    if (!detail) return;

    const mults = modelParams.three11_severity_multipliers;

    // 1. Verified Legal Suites (Teal Pins) & High-Risk Unregistered Suite Parcels (Crimson Squares)
    for (const p of detail.parcels) {
      if (p.marker_category === 'verified_legal_suite' && layerToggles.verifiedLegalSuites) {
        const m = L.marker([p.latitude, p.longitude], { icon: icons.tealSuitePin });
        m.bindPopup(
          `<div style="min-width:235px;font-size:12px;">
            <div style="font-weight:700;color:#0D9488;margin-bottom:3px;">Approved Secondary / Garden Suite</div>
            <div><strong>Address:</strong> ${escapeHtml(p.address)}</div>
            <div><strong>Account:</strong> #${escapeHtml(p.account_number)} · <strong>Garage:</strong> ${p.garage ? 'Yes (On Lot)' : 'No (Parks on Street)'}</div>
            <div><strong>Year Built / Size:</strong> ${p.year_built ?? 'N/A'} · ${p.total_gross_area_sqm ? `${p.total_gross_area_sqm} m²` : 'N/A'}</div>
            <div><strong>Assessed Value:</strong> $${p.assessed_value.toLocaleString()}</div>
            <div><strong>Snow Route Frontage:</strong> ${escapeHtml(p.winter_ban_frontage)}</div>
            <div><strong>Near Paid EPark (350m):</strong> ${p.inside_epark_350m_buffer ? 'Yes' : 'No'}</div>
          </div>`
        );
        m.addTo(group);
      } else if (
        p.marker_category === 'high_risk_unregistered' &&
        layerToggles.post2021InfillPermits
      ) {
        const m = L.marker([p.latitude, p.longitude], { icon: icons.crimsonRiskSquare });
        m.bindPopup(
          `<div style="min-width:245px;font-size:12px;">
            <div style="font-weight:700;color:#DC2626;margin-bottom:3px;">Higher Street Spillover / Possible Unrecorded Suite (${p.unregistered_suite_risk_score}/100)</div>
            <div><strong>Address:</strong> ${escapeHtml(p.address)}</div>
            <div><strong>Account:</strong> #${escapeHtml(p.account_number)} · <strong>Garage:</strong> ${p.garage ? 'Yes' : 'No'}</div>
            <div><strong>Year Built / Size:</strong> ${p.year_built ?? 'N/A'} · ${p.total_gross_area_sqm ? `${p.total_gross_area_sqm} m²` : 'N/A'}</div>
            <div><strong>Assessed Value:</strong> $${p.assessed_value.toLocaleString()}</div>
            <div><strong>Snow Route Frontage:</strong> ${escapeHtml(p.winter_ban_frontage)} · <strong>Near EPark (350m):</strong> ${p.inside_epark_350m_buffer ? 'Yes' : 'No'}</div>
            <div style="margin-top:5px;padding-top:4px;border-top:1px solid #CBD5E1;">
              <strong>Clues in City Records:</strong> ${escapeHtml(p.risk_signals.join(' · '))}
            </div>
          </div>`
        );
        m.addTo(group);
      }
    }

    // 2. Post-May 11, 2021 Open-Option Infill Permits (Crimson Highlighted Squares)
    if (layerToggles.post2021InfillPermits) {
      for (const ip of detail.infill_permits) {
        const m = L.marker([ip.latitude, ip.longitude], { icon: icons.crimsonInfillDiamond });
        m.bindPopup(
          `<div style="min-width:240px;font-size:12px;">
            <div style="font-weight:700;color:#B91C1C;margin-bottom:3px;">New Infill Home Permit Since May 2021 (+${ip.units_added} Unit${ip.units_added === 1 ? '' : 's'})</div>
            <div><strong>Address:</strong> ${escapeHtml(ip.address)}</div>
            <div><strong>Permit:</strong> ${escapeHtml(ip.permit_number)} (${escapeHtml(ip.permit_date)})</div>
            <div><strong>Garage on Lot:</strong> ${ip.has_garage_on_parcel ? 'Yes' : 'No (Likely Parks on Street)'}</div>
            <div><strong>Snow Route Frontage:</strong> ${escapeHtml(ip.winter_ban_frontage)} · <strong>Near EPark (350m):</strong> ${ip.inside_epark_350m_buffer ? 'Yes' : 'No'}</div>
            <div style="margin-top:4px;color:#475569;">${escapeHtml(ip.description)}</div>
          </div>`
        );
        m.addTo(group);
      }
    }

    // 3. Geotagged 311 Parking Incidents (Purple Pins = Tier 1, Dark Orange Triangles = Tier 2, Light Amber Dots = Tier 3/4)
    if (layerToggles.three11Complaints) {
      const limitRoutine = 450;
      let routineDrawn = 0;

      for (const inc of detail.three11_incidents) {
        if (severityFilter === 'high_severity_only' && inc.severity_tier > 2) {
          continue;
        }
        if (inc.severity_tier > 2) {
          routineDrawn++;
          if (routineDrawn > limitRoutine) continue;
        }

        const icon =
          inc.severity_tier === 1
            ? icons.purpleSnowPin
            : inc.severity_tier === 2
            ? icons.orangeBlockedTriangle
            : icons.amberRoutineDot;

        const weightVal =
          inc.severity_tier === 1
            ? mults.tier_1_snow_ban
            : inc.severity_tier === 2
            ? mults.tier_2_blocked_access_safety
            : inc.severity_tier === 3
            ? mults.tier_3_winter_routine
            : mults.tier_4_summer_routine;

        const tierTitle =
          inc.severity_tier === 1
            ? `311 Snow-Ban Parking Ticket (${weightVal.toFixed(1)}x weight)`
            : inc.severity_tier === 2
            ? `311 Blocked Driveway / Safety Call (${weightVal.toFixed(1)}x weight)`
            : inc.severity_tier === 3
            ? `311 Winter Street Complaint (${weightVal.toFixed(1)}x weight)`
            : `311 Summer Street Complaint (${weightVal.toFixed(1)}x weight)`;

        const m = L.marker([inc.latitude, inc.longitude], { icon });
        m.bindPopup(
          `<div style="min-width:230px;font-size:12px;">
            <div style="font-weight:700;margin-bottom:3px;">${escapeHtml(tierTitle)}</div>
            <div><strong>Ticket #:</strong> ${escapeHtml(inc.ticket_number)} · <strong>Date:</strong> ${escapeHtml(inc.ticket_created_date_time)}</div>
            <div><strong>Category:</strong> ${escapeHtml(inc.service_category)}</div>
            <div><strong>Details:</strong> ${escapeHtml(inc.service_details)}${inc.status_detail ? ` (${escapeHtml(inc.status_detail)})` : ''}</div>
            <div><strong>Location:</strong> ${escapeHtml(inc.address)}</div>
            <div><strong>Winter Ban Frontage:</strong> ${escapeHtml(inc.winter_ban_frontage)} · <strong>EPark 350m:</strong> ${inc.inside_epark_350m_buffer ? 'Yes' : 'No'}</div>
          </div>`
        );
        m.addTo(group);
      }
    }
  }, [
    detail,
    layerToggles.verifiedLegalSuites,
    layerToggles.post2021InfillPermits,
    layerToggles.three11Complaints,
    severityFilter,
    modelParams.three11_severity_multipliers,
    icons,
  ]);

  // Render Leaflet.heat Severity-Weighted Street Heat Map
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (heatLayerRef.current) {
      map.removeLayer(heatLayerRef.current);
      heatLayerRef.current = null;
    }

    if (!layerToggles.heatMap || !detail || !heatPluginReadyRef.current) return;
    const heatFactory = (L as any).heatLayer;
    if (typeof heatFactory !== 'function') return;

    const mults = modelParams.three11_severity_multipliers;
    const winterFactor = seasonalMode === 'active_winter_snow_ban' ? 1.35 : 1.0;
    const pts: [number, number, number][] = [];

    for (const inc of detail.three11_incidents) {
      if (severityFilter === 'high_severity_only' && inc.severity_tier > 2) continue;
      const baseW =
        inc.severity_tier === 1
          ? mults.tier_1_snow_ban * winterFactor
          : inc.severity_tier === 2
          ? mults.tier_2_blocked_access_safety
          : inc.severity_tier === 3
          ? mults.tier_3_winter_routine * winterFactor
          : mults.tier_4_summer_routine;
      pts.push([inc.latitude, inc.longitude, Math.min(1, baseW / 3.2)]);
    }

    for (const p of detail.parcels) {
      if (p.marker_category === 'high_risk_unregistered') {
        pts.push([p.latitude, p.longitude, Math.min(1, p.unregistered_suite_risk_score / 95)]);
      } else if (p.marker_category === 'verified_legal_suite' && !p.garage) {
        pts.push([p.latitude, p.longitude, 0.45]);
      }
    }

    for (const ip of detail.infill_permits) {
      if (!ip.has_garage_on_parcel) {
        pts.push([ip.latitude, ip.longitude, Math.min(1, 0.55 + ip.units_added * 0.1)]);
      }
    }

    if (pts.length > 0) {
      const heat = heatFactory(pts, {
        radius: 22,
        blur: 17,
        maxZoom: 16,
        gradient: {
          0.25: '#38BDF8',
          0.5: '#FBBF24',
          0.75: '#F97316',
          1.0: '#DC2626',
        },
      });
      heat.addTo(map);
      heatLayerRef.current = heat;
    }
  }, [
    detail,
    layerToggles.heatMap,
    severityFilter,
    seasonalMode,
    modelParams.three11_severity_multipliers,
    heatReadyTick,
  ]);

  return (
    <div className="relative w-full h-full min-h-[540px] rounded-md overflow-hidden border border-[#C7D0D4] dark:border-[#1F4480] bg-[#ECEFF0] dark:bg-[#0E2730]">
      <div ref={containerRef} className="w-full h-full min-h-[540px]" />

      {/* Street-Level Loading Indicator */}
      {loadingDetail && (
        <div className="absolute top-3 right-3 z-[450] bg-white/95 dark:bg-[#193A5A]/95 border border-[#C7D0D4] dark:border-[#0081BC] rounded-md px-3 py-1.5 text-xs font-semibold text-[#0E2730] dark:text-white flex items-center gap-2 shadow-sm">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0081BC]" aria-hidden="true" />
          <span>Loading live homes &amp; 311 calls…</span>
        </div>
      )}

      {/* Dynamic Map Legend */}
      <div className="absolute bottom-3 left-3 z-[450] max-w-[295px] bg-white/95 dark:bg-[#193A5A]/95 border border-[#C7D0D4] dark:border-[#1F4480] rounded-md shadow-sm text-xs text-[#0E2730] dark:text-[#F4F2F1]">
        <button
          type="button"
          onClick={() => setLegendExpanded((prev) => !prev)}
          className="w-full px-3 py-2 flex items-center justify-between gap-3 font-bold text-left hover:bg-[#F4F2F1] dark:hover:bg-[#0E2730] transition-colors cursor-pointer"
        >
          <span className="inline-flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-[#0081BC]" aria-hidden="true" />
            <span>Map Key</span>
          </span>
          <span className="font-mono text-[11px] text-[#4B636E] dark:text-[#94A3B8]">
            {legendExpanded ? 'Hide' : 'Show'}
          </span>
        </button>

        {legendExpanded && (
          <div className="px-3 pb-2.5 pt-1 border-t border-[#DDE3E6] dark:border-[#1F4480] space-y-1.5 text-[11px]">
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-full bg-[#7C3AED] shrink-0" />
              <span>311 Snow-Ban Calls ({modelParams.three11_severity_multipliers.tier_1_snow_ban.toFixed(1)}x)</span>
            </div>
            <div className="flex items-center gap-2">
              <span
                className="w-0 h-0 shrink-0"
                style={{
                  borderLeft: '6px solid transparent',
                  borderRight: '6px solid transparent',
                  borderBottom: '11px solid #EA580C',
                }}
              />
              <span>311 Blocked Driveway / Safety ({modelParams.three11_severity_multipliers.tier_2_blocked_access_safety.toFixed(1)}x)</span>
            </div>
            {severityFilter === 'all' && (
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-[#F59E0B] border border-[#78350F] shrink-0" />
                <span>Everyday 311 Parking Calls</span>
              </div>
            )}
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 bg-[#DC2626] rounded-[2px] shrink-0" />
              <span>New Infill or Higher Spillover Lot</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-full bg-[#0D9488] shrink-0" />
              <span>Approved Secondary / Garden Suite</span>
            </div>
            <div className="pt-1 border-t border-[#DDE3E6] dark:border-[#1F4480] space-y-1">
              <div className="flex items-center gap-2">
                <span className="w-5 h-[3px] bg-[#DC2626] shrink-0" />
                <span>Main Road Snow Route (Phase 1)</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-5 border-t-2 border-dashed border-[#0284C7] dark:border-[#38BDF8] shrink-0" />
                <span>Side-Street Snow Route (Phase 2)</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-4 h-2.5 border border-dashed border-[#D97706] bg-[#F59E0B]/20 shrink-0" />
                <span>Paid Parking Spillover (350m Walk)</span>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
