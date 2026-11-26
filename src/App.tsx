/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Download,
  Map as MapIcon,
  Moon,
  Snowflake,
  Sun,
  Table2,
} from 'lucide-react';
import type {
  AddressSearchResult,
  CustomPinOverride,
  DirectoryPayload,
  EvaluatedBlock,
  MapColorMode,
  MapFocusRequest,
  NeighbourhoodInventoryPayload,
  RestrictionType,
  RuleConfig,
} from './types/parking';
import { DEFAULT_RULE_CONFIG } from './types/parking';
import {
  RESTRICTION_META,
  evaluateNeighbourhoodBlocks,
  exportBlocksToCsv,
  exportBlocksToGeoJson,
  exportCarOwnershipModelToCsv,
  exportGarageSuitePressureToCsv,
} from './lib/curbSolver';
import { projectPointOntoPolyline } from './lib/geo';
import { parseSharedViewFromSearch } from './lib/shareUrl';
import { CityLogo } from './components/CityLogo';
import { Help311Modal } from './components/Help311Modal';
import { DemandMitigationModal } from './components/DemandMitigationModal';
import { ShareViewControl } from './components/ShareViewControl';
import { ControlSidebar } from './components/ControlSidebar';
import { InteractiveCurbMap } from './components/InteractiveCurbMap';
import { BlockCurbStripInspector } from './components/BlockCurbStripInspector';
import { InventoryLedgerView } from './components/InventoryLedgerView';
import {
  buildNeighbourhoodParkingBriefing,
  formatParkingBriefingMarkdown,
} from './lib/demandMitigationPlanner';
import { DataAndLayersView } from './components/DataAndLayersView';
import { MethodologyAssumptionsView } from './components/MethodologyAssumptionsView';
import { RankingsView } from './components/RankingsView';
import { StoryHubView } from './components/StoryHubView';

type ActiveTab =
  | 'story'
  | 'map'
  | 'ledger'
  | 'rankings'
  | 'data'
  | 'methodology';
type ThemeMode = 'light' | 'dark';

const CUSTOM_PINS_STORAGE_KEY = 'yeg_curbside_custom_pins_v1';

export default function App() {
  // Always open the app in Dark theme while still allowing manual switching during the session
  const [theme, setTheme] = useState<ThemeMode>('dark');

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [theme]);

  const isDark = theme === 'dark';

  // Reads any shared congestion analysis settings from the web link when the page opens
  const initialSharedView = useMemo(
    () =>
      parseSharedViewFromSearch(
        typeof window !== 'undefined' ? window.location.search : ''
      ),
    []
  );
  const pendingUrlBlockIdRef = useRef<string | undefined>(initialSharedView.blockId);
  const pendingAddressTargetRef = useRef<{
    lat: number;
    lng: number;
    streetName: string;
  } | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>(() => {
    if (typeof window !== 'undefined') {
      if (window.location.hash === '#methodology') return 'methodology';
      if (window.location.hash === '#rankings') return 'rankings';
      if (window.location.hash === '#map') return 'map';
      if (window.location.hash === '#story') return 'story';
    }
    return 'story';
  });
  const [helpOpen, setHelpOpen] = useState<boolean>(false);
  const [demandBriefOpen, setDemandBriefOpen] = useState<boolean>(false);

  const [directory, setDirectory] = useState<DirectoryPayload | null>(null);
  const [directoryError, setDirectoryError] = useState<string | null>(null);

  const [selectedWardName, setSelectedWardName] = useState<string>('ALL');
  const [selectedNbhdId, setSelectedNbhdId] = useState<string>('');
  const [selectedStreetName, setSelectedStreetName] = useState<string>('ALL');
  const [mapFocusRequest, setMapFocusRequest] = useState<MapFocusRequest | null>(null);

  const [inventory, setInventory] = useState<NeighbourhoodInventoryPayload | null>(null);
  const [loadingInventory, setLoadingInventory] = useState<boolean>(true);
  const [inventoryError, setInventoryError] = useState<string | null>(null);

  const [rules, setRules] = useState<RuleConfig>(() => ({
    ...DEFAULT_RULE_CONFIG,
    ...initialSharedView.rulesPatch,
  }));
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);

  // Map layer controls (initialized from shared URL settings if present, otherwise Curb Efficiency Heatmap defaults)
  const [colorMode, setColorMode] = useState<MapColorMode>(
    initialSharedView.colorMode ?? 'efficiency'
  );
  const [showEfficiencyHeatmap, setShowEfficiencyHeatmap] = useState<boolean>(
    initialSharedView.showEfficiencyHeatmap ?? true
  );
  const [heatmapIntensity, setHeatmapIntensity] = useState<number>(
    initialSharedView.heatmapIntensity ?? 0.8
  );
  const [isolateCongestedOnly, setIsolateCongestedOnly] = useState<boolean>(
    initialSharedView.isolateCongestedOnly ?? false
  );
  const [showAlleys, setShowAlleys] = useState<boolean>(
    initialSharedView.showAlleys ?? true
  );
  const [showExcludedRoads, setShowExcludedRoads] = useState<boolean>(
    initialSharedView.showExcludedRoads ?? false
  );
  const [showPointMarkers, setShowPointMarkers] = useState<boolean>(
    initialSharedView.showPointMarkers ?? true
  );
  const [showTrafficStations, setShowTrafficStations] = useState<boolean>(true);
  const [pinModeType, setPinModeType] = useState<RestrictionType | null>(null);

  const [exportMenuOpen, setExportMenuOpen] = useState<boolean>(false);

  // Citizen-added restriction pins saved locally in the browser
  const [customPins, setCustomPins] = useState<CustomPinOverride[]>(() => {
    try {
      const saved = localStorage.getItem(CUSTOM_PINS_STORAGE_KEY);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(CUSTOM_PINS_STORAGE_KEY, JSON.stringify(customPins));
    } catch {
      // Ignore storage quota errors
    }
  }, [customPins]);

  // 1. Loads all 12 Edmonton Wards and 400+ Neighbourhoods when secondary curb inventory tabs are opened
  useEffect(() => {
    if (directory) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/directory');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data: DirectoryPayload = await res.json();
        if (cancelled) return;
        setDirectory(data);

        // Match shared URL neighbourhood & ward if provided; otherwise default to Ritchie
        const urlWard = initialSharedView.wardName;
        const urlNbhdKey = initialSharedView.nbhdKey?.toLowerCase();

        const matchedUrlNbhd = urlNbhdKey
          ? data.neighbourhoods.find(
              (n) =>
                n.id.toLowerCase() === urlNbhdKey ||
                n.name.toLowerCase() === urlNbhdKey ||
                n.descriptiveName.toLowerCase() === urlNbhdKey
            )
          : undefined;

        const matchedUrlWard =
          urlWard && urlWard !== 'ALL'
            ? data.wards.find((w) => w.name.toLowerCase() === urlWard.toLowerCase())
            : undefined;

        if (matchedUrlNbhd) {
          setSelectedNbhdId(matchedUrlNbhd.id);
          if (
            matchedUrlWard &&
            matchedUrlNbhd.wardName.toLowerCase() === matchedUrlWard.name.toLowerCase()
          ) {
            setSelectedWardName(matchedUrlWard.name);
          } else if (urlWard === 'ALL') {
            setSelectedWardName('ALL');
          } else {
            setSelectedWardName(matchedUrlNbhd.wardName || 'ALL');
          }
        } else if (matchedUrlWard) {
          setSelectedWardName(matchedUrlWard.name);
          const firstInWard = data.neighbourhoods.find(
            (n) => n.wardName === matchedUrlWard.name
          );
          if (firstInWard) {
            setSelectedNbhdId(firstInWard.id);
          }
        } else {
          const defaultNbhd =
            data.neighbourhoods.find((n) => n.name.toUpperCase() === 'RITCHIE') ||
            data.neighbourhoods.find((n) => n.name.toUpperCase() === 'STRATHCONA') ||
            data.neighbourhoods[0];

          if (defaultNbhd) {
            setSelectedNbhdId(defaultNbhd.id);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setDirectoryError(
            `Could not connect to City of Edmonton Open Data directory (${(err as Error).message}). Please refresh the page or try again shortly.`
          );
          setLoadingInventory(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [initialSharedView, activeTab, directory]);

  // 2. Loads live streets, hydrants, bus stops, alleys, and parcels whenever the chosen neighbourhood changes on secondary tabs
  useEffect(() => {
    if (!selectedNbhdId) return;
    let cancelled = false;
    setLoadingInventory(true);
    setInventoryError(null);

    (async () => {
      try {
        const res = await fetch(
          `/api/neighbourhood/${encodeURIComponent(selectedNbhdId)}/inventory`
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const payload: NeighbourhoodInventoryPayload = await res.json();
        if (cancelled) return;
        setInventory(payload);

        // If a shared link pointed to a specific street block in this neighbourhood, select it first
        const targetBlockId = pendingUrlBlockIdRef.current;
        if (targetBlockId) {
          pendingUrlBlockIdRef.current = undefined;
          const foundSharedBlock = payload.eligibleBlocks.find(
            (b) => b.id.toLowerCase() === targetBlockId.toLowerCase()
          );
          if (foundSharedBlock) {
            setSelectedBlockId(foundSharedBlock.id);
            setMapFocusRequest((prev) => ({
              seq: (prev?.seq ?? 0) + 1,
              kind: 'block',
              blockId: foundSharedBlock.id,
            }));
            return;
          }
        }

        // If a searched street address pointed into this neighbourhood, pick the closest eligible block
        const addrTarget = pendingAddressTargetRef.current;
        if (addrTarget) {
          pendingAddressTargetRef.current = null;
          let closestId: string | null = null;
          let bestScore = Infinity;
          for (const b of payload.eligibleBlocks) {
            const dist = projectPointOntoPolyline(
              [addrTarget.lat, addrTarget.lng],
              b.coords
            ).distanceM;
            const sameStreet =
              b.streetName.toUpperCase() === addrTarget.streetName.toUpperCase();
            const score = sameStreet ? dist * 0.45 : dist;
            if (score < bestScore) {
              bestScore = score;
              closestId = b.id;
            }
          }
          if (closestId) {
            setSelectedBlockId(closestId);
            return;
          }
        }

        const bestInitial =
          payload.eligibleBlocks.find((b) => b.features.length >= 2 && b.lengthM >= 80) ||
          payload.eligibleBlocks[0] ||
          null;
        setSelectedBlockId(bestInitial ? bestInitial.id : null);
      } catch (err) {
        if (!cancelled) {
          setInventoryError(
            `Could not load street parking data for this neighbourhood (${(err as Error).message}). Please select another neighbourhood or try again.`
          );
        }
      } finally {
        if (!cancelled) setLoadingInventory(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [selectedNbhdId, activeTab]);

  const handleSelectWard = useCallback(
    (wardName: string) => {
      setSelectedWardName(wardName);
      setSelectedStreetName('ALL');
      if (wardName !== 'ALL' && directory) {
        const inWard = directory.neighbourhoods.filter((n) => n.wardName === wardName);
        if (inWard.length > 0 && !inWard.some((n) => n.id === selectedNbhdId)) {
          setSelectedNbhdId(inWard[0].id);
        }
      }
    },
    [directory, selectedNbhdId]
  );

  const handleSelectNeighbourhood = useCallback(
    (nbhdId: string) => {
      pendingAddressTargetRef.current = null;
      setSelectedNbhdId(nbhdId);
      setSelectedStreetName('ALL');
      const matched = directory?.neighbourhoods.find((n) => n.id === nbhdId);
      setMapFocusRequest((prev) => ({
        seq: (prev?.seq ?? 0) + 1,
        kind: 'neighbourhood',
        bbox: matched?.bbox,
      }));
    },
    [directory]
  );

  const handleSelectAddress = useCallback(
    (result: AddressSearchResult) => {
      setSelectedStreetName('ALL');
      if (selectedWardName !== 'ALL' && selectedWardName !== result.wardName) {
        setSelectedWardName('ALL');
      }

      setMapFocusRequest((prev) => ({
        seq: (prev?.seq ?? 0) + 1,
        kind: 'address',
        lat: result.lat,
        lng: result.lng,
        addressLabel: result.address,
      }));

      if (
        result.neighbourhoodId === selectedNbhdId &&
        inventory &&
        inventory.neighbourhood.id === selectedNbhdId
      ) {
        let closestId: string | null = null;
        let bestScore = Infinity;
        for (const b of inventory.eligibleBlocks) {
          const dist = projectPointOntoPolyline([result.lat, result.lng], b.coords).distanceM;
          const sameStreet =
            b.streetName.toUpperCase() === result.streetName.toUpperCase();
          const score = sameStreet ? dist * 0.45 : dist;
          if (score < bestScore) {
            bestScore = score;
            closestId = b.id;
          }
        }
        if (closestId) {
          setSelectedBlockId(closestId);
        }
      } else {
        pendingAddressTargetRef.current = {
          lat: result.lat,
          lng: result.lng,
          streetName: result.streetName,
        };
        setSelectedNbhdId(result.neighbourhoodId);
      }
    },
    [selectedWardName, selectedNbhdId, inventory]
  );

  const handleClearAddress = useCallback(() => {
    const matched = directory?.neighbourhoods.find((n) => n.id === selectedNbhdId);
    setMapFocusRequest((prev) => ({
      seq: (prev?.seq ?? 0) + 1,
      kind: 'neighbourhood',
      bbox: matched?.bbox || inventory?.neighbourhood.bbox,
    }));
  }, [directory, selectedNbhdId, inventory]);

  // Recalculates legal parking spaces across all blocks whenever rules or custom pins change
  const evaluatedBlocks: EvaluatedBlock[] = useMemo(() => {
    if (!inventory) return [];
    if (selectedNbhdId && inventory.neighbourhood.id !== selectedNbhdId) return [];
    return evaluateNeighbourhoodBlocks(inventory.eligibleBlocks, customPins, rules);
  }, [inventory, selectedNbhdId, customPins, rules]);

  const selectedBlock = useMemo(
    () => evaluatedBlocks.find((b) => b.id === selectedBlockId) || evaluatedBlocks[0] || null,
    [evaluatedBlocks, selectedBlockId]
  );

  const handleSelectStreet = useCallback(
    (streetName: string) => {
      setSelectedStreetName(streetName);
      if (streetName !== 'ALL') {
        const match = evaluatedBlocks.find(
          (b) => b.streetName.toUpperCase() === streetName.toUpperCase()
        );
        if (match) {
          setSelectedBlockId(match.id);
        }
      }
    },
    [evaluatedBlocks]
  );

  const activeNeighbourhood = useMemo(() => {
    if (selectedNbhdId && directory) {
      const matched = directory.neighbourhoods.find(
        (n) => n.id === selectedNbhdId
      );
      if (matched) return matched;
    }
    return inventory?.neighbourhood || null;
  }, [selectedNbhdId, directory, inventory]);

  const activeWard = useMemo(() => {
    if (!directory) return null;
    const targetName =
      selectedWardName !== 'ALL'
        ? selectedWardName
        : activeNeighbourhood?.wardName || '';
    return directory.wards.find((w) => w.name === targetName) || null;
  }, [directory, selectedWardName, activeNeighbourhood]);

  const parkingBriefing = useMemo(() => {
    if (!activeNeighbourhood) return null;
    const isMatchedInventory =
      Boolean(inventory) && inventory!.neighbourhood.id === activeNeighbourhood.id;
    return buildNeighbourhoodParkingBriefing({
      neighbourhood: activeNeighbourhood,
      ward: activeWard,
      cityCommuteDistance: directory?.cityCommuteDistance ?? null,
      eligibleBlocks: isMatchedInventory ? inventory!.eligibleBlocks : [],
      customPins,
      rules,
      alleyCount: isMatchedInventory ? inventory!.alleys.length : 0,
      inventoryLoading: loadingInventory || !isMatchedInventory,
    });
  }, [
    activeNeighbourhood,
    activeWard,
    directory?.cityCommuteDistance,
    inventory,
    customPins,
    rules,
    loadingInventory,
  ]);

  const handleAddCustomPin = useCallback(
    (lat: number, lng: number, type: RestrictionType) => {
      const nextPin: CustomPinOverride = {
        id: `pin-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type,
        lat,
        lng,
        label: `Custom ${RESTRICTION_META[type].label}`,
        neighbourhoodId: activeNeighbourhood?.id,
        createdAt: new Date().toISOString(),
      };
      setCustomPins((prev) => [...prev, nextPin]);
      setPinModeType(null);
    },
    [activeNeighbourhood]
  );

  const handleDeleteCustomPin = useCallback((id: string) => {
    setCustomPins((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const handleClearCustomPins = useCallback(() => {
    setCustomPins([]);
    setPinModeType(null);
  }, []);

  const handleExportCsv = () => {
    if (!activeNeighbourhood) return;
    const csv = exportBlocksToCsv(
      activeNeighbourhood.wardName,
      activeNeighbourhood.descriptiveName,
      evaluatedBlocks,
      rules,
      activeNeighbourhood.census2021,
      activeNeighbourhood.garageSuite
    );
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `edmonton_curbside_inventory_${activeNeighbourhood.name
      .toLowerCase()
      .replace(/\s+/g, '_')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    setExportMenuOpen(false);
  };

  const handleExportGeoJson = () => {
    if (!activeNeighbourhood) return;
    const geo = exportBlocksToGeoJson(
      activeNeighbourhood.wardName,
      activeNeighbourhood.descriptiveName,
      evaluatedBlocks,
      rules,
      activeNeighbourhood.census2021,
      activeNeighbourhood.garageSuite
    );
    const blob = new Blob([geo], { type: 'application/geo+json;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `edmonton_curbside_inventory_${activeNeighbourhood.name
      .toLowerCase()
      .replace(/\s+/g, '_')}.geojson`;
    a.click();
    URL.revokeObjectURL(url);
    setExportMenuOpen(false);
  };

  const handleExportCarOwnershipCsv = () => {
    if (!directory?.neighbourhoods.length) return;
    const csv = exportCarOwnershipModelToCsv(directory.neighbourhoods);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'edmonton_census2021_car_ownership_model_ranked.csv';
    a.click();
    URL.revokeObjectURL(url);
    setExportMenuOpen(false);
  };

  const handleExportGarageSuiteCsv = () => {
    if (!directory?.neighbourhoods.length) return;
    const csv = exportGarageSuitePressureToCsv(directory.neighbourhoods);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'edmonton_property_garage_suite_pressure_ranked.csv';
    a.click();
    URL.revokeObjectURL(url);
    setExportMenuOpen(false);
  };

  const handleExportParkingBriefingMd = () => {
    if (!activeNeighbourhood || !parkingBriefing) return;
    const md = formatParkingBriefingMarkdown(parkingBriefing, activeNeighbourhood);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `edmonton_parking_briefing_${activeNeighbourhood.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')}.md`;
    a.click();
    URL.revokeObjectURL(url);
    setExportMenuOpen(false);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-[#F4F2F1] pb-16 md:pb-0">
      {/* Keyboard Skip Link (WCAG 2.2 SC 2.4.1) */}
      <a
        href="#main-workspace"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[950] focus:px-4 focus:py-2.5 focus:bg-[#005087] focus:text-white focus:font-bold focus:rounded-md"
      >
        Skip to main content
      </a>

      {/* Unified City of Edmonton Header (Edition 1.4 Branded House) */}
      <header className="flex items-center justify-between gap-4 px-4 sm:px-6 py-2.5 bg-white dark:bg-[#193A5A] border-b border-[#DDE3E6] dark:border-[#1F4480] sticky top-0 z-[600]">
        {/* Official City Primary Square Logo + Service Title */}
        <a
          href="#story"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab('story');
          }}
          className="flex items-center gap-3 shrink-0 group"
        >
          <CityLogo />
          <div>
            <div className="text-sm sm:text-base font-bold tracking-tight text-[#0E2730] dark:text-white leading-snug group-hover:underline">
              Edmonton Residential Car Ownership, Infill &amp; Curb Pressure Explorer
            </div>
          </div>
        </a>

        {/* Desktop Primary Navigation (3 Concise Plain-English Views) */}
        <nav
          aria-label="Primary views"
          className="hidden xl:flex items-center gap-6 text-sm font-semibold text-[#193A5A] dark:text-[#ECEFF0]"
        >
          <button
            type="button"
            aria-current={activeTab === 'story' ? 'page' : undefined}
            onClick={() => setActiveTab('story')}
            className={`min-h-[44px] px-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'story'
                ? 'text-[#005087] dark:text-white underline underline-offset-8 decoration-2 decoration-[#0081BC]'
                : 'hover:text-[#005087] dark:hover:text-white'
            }`}
          >
            Story Hub
          </button>
          <button
            type="button"
            aria-current={activeTab === 'map' ? 'page' : undefined}
            onClick={() => setActiveTab('map')}
            className={`min-h-[44px] px-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'map'
                ? 'text-[#005087] dark:text-white underline underline-offset-8 decoration-2 decoration-[#0081BC]'
                : 'hover:text-[#005087] dark:hover:text-white'
            }`}
          >
            Street Map
          </button>
          <button
            type="button"
            aria-current={activeTab === 'ledger' ? 'page' : undefined}
            onClick={() => setActiveTab('ledger')}
            className={`min-h-[44px] px-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'ledger'
                ? 'text-[#005087] dark:text-white underline underline-offset-8 decoration-2 decoration-[#0081BC]'
                : 'hover:text-[#005087] dark:hover:text-white'
            }`}
          >
            Ward &amp; Street
          </button>
        </nav>

        {/* Utility Actions: Light/Dark Theme Switcher + Export Inventory */}
        <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
            aria-pressed={isDark}
            aria-label={isDark ? 'Switch to Light theme' : 'Switch to Dark theme'}
            className="min-h-[42px] px-3 py-2 inline-flex items-center gap-1.5 text-xs font-semibold rounded-md border border-[#C7D0D4] dark:border-[#0081BC] bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-[#F4F2F1] hover:bg-[#ECEFF0] dark:hover:bg-[#1F4480] transition-colors cursor-pointer"
          >
            {isDark ? (
              <>
                <Sun className="w-4 h-4 text-[#F9D41B]" aria-hidden="true" />
                <span>Light</span>
              </>
            ) : (
              <>
                <Moon className="w-4 h-4 text-[#005087]" aria-hidden="true" />
                <span>Dark</span>
              </>
            )}
          </button>

          <div className="relative">
              <button
                type="button"
                aria-expanded={exportMenuOpen}
                onClick={() => setExportMenuOpen((prev) => !prev)}
                className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#005087] hover:bg-[#0071AD] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-4 h-4" aria-hidden="true" />
                <span className="hidden sm:inline">Export Data</span>
                <span className="sm:hidden">Export</span>
              </button>

              {exportMenuOpen && (
                <div className="absolute right-0 mt-2 w-64 bg-white dark:bg-[#193A5A] border border-[#C7D0D4] dark:border-[#0081BC] rounded-md shadow-lg py-1.5 z-[700] text-xs">
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    className="w-full min-h-[38px] text-left px-3.5 py-2 hover:bg-[#F4F2F1] dark:hover:bg-[#0E2730] text-[#0E2730] dark:text-[#F4F2F1] font-semibold cursor-pointer"
                  >
                    Download Street Blocks (.csv)
                  </button>
                  <button
                    type="button"
                    onClick={handleExportGeoJson}
                    className="w-full min-h-[38px] text-left px-3.5 py-2 hover:bg-[#F4F2F1] dark:hover:bg-[#0E2730] text-[#0E2730] dark:text-[#F4F2F1] font-semibold cursor-pointer"
                  >
                    Download Street Map (.geojson)
                  </button>
                  <button
                    type="button"
                    onClick={handleExportCarOwnershipCsv}
                    className="w-full min-h-[38px] text-left px-3.5 py-2 border-t border-[#DDE3E6] dark:border-[#1F4480] hover:bg-[#F4F2F1] dark:hover:bg-[#0E2730] text-[#005087] dark:text-[#7DD3FC] font-semibold cursor-pointer"
                  >
                    Download Car Ownership Estimate (.csv)
                  </button>
                  <button
                    type="button"
                    onClick={handleExportGarageSuiteCsv}
                    className="w-full min-h-[38px] text-left px-3.5 py-2 hover:bg-[#F4F2F1] dark:hover:bg-[#0E2730] text-[#005087] dark:text-[#7DD3FC] font-semibold cursor-pointer"
                  >
                    Download Home &amp; Garage Pressure (.csv)
                  </button>
                  <button
                    type="button"
                    onClick={handleExportParkingBriefingMd}
                    className="w-full min-h-[38px] text-left px-3.5 py-2 border-t border-[#DDE3E6] dark:border-[#1F4480] hover:bg-[#F4F2F1] dark:hover:bg-[#0E2730] text-[#027648] dark:text-[#D8EBCF] font-semibold cursor-pointer"
                  >
                    Download Neighbourhood Parking Brief (.md)
                  </button>
                </div>
              )}
            </div>
        </div>
      </header>

      {/* Accessible Error Banner Pairing Crimson Border + Icon + Plain Text */}
      {(directoryError || inventoryError) && (
        <div
          role="alert"
          className="bg-white dark:bg-[#193A5A] border-b-2 border-[#ED2D2C] px-4 sm:px-6 py-3 text-sm text-[#89231D] dark:text-[#F9D41B] flex items-center gap-2.5"
        >
          <AlertCircle className="w-5 h-5 shrink-0 text-[#ED2D2C] dark:text-[#F9D41B]" aria-hidden="true" />
          <span className="font-medium">{directoryError || inventoryError}</span>
        </div>
      )}

      {/* Main Workspace Landmark */}
      <main id="main-workspace" className="flex-1 flex flex-col">
        {activeTab === 'story' && (
          <StoryHubView
            isDark={isDark}
            wards={directory?.wards || []}
            neighbourhoods={directory?.neighbourhoods || []}
            selectedWardName={selectedWardName}
            onSelectWard={handleSelectWard}
            activeNeighbourhood={activeNeighbourhood}
            onSelectNeighbourhood={handleSelectNeighbourhood}
            selectedStreetName={selectedStreetName}
            onSelectStreet={handleSelectStreet}
            selectedBlock={selectedBlock}
            onSelectBlock={(blockId) => setSelectedBlockId(blockId)}
            inventory={inventory}
            loadingInventory={loadingInventory}
            evaluatedBlocks={evaluatedBlocks}
            customPins={customPins}
            rules={rules}
            onChangeRules={setRules}
            parkingBriefing={parkingBriefing}
            onOpenTab={(tab) => setActiveTab(tab)}
            onOpenBriefingModal={() => setDemandBriefOpen(true)}
            onOpenHelp311={() => setHelpOpen(true)}
          />
        )}

        {activeTab === 'map' && (
          <div className="flex-1 flex flex-col lg:flex-row min-h-[calc(100vh-164px)]">
            <ControlSidebar
              wards={directory?.wards || []}
              neighbourhoods={directory?.neighbourhoods || []}
              cityCommuteDistance={directory?.cityCommuteDistance ?? null}
              selectedWardName={selectedWardName}
              onSelectWard={handleSelectWard}
              activeNeighbourhood={activeNeighbourhood}
              onSelectNeighbourhood={handleSelectNeighbourhood}
              onSelectAddress={handleSelectAddress}
              onClearAddress={handleClearAddress}
              rules={rules}
              onChangeRules={setRules}
              colorMode={colorMode}
              onChangeColorMode={setColorMode}
              showEfficiencyHeatmap={showEfficiencyHeatmap}
              onToggleEfficiencyHeatmap={setShowEfficiencyHeatmap}
              heatmapIntensity={heatmapIntensity}
              onChangeHeatmapIntensity={setHeatmapIntensity}
              showAlleys={showAlleys}
              onToggleAlleys={setShowAlleys}
              showExcludedRoads={showExcludedRoads}
              onToggleExcludedRoads={setShowExcludedRoads}
              showPointMarkers={showPointMarkers}
              onTogglePointMarkers={setShowPointMarkers}
              showTrafficStations={showTrafficStations}
              onToggleTrafficStations={setShowTrafficStations}
              parkingBriefing={parkingBriefing}
              onOpenParkingBriefing={() => setDemandBriefOpen(true)}
            />

            <div className="flex-1 flex flex-col min-w-0">
              {/* Map Explorer Congestion View & Share Toolbar */}
              <div className="bg-white dark:bg-[#193A5A] border-b border-[#DDE3E6] dark:border-[#1F4480] px-4 py-2 flex flex-wrap items-center justify-between gap-2.5">
                <div className="text-xs text-[#193A5A] dark:text-[#D3ECEF] flex flex-wrap items-center gap-1.5">
                  <span className="font-bold text-[#0E2730] dark:text-white">
                    Street Parking Check:
                  </span>
                  <span>
                    {activeNeighbourhood?.descriptiveName || 'Loading…'}
                    {activeNeighbourhood ? ` (${activeNeighbourhood.wardName} Ward)` : ''}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {showEfficiencyHeatmap ? 'Heatmap On' : 'Heatmap Off'}
                    {isolateCongestedOnly ? ' · Tight Blocks Only' : ''}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {rules.seasonMode === 'winter'
                      ? `Winter Snow (${rules.winterClearedWidthM.toFixed(1)}m Cleared)`
                      : 'Bare Curb (Summer)'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div
                    role="group"
                    aria-label="Quick seasonal curb toggle"
                    className="inline-flex items-center gap-1 p-0.5 bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md"
                  >
                    <button
                      type="button"
                      aria-pressed={rules.seasonMode === 'summer'}
                      onClick={() => setRules((prev) => ({ ...prev, seasonMode: 'summer' }))}
                      className={`min-h-[34px] px-2.5 py-1 inline-flex items-center gap-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        rules.seasonMode === 'summer'
                          ? 'bg-[#005087] text-white'
                          : 'text-[#0E2730] dark:text-[#F4F2F1] hover:bg-[#ECEFF0] dark:hover:bg-[#193A5A]'
                      }`}
                    >
                      <Sun className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>Summer</span>
                    </button>
                    <button
                      type="button"
                      aria-pressed={rules.seasonMode === 'winter'}
                      onClick={() => setRules((prev) => ({ ...prev, seasonMode: 'winter' }))}
                      className={`min-h-[34px] px-2.5 py-1 inline-flex items-center gap-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        rules.seasonMode === 'winter'
                          ? 'bg-[#005087] text-white'
                          : 'text-[#0E2730] dark:text-[#F4F2F1] hover:bg-[#ECEFF0] dark:hover:bg-[#193A5A]'
                      }`}
                    >
                      <Snowflake className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>Winter ({rules.winterClearedWidthM.toFixed(1)}m)</span>
                    </button>
                  </div>

                  <ShareViewControl
                    selectedWardName={selectedWardName}
                    activeNeighbourhood={activeNeighbourhood}
                    selectedBlock={selectedBlock}
                    colorMode={colorMode}
                    showEfficiencyHeatmap={showEfficiencyHeatmap}
                    heatmapIntensity={heatmapIntensity}
                    isolateCongestedOnly={isolateCongestedOnly}
                    showAlleys={showAlleys}
                    showExcludedRoads={showExcludedRoads}
                    showPointMarkers={showPointMarkers}
                    rules={rules}
                  />
                </div>
              </div>

              <div className="flex-1 min-h-[420px]">
                <InteractiveCurbMap
                  isDark={isDark}
                  activeWard={activeWard}
                  activeNeighbourhood={activeNeighbourhood}
                  mapFocusRequest={mapFocusRequest}
                  blocks={evaluatedBlocks}
                  alleys={inventory?.alleys || []}
                  excludedRoads={inventory?.excludedRoads || []}
                  mapPoints={inventory?.mapPoints || []}
                  trafficStations={inventory?.trafficStations || []}
                  customPins={customPins}
                  selectedBlockId={selectedBlock?.id || null}
                  onSelectBlock={(id) => setSelectedBlockId(id)}
                  colorMode={colorMode}
                  onChangeColorMode={setColorMode}
                  showEfficiencyHeatmap={showEfficiencyHeatmap}
                  onToggleEfficiencyHeatmap={setShowEfficiencyHeatmap}
                  heatmapIntensity={heatmapIntensity}
                  isolateCongestedOnly={isolateCongestedOnly}
                  onToggleIsolateCongestedOnly={setIsolateCongestedOnly}
                  showAlleys={showAlleys}
                  showExcludedRoads={showExcludedRoads}
                  showPointMarkers={showPointMarkers}
                  showTrafficStations={showTrafficStations}
                  pinModeType={pinModeType}
                  onAddCustomPin={handleAddCustomPin}
                  onDeleteCustomPin={handleDeleteCustomPin}
                  loading={loadingInventory}
                />
              </div>

              <BlockCurbStripInspector
                block={selectedBlock}
                rules={rules}
                pinModeType={pinModeType}
                onChangePinModeType={setPinModeType}
                customPinCount={customPins.length}
                onClearCustomPins={handleClearCustomPins}
              />
            </div>
          </div>
        )}

        {activeTab === 'ledger' && (
          <InventoryLedgerView
            wards={directory?.wards || []}
            neighbourhoods={directory?.neighbourhoods || []}
            cityCommuteDistance={directory?.cityCommuteDistance ?? null}
            carOwnershipModel={directory?.carOwnershipModel ?? null}
            garageSuiteModel={directory?.garageSuiteModel ?? null}
            ward={activeWard}
            onSelectWard={handleSelectWard}
            customPins={customPins}
            neighbourhood={activeNeighbourhood}
            blocks={evaluatedBlocks}
            alleyCount={inventory?.alleys.length || 0}
            rules={rules}
            onSelectNeighbourhoodOnMap={(neighbourhoodId) => {
              const matchedNbhd = directory?.neighbourhoods.find(
                (n) => n.id === neighbourhoodId
              );
              if (
                matchedNbhd &&
                selectedWardName !== 'ALL' &&
                selectedWardName !== matchedNbhd.wardName
              ) {
                setSelectedWardName(matchedNbhd.wardName);
              }
              handleSelectNeighbourhood(neighbourhoodId);
              setActiveTab('map');
            }}
            onInspectBlockOnMap={(blockId, neighbourhoodId) => {
              if (neighbourhoodId && neighbourhoodId !== selectedNbhdId) {
                pendingUrlBlockIdRef.current = blockId;
                const matchedNbhd = directory?.neighbourhoods.find(
                  (n) => n.id === neighbourhoodId
                );
                if (
                  matchedNbhd &&
                  selectedWardName !== 'ALL' &&
                  selectedWardName !== matchedNbhd.wardName
                ) {
                  setSelectedWardName(matchedNbhd.wardName);
                }
                setSelectedNbhdId(neighbourhoodId);
                setActiveTab('map');
                return;
              }
              setSelectedBlockId(blockId);
              setMapFocusRequest((prev) => ({
                seq: (prev?.seq ?? 0) + 1,
                kind: 'block',
                blockId,
              }));
              setActiveTab('map');
            }}
          />
        )}

        {activeTab === 'rankings' && (
          <RankingsView
            wards={directory?.wards || []}
            neighbourhoods={directory?.neighbourhoods || []}
            activeWard={activeWard}
            activeNeighbourhood={activeNeighbourhood}
            customPins={customPins}
            rules={rules}
            onJumpToWardOnMap={(wardName) => {
              handleSelectWard(wardName);
              const matchedWard = directory?.wards.find(
                (w) => w.name.toLowerCase() === wardName.toLowerCase()
              );
              if (matchedWard) {
                setMapFocusRequest((prev) => ({
                  seq: (prev?.seq ?? 0) + 1,
                  kind: 'neighbourhood',
                  bbox: matchedWard.bbox,
                }));
              }
              setActiveTab('map');
            }}
            onJumpToNeighbourhoodOnMap={(neighbourhoodId) => {
              const matchedNbhd = directory?.neighbourhoods.find(
                (n) => n.id === neighbourhoodId
              );
              if (
                matchedNbhd &&
                selectedWardName !== 'ALL' &&
                selectedWardName !== matchedNbhd.wardName
              ) {
                setSelectedWardName(matchedNbhd.wardName);
              }
              handleSelectNeighbourhood(neighbourhoodId);
              setActiveTab('map');
            }}
            onJumpToBlockOnMap={(blockId, neighbourhoodId) => {
              if (neighbourhoodId && neighbourhoodId !== selectedNbhdId) {
                pendingUrlBlockIdRef.current = blockId;
                const matchedNbhd = directory?.neighbourhoods.find(
                  (n) => n.id === neighbourhoodId
                );
                if (
                  matchedNbhd &&
                  selectedWardName !== 'ALL' &&
                  selectedWardName !== matchedNbhd.wardName
                ) {
                  setSelectedWardName(matchedNbhd.wardName);
                }
                setSelectedNbhdId(neighbourhoodId);
                setActiveTab('map');
                return;
              }
              setSelectedBlockId(blockId);
              setMapFocusRequest((prev) => ({
                seq: (prev?.seq ?? 0) + 1,
                kind: 'block',
                blockId,
              }));
              setActiveTab('map');
            }}
            onOpenBriefingForNeighbourhood={(neighbourhoodId) => {
              const matchedNbhd = directory?.neighbourhoods.find(
                (n) => n.id === neighbourhoodId
              );
              if (matchedNbhd) {
                if (
                  selectedWardName !== 'ALL' &&
                  selectedWardName !== matchedNbhd.wardName
                ) {
                  setSelectedWardName(matchedNbhd.wardName);
                }
                setSelectedNbhdId(neighbourhoodId);
                setDemandBriefOpen(true);
              }
            }}
            onOpenMethodology={() => setActiveTab('methodology')}
          />
        )}

        {activeTab === 'data' && (
          <DataAndLayersView
            ward={activeWard}
            neighbourhood={activeNeighbourhood}
            blocks={evaluatedBlocks}
            selectedBlock={selectedBlock}
            rules={rules}
            datasetStats={inventory?.datasetStats || []}
            queryDurationMs={inventory?.queryDurationMs || 0}
            customPins={customPins}
            onImportCustomPins={(imported) =>
              setCustomPins((prev) => [...prev, ...imported])
            }
            onDeleteCustomPin={handleDeleteCustomPin}
            onClearCustomPins={handleClearCustomPins}
          />
        )}

        {activeTab === 'methodology' && (
          <MethodologyAssumptionsView
            rules={rules}
            activeNeighbourhood={activeNeighbourhood}
            carOwnershipModel={directory?.carOwnershipModel ?? null}
            garageSuiteModel={directory?.garageSuiteModel ?? null}
            onJumpToMap={() => setActiveTab('map')}
          />
        )}
      </main>

      {/* Persistent Municipal Footer with Consistent 311 Help (WCAG 2.2 SC 3.2.6) */}
      <footer className="bg-white dark:bg-[#193A5A] border-t border-[#DDE3E6] dark:border-[#1F4480] px-4 sm:px-6 py-3.5 text-xs text-[#193A5A] dark:text-[#D3ECEF] flex flex-wrap items-center justify-end gap-3">
        <div className="flex flex-wrap items-center gap-4">
          <button
            type="button"
            onClick={() => setActiveTab('rankings')}
            className="min-h-[32px] px-2.5 py-1 font-semibold text-[#005087] dark:text-white underline hover:no-underline cursor-pointer"
          >
            City Rankings
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('data')}
            className="min-h-[32px] px-2.5 py-1 font-semibold text-[#005087] dark:text-white underline hover:no-underline cursor-pointer"
          >
            Open Data &amp; Layers
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('methodology')}
            className="min-h-[32px] px-2.5 py-1 font-semibold text-[#005087] dark:text-white underline hover:no-underline cursor-pointer"
          >
            How It Works &amp; Assumptions
          </button>
          <button
            type="button"
            onClick={() => setHelpOpen(true)}
            className="min-h-[32px] px-2.5 py-1 font-semibold text-[#005087] dark:text-white underline hover:no-underline cursor-pointer"
          >
            Curbside Parking Guide &amp; 311 Help
          </button>
        </div>
      </footer>

      {/* Thumb-Zone Mobile Bottom Navigation Bar (< 1280px, >= 44px touch targets) */}
      <nav
        aria-label="Mobile view navigation"
        className="xl:hidden fixed bottom-0 inset-x-0 z-[650] h-14 bg-white dark:bg-[#193A5A] border-t border-[#C7D0D4] dark:border-[#1F4480] grid grid-cols-3 px-1"
      >
        <button
          type="button"
          aria-current={activeTab === 'story' ? 'page' : undefined}
          onClick={() => setActiveTab('story')}
          className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold cursor-pointer ${
            activeTab === 'story'
              ? 'text-[#005087] dark:text-[#F9D41B]'
              : 'text-[#193A5A] dark:text-[#ECEFF0]'
          }`}
        >
          <BookOpen className="w-4 h-4" aria-hidden="true" />
          <span>Story</span>
        </button>
        <button
          type="button"
          aria-current={activeTab === 'map' ? 'page' : undefined}
          onClick={() => setActiveTab('map')}
          className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold cursor-pointer ${
            activeTab === 'map'
              ? 'text-[#005087] dark:text-[#F9D41B]'
              : 'text-[#193A5A] dark:text-[#ECEFF0]'
          }`}
        >
          <MapIcon className="w-4 h-4" aria-hidden="true" />
          <span>Map</span>
        </button>
        <button
          type="button"
          aria-current={activeTab === 'ledger' ? 'page' : undefined}
          onClick={() => setActiveTab('ledger')}
          className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold cursor-pointer ${
            activeTab === 'ledger'
              ? 'text-[#005087] dark:text-[#F9D41B]'
              : 'text-[#193A5A] dark:text-[#ECEFF0]'
          }`}
        >
          <Table2 className="w-4 h-4" aria-hidden="true" />
          <span>Ward</span>
        </button>
      </nav>

      {/* Accessible 311 & Curbside Rules Modal */}
      <Help311Modal open={helpOpen} onClose={() => setHelpOpen(false)} />

      {/* Accessible Neighbourhood Parking Demand & Mitigation Briefing Modal */}
      <DemandMitigationModal
        open={demandBriefOpen}
        onClose={() => setDemandBriefOpen(false)}
        neighbourhood={activeNeighbourhood}
        briefing={parkingBriefing}
        onOpenFullMethodology={() => {
          setDemandBriefOpen(false);
          setActiveTab('methodology');
        }}
      />
    </div>
  );
}
