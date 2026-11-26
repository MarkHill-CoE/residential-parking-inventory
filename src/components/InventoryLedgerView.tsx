import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  Download,
  Loader2,
  MapPin,
  Search,
} from 'lucide-react';
import type {
  CarOwnershipModelCitySummary,
  CustomPinOverride,
  EvaluatedBlock,
  GarageSuiteCitySummary,
  NeighbourhoodSummary,
  RoadSegmentRaw,
  RuleConfig,
  StatCanCityCommuteDistanceSummary,
  StreetRollup,
  WardInventoryPayload,
  WardSummary,
} from '../types/parking';
import {
  evaluateNeighbourhoodBlocks,
  exportCarOwnershipModelToCsv,
  exportGarageSuitePressureToCsv,
  groupBlocksByStreet,
} from '../lib/curbSolver';
import {
  fetchWardInventoryCached,
  getCachedWardInventory,
} from '../lib/wardInventoryClient';

// Displays a searchable, sortable table of parking spaces by street and block across a selected Ward
interface InventoryLedgerViewProps {
  wards?: WardSummary[];
  neighbourhoods?: NeighbourhoodSummary[];
  cityCommuteDistance?: StatCanCityCommuteDistanceSummary | null;
  carOwnershipModel?: CarOwnershipModelCitySummary | null;
  garageSuiteModel?: GarageSuiteCitySummary | null;
  ward?: WardSummary | null;
  onSelectWard?: (wardName: string) => void;
  customPins?: CustomPinOverride[];
  neighbourhood: NeighbourhoodSummary | null;
  blocks: EvaluatedBlock[];
  alleyCount?: number;
  rules: RuleConfig;
  onSelectNeighbourhoodOnMap?: (neighbourhoodId: string) => void;
  onInspectBlockOnMap: (blockId: string, neighbourhoodId?: string) => void;
}

type SortCriterion =
  | 'design'
  | 'conservative'
  | 'usable'
  | 'traffic'
  | 'car_rank'
  | 'est_total_cars'
  | 'est_cars_hh'
  | 'garage_rank'
  | 'suites_no_garage'
  | 'suite_pct'
  | 'hh_per_garage'
  | 'res_parcels'
  | 'population'
  | 'working_age'
  | 'income'
  | 'housing_30pct'
  | 'homeownership'
  | 'adults_per_hh'
  | 'commute_distance'
  | 'commuters'
  | 'name';

type StreetBlockColumnSortKey =
  | 'name'
  | 'road_type'
  | 'traffic'
  | 'blocks_or_lr'
  | 'total_curb'
  | 'no_parking'
  | 'open_curb'
  | 'design'
  | 'conservative'
  | 'renyi';

const getStreetRoadTypeLabel = (st: StreetRollup): string => {
  const accessLabel =
    st.alleyBackedBlocks > 0 && st.frontDrivewayBlocks === 0
      ? 'Alley-Backed'
      : st.frontDrivewayBlocks > 0 && st.alleyBackedBlocks === 0
      ? 'Front-Driveway'
      : `${st.alleyBackedBlocks} Alley / ${st.frontDrivewayBlocks} Front`;
  return `${st.roadClasses.join('/')} · ${accessLabel}`;
};

export const InventoryLedgerView: React.FC<InventoryLedgerViewProps> = ({
  wards = [],
  neighbourhoods = [],
  cityCommuteDistance = null,
  carOwnershipModel = null,
  garageSuiteModel = null,
  ward = null,
  onSelectWard,
  customPins = [],
  neighbourhood,
  blocks,
  alleyCount = 0,
  rules,
  onSelectNeighbourhoodOnMap,
  onInspectBlockOnMap,
}) => {
  const [tableLevel, setTableLevel] = useState<
    'street' | 'block' | 'neighbourhood' | 'car_model' | 'garage_suites'
  >('street');
  const [searchQuery, setSearchQuery] = useState('');
  const [classFilter, setClassFilter] = useState<'ALL' | 'Local' | 'Collector' | 'Service'>('ALL');
  const [typologyFilter, setTypologyFilter] = useState<'ALL' | 'ALLEY' | 'DRIVEWAY'>('ALL');
  const [sortBy, setSortBy] = useState<SortCriterion>('design');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');
  const [columnSortKey, setColumnSortKey] = useState<StreetBlockColumnSortKey | null>(null);
  const [expandedStreets, setExpandedStreets] = useState<Record<string, boolean>>({});

  const activeStreetBlockSortKey: StreetBlockColumnSortKey | null = useMemo(() => {
    if (columnSortKey) return columnSortKey;
    if (sortBy === 'design') return 'design';
    if (sortBy === 'conservative') return 'conservative';
    if (sortBy === 'usable') return 'open_curb';
    if (sortBy === 'traffic') return 'traffic';
    if (sortBy === 'name') return 'name';
    return null;
  }, [columnSortKey, sortBy]);

  const handleSortSelectChange = (nextSort: SortCriterion) => {
    setSortBy(nextSort);
    setColumnSortKey(null);
    setSortDirection(
      nextSort === 'name' || nextSort === 'car_rank' || nextSort === 'garage_rank' ? 'asc' : 'desc'
    );
  };

  const handleHeaderDoubleClick = (
    colKey: StreetBlockColumnSortKey,
    defaultDir: 'asc' | 'desc'
  ) => {
    if (activeStreetBlockSortKey === colKey) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setColumnSortKey(colKey);
      setSortDirection(defaultDir);
      if (colKey === 'design') setSortBy('design');
      else if (colKey === 'conservative') setSortBy('conservative');
      else if (colKey === 'open_curb') setSortBy('usable');
      else if (colKey === 'traffic') setSortBy('traffic');
      else if (colKey === 'name') setSortBy('name');
    }
  };

  const renderSortIndicator = (colKey: StreetBlockColumnSortKey) => {
    if (activeStreetBlockSortKey !== colKey) {
      return <ArrowUpDown className="w-3 h-3 shrink-0 opacity-45" aria-hidden="true" />;
    }
    return sortDirection === 'asc' ? (
      <ArrowUp className="w-3.5 h-3.5 shrink-0 text-[#005087] dark:text-[#7DD3FC]" aria-hidden="true" />
    ) : (
      <ArrowDown className="w-3.5 h-3.5 shrink-0 text-[#005087] dark:text-[#7DD3FC]" aria-hidden="true" />
    );
  };

  const getHeaderAriaSort = (
    colKey: StreetBlockColumnSortKey
  ): 'ascending' | 'descending' | 'none' => {
    if (activeStreetBlockSortKey !== colKey) return 'none';
    return sortDirection === 'asc' ? 'ascending' : 'descending';
  };

  const sortedWards = useMemo(
    () => [...wards].sort((a, b) => a.name.localeCompare(b.name)),
    [wards]
  );

  const defaultWardName = ward?.name || neighbourhood?.wardName || sortedWards[0]?.name || '';
  const [selectedWardName, setSelectedWardName] = useState<string>(defaultWardName);

  useEffect(() => {
    if (ward?.name) {
      setSelectedWardName(ward.name);
    } else if (!selectedWardName && defaultWardName) {
      setSelectedWardName(defaultWardName);
    }
  }, [ward?.name, defaultWardName, selectedWardName]);

  const effectiveWardName = selectedWardName || defaultWardName;
  const activeWardObj = useMemo(
    () =>
      sortedWards.find((w) => w.name.toLowerCase() === effectiveWardName.toLowerCase()) ||
      ward ||
      null,
    [sortedWards, effectiveWardName, ward]
  );

  const [wardPayload, setWardPayload] = useState<WardInventoryPayload | null>(() =>
    effectiveWardName ? getCachedWardInventory(effectiveWardName) : null
  );
  const [wardLoading, setWardLoading] = useState<boolean>(false);
  const [wardError, setWardError] = useState<string | null>(null);

  useEffect(() => {
    if (!effectiveWardName) {
      setWardPayload(null);
      setWardError(null);
      setWardLoading(false);
      return;
    }

    const cached = getCachedWardInventory(effectiveWardName);
    if (cached) {
      setWardPayload(cached);
      setWardError(null);
      setWardLoading(false);
      return;
    }

    let cancelled = false;
    setWardPayload(null);
    setWardLoading(true);
    setWardError(null);

    fetchWardInventoryCached(effectiveWardName)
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
  }, [effectiveWardName]);

  const wardCompiled = useMemo(() => {
    if (!effectiveWardName || !wardPayload) return null;
    if (wardPayload.ward.name.toLowerCase() !== effectiveWardName.toLowerCase()) return null;

    const rawBlocks: RoadSegmentRaw[] = [];
    const neighbourhoodByBlockId = new Map<string, NeighbourhoodSummary>();
    for (const item of wardPayload.items) {
      for (const blk of item.eligibleBlocks) {
        rawBlocks.push(blk);
        neighbourhoodByBlockId.set(blk.id, item.neighbourhood);
      }
    }

    const evaluated = evaluateNeighbourhoodBlocks(rawBlocks, customPins, rules);
    return {
      blocks: evaluated,
      neighbourhoodByBlockId,
      neighbourhoodCount: wardPayload.neighbourhoodCount,
      alleyCount: wardPayload.totalAlleyCount,
    };
  }, [effectiveWardName, wardPayload, customPins, rules]);

  const sourceBlocks = useMemo(() => {
    if (wardCompiled) return wardCompiled.blocks;
    if (wardLoading) return [];
    return blocks;
  }, [wardCompiled, wardLoading, blocks]);

  const effectiveAlleyCount = wardCompiled
    ? wardCompiled.alleyCount
    : wardLoading
    ? 0
    : alleyCount;

  const handleWardChange = (nextWardName: string) => {
    setSelectedWardName(nextWardName);
    setExpandedStreets({});
    onSelectWard?.(nextWardName);
  };

  // Filters street blocks based on citizen search text, road type, and alley vs. front-driveway access
  const filteredBlocks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sourceBlocks.filter((b) => {
      if (classFilter !== 'ALL' && b.roadClassCategory !== classFilter) return false;
      if (typologyFilter === 'ALLEY' && !b.hasRearAlley) return false;
      if (typologyFilter === 'DRIVEWAY' && b.hasRearAlley) return false;
      if (q) {
        const nbhdName =
          wardCompiled?.neighbourhoodByBlockId.get(b.id)?.descriptiveName.toLowerCase() || '';
        if (
          !b.streetName.toLowerCase().includes(q) &&
          !b.blockLabel.toLowerCase().includes(q) &&
          !b.id.toLowerCase().includes(q) &&
          !nbhdName.includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [sourceBlocks, wardCompiled, searchQuery, classFilter, typologyFilter]);

  const sortedBlocks = useMemo(() => {
    const copy = [...filteredBlocks];
    const dir = sortDirection === 'asc' ? 1 : -1;
    copy.sort((a, b) => {
      if (activeStreetBlockSortKey) {
        if (activeStreetBlockSortKey === 'design') {
          return (
            (a.totalDesignStalls - b.totalDesignStalls) * dir ||
            a.streetName.localeCompare(b.streetName, undefined, { numeric: true })
          );
        }
        if (activeStreetBlockSortKey === 'conservative') {
          return (
            (a.totalConservativeStalls - b.totalConservativeStalls) * dir ||
            a.streetName.localeCompare(b.streetName, undefined, { numeric: true })
          );
        }
        if (activeStreetBlockSortKey === 'open_curb') {
          return (
            (a.totalUsableCurbM - b.totalUsableCurbM) * dir ||
            a.streetName.localeCompare(b.streetName, undefined, { numeric: true })
          );
        }
        if (activeStreetBlockSortKey === 'no_parking') {
          return (
            (a.totalRestrictedCurbM - b.totalRestrictedCurbM) * dir ||
            a.streetName.localeCompare(b.streetName, undefined, { numeric: true })
          );
        }
        if (activeStreetBlockSortKey === 'total_curb') {
          return (
            (a.totalGrossCurbM - b.totalGrossCurbM) * dir ||
            a.streetName.localeCompare(b.streetName, undefined, { numeric: true })
          );
        }
        if (activeStreetBlockSortKey === 'renyi') {
          return (
            (a.totalRenyiExpectedStalls - b.totalRenyiExpectedStalls) * dir ||
            a.streetName.localeCompare(b.streetName, undefined, { numeric: true })
          );
        }
        if (activeStreetBlockSortKey === 'blocks_or_lr') {
          const sumA = a.leftCurb.designStalls + a.rightCurb.designStalls;
          const sumB = b.leftCurb.designStalls + b.rightCurb.designStalls;
          return (
            (sumA - sumB) * dir ||
            (a.leftCurb.designStalls - b.leftCurb.designStalls) * dir ||
            a.streetName.localeCompare(b.streetName, undefined, { numeric: true })
          );
        }
        if (activeStreetBlockSortKey === 'traffic') {
          const va = a.trafficVolume?.avgWeekdayVolume ?? null;
          const vb = b.trafficVolume?.avgWeekdayVolume ?? null;
          if (va == null && vb == null) return b.totalDesignStalls - a.totalDesignStalls;
          if (va == null) return 1;
          if (vb == null) return -1;
          return (va - vb) * dir || b.totalDesignStalls - a.totalDesignStalls;
        }
        if (activeStreetBlockSortKey === 'road_type') {
          const nbA = wardCompiled?.neighbourhoodByBlockId.get(a.id)?.descriptiveName || '';
          const nbB = wardCompiled?.neighbourhoodByBlockId.get(b.id)?.descriptiveName || '';
          const labelA = `${nbA ? `${nbA} · ` : ''}${a.roadClassCategory} · ${a.speedLimitKmh} km/h · ${
            a.hasRearAlley ? 'Alley-Backed' : 'Front-Driveway'
          }`;
          const labelB = `${nbB ? `${nbB} · ` : ''}${b.roadClassCategory} · ${b.speedLimitKmh} km/h · ${
            b.hasRearAlley ? 'Alley-Backed' : 'Front-Driveway'
          }`;
          return (
            labelA.localeCompare(labelB, undefined, { numeric: true }) * dir ||
            a.streetName.localeCompare(b.streetName, undefined, { numeric: true })
          );
        }
        if (activeStreetBlockSortKey === 'name') {
          return (
            (a.streetName.localeCompare(b.streetName, undefined, { numeric: true }) ||
              a.blockLabel.localeCompare(b.blockLabel, undefined, { numeric: true })) * dir
          );
        }
      }

      if (sortBy === 'population') {
        const pa =
          wardCompiled?.neighbourhoodByBlockId.get(a.id)?.census2021?.totalPopulation ?? -1;
        const pb =
          wardCompiled?.neighbourhoodByBlockId.get(b.id)?.census2021?.totalPopulation ?? -1;
        return pb - pa || b.totalDesignStalls - a.totalDesignStalls;
      }
      if (sortBy === 'working_age') {
        const wa =
          wardCompiled?.neighbourhoodByBlockId.get(a.id)?.census2021?.workingAge15To64 ?? -1;
        const wb =
          wardCompiled?.neighbourhoodByBlockId.get(b.id)?.census2021?.workingAge15To64 ?? -1;
        return wb - wa || b.totalDesignStalls - a.totalDesignStalls;
      }
      if (sortBy === 'income') {
        const ia =
          wardCompiled?.neighbourhoodByBlockId.get(a.id)?.census2021?.household
            .medianHouseholdIncome ?? -1;
        const ib =
          wardCompiled?.neighbourhoodByBlockId.get(b.id)?.census2021?.household
            .medianHouseholdIncome ?? -1;
        return ib - ia || b.totalDesignStalls - a.totalDesignStalls;
      }
      if (sortBy === 'housing_30pct') {
        const ha =
          wardCompiled?.neighbourhoodByBlockId.get(a.id)?.census2021?.household
            .spending30PctPlusPct ?? -1;
        const hb =
          wardCompiled?.neighbourhoodByBlockId.get(b.id)?.census2021?.household
            .spending30PctPlusPct ?? -1;
        return hb - ha || b.totalDesignStalls - a.totalDesignStalls;
      }
      if (sortBy === 'homeownership') {
        const oa =
          wardCompiled?.neighbourhoodByBlockId.get(a.id)?.census2021?.household.ownerPct ?? -1;
        const ob =
          wardCompiled?.neighbourhoodByBlockId.get(b.id)?.census2021?.household.ownerPct ?? -1;
        return ob - oa || b.totalDesignStalls - a.totalDesignStalls;
      }
      if (sortBy === 'adults_per_hh') {
        const aa =
          wardCompiled?.neighbourhoodByBlockId.get(a.id)?.census2021?.household
            .avgAdultsPerHousehold ?? -1;
        const ab =
          wardCompiled?.neighbourhoodByBlockId.get(b.id)?.census2021?.household
            .avgAdultsPerHousehold ?? -1;
        return ab - aa || b.totalDesignStalls - a.totalDesignStalls;
      }
      if (sortBy === 'commute_distance') {
        const da =
          wardCompiled?.neighbourhoodByBlockId.get(a.id)?.census2021?.commuting
            ?.avgCommuteDistanceKm ?? -1;
        const db =
          wardCompiled?.neighbourhoodByBlockId.get(b.id)?.census2021?.commuting
            ?.avgCommuteDistanceKm ?? -1;
        return db - da || b.totalDesignStalls - a.totalDesignStalls;
      }
      if (sortBy === 'commuters') {
        const ca =
          wardCompiled?.neighbourhoodByBlockId.get(a.id)?.census2021?.commuting?.totalCommuters ??
          -1;
        const cb =
          wardCompiled?.neighbourhoodByBlockId.get(b.id)?.census2021?.commuting?.totalCommuters ??
          -1;
        return cb - ca || b.totalDesignStalls - a.totalDesignStalls;
      }
      return (
        a.streetName.localeCompare(b.streetName, undefined, { numeric: true }) ||
        a.blockLabel.localeCompare(b.blockLabel, undefined, { numeric: true })
      );
    });
    return copy;
  }, [filteredBlocks, sortBy, activeStreetBlockSortKey, sortDirection, wardCompiled]);

  const streetRollups: StreetRollup[] = useMemo(() => {
    const rollups = groupBlocksByStreet(filteredBlocks);
    const dir = sortDirection === 'asc' ? 1 : -1;
    rollups.sort((a, b) => {
      const key = activeStreetBlockSortKey;
      if (key === 'design') {
        return (
          (a.designStalls - b.designStalls) * dir ||
          a.streetName.localeCompare(b.streetName, undefined, { numeric: true })
        );
      }
      if (key === 'conservative') {
        return (
          (a.conservativeStalls - b.conservativeStalls) * dir ||
          a.streetName.localeCompare(b.streetName, undefined, { numeric: true })
        );
      }
      if (key === 'open_curb') {
        return (
          (a.usableCurbM - b.usableCurbM) * dir ||
          a.streetName.localeCompare(b.streetName, undefined, { numeric: true })
        );
      }
      if (key === 'no_parking') {
        return (
          (a.restrictedCurbM - b.restrictedCurbM) * dir ||
          a.streetName.localeCompare(b.streetName, undefined, { numeric: true })
        );
      }
      if (key === 'total_curb') {
        return (
          (a.grossCurbM - b.grossCurbM) * dir ||
          a.streetName.localeCompare(b.streetName, undefined, { numeric: true })
        );
      }
      if (key === 'blocks_or_lr') {
        return (
          (a.blockCount - b.blockCount) * dir ||
          a.streetName.localeCompare(b.streetName, undefined, { numeric: true })
        );
      }
      if (key === 'renyi') {
        return (
          (a.renyiExpectedStalls - b.renyiExpectedStalls) * dir ||
          a.streetName.localeCompare(b.streetName, undefined, { numeric: true })
        );
      }
      if (key === 'traffic') {
        const va = a.trafficVolume?.avgWeekdayVolume ?? null;
        const vb = b.trafficVolume?.avgWeekdayVolume ?? null;
        if (va == null && vb == null) return b.designStalls - a.designStalls;
        if (va == null) return 1;
        if (vb == null) return -1;
        return (va - vb) * dir || b.designStalls - a.designStalls;
      }
      if (key === 'road_type') {
        return (
          getStreetRoadTypeLabel(a).localeCompare(getStreetRoadTypeLabel(b), undefined, {
            numeric: true,
          }) * dir || a.streetName.localeCompare(b.streetName, undefined, { numeric: true })
        );
      }
      if (key === 'name') {
        return a.streetName.localeCompare(b.streetName, undefined, { numeric: true }) * dir;
      }
      return a.streetName.localeCompare(b.streetName, undefined, { numeric: true });
    });
    return rollups;
  }, [filteredBlocks, activeStreetBlockSortKey, sortDirection]);

  const wardNeighbourhoodRows = useMemo(() => {
    const baseNbhds: NeighbourhoodSummary[] = wardPayload
      ? wardPayload.items.map((it) => it.neighbourhood)
      : effectiveWardName
      ? neighbourhoods.filter(
          (n) => n.wardName.toLowerCase() === effectiveWardName.toLowerCase()
        )
      : neighbourhood
      ? [neighbourhood]
      : [];

    const statsByNbhdId = new Map<
      string,
      {
        blockCount: number;
        usableCurbM: number;
        designStalls: number;
        conservativeStalls: number;
      }
    >();

    if (wardCompiled) {
      for (const blk of filteredBlocks) {
        const nb = wardCompiled.neighbourhoodByBlockId.get(blk.id);
        if (!nb) continue;
        const cur = statsByNbhdId.get(nb.id) || {
          blockCount: 0,
          usableCurbM: 0,
          designStalls: 0,
          conservativeStalls: 0,
        };
        cur.blockCount += 1;
        cur.usableCurbM += blk.totalUsableCurbM;
        cur.designStalls += blk.totalDesignStalls;
        cur.conservativeStalls += blk.totalConservativeStalls;
        statsByNbhdId.set(nb.id, cur);
      }
    } else if (neighbourhood) {
      statsByNbhdId.set(neighbourhood.id, {
        blockCount: filteredBlocks.length,
        usableCurbM: filteredBlocks.reduce((s, b) => s + b.totalUsableCurbM, 0),
        designStalls: filteredBlocks.reduce((s, b) => s + b.totalDesignStalls, 0),
        conservativeStalls: filteredBlocks.reduce((s, b) => s + b.totalConservativeStalls, 0),
      });
    }

    const q = searchQuery.trim().toLowerCase();
    const rows = baseNbhds
      .filter((n) => {
        if (!q) return true;
        return (
          n.descriptiveName.toLowerCase().includes(q) ||
          n.name.toLowerCase().includes(q) ||
          n.number.toLowerCase().includes(q)
        );
      })
      .map((n) => {
        const st = statsByNbhdId.get(n.id);
        return {
          neighbourhood: n,
          hasCurbStats: Boolean(wardCompiled || (neighbourhood && n.id === neighbourhood.id)),
          blockCount: st?.blockCount ?? 0,
          usableCurbM: st?.usableCurbM ?? 0,
          designStalls: st?.designStalls ?? 0,
          conservativeStalls: st?.conservativeStalls ?? 0,
        };
      });

    rows.sort((a, b) => {
      if (sortBy === 'population') {
        const pa = a.neighbourhood.census2021?.totalPopulation ?? -1;
        const pb = b.neighbourhood.census2021?.totalPopulation ?? -1;
        return pb - pa || a.neighbourhood.descriptiveName.localeCompare(b.neighbourhood.descriptiveName);
      }
      if (sortBy === 'working_age') {
        const wa = a.neighbourhood.census2021?.workingAge15To64 ?? -1;
        const wb = b.neighbourhood.census2021?.workingAge15To64 ?? -1;
        return wb - wa || a.neighbourhood.descriptiveName.localeCompare(b.neighbourhood.descriptiveName);
      }
      if (sortBy === 'income') {
        const ia = a.neighbourhood.census2021?.household.medianHouseholdIncome ?? -1;
        const ib = b.neighbourhood.census2021?.household.medianHouseholdIncome ?? -1;
        return ib - ia || a.neighbourhood.descriptiveName.localeCompare(b.neighbourhood.descriptiveName);
      }
      if (sortBy === 'housing_30pct') {
        const ha = a.neighbourhood.census2021?.household.spending30PctPlusPct ?? -1;
        const hb = b.neighbourhood.census2021?.household.spending30PctPlusPct ?? -1;
        return hb - ha || a.neighbourhood.descriptiveName.localeCompare(b.neighbourhood.descriptiveName);
      }
      if (sortBy === 'homeownership') {
        const oa = a.neighbourhood.census2021?.household.ownerPct ?? -1;
        const ob = b.neighbourhood.census2021?.household.ownerPct ?? -1;
        return ob - oa || a.neighbourhood.descriptiveName.localeCompare(b.neighbourhood.descriptiveName);
      }
      if (sortBy === 'adults_per_hh') {
        const aa = a.neighbourhood.census2021?.household.avgAdultsPerHousehold ?? -1;
        const ab = b.neighbourhood.census2021?.household.avgAdultsPerHousehold ?? -1;
        return ab - aa || a.neighbourhood.descriptiveName.localeCompare(b.neighbourhood.descriptiveName);
      }
      if (sortBy === 'commute_distance') {
        const da = a.neighbourhood.census2021?.commuting?.avgCommuteDistanceKm ?? -1;
        const db = b.neighbourhood.census2021?.commuting?.avgCommuteDistanceKm ?? -1;
        return db - da || a.neighbourhood.descriptiveName.localeCompare(b.neighbourhood.descriptiveName);
      }
      if (sortBy === 'commuters') {
        const ca = a.neighbourhood.census2021?.commuting?.totalCommuters ?? -1;
        const cb = b.neighbourhood.census2021?.commuting?.totalCommuters ?? -1;
        return cb - ca || a.neighbourhood.descriptiveName.localeCompare(b.neighbourhood.descriptiveName);
      }
      if (sortBy === 'traffic') {
        const ta = a.neighbourhood.trafficVolume?.avgWeekdayVolume ?? -1;
        const tb = b.neighbourhood.trafficVolume?.avgWeekdayVolume ?? -1;
        return tb - ta || a.neighbourhood.descriptiveName.localeCompare(b.neighbourhood.descriptiveName);
      }
      if (sortBy === 'design' && a.hasCurbStats && b.hasCurbStats) {
        return b.designStalls - a.designStalls || a.neighbourhood.descriptiveName.localeCompare(b.neighbourhood.descriptiveName);
      }
      if (sortBy === 'conservative' && a.hasCurbStats && b.hasCurbStats) {
        return b.conservativeStalls - a.conservativeStalls || a.neighbourhood.descriptiveName.localeCompare(b.neighbourhood.descriptiveName);
      }
      if (sortBy === 'usable' && a.hasCurbStats && b.hasCurbStats) {
        return b.usableCurbM - a.usableCurbM || a.neighbourhood.descriptiveName.localeCompare(b.neighbourhood.descriptiveName);
      }
      if (sortBy === 'car_rank') {
        const ra = a.neighbourhood.census2021?.carOwnership?.rank ?? 9999;
        const rb = b.neighbourhood.census2021?.carOwnership?.rank ?? 9999;
        return ra - rb || a.neighbourhood.descriptiveName.localeCompare(b.neighbourhood.descriptiveName);
      }
      if (sortBy === 'est_total_cars') {
        const ca = a.neighbourhood.census2021?.carOwnership?.estTotalCars ?? -1;
        const cb = b.neighbourhood.census2021?.carOwnership?.estTotalCars ?? -1;
        return cb - ca || a.neighbourhood.descriptiveName.localeCompare(b.neighbourhood.descriptiveName);
      }
      if (sortBy === 'est_cars_hh') {
        const ha = a.neighbourhood.census2021?.carOwnership?.estCarsPerHousehold ?? -1;
        const hb = b.neighbourhood.census2021?.carOwnership?.estCarsPerHousehold ?? -1;
        return hb - ha || a.neighbourhood.descriptiveName.localeCompare(b.neighbourhood.descriptiveName);
      }
      return a.neighbourhood.descriptiveName.localeCompare(b.neighbourhood.descriptiveName);
    });

    return rows;
  }, [
    wardPayload,
    effectiveWardName,
    neighbourhoods,
    neighbourhood,
    wardCompiled,
    filteredBlocks,
    searchQuery,
    sortBy,
  ]);

  const carModelRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const included = neighbourhoods.filter(
      (n) =>
        n.census2021?.carOwnership != null &&
        n.census2021.carOwnership.rank != null &&
        (!q ||
          n.descriptiveName.toLowerCase().includes(q) ||
          n.name.toLowerCase().includes(q) ||
          n.wardName.toLowerCase().includes(q) ||
          n.number.toLowerCase().includes(q))
    );

    included.sort((a, b) => {
      const ca = a.census2021!.carOwnership!;
      const cb = b.census2021!.carOwnership!;
      if (sortBy === 'est_total_cars') {
        return cb.estTotalCars - ca.estTotalCars || (ca.rank ?? 9999) - (cb.rank ?? 9999);
      }
      if (sortBy === 'est_cars_hh') {
        return (
          cb.estCarsPerHousehold - ca.estCarsPerHousehold ||
          (ca.rank ?? 9999) - (cb.rank ?? 9999)
        );
      }
      if (sortBy === 'population') {
        return cb.pop15Plus - ca.pop15Plus || (ca.rank ?? 9999) - (cb.rank ?? 9999);
      }
      if (sortBy === 'homeownership') {
        return cb.ownerPct - ca.ownerPct || (ca.rank ?? 9999) - (cb.rank ?? 9999);
      }
      if (sortBy === 'housing_30pct') {
        return (
          cb.shelterBurden30Pct - ca.shelterBurden30Pct ||
          (ca.rank ?? 9999) - (cb.rank ?? 9999)
        );
      }
      if (sortBy === 'name') {
        return a.descriptiveName.localeCompare(b.descriptiveName);
      }
      // Default for 7-Variable Car Model: Rank 1..N (highest to lowest Est. Cars / Adult)
      return (ca.rank ?? 9999) - (cb.rank ?? 9999);
    });

    return included;
  }, [neighbourhoods, searchQuery, sortBy]);

  const handleDownloadCarModelCsv = () => {
    const csv = exportCarOwnershipModelToCsv(neighbourhoods);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'edmonton_census2021_car_ownership_model_ranked.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const garageSuiteRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const included = neighbourhoods.filter(
      (n) =>
        n.garageSuite != null &&
        n.garageSuite.rank != null &&
        (!q ||
          n.descriptiveName.toLowerCase().includes(q) ||
          n.name.toLowerCase().includes(q) ||
          n.wardName.toLowerCase().includes(q) ||
          n.number.toLowerCase().includes(q) ||
          n.garageSuite.typology.toLowerCase().includes(q))
    );

    included.sort((a, b) => {
      const ga = a.garageSuite!;
      const gb = b.garageSuite!;
      if (sortBy === 'hh_per_garage') {
        return (
          (gb.householdsPerGarage ?? 0) - (ga.householdsPerGarage ?? 0) ||
          (ga.rank ?? 9999) - (gb.rank ?? 9999)
        );
      }
      if (sortBy === 'suite_pct') {
        return (
          gb.suitePenetrationPct - ga.suitePenetrationPct ||
          (ga.rank ?? 9999) - (gb.rank ?? 9999)
        );
      }
      if (sortBy === 'res_parcels') {
        return gb.totalResParcels - ga.totalResParcels || (ga.rank ?? 9999) - (gb.rank ?? 9999);
      }
      if (sortBy === 'name') {
        return a.descriptiveName.localeCompare(b.descriptiveName);
      }
      // Default: Rank 1..N (suitesNoGarage DESC, tie-broken by suitePenetrationPct DESC)
      return (ga.rank ?? 9999) - (gb.rank ?? 9999);
    });

    return included;
  }, [neighbourhoods, searchQuery, sortBy]);

  const handleDownloadGarageSuiteCsv = () => {
    const csv = exportGarageSuitePressureToCsv(neighbourhoods);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'edmonton_property_garage_suite_pressure_ranked.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  // Compares parking efficiency between alley-backed blocks and front-driveway blocks
  const typologyComparison = useMemo(() => {
    const alleyBlocks = sourceBlocks.filter((b) => b.hasRearAlley);
    const dwyBlocks = sourceBlocks.filter((b) => !b.hasRearAlley);

    const summarize = (list: EvaluatedBlock[]) => {
      const grossM = list.reduce((s, b) => s + b.totalGrossCurbM, 0);
      const usableM = list.reduce((s, b) => s + b.totalUsableCurbM, 0);
      const design = list.reduce((s, b) => s + b.totalDesignStalls, 0);
      const conserv = list.reduce((s, b) => s + b.totalConservativeStalls, 0);
      const roadLen = list.reduce((s, b) => s + b.lengthM, 0);
      return {
        count: list.length,
        usableRatioPct: grossM > 0 ? (usableM / grossM) * 100 : 0,
        designPer100mRoad: roadLen > 0 ? (design / roadLen) * 100 : 0,
        conservPer100mRoad: roadLen > 0 ? (conserv / roadLen) * 100 : 0,
        design,
        conserv,
      };
    };

    return {
      alley: summarize(alleyBlocks),
      driveway: summarize(dwyBlocks),
    };
  }, [sourceBlocks]);

  const summaryStats = useMemo(() => {
    let grossCurbM = 0;
    let usableCurbM = 0;
    let designStalls = 0;
    let conservativeStalls = 0;
    let winterCurbLossM = 0;
    let winterStallLoss = 0;
    let alleyBlocks = 0;
    let drivewayBlocks = 0;

    for (const b of sourceBlocks) {
      grossCurbM += b.totalGrossCurbM;
      usableCurbM += b.totalUsableCurbM;
      designStalls += b.totalDesignStalls;
      conservativeStalls += b.totalConservativeStalls;
      winterCurbLossM += b.winterCurbLossM;
      winterStallLoss += b.winterStallLoss;
      if (b.hasRearAlley) alleyBlocks++;
      else drivewayBlocks++;
    }

    return {
      blockCount: sourceBlocks.length,
      alleyBlocks,
      drivewayBlocks,
      grossCurbM,
      usableCurbM,
      designStalls,
      conservativeStalls,
      winterCurbLossM,
      winterStallLoss,
    };
  }, [sourceBlocks]);

  const toggleStreet = (streetName: string) => {
    setExpandedStreets((prev) => ({ ...prev, [streetName]: !prev[streetName] }));
  };

  return (
    <div className="max-w-[1380px] mx-auto px-4 sm:px-6 py-6 space-y-6 text-[#0E2730] dark:text-[#F4F2F1]">
      {/* Page Header & Read-at-a-Glance Ward Dashboard */}
      <div className="space-y-4 border-b border-[#DDE3E6] dark:border-[#1F4480] pb-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="max-w-[68ch]">
            <h1 className="font-display text-[1.85rem] sm:text-[2.25rem] leading-[1.1] font-bold text-[#0E2730] dark:text-white">
              Parking by Ward &amp; Street
            </h1>
            <p className="text-base text-[#193A5A] dark:text-[#ECEFF0] mt-1">
              Compare legal street parking spots and typical weekday traffic across every quiet (40 km/h and under) residential street and block in a Ward.
            </p>
          </div>

          {/* Ward Dropdown Selection Filter */}
          <div className="w-full lg:w-[440px] shrink-0 bg-white dark:bg-[#193A5A] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md px-4 py-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
              <label
                htmlFor="ledger-ward-filter"
                className="text-xs font-bold text-[#0E2730] dark:text-white"
              >
                Select Ward
              </label>
              {wardLoading ? (
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#005087] dark:text-[#D3ECEF]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                  <span>
                    Compiling {activeWardObj?.neighbourhoodCount ?? ''} neighbourhoods…
                  </span>
                </span>
              ) : wardError ? (
                <span className="text-[11px] font-semibold text-[#89231D] dark:text-[#F9D41B]">
                  {wardError}
                </span>
              ) : activeWardObj ? (
                <span className="text-[11px] text-[#193A5A] dark:text-[#D3ECEF]">
                  Councillor {activeWardObj.councillor} · {activeWardObj.neighbourhoodCount} neighbourhoods
                </span>
              ) : null}
            </div>
            <select
              id="ledger-ward-filter"
              value={effectiveWardName}
              onChange={(e) => handleWardChange(e.target.value)}
              disabled={sortedWards.length === 0}
              className="w-full min-h-[38px] px-3 py-1.5 text-xs font-semibold bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md text-[#0E2730] dark:text-[#F4F2F1]"
            >
              {sortedWards.length === 0 ? (
                <option value={effectiveWardName}>
                  {effectiveWardName ? `${effectiveWardName} Ward` : 'Loading Edmonton Wards…'}
                </option>
              ) : (
                sortedWards.map((w) => (
                  <option key={w.id} value={w.name}>
                    {w.name} Ward ({w.neighbourhoodCount} neighbourhoods · Councillor {w.councillor})
                  </option>
                ))
              )}
            </select>
          </div>
        </div>

        {/* Dashboard Overview Stack: 1. Ward Details -> 2. Block Component -> 3. Census */}
        <div className="space-y-3">
          {/* 1. Ward Details Component */}
          <div className="bg-white dark:bg-[#193A5A] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md p-4 space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                <h2 className="font-display text-base font-bold text-[#0E2730] dark:text-white">
                  {activeWardObj
                    ? `${activeWardObj.name} Ward Overview`
                    : neighbourhood?.descriptiveName || 'Loading Edmonton Open Data…'}
                </h2>
                {wardLoading && !wardCompiled ? (
                  <span className="text-xs text-[#193A5A] dark:text-[#D3ECEF]">
                    Compiling {activeWardObj?.neighbourhoodCount ?? ''} neighbourhoods from Open Data…
                  </span>
                ) : (
                  <span className="text-xs text-[#193A5A] dark:text-[#D3ECEF]">
                    {wardCompiled ? `${wardCompiled.neighbourhoodCount} neighbourhoods · ` : ''}
                    {summaryStats.blockCount.toLocaleString()} ≤40 km/h blocks (
                    {summaryStats.alleyBlocks.toLocaleString()} alley-backed,{' '}
                    {summaryStats.drivewayBlocks.toLocaleString()} front-driveway) ·{' '}
                    {effectiveAlleyCount.toLocaleString()} alleys (0 spaces)
                  </span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-5 gap-2.5">
              <div className="bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#DDE3E6] dark:border-[#1F4480] rounded-md px-3.5 py-2.5">
                <div className="text-[11px] font-semibold text-[#193A5A] dark:text-[#D3ECEF]">
                  Usable Curb
                </div>
                <div className="mt-0.5 text-lg font-bold font-mono tabular-nums text-[#0E2730] dark:text-white">
                  {(summaryStats.usableCurbM / 1000).toFixed(2)} km
                </div>
                <div className="text-[11px] font-mono tabular-nums text-[#193A5A] dark:text-[#839899]">
                  of {(summaryStats.grossCurbM / 1000).toFixed(2)} km total
                </div>
              </div>

              <div className="bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#DDE3E6] dark:border-[#1F4480] rounded-md px-3.5 py-2.5">
                <div className="text-[11px] font-semibold text-[#027648] dark:text-[#D8EBCF]">
                  On Paper ({rules.designStallLengthM}m)
                </div>
                <div className="mt-0.5 text-lg font-bold font-mono tabular-nums text-[#027648] dark:text-[#D8EBCF]">
                  {summaryStats.designStalls.toLocaleString()}
                </div>
                <div className="text-[11px] text-[#193A5A] dark:text-[#839899]">
                  Max theoretical stalls
                </div>
              </div>

              <div className="bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#DDE3E6] dark:border-[#1F4480] rounded-md px-3.5 py-2.5">
                <div className="text-[11px] font-semibold text-[#0E2730] dark:text-[#F9D41B]">
                  Everyday Fit ({rules.conservativeStallLengthM}m)
                </div>
                <div className="mt-0.5 text-lg font-bold font-mono tabular-nums text-[#0E2730] dark:text-[#F9D41B]">
                  {summaryStats.conservativeStalls.toLocaleString()}
                </div>
                <div className="text-[11px] text-[#193A5A] dark:text-[#839899]">
                  Realistic daily stalls
                </div>
              </div>

              {(activeWardObj?.trafficVolume || neighbourhood?.trafficVolume) && (
                <div className="bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#DDE3E6] dark:border-[#1F4480] rounded-md px-3.5 py-2.5">
                  <div className="text-[11px] font-semibold text-[#193A5A] dark:text-[#D3ECEF]">
                    Typical Weekday Traffic
                  </div>
                  {activeWardObj?.trafficVolume ? (
                    <>
                      <div
                        title={`2022 typical weekday traffic across ${activeWardObj.trafficVolume.stationCount} counters in ${activeWardObj.name} Ward (Middle ${activeWardObj.trafficVolume.medianWeekdayVolume.toLocaleString()} cars/day)`}
                        className="mt-0.5 text-lg font-bold font-mono tabular-nums text-[#0E2730] dark:text-[#F9D41B]"
                      >
                        {activeWardObj.trafficVolume.avgWeekdayVolume.toLocaleString()}
                      </div>
                      <div className="text-[11px] text-[#193A5A] dark:text-[#839899]">
                        cars/day ({activeWardObj.trafficVolume.stationCount} counters)
                      </div>
                    </>
                  ) : neighbourhood?.trafficVolume ? (
                    <>
                      <div
                        title={`2022 typical weekday traffic across ${neighbourhood.trafficVolume.stationCount} counters in ${neighbourhood.descriptiveName} (Middle ${neighbourhood.trafficVolume.medianWeekdayVolume.toLocaleString()} cars/day)`}
                        className="mt-0.5 text-lg font-bold font-mono tabular-nums text-[#0E2730] dark:text-[#F9D41B]"
                      >
                        {neighbourhood.trafficVolume.avgWeekdayVolume.toLocaleString()}
                      </div>
                      <div className="text-[11px] text-[#193A5A] dark:text-[#839899]">
                        cars/day ({neighbourhood.trafficVolume.stationCount} counters)
                      </div>
                    </>
                  ) : null}
                </div>
              )}

              {rules.seasonMode === 'winter' && summaryStats.winterCurbLossM > 0 && (
                <div className="bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#DDE3E6] dark:border-[#1F4480] rounded-md px-3.5 py-2.5">
                  <div className="text-[11px] font-semibold text-[#005087] dark:text-[#7DD3FC]">
                    Winter ({rules.winterClearedWidthM.toFixed(1)}m clear)
                  </div>
                  <div className="mt-0.5 text-lg font-bold font-mono tabular-nums text-[#89231D] dark:text-[#F8AA1A]">
                    −{summaryStats.winterStallLoss.toLocaleString()}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-[#89231D] dark:text-[#F8AA1A]">
                    −{(summaryStats.winterCurbLossM / 1000).toFixed(2)} km curb lost
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* 2. Block Component (Alley vs. Front-Driveway Comparison) */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="bg-white dark:bg-[#193A5A] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-bold text-[#027648] dark:text-[#D8EBCF]">
                  Back-Alley Blocks
                </div>
                <div className="text-base font-bold font-mono tabular-nums text-[#0E2730] dark:text-white">
                  {typologyComparison.alley.count.toLocaleString()} blocks
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums text-xs">
                <div>
                  <div className="font-sans text-[11px] text-[#193A5A] dark:text-[#D3ECEF]">
                    Curb Open
                  </div>
                  <div className="font-bold text-sm text-[#0E2730] dark:text-white">
                    {typologyComparison.alley.usableRatioPct.toFixed(0)}%
                  </div>
                </div>
                <div>
                  <div className="font-sans text-[11px] text-[#193A5A] dark:text-[#D3ECEF]">
                    On Paper / 100m
                  </div>
                  <div className="font-bold text-sm text-[#027648] dark:text-[#D8EBCF]">
                    {typologyComparison.alley.designPer100mRoad.toFixed(1)}
                  </div>
                </div>
                <div>
                  <div className="font-sans text-[11px] text-[#193A5A] dark:text-[#D3ECEF]">
                    Everyday / 100m
                  </div>
                  <div className="font-bold text-sm text-[#0E2730] dark:text-[#F9D41B]">
                    {typologyComparison.alley.conservPer100mRoad.toFixed(1)}
                  </div>
                </div>
              </div>
            </div>

            <div className="bg-white dark:bg-[#193A5A] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-bold text-[#0E2730] dark:text-[#F9D41B]">
                  Front-Driveway Blocks
                </div>
                <div className="text-base font-bold font-mono tabular-nums text-[#0E2730] dark:text-white">
                  {typologyComparison.driveway.count.toLocaleString()} blocks
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums text-xs">
                <div>
                  <div className="font-sans text-[11px] text-[#193A5A] dark:text-[#D3ECEF]">
                    Curb Open
                  </div>
                  <div className="font-bold text-sm text-[#0E2730] dark:text-white">
                    {typologyComparison.driveway.usableRatioPct.toFixed(0)}%
                  </div>
                </div>
                <div>
                  <div className="font-sans text-[11px] text-[#193A5A] dark:text-[#D3ECEF]">
                    On Paper / 100m
                  </div>
                  <div className="font-bold text-sm text-[#027648] dark:text-[#D8EBCF]">
                    {typologyComparison.driveway.designPer100mRoad.toFixed(1)}
                  </div>
                </div>
                <div>
                  <div className="font-sans text-[11px] text-[#193A5A] dark:text-[#D3ECEF]">
                    Everyday / 100m
                  </div>
                  <div className="font-bold text-sm text-[#0E2730] dark:text-[#F9D41B]">
                    {typologyComparison.driveway.conservPer100mRoad.toFixed(1)}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 3. Census Component */}
          {(activeWardObj?.census2021 || neighbourhood?.census2021) &&
            (() => {
              const censusSrc = activeWardObj?.census2021 || neighbourhood?.census2021;
              if (!censusSrc) return null;
              const scopeName = activeWardObj?.census2021
                ? `${activeWardObj.name} Ward`
                : neighbourhood?.descriptiveName || 'Selected Area';
              const cm = censusSrc.commuting;
              const gs = activeWardObj?.garageSuite || neighbourhood?.garageSuite || null;
              const pct = (v: number) =>
                cm && cm.totalCommuters > 0 ? `${((v / cm.totalCommuters) * 100).toFixed(1)}%` : '0.0%';

              return (
                <div className="bg-white dark:bg-[#193A5A] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md p-4 space-y-3 text-xs">
                  {/* 3.1 Census 2021 - Population */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-bold text-[#0E2730] dark:text-white">
                        Census 2021 · {scopeName}
                      </h3>
                      {censusSrc.reportedNeighbourhoodCount ? (
                        <div className="text-[11px] text-[#193A5A] dark:text-[#D3ECEF]">
                          {censusSrc.reportedNeighbourhoodCount} populated neighbourhoods
                        </div>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
                      <div className="bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#DDE3E6] dark:border-[#1F4480] rounded px-3 py-1.5">
                        <span className="font-sans text-[11px] text-[#193A5A] dark:text-[#D3ECEF]">
                          Population:{' '}
                        </span>
                        <strong className="text-sm text-[#0E2730] dark:text-white">
                          {censusSrc.totalPopulation.toLocaleString()}
                        </strong>
                      </div>
                      <div className="bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#DDE3E6] dark:border-[#1F4480] rounded px-3 py-1.5">
                        <span className="font-sans text-[11px] text-[#193A5A] dark:text-[#D3ECEF]">
                          Working Age (15–64):{' '}
                        </span>
                        <strong className="text-sm text-[#027648] dark:text-[#D8EBCF]">
                          {censusSrc.workingAge15To64.toLocaleString()} ({censusSrc.workingAgeSharePct.toFixed(1)}%)
                        </strong>
                      </div>
                    </div>
                  </div>

                  {/* 3.1b Homeownership, Avg Adults / HH & Avg Commute Distance */}
                  <div className="pt-2.5 border-t border-[#DDE3E6] dark:border-[#1F4480] flex flex-wrap items-center justify-between gap-3">
                    <span className="font-sans font-bold text-xs text-[#0E2730] dark:text-white">
                      Household &amp; Commute Profile
                    </span>
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 font-mono tabular-nums text-xs">
                      <span>
                        <span className="font-sans text-[#193A5A] dark:text-[#D3ECEF]">
                          Homeownership:{' '}
                        </span>
                        {censusSrc.household.ownerPct != null &&
                        censusSrc.household.renterPct != null ? (
                          <strong className="text-[#0E2730] dark:text-white">
                            <span className="text-[#027648] dark:text-[#D8EBCF]">
                              {censusSrc.household.ownerPct.toFixed(1)}% Own
                            </span>{' '}
                            /{' '}
                            <span className="text-[#005087] dark:text-[#7DD3FC]">
                              {censusSrc.household.renterPct.toFixed(1)}% Rent
                            </span>
                          </strong>
                        ) : (
                          <strong className="text-[#839899]">x</strong>
                        )}
                      </span>
                      <span>
                        <span className="font-sans text-[#193A5A] dark:text-[#D3ECEF]">
                          Avg Adults / HH:{' '}
                        </span>
                        <strong className="text-[#0E2730] dark:text-white">
                          {censusSrc.household.avgAdultsPerHousehold != null
                            ? censusSrc.household.avgAdultsPerHousehold.toFixed(2)
                            : '—'}
                        </strong>
                      </span>
                      {(cm?.avgCommuteDistanceKm != null || cityCommuteDistance != null) && (
                        <span>
                          <span className="font-sans text-[#193A5A] dark:text-[#D3ECEF]">
                            Avg Commute Distance:{' '}
                          </span>
                          <strong className="text-[#005087] dark:text-[#7DD3FC]">
                            {cm?.avgCommuteDistanceKm != null
                              ? `${cm.avgCommuteDistanceKm.toFixed(1)} km`
                              : cityCommuteDistance
                              ? `${cityCommuteDistance.edmontonAvgDistanceKm.toFixed(1)} km`
                              : '—'}
                          </strong>
                          {cm?.avgCommuteDurationMin != null && (
                            <span className="text-[#193A5A] dark:text-[#839899]">
                              {' '}
                              ({cm.avgCommuteDurationMin.toFixed(1)} min)
                            </span>
                          )}
                          {cityCommuteDistance && (
                            <span className="text-[#193A5A] dark:text-[#839899]">
                              {' '}
                              · Edmonton {cityCommuteDistance.edmontonAvgDistanceKm.toFixed(1)} km ·
                              Canada {cityCommuteDistance.canadaAvgDistanceKm.toFixed(1)} km
                            </span>
                          )}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* 3.2 7-Factor Car Ownership Estimate */}
                  {censusSrc.carOwnership && (
                    <div className="pt-2.5 border-t border-[#DDE3E6] dark:border-[#1F4480] flex flex-wrap items-center justify-between gap-3">
                      <span className="font-sans font-bold text-xs text-[#0E2730] dark:text-white">
                        7-Factor Car Ownership Estimate
                      </span>
                      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 font-mono tabular-nums text-xs">
                        <span>
                          <span className="font-sans text-[#193A5A] dark:text-[#D3ECEF]">
                            Est. Cars / Adult:{' '}
                          </span>
                          <strong className="text-sm text-[#005087] dark:text-[#7DD3FC]">
                            {censusSrc.carOwnership.estCarsPerAdult.toFixed(2)}
                          </strong>
                        </span>
                        <span>
                          <span className="font-sans text-[#193A5A] dark:text-[#D3ECEF]">
                            Est. Total Cars:{' '}
                          </span>
                          <strong className="text-sm text-[#027648] dark:text-[#D8EBCF]">
                            {censusSrc.carOwnership.estTotalCars.toLocaleString()}
                          </strong>
                        </span>
                        <span>
                          <span className="font-sans text-[#193A5A] dark:text-[#D3ECEF]">
                            Est. Cars / Home:{' '}
                          </span>
                          <strong className="text-sm text-[#0E2730] dark:text-[#F9D41B]">
                            {censusSrc.carOwnership.estCarsPerHousehold.toFixed(2)}
                          </strong>
                        </span>
                      </div>
                    </div>
                  )}

                  {/* 3.3 Garages & Suites */}
                  {gs && (
                    <div className="pt-2.5 border-t border-[#DDE3E6] dark:border-[#1F4480] flex flex-wrap items-center justify-between gap-3">
                      <span className="font-sans font-bold text-xs text-[#0E2730] dark:text-white">
                        Garages &amp; Suites (City Tax Records)
                      </span>
                      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 font-mono tabular-nums text-xs">
                        <span>
                          <span className="font-sans text-[#193A5A] dark:text-[#D3ECEF]">
                            Home Lots:{' '}
                          </span>
                          <strong className="text-[#0E2730] dark:text-white">
                            {gs.totalResParcels.toLocaleString()}
                          </strong>
                        </span>
                        <span>
                          <span className="font-sans text-[#193A5A] dark:text-[#D3ECEF]">
                            With Garage:{' '}
                          </span>
                          <strong className="text-[#005087] dark:text-[#7DD3FC]">
                            {gs.parcelsWithGarage.toLocaleString()} ({gs.garageCoveragePct.toFixed(1)}%)
                          </strong>
                        </span>
                        <span>
                          <span className="font-sans text-[#193A5A] dark:text-[#D3ECEF]">
                            Legal Suites:{' '}
                          </span>
                          <strong className="text-[#027648] dark:text-[#D8EBCF]">
                            {gs.legalSuites.toLocaleString()} ({gs.suitePenetrationPct.toFixed(1)}%)
                          </strong>
                        </span>
                        <span>
                          <span className="font-sans text-[#193A5A] dark:text-[#D3ECEF]">
                            Suites Without Garage:{' '}
                          </span>
                          <strong className="text-[#B54708] dark:text-[#F9D41B]">
                            {gs.suitesNoGarage.toLocaleString()} ({gs.ungaragedSuitePct.toFixed(1)}%)
                          </strong>
                        </span>
                        <span>
                          <span className="font-sans text-[#193A5A] dark:text-[#D3ECEF]">
                            Household / Garage:{' '}
                          </span>
                          <strong className="text-[#0E2730] dark:text-white">
                            {gs.householdsPerGarage != null ? gs.householdsPerGarage.toFixed(2) : 'N/A'}
                          </strong>
                        </span>
                      </div>
                    </div>
                  )}

                  {/* 3.4 Main Mode of Commuting */}
                  {cm && cm.totalCommuters > 0 && (
                    <div className="pt-2.5 border-t border-[#DDE3E6] dark:border-[#1F4480] flex flex-wrap items-center justify-between gap-3">
                      <span className="font-sans font-bold text-xs text-[#0E2730] dark:text-white">
                        Main Mode of Commuting ({cm.totalCommuters.toLocaleString()})
                      </span>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 font-mono tabular-nums text-xs">
                        <span>
                          <span className="font-sans text-[#193A5A] dark:text-[#D3ECEF]">
                            Driver:{' '}
                          </span>
                          <strong className="text-[#0E2730] dark:text-white">
                            {cm.driver.toLocaleString()}
                          </strong>{' '}
                          <span className="text-[#193A5A] dark:text-[#839899]">
                            ({pct(cm.driver)})
                          </span>
                        </span>
                        <span>
                          <span className="font-sans text-[#193A5A] dark:text-[#D3ECEF]">
                            Passenger:{' '}
                          </span>
                          <strong className="text-[#0E2730] dark:text-white">
                            {cm.passenger.toLocaleString()}
                          </strong>{' '}
                          <span className="text-[#193A5A] dark:text-[#839899]">
                            ({pct(cm.passenger)})
                          </span>
                        </span>
                        <span>
                          <span className="font-sans text-[#193A5A] dark:text-[#D3ECEF]">
                            Transit:{' '}
                          </span>
                          <strong className="text-[#0E2730] dark:text-white">
                            {cm.publicTransit.toLocaleString()}
                          </strong>{' '}
                          <span className="text-[#193A5A] dark:text-[#839899]">
                            ({pct(cm.publicTransit)})
                          </span>
                        </span>
                        <span>
                          <span className="font-sans text-[#193A5A] dark:text-[#D3ECEF]">
                            Walked:{' '}
                          </span>
                          <strong className="text-[#0E2730] dark:text-white">
                            {cm.walked.toLocaleString()}
                          </strong>{' '}
                          <span className="text-[#193A5A] dark:text-[#839899]">
                            ({pct(cm.walked)})
                          </span>
                        </span>
                        <span>
                          <span className="font-sans text-[#193A5A] dark:text-[#D3ECEF]">
                            Bicycle:{' '}
                          </span>
                          <strong className="text-[#0E2730] dark:text-white">
                            {cm.bicycle.toLocaleString()}
                          </strong>{' '}
                          <span className="text-[#193A5A] dark:text-[#839899]">
                            ({pct(cm.bicycle)})
                          </span>
                        </span>
                        <span>
                          <span className="font-sans text-[#193A5A] dark:text-[#D3ECEF]">
                            Other:{' '}
                          </span>
                          <strong className="text-[#0E2730] dark:text-white">
                            {cm.otherMethod.toLocaleString()}
                          </strong>{' '}
                          <span className="text-[#193A5A] dark:text-[#839899]">
                            ({pct(cm.otherMethod)})
                          </span>
                        </span>
                      </div>
                    </div>
                  )}

                  {/* 3.5 Median HH Income & Housing Affordability */}
                  <div className="pt-2.5 border-t border-[#DDE3E6] dark:border-[#1F4480] flex flex-wrap items-center justify-between gap-3">
                    <span className="font-sans font-bold text-xs text-[#0E2730] dark:text-white">
                      Median HH Income
                    </span>
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 font-mono tabular-nums text-xs">
                      <span>
                        <span className="font-sans text-[#193A5A] dark:text-[#D3ECEF]">
                          Median HH Income:{' '}
                        </span>
                        <strong className="text-[#0E2730] dark:text-white">
                          {censusSrc.household.medianHouseholdIncome != null
                            ? `$${censusSrc.household.medianHouseholdIncome.toLocaleString()}`
                            : 'x'}
                        </strong>
                      </span>
                      <span>
                        <span className="font-sans text-[#193A5A] dark:text-[#D3ECEF]">
                          30%+ on Housing:{' '}
                        </span>
                        <strong className="text-[#0E2730] dark:text-white">
                          {censusSrc.household.spending30PctPlusPct != null
                            ? `${censusSrc.household.spending30PctPlusPct.toFixed(1)}%`
                            : 'x'}
                        </strong>
                      </span>
                    </div>
                  </div>
                </div>
              );
            })()}
        </div>
      </div>

      {/* Accessible Filter & Sort Toolbar */}
      <div className="flex flex-col gap-3">
        <div
          role="group"
          aria-label="Group table rows by street, block, or neighbourhood"
          className="flex flex-wrap items-center gap-1 p-1 bg-white dark:bg-[#193A5A] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md self-start"
        >
          <button
            type="button"
            aria-pressed={tableLevel === 'street'}
            onClick={() => setTableLevel('street')}
            className={`min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              tableLevel === 'street'
                ? 'bg-[#005087] text-white'
                : 'text-[#0E2730] dark:text-[#F4F2F1] hover:bg-[#ECEFF0] dark:hover:bg-[#0E2730]'
            }`}
          >
            By Street ({streetRollups.length})
          </button>
          <button
            type="button"
            aria-pressed={tableLevel === 'block'}
            onClick={() => setTableLevel('block')}
            className={`min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              tableLevel === 'block'
                ? 'bg-[#005087] text-white'
                : 'text-[#0E2730] dark:text-[#F4F2F1] hover:bg-[#ECEFF0] dark:hover:bg-[#0E2730]'
            }`}
          >
            By Block ({sortedBlocks.length})
          </button>
          <button
            type="button"
            aria-pressed={tableLevel === 'neighbourhood'}
            onClick={() => {
              setTableLevel('neighbourhood');
              if (sortBy === 'name') return;
              if (sortBy === 'design' && !wardCompiled) {
                setSortBy('population');
              }
            }}
            className={`min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              tableLevel === 'neighbourhood'
                ? 'bg-[#005087] text-white'
                : 'text-[#0E2730] dark:text-[#F4F2F1] hover:bg-[#ECEFF0] dark:hover:bg-[#0E2730]'
            }`}
          >
            By Neighbourhood · Census 2021 ({wardNeighbourhoodRows.length})
          </button>
          <button
            type="button"
            aria-pressed={tableLevel === 'car_model'}
            onClick={() => {
              setTableLevel('car_model');
              setSortBy('car_rank');
            }}
            className={`min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              tableLevel === 'car_model'
                ? 'bg-[#005087] text-white'
                : 'text-[#0E2730] dark:text-[#F4F2F1] hover:bg-[#ECEFF0] dark:hover:bg-[#0E2730]'
            }`}
          >
            Citywide Car Model ({carModelRows.length})
          </button>
          <button
            type="button"
            aria-pressed={tableLevel === 'garage_suites'}
            onClick={() => {
              setTableLevel('garage_suites');
              setSortBy('garage_rank');
            }}
            className={`min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              tableLevel === 'garage_suites'
                ? 'bg-[#005087] text-white'
                : 'text-[#0E2730] dark:text-[#F4F2F1] hover:bg-[#ECEFF0] dark:hover:bg-[#0E2730]'
            }`}
          >
            Citywide Garage &amp; Suites ({garageSuiteRows.length})
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-[minmax(170px,1.25fr)_minmax(140px,0.9fr)_minmax(140px,0.9fr)_minmax(200px,1.35fr)] gap-3 items-end">
          <div className="min-w-0">
            <label
              htmlFor="ledger-search"
              className="block text-xs font-semibold leading-[18px] text-[#0E2730] dark:text-[#ECEFF0] mb-1 truncate"
            >
              {tableLevel === 'neighbourhood' ||
              tableLevel === 'car_model' ||
              tableLevel === 'garage_suites'
                ? 'Search Neighbourhood'
                : 'Search Street or Block'}
            </label>
            <div className="relative">
              <Search
                aria-hidden="true"
                className="w-4 h-4 text-[#839899] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              />
              <input
                id="ledger-search"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  tableLevel === 'neighbourhood' ||
                  tableLevel === 'car_model' ||
                  tableLevel === 'garage_suites'
                    ? 'e.g. Ritchie, Garneau, or Ward…'
                    : 'e.g. 76 Avenue or 9900…'
                }
                className="w-full h-[38px] pl-9 pr-3 py-1.5 text-xs bg-white dark:bg-[#193A5A] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md text-[#0E2730] dark:text-[#F4F2F1] placeholder:text-[#839899]"
              />
            </div>
          </div>

          <div className="min-w-0">
            <label
              htmlFor="ledger-class-filter"
              className="block text-xs font-semibold leading-[18px] text-[#0E2730] dark:text-[#ECEFF0] mb-1 truncate"
            >
              Road Type
            </label>
            <select
              id="ledger-class-filter"
              value={classFilter}
              onChange={(e) =>
                setClassFilter(e.target.value as 'ALL' | 'Local' | 'Collector' | 'Service')
              }
              className="w-full h-[38px] px-3 py-1.5 text-xs bg-white dark:bg-[#193A5A] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md text-[#0E2730] dark:text-[#F4F2F1]"
            >
              <option value="ALL">All ≤40 km/h Roads</option>
              <option value="Local">Local Roads</option>
              <option value="Collector">Collector Roads</option>
              <option value="Service">Service Roads</option>
            </select>
          </div>

          <div className="min-w-0">
            <label
              htmlFor="ledger-typology-filter"
              className="block text-xs font-semibold leading-[18px] text-[#0E2730] dark:text-[#ECEFF0] mb-1 truncate"
            >
              Driveway Access
            </label>
            <select
              id="ledger-typology-filter"
              value={typologyFilter}
              onChange={(e) =>
                setTypologyFilter(e.target.value as 'ALL' | 'ALLEY' | 'DRIVEWAY')
              }
              className="w-full h-[38px] px-3 py-1.5 text-xs bg-white dark:bg-[#193A5A] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md text-[#0E2730] dark:text-[#F4F2F1]"
            >
              <option value="ALL">All Blocks</option>
              <option value="ALLEY">Alley-Backed Only</option>
              <option value="DRIVEWAY">Front-Driveway Only</option>
            </select>
          </div>

          <div className="min-w-0">
            <label
              htmlFor="ledger-sort-select"
              className="flex items-center gap-1.5 text-xs font-semibold leading-[18px] text-[#0E2730] dark:text-[#ECEFF0] mb-1 truncate"
            >
              <ArrowUpDown className="w-3.5 h-3.5 shrink-0 text-[#005087] dark:text-[#0098D5]" aria-hidden="true" />
              <span className="truncate">Sort Rows By</span>
            </label>
            <select
              id="ledger-sort-select"
              value={sortBy}
              onChange={(e) => handleSortSelectChange(e.target.value as SortCriterion)}
              className="w-full h-[38px] px-3 py-1.5 text-xs bg-white dark:bg-[#193A5A] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md text-[#0E2730] dark:text-[#F4F2F1]"
            >
              <option value="design">On-Paper Spots ({rules.designStallLengthM}m)</option>
              <option value="conservative">Everyday Fit Spots ({rules.conservativeStallLengthM}m)</option>
              <option value="usable">Open Curb Length (m)</option>
              <option value="traffic">Typical Weekday Traffic</option>
              <option value="car_rank">Car Ownership Rank (Est. Cars / Adult)</option>
              <option value="est_total_cars">Est. Total Neighbourhood Cars</option>
              <option value="est_cars_hh">Est. Cars per Home</option>
              <option value="garage_rank">Garage &amp; Suite Rank (Suites Without Garage)</option>
              <option value="hh_per_garage">Households per Garage (Shortage)</option>
              <option value="suite_pct">Share of Lots with a Legal Suite (%)</option>
              <option value="res_parcels">Residential Home Lots</option>
              <option value="population">2021 Census Population</option>
              <option value="working_age">2021 Census Working Age (15–64)</option>
              <option value="income">2021 Census Median Household Income</option>
              <option value="housing_30pct">2021 Census % Spending 30%+ on Housing</option>
              <option value="homeownership">2021 Census % Who Own Their Home</option>
              <option value="adults_per_hh">2021 Census Avg Adults per Home</option>
              <option value="commute_distance">2021 Census Avg Commute Distance (km)</option>
              <option value="commuters">2021 Census Workers Commuting (15+)</option>
              <option value="name">Name (A–Z)</option>
            </select>
          </div>
        </div>
      </div>

      {/* Citywide 7-Factor Car Ownership Summary & Data Cleaning Banner */}
      {tableLevel === 'car_model' && carOwnershipModel && (
        <div className="bg-white dark:bg-[#193A5A] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md p-4 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[#0E2730] dark:text-white">
                2021 Census 7-Factor Car Ownership Estimate · City of Edmonton
              </h2>
              <p className="text-[#193A5A] dark:text-[#D3ECEF] mt-0.5 font-mono tabular-nums">
                <strong>{carOwnershipModel.includedCount} Included</strong> vs.{' '}
                <strong>{carOwnershipModel.excludedCount} Left Out</strong> out of{' '}
                {carOwnershipModel.totalNeighbourhoodsEvaluated} Edmonton neighbourhoods (
                {carOwnershipModel.excludedLowPopOrNonResCount} industrial / non-residential / under 100 people;{' '}
                {carOwnershipModel.excludedSuppressedCount} hidden by Census &lsquo;x&rsquo;:{' '}
                {carOwnershipModel.excludedSuppressedNames.join(', ')})
              </p>
            </div>
            <button
              type="button"
              onClick={handleDownloadCarModelCsv}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#005087] hover:bg-[#0071AD] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Download Spreadsheet ({carOwnershipModel.includedCount} Rows)</span>
            </button>
          </div>

          <div className="pt-2 border-t border-[#DDE3E6] dark:border-[#1F4480] flex flex-wrap items-center gap-x-6 gap-y-1 font-mono tabular-nums">
            <span>
              <span className="font-sans text-[#193A5A] dark:text-[#D3ECEF]">
                Citywide Est. Total Cars:{' '}
              </span>
              <strong className="text-sm text-[#027648] dark:text-[#D8EBCF]">
                {carOwnershipModel.citywideEstTotalCars.toLocaleString()} cars
              </strong>
            </span>
            <span>
              <span className="font-sans text-[#193A5A] dark:text-[#D3ECEF]">
                Citywide Avg Cars / Adult:{' '}
              </span>
              <strong className="text-[#005087] dark:text-[#7DD3FC]">
                {carOwnershipModel.citywideAvgCarsPerAdult.toFixed(2)}
              </strong>
            </span>
            <span>
              <span className="font-sans text-[#193A5A] dark:text-[#D3ECEF]">
                Citywide Avg Cars / Home:{' '}
              </span>
              <strong className="text-[#0E2730] dark:text-[#F9D41B]">
                {carOwnershipModel.citywideAvgCarsPerHousehold.toFixed(2)}
              </strong>
            </span>
            <span>
              <span className="font-sans text-[#193A5A] dark:text-[#D3ECEF]">
                Residents 15+ Included:{' '}
              </span>
              <strong className="text-[#0E2730] dark:text-white">
                {carOwnershipModel.citywidePop15Plus.toLocaleString()}
              </strong>
            </span>
            <span>
              <span className="font-sans text-[#193A5A] dark:text-[#D3ECEF]">
                City Scale (Low–High):{' '}
              </span>
              <strong className="text-[#0E2730] dark:text-white">
                {carOwnershipModel.vMin.toFixed(2)} to {carOwnershipModel.vMax.toFixed(2)} cars/adult
              </strong>
            </span>
          </div>
        </div>
      )}

      {/* Citywide Property Tax Garage & Secondary Suite Pressure Banner */}
      {tableLevel === 'garage_suites' && garageSuiteModel && (
        <div className="bg-white dark:bg-[#193A5A] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md p-4 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[#0E2730] dark:text-white">
                Garages &amp; Legal Secondary Suites · City of Edmonton Tax Records
              </h2>
              <p className="text-[#193A5A] dark:text-[#D3ECEF] mt-0.5 font-mono tabular-nums">
                <strong>{garageSuiteModel.includedCount} Included</strong> vs.{' '}
                <strong>{garageSuiteModel.excludedMunicipalCount} Left Out</strong> out of{' '}
                {garageSuiteModel.totalMunicipalNeighbourhoods} Edmonton neighbourhoods (
                {garageSuiteModel.excludedUnder50ParcelCount} areas with 1–49 homes;{' '}
                {garageSuiteModel.excludedNullNeighbourhoodIdTractCount} areas /{' '}
                {garageSuiteModel.excludedNullNeighbourhoodIdRecordCount.toLocaleString()} records without a neighbourhood code;{' '}
                {garageSuiteModel.excludedZeroParcelTractCount} non-residential / industrial areas;{' '}
                {garageSuiteModel.excludedSmallGrossAreaRecordCount.toLocaleString()} vacant lots or tiny parking stalls removed)
              </p>
            </div>
            <button
              type="button"
              onClick={handleDownloadGarageSuiteCsv}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#005087] hover:bg-[#0071AD] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Download Spreadsheet ({garageSuiteModel.includedCount} Rows)</span>
            </button>
          </div>

          <div className="pt-2 border-t border-[#DDE3E6] dark:border-[#1F4480] flex flex-wrap items-center gap-x-6 gap-y-1 font-mono tabular-nums">
            <span>
              <span className="font-sans text-[#193A5A] dark:text-[#D3ECEF]">
                Residential Home Lots:{' '}
              </span>
              <strong className="text-sm text-[#0E2730] dark:text-white">
                {garageSuiteModel.citywideResParcels.toLocaleString()}
              </strong>
            </span>
            <span>
              <span className="font-sans text-[#193A5A] dark:text-[#D3ECEF]">
                Lots With Garage:{' '}
              </span>
              <strong className="text-[#005087] dark:text-[#7DD3FC]">
                {garageSuiteModel.citywideParcelsWithGarage.toLocaleString()}
              </strong>
            </span>
            <span>
              <span className="font-sans text-[#193A5A] dark:text-[#D3ECEF]">
                Legal Suites:{' '}
              </span>
              <strong className="text-[#027648] dark:text-[#D8EBCF]">
                {garageSuiteModel.citywideLegalSuites.toLocaleString()} ({garageSuiteModel.citywideSuitePenetrationPct.toFixed(1)}%)
              </strong>
            </span>
            <span>
              <span className="font-sans text-[#193A5A] dark:text-[#D3ECEF]">
                Suites Without Garage:{' '}
              </span>
              <strong className="text-[#B54708] dark:text-[#F9D41B]">
                {garageSuiteModel.citywideSuitesNoGarage.toLocaleString()} ({garageSuiteModel.citywideUngaragedSuitePct.toFixed(1)}%)
              </strong>
            </span>
            <span>
              <span className="font-sans text-[#193A5A] dark:text-[#D3ECEF]">
                Citywide Household / Garage:{' '}
              </span>
              <strong className="text-[#0E2730] dark:text-white">
                {garageSuiteModel.citywideHouseholdsPerGarage.toFixed(2)}
              </strong>
            </span>
          </div>
        </div>
      )}

      {/* Keyboard-Scrollable Accessible Data Table (WCAG 1.4.10 Reflow) */}
      <div
        role="region"
        aria-label="Street, block, and neighbourhood parking and Census 2021 table"
        tabIndex={0}
        className="bg-white dark:bg-[#193A5A] border border-[#C7D0D4] dark:border-[#1F4480] rounded-md max-h-[calc(100vh-260px)] min-h-[320px] overflow-auto"
      >
        {tableLevel === 'garage_suites' ? (
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730]">
              <tr className="bg-[#ECEFF0] dark:bg-[#0E2730] text-xs font-bold text-[#0E2730] dark:text-white">
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right">Rank</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-4">Neighbourhood</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right">Home Lots</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right text-[#027648] dark:text-[#D8EBCF]">Legal Suites</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right text-[#B54708] dark:text-[#F9D41B]">Suites Without Garage</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-2.5 text-right">Suite %</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-2.5 text-right">No-Garage Suite %</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right text-[#005087] dark:text-[#7DD3FC]">Lots w/ Garage</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right">Household/Garage</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3">Street Pattern</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-4 text-right">Map</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DDE3E6] dark:divide-[#1F4480] text-xs font-mono tabular-nums">
              {garageSuiteRows.length === 0 && (
                <tr>
                  <td colSpan={11} className="py-8 text-center font-sans text-[#193A5A] dark:text-[#ECEFF0]">
                    No neighbourhoods match your current search filter.
                  </td>
                </tr>
              )}
              {garageSuiteRows.map((nb) => {
                const gs = nb.garageSuite!;
                const hasDeficit =
                  gs.householdsPerGarage != null && gs.householdsPerGarage > 1.25;
                return (
                  <tr
                    key={nb.id}
                    className="hover:bg-[#F4F2F1] dark:hover:bg-[#0E2730] transition-colors"
                  >
                    <td className="py-2.5 px-3 text-right font-bold text-[#0E2730] dark:text-white">
                      {gs.rank}
                    </td>
                    <td className="py-2.5 px-4 font-sans">
                      <div className="font-semibold text-[#0E2730] dark:text-white">
                        {nb.descriptiveName}
                      </div>
                      <div className="text-[11px] text-[#193A5A] dark:text-[#839899] font-mono">
                        {nb.wardName} Ward · #{nb.number}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right text-[#0E2730] dark:text-white">
                      {gs.totalResParcels.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-3 text-right font-semibold text-[#027648] dark:text-[#D8EBCF]">
                      {gs.legalSuites.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-3 text-right font-bold text-[#B54708] dark:text-[#F9D41B]">
                      {gs.suitesNoGarage.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-2.5 text-right text-[#0E2730] dark:text-[#ECEFF0]">
                      {gs.suitePenetrationPct.toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-2.5 text-right text-[#0E2730] dark:text-[#ECEFF0]">
                      {gs.ungaragedSuitePct.toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-3 text-right text-[#005087] dark:text-[#7DD3FC]">
                      {gs.parcelsWithGarage.toLocaleString()}
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-bold ${
                        hasDeficit
                          ? 'text-[#89231D] dark:text-[#F9D41B]'
                          : 'text-[#0E2730] dark:text-white'
                      }`}
                    >
                      {gs.householdsPerGarage != null ? gs.householdsPerGarage.toFixed(2) : 'N/A'}
                    </td>
                    <td className="py-2.5 px-3 font-sans text-[11px] text-[#193A5A] dark:text-[#D3ECEF]">
                      {gs.typology}
                    </td>
                    <td className="py-2.5 px-4 text-right font-sans">
                      <button
                        type="button"
                        onClick={() => onSelectNeighbourhoodOnMap?.(nb.id)}
                        className="min-h-[32px] px-2 text-[#005087] dark:text-[#D3ECEF] hover:underline font-semibold whitespace-nowrap cursor-pointer"
                      >
                        Show on Map
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : tableLevel === 'car_model' ? (
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730]">
              <tr className="bg-[#ECEFF0] dark:bg-[#0E2730] text-xs font-bold text-[#0E2730] dark:text-white">
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right">Rank</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-4">Neighbourhood</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right">Pop 15+</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-2.5 text-right">Driver %</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-2.5 text-right">15km+ %</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-2.5 text-right">Ground Dwelling %</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-2.5 text-right">Owner %</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-2.5 text-right">Burden 30%+ %</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-2.5 text-right">Passenger %</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right">Score (0-100)</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right text-[#005087] dark:text-[#7DD3FC]">Est. Cars/Adult</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right text-[#027648] dark:text-[#D8EBCF]">Est. Total Cars</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right text-[#0E2730] dark:text-[#F9D41B]">Est. Cars/HH</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-4 text-right">Map</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DDE3E6] dark:divide-[#1F4480] text-xs font-mono tabular-nums">
              {carModelRows.length === 0 && (
                <tr>
                  <td colSpan={14} className="py-8 text-center font-sans text-[#193A5A] dark:text-[#ECEFF0]">
                    No neighbourhoods match your current search filter.
                  </td>
                </tr>
              )}
              {carModelRows.map((nb) => {
                const co = nb.census2021!.carOwnership!;
                return (
                  <tr
                    key={nb.id}
                    className="hover:bg-[#F4F2F1] dark:hover:bg-[#0E2730] transition-colors"
                  >
                    <td className="py-2.5 px-3 text-right font-bold text-[#0E2730] dark:text-white">
                      {co.rank}
                    </td>
                    <td className="py-2.5 px-4 font-sans">
                      <div className="font-semibold text-[#0E2730] dark:text-white">
                        {nb.descriptiveName}
                      </div>
                      <div className="text-[11px] text-[#193A5A] dark:text-[#839899] font-mono">
                        {nb.wardName} Ward · #{nb.number}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right text-[#0E2730] dark:text-white">
                      {co.pop15Plus.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-2.5 text-right text-[#0E2730] dark:text-[#ECEFF0]">
                      {co.driverPct.toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-2.5 text-right text-[#0E2730] dark:text-[#ECEFF0]">
                      {co.longCommute15KmPlusPct.toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-2.5 text-right text-[#0E2730] dark:text-[#ECEFF0]">
                      {co.groundDwellingPct.toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-2.5 text-right text-[#0E2730] dark:text-[#ECEFF0]">
                      {co.ownerPct.toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-2.5 text-right text-[#0E2730] dark:text-[#ECEFF0]">
                      {co.shelterBurden30Pct.toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-2.5 text-right text-[#0E2730] dark:text-[#ECEFF0]">
                      {co.passengerPct.toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-3 text-right font-semibold text-[#0E2730] dark:text-white">
                      {(co.compositeScore ?? 0).toFixed(1)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-bold text-[#005087] dark:text-[#7DD3FC]">
                      {co.estCarsPerAdult.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-bold text-[#027648] dark:text-[#D8EBCF]">
                      {co.estTotalCars.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-3 text-right font-bold text-[#0E2730] dark:text-[#F9D41B]">
                      {co.estCarsPerHousehold.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-sans">
                      <button
                        type="button"
                        onClick={() => onSelectNeighbourhoodOnMap?.(nb.id)}
                        className="min-h-[32px] px-2 text-[#005087] dark:text-[#D3ECEF] hover:underline font-semibold whitespace-nowrap cursor-pointer"
                      >
                        Show on Map
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : tableLevel === 'neighbourhood' ? (
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730]">
              <tr className="bg-[#ECEFF0] dark:bg-[#0E2730] text-xs font-bold text-[#0E2730] dark:text-white">
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-4">Neighbourhood</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right">2021 Population</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right text-[#027648] dark:text-[#D8EBCF]">Working Age (15–64)</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right">Median HH Income</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right">30%+ Housing</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right">Own vs. Rent</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right">Avg Adults / HH</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right">Avg Commute Dist.</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right">Commuters (15+)</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-2.5 text-right">Driver</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-2.5 text-right">Passenger</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-2.5 text-right">Public Transit</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-2.5 text-right">Walked</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-2.5 text-right">Bicycle</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-2.5 text-right">Other</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right">Typical Weekday Traffic</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right text-[#027648] dark:text-[#D8EBCF]">
                  On Paper ({rules.designStallLengthM}m)
                </th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-4 text-right">Map</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DDE3E6] dark:divide-[#1F4480] text-xs">
              {wardNeighbourhoodRows.length === 0 && (
                <tr>
                  <td colSpan={18} className="py-8 text-center text-[#193A5A] dark:text-[#ECEFF0]">
                    No neighbourhoods match your current search filter.
                  </td>
                </tr>
              )}
              {wardNeighbourhoodRows.map((row) => {
                const nb = row.neighbourhood;
                const c = nb.census2021;
                const cm = c?.commuting;
                const totCm = cm?.totalCommuters ?? 0;
                const renderModeCell = (val: number | undefined) => {
                  if (!c) return <span className="text-[#839899]">—</span>;
                  if (c.commutingSuppressed) {
                    return (
                      <span title="Suppressed by Statistics Canada" className="text-[#839899]">
                        x
                      </span>
                    );
                  }
                  if (!cm || val === undefined) return <span className="text-[#839899]">—</span>;
                  const share = totCm > 0 ? ((val / totCm) * 100).toFixed(1) : '0.0';
                  return (
                    <div>
                      <span className="font-semibold text-[#0E2730] dark:text-white">
                        {val.toLocaleString()}
                      </span>
                      <div className="text-[10px] text-[#193A5A] dark:text-[#839899]">
                        {share}%
                      </div>
                    </div>
                  );
                };

                return (
                  <tr
                    key={nb.id}
                    className="hover:bg-[#F4F2F1] dark:hover:bg-[#0E2730] transition-colors"
                  >
                    <td className="py-2.5 px-4">
                      <div className="font-semibold text-[#0E2730] dark:text-white">
                        {nb.descriptiveName}
                      </div>
                      <div className="text-[11px] text-[#193A5A] dark:text-[#839899] font-mono">
                        #{nb.number} · {nb.isMature ? 'Mature' : 'Developing / Newer'}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-[#0E2730] dark:text-white">
                      {c ? c.totalPopulation.toLocaleString() : <span className="text-[#839899] font-normal">Non-res.</span>}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {c ? (
                        <div>
                          <span className="font-bold text-[#027648] dark:text-[#D8EBCF]">
                            {c.workingAge15To64.toLocaleString()}
                          </span>
                          <div className="text-[10px] text-[#193A5A] dark:text-[#839899]">
                            {c.workingAgeSharePct.toFixed(1)}% of pop.
                          </div>
                        </div>
                      ) : (
                        <span className="text-[#839899]">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {!c ? (
                        <span className="text-[#839899]">—</span>
                      ) : c.household.medianHouseholdIncome != null ? (
                        <div>
                          <span className="font-bold text-[#0E2730] dark:text-white">
                            ${c.household.medianHouseholdIncome.toLocaleString()}
                          </span>
                          {c.household.medianAfterTaxHouseholdIncome != null && (
                            <div className="text-[10px] text-[#193A5A] dark:text-[#839899]">
                              ${c.household.medianAfterTaxHouseholdIncome.toLocaleString()} after-tax
                            </div>
                          )}
                        </div>
                      ) : (
                        <span title="Suppressed by Statistics Canada" className="text-[#839899]">
                          x
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {!c ? (
                        <span className="text-[#839899]">—</span>
                      ) : c.household.spending30PctPlusPct != null ? (
                        <div>
                          <span className="font-semibold text-[#0E2730] dark:text-white">
                            {c.household.spending30PctPlusPct.toFixed(1)}%
                          </span>
                          <div className="text-[10px] text-[#193A5A] dark:text-[#839899]">
                            {c.household.spending30PctPlusHouseholds.toLocaleString()} HH
                          </div>
                        </div>
                      ) : (
                        <span title="Suppressed by Statistics Canada" className="text-[#839899]">
                          x
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {!c ? (
                        <span className="text-[#839899]">—</span>
                      ) : c.household.ownerPct != null && c.household.renterPct != null ? (
                        <div>
                          <span className="font-semibold text-[#027648] dark:text-[#D8EBCF]">
                            {c.household.ownerPct.toFixed(1)}% Own
                          </span>
                          <div className="text-[10px] text-[#005087] dark:text-[#7DD3FC]">
                            {c.household.renterPct.toFixed(1)}% Rent
                          </div>
                        </div>
                      ) : (
                        <span title="Suppressed by Statistics Canada" className="text-[#839899]">
                          x
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {!c || c.household.avgAdultsPerHousehold == null ? (
                        <span className="text-[#839899]">—</span>
                      ) : (
                        <div>
                          <span className="font-semibold text-[#0E2730] dark:text-white">
                            {c.household.avgAdultsPerHousehold.toFixed(2)}
                          </span>
                          {c.household.avgHouseholdSize != null && (
                            <div className="text-[10px] text-[#193A5A] dark:text-[#839899]">
                              {c.household.avgHouseholdSize.toFixed(1)} total
                            </div>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {!c ? (
                        <span className="text-[#839899]">—</span>
                      ) : c.commutingSuppressed ? (
                        <span title="Suppressed by Statistics Canada" className="text-[#839899]">
                          x
                        </span>
                      ) : cm?.avgCommuteDistanceKm != null ? (
                        <div>
                          <span className="font-bold text-[#005087] dark:text-[#7DD3FC]">
                            {cm.avgCommuteDistanceKm.toFixed(1)} km
                          </span>
                          {cm.avgCommuteDurationMin != null && (
                            <div className="text-[10px] text-[#193A5A] dark:text-[#839899]">
                              {cm.avgCommuteDurationMin.toFixed(1)} min avg
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="text-[#839899]">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                      {cm ? (
                        cm.totalCommuters.toLocaleString()
                      ) : c?.commutingSuppressed ? (
                        <span title="Suppressed by Statistics Canada" className="text-[#839899]">
                          x
                        </span>
                      ) : (
                        <span className="text-[#839899]">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                      {renderModeCell(cm?.driver)}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                      {renderModeCell(cm?.passenger)}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                      {renderModeCell(cm?.publicTransit)}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                      {renderModeCell(cm?.walked)}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                      {renderModeCell(cm?.bicycle)}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                      {renderModeCell(cm?.otherMethod)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {nb.trafficVolume ? (
                        <div>
                          <span className="font-semibold text-[#0E2730] dark:text-white">
                            {nb.trafficVolume.avgWeekdayVolume.toLocaleString()}
                          </span>{' '}
                          <span className="text-[11px] text-[#193A5A] dark:text-[#D3ECEF]">
                            veh/day
                          </span>
                        </div>
                      ) : (
                        <span className="text-[#839899]">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {row.hasCurbStats ? (
                        <div>
                          <span className="font-bold text-[#027648] dark:text-[#D8EBCF]">
                            {row.designStalls.toLocaleString()}
                          </span>
                          <div className="text-[10px] text-[#193A5A] dark:text-[#839899]">
                            {row.conservativeStalls.toLocaleString()} conserv.
                          </div>
                        </div>
                      ) : (
                        <Loader2
                          className="w-3.5 h-3.5 animate-spin inline-block text-[#005087] dark:text-[#D3ECEF]"
                          aria-label="Compiling curbside spaces"
                        />
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => onSelectNeighbourhoodOnMap?.(nb.id)}
                        className="min-h-[32px] px-2 text-[#005087] dark:text-[#D3ECEF] hover:underline font-semibold whitespace-nowrap cursor-pointer"
                      >
                        Show on Map
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : tableLevel === 'street' ? (
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730]">
              <tr className="bg-[#ECEFF0] dark:bg-[#0E2730] text-xs font-bold text-[#0E2730] dark:text-white">
                <th
                  scope="col"
                  aria-sort={getHeaderAriaSort('name')}
                  onDoubleClick={() => handleHeaderDoubleClick('name', 'asc')}
                  title="Double-click to sort ascending or descending"
                  className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] hover:bg-[#DDE3E6] dark:hover:bg-[#133340] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-4 cursor-pointer select-none transition-colors"
                >
                  <span className="inline-flex items-center gap-1">
                    <span>Street Name</span>
                    {renderSortIndicator('name')}
                  </span>
                </th>
                <th
                  scope="col"
                  aria-sort={getHeaderAriaSort('road_type')}
                  onDoubleClick={() => handleHeaderDoubleClick('road_type', 'asc')}
                  title="Double-click to sort ascending or descending"
                  className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] hover:bg-[#DDE3E6] dark:hover:bg-[#133340] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 cursor-pointer select-none transition-colors"
                >
                  <span className="inline-flex items-center gap-1">
                    <span>Road Type &amp; Driveways</span>
                    {renderSortIndicator('road_type')}
                  </span>
                </th>
                <th
                  scope="col"
                  aria-sort={getHeaderAriaSort('traffic')}
                  onDoubleClick={() => handleHeaderDoubleClick('traffic', 'desc')}
                  title="Double-click to sort ascending or descending"
                  className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] hover:bg-[#DDE3E6] dark:hover:bg-[#133340] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right cursor-pointer select-none transition-colors"
                >
                  <span className="inline-flex items-center justify-end gap-1">
                    <span>Typical Weekday Traffic</span>
                    {renderSortIndicator('traffic')}
                  </span>
                </th>
                <th
                  scope="col"
                  aria-sort={getHeaderAriaSort('blocks_or_lr')}
                  onDoubleClick={() => handleHeaderDoubleClick('blocks_or_lr', 'desc')}
                  title="Double-click to sort ascending or descending"
                  className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] hover:bg-[#DDE3E6] dark:hover:bg-[#133340] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right cursor-pointer select-none transition-colors"
                >
                  <span className="inline-flex items-center justify-end gap-1">
                    <span>Blocks</span>
                    {renderSortIndicator('blocks_or_lr')}
                  </span>
                </th>
                <th
                  scope="col"
                  aria-sort={getHeaderAriaSort('total_curb')}
                  onDoubleClick={() => handleHeaderDoubleClick('total_curb', 'desc')}
                  title="Double-click to sort ascending or descending"
                  className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] hover:bg-[#DDE3E6] dark:hover:bg-[#133340] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right cursor-pointer select-none transition-colors"
                >
                  <span className="inline-flex items-center justify-end gap-1">
                    <span>Total Curb (m)</span>
                    {renderSortIndicator('total_curb')}
                  </span>
                </th>
                <th
                  scope="col"
                  aria-sort={getHeaderAriaSort('no_parking')}
                  onDoubleClick={() => handleHeaderDoubleClick('no_parking', 'desc')}
                  title="Double-click to sort ascending or descending"
                  className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] hover:bg-[#DDE3E6] dark:hover:bg-[#133340] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right cursor-pointer select-none transition-colors"
                >
                  <span className="inline-flex items-center justify-end gap-1">
                    <span>No Parking (m)</span>
                    {renderSortIndicator('no_parking')}
                  </span>
                </th>
                <th
                  scope="col"
                  aria-sort={getHeaderAriaSort('open_curb')}
                  onDoubleClick={() => handleHeaderDoubleClick('open_curb', 'desc')}
                  title="Double-click to sort ascending or descending"
                  className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] hover:bg-[#DDE3E6] dark:hover:bg-[#133340] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right cursor-pointer select-none transition-colors"
                >
                  <span className="inline-flex items-center justify-end gap-1">
                    <span>Open Curb (m)</span>
                    {renderSortIndicator('open_curb')}
                  </span>
                </th>
                <th
                  scope="col"
                  aria-sort={getHeaderAriaSort('design')}
                  onDoubleClick={() => handleHeaderDoubleClick('design', 'desc')}
                  title="Double-click to sort ascending or descending"
                  className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] hover:bg-[#DDE3E6] dark:hover:bg-[#133340] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right text-[#027648] dark:text-[#D8EBCF] cursor-pointer select-none transition-colors"
                >
                  <span className="inline-flex items-center justify-end gap-1">
                    <span>On Paper ({rules.designStallLengthM}m)</span>
                    {renderSortIndicator('design')}
                  </span>
                </th>
                <th
                  scope="col"
                  aria-sort={getHeaderAriaSort('conservative')}
                  onDoubleClick={() => handleHeaderDoubleClick('conservative', 'desc')}
                  title="Double-click to sort ascending or descending"
                  className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] hover:bg-[#DDE3E6] dark:hover:bg-[#133340] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right text-[#0E2730] dark:text-[#F9D41B] cursor-pointer select-none transition-colors"
                >
                  <span className="inline-flex items-center justify-end gap-1">
                    <span>Everyday Fit ({rules.conservativeStallLengthM}m)</span>
                    {renderSortIndicator('conservative')}
                  </span>
                </th>
                <th
                  scope="col"
                  aria-sort={getHeaderAriaSort('renyi')}
                  onDoubleClick={() => handleHeaderDoubleClick('renyi', 'desc')}
                  title="Double-click to sort ascending or descending"
                  className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] hover:bg-[#DDE3E6] dark:hover:bg-[#133340] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-4 text-right cursor-pointer select-none transition-colors"
                >
                  <span className="inline-flex items-center justify-end gap-1">
                    <span>Random Avg</span>
                    {renderSortIndicator('renyi')}
                  </span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DDE3E6] dark:divide-[#1F4480] text-xs">
              {streetRollups.length === 0 && (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-[#193A5A] dark:text-[#ECEFF0]">
                    {wardLoading && !wardCompiled ? (
                      <span className="inline-flex items-center gap-2 font-semibold">
                        <Loader2 className="w-4 h-4 animate-spin text-[#005087] dark:text-[#D3ECEF]" aria-hidden="true" />
                        <span>
                          Compiling ≤40 km/h curbside parking across {activeWardObj?.name || effectiveWardName} Ward…
                        </span>
                      </span>
                    ) : (
                      'No eligible ≤40 km/h streets match your current filters.'
                    )}
                  </td>
                </tr>
              )}
              {streetRollups.map((st) => {
                const isOpen = Boolean(expandedStreets[st.streetName]);
                return (
                  <React.Fragment key={st.streetName}>
                    <tr className="hover:bg-[#F4F2F1] dark:hover:bg-[#0E2730] transition-colors">
                      <td className="py-2.5 px-4 font-semibold text-[#0E2730] dark:text-white">
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          onClick={() => toggleStreet(st.streetName)}
                          className="min-h-[32px] inline-flex items-center gap-1.5 text-left font-bold hover:text-[#005087] dark:hover:text-[#D3ECEF] cursor-pointer"
                        >
                          {isOpen ? (
                            <ChevronDown className="w-4 h-4 text-[#005087] dark:text-[#0098D5] shrink-0" aria-hidden="true" />
                          ) : (
                            <ChevronRight className="w-4 h-4 text-[#839899] shrink-0" aria-hidden="true" />
                          )}
                          <span>{st.streetName}</span>
                        </button>
                      </td>
                      <td className="py-2.5 px-3 text-[#193A5A] dark:text-[#D3ECEF]">
                        {st.roadClasses.join('/')} ·{' '}
                        {st.alleyBackedBlocks > 0 && st.frontDrivewayBlocks === 0
                          ? 'Alley-Backed'
                          : st.frontDrivewayBlocks > 0 && st.alleyBackedBlocks === 0
                          ? 'Front-Driveway'
                          : `${st.alleyBackedBlocks} Alley / ${st.frontDrivewayBlocks} Front`}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {st.trafficVolume ? (
                          <div>
                            <span className="font-semibold text-[#0E2730] dark:text-white">
                              {st.trafficVolume.avgWeekdayVolume.toLocaleString()}
                            </span>{' '}
                            <span className="text-[11px] text-[#193A5A] dark:text-[#D3ECEF]">
                              veh/day
                            </span>
                          </div>
                        ) : (
                          <span className="text-[#839899]">—</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {st.blockCount}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {st.grossCurbM.toFixed(1)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#89231D] dark:text-[#F8AA1A]">
                        {st.restrictedCurbM.toFixed(1)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                        {st.usableCurbM.toFixed(1)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-[#027648] dark:text-[#D8EBCF]">
                        {st.designStalls}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-[#0E2730] dark:text-[#F9D41B]">
                        {st.conservativeStalls}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {st.renyiExpectedStalls.toFixed(1)}
                      </td>
                    </tr>

                    {isOpen &&
                      st.blocks.map((blk) => {
                        const blkNbhd = wardCompiled?.neighbourhoodByBlockId.get(blk.id);
                        return (
                          <tr
                            key={blk.id}
                            className="bg-[#F4F2F1] dark:bg-[#0E2730] text-xs"
                          >
                            <td className="py-2 pl-9 pr-4">
                              <div className="flex items-center justify-between gap-2">
                                <span>
                                  {blk.blockLabel}{' '}
                                  <span className="text-[#193A5A] dark:text-[#839899]">
                                    (ID {blk.id})
                                  </span>
                                </span>
                                <button
                                  type="button"
                                  onClick={() => onInspectBlockOnMap(blk.id, blkNbhd?.id)}
                                  className="min-h-[30px] px-2 inline-flex items-center gap-1 text-[#005087] dark:text-[#D3ECEF] hover:underline font-semibold cursor-pointer"
                                >
                                  <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Show on Map</span>
                                </button>
                              </div>
                            </td>
                            <td className="py-2 px-3 text-[#193A5A] dark:text-[#D3ECEF]">
                              {blkNbhd ? `${blkNbhd.descriptiveName} · ` : ''}
                              {blk.roadClassCategory} · {blk.speedLimitKmh} km/h ·{' '}
                              {blk.hasRearAlley ? 'Alley' : 'Front Driveway'}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums">
                              {blk.trafficVolume ? (
                                <span>
                                  {blk.trafficVolume.avgWeekdayVolume.toLocaleString()}{' '}
                                  <span className="text-[10px] text-[#193A5A] dark:text-[#839899]">
                                    ({blk.trafficVolume.matchType === 'direct' ? 'Direct' : 'Street'})
                                  </span>
                                </span>
                              ) : (
                                <span className="text-[#839899]">—</span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums">
                              1
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums">
                              {blk.totalGrossCurbM.toFixed(1)}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums text-[#89231D] dark:text-[#F8AA1A]">
                              {blk.totalRestrictedCurbM.toFixed(1)}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums">
                              {blk.totalUsableCurbM.toFixed(1)}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums font-bold text-[#027648] dark:text-[#D8EBCF]">
                              {blk.totalDesignStalls}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums font-bold text-[#0E2730] dark:text-[#F9D41B]">
                              {blk.totalConservativeStalls}
                            </td>
                            <td className="py-2 px-4 text-right font-mono tabular-nums">
                              {blk.totalRenyiExpectedStalls.toFixed(1)}
                            </td>
                          </tr>
                        );
                      })}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        ) : (
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730]">
              <tr className="bg-[#ECEFF0] dark:bg-[#0E2730] text-xs font-bold text-[#0E2730] dark:text-white">
                <th
                  scope="col"
                  aria-sort={getHeaderAriaSort('name')}
                  onDoubleClick={() => handleHeaderDoubleClick('name', 'asc')}
                  title="Double-click to sort ascending or descending"
                  className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] hover:bg-[#DDE3E6] dark:hover:bg-[#133340] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-4 cursor-pointer select-none transition-colors"
                >
                  <span className="inline-flex items-center gap-1">
                    <span>Street &amp; Block</span>
                    {renderSortIndicator('name')}
                  </span>
                </th>
                <th
                  scope="col"
                  aria-sort={getHeaderAriaSort('road_type')}
                  onDoubleClick={() => handleHeaderDoubleClick('road_type', 'asc')}
                  title="Double-click to sort ascending or descending"
                  className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] hover:bg-[#DDE3E6] dark:hover:bg-[#133340] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 cursor-pointer select-none transition-colors"
                >
                  <span className="inline-flex items-center gap-1">
                    <span>Road Type &amp; Driveways</span>
                    {renderSortIndicator('road_type')}
                  </span>
                </th>
                <th
                  scope="col"
                  aria-sort={getHeaderAriaSort('traffic')}
                  onDoubleClick={() => handleHeaderDoubleClick('traffic', 'desc')}
                  title="Double-click to sort ascending or descending"
                  className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] hover:bg-[#DDE3E6] dark:hover:bg-[#133340] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right cursor-pointer select-none transition-colors"
                >
                  <span className="inline-flex items-center justify-end gap-1">
                    <span>Typical Weekday Traffic</span>
                    {renderSortIndicator('traffic')}
                  </span>
                </th>
                <th
                  scope="col"
                  aria-sort={getHeaderAriaSort('blocks_or_lr')}
                  onDoubleClick={() => handleHeaderDoubleClick('blocks_or_lr', 'desc')}
                  title="Double-click to sort ascending or descending"
                  className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] hover:bg-[#DDE3E6] dark:hover:bg-[#133340] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right cursor-pointer select-none transition-colors"
                >
                  <span className="inline-flex items-center justify-end gap-1">
                    <span>Left + Right</span>
                    {renderSortIndicator('blocks_or_lr')}
                  </span>
                </th>
                <th
                  scope="col"
                  aria-sort={getHeaderAriaSort('no_parking')}
                  onDoubleClick={() => handleHeaderDoubleClick('no_parking', 'desc')}
                  title="Double-click to sort ascending or descending"
                  className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] hover:bg-[#DDE3E6] dark:hover:bg-[#133340] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right cursor-pointer select-none transition-colors"
                >
                  <span className="inline-flex items-center justify-end gap-1">
                    <span>No Parking (m)</span>
                    {renderSortIndicator('no_parking')}
                  </span>
                </th>
                <th
                  scope="col"
                  aria-sort={getHeaderAriaSort('open_curb')}
                  onDoubleClick={() => handleHeaderDoubleClick('open_curb', 'desc')}
                  title="Double-click to sort ascending or descending"
                  className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] hover:bg-[#DDE3E6] dark:hover:bg-[#133340] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right cursor-pointer select-none transition-colors"
                >
                  <span className="inline-flex items-center justify-end gap-1">
                    <span>Open Curb (m)</span>
                    {renderSortIndicator('open_curb')}
                  </span>
                </th>
                <th
                  scope="col"
                  aria-sort={getHeaderAriaSort('design')}
                  onDoubleClick={() => handleHeaderDoubleClick('design', 'desc')}
                  title="Double-click to sort ascending or descending"
                  className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] hover:bg-[#DDE3E6] dark:hover:bg-[#133340] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right text-[#027648] dark:text-[#D8EBCF] cursor-pointer select-none transition-colors"
                >
                  <span className="inline-flex items-center justify-end gap-1">
                    <span>On Paper ({rules.designStallLengthM}m)</span>
                    {renderSortIndicator('design')}
                  </span>
                </th>
                <th
                  scope="col"
                  aria-sort={getHeaderAriaSort('conservative')}
                  onDoubleClick={() => handleHeaderDoubleClick('conservative', 'desc')}
                  title="Double-click to sort ascending or descending"
                  className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] hover:bg-[#DDE3E6] dark:hover:bg-[#133340] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right text-[#0E2730] dark:text-[#F9D41B] cursor-pointer select-none transition-colors"
                >
                  <span className="inline-flex items-center justify-end gap-1">
                    <span>Everyday ({rules.conservativeStallLengthM}m)</span>
                    {renderSortIndicator('conservative')}
                  </span>
                </th>
                <th
                  scope="col"
                  aria-sort={getHeaderAriaSort('renyi')}
                  onDoubleClick={() => handleHeaderDoubleClick('renyi', 'desc')}
                  title="Double-click to sort ascending or descending"
                  className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] hover:bg-[#DDE3E6] dark:hover:bg-[#133340] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-3 text-right cursor-pointer select-none transition-colors"
                >
                  <span className="inline-flex items-center justify-end gap-1">
                    <span>Random Avg</span>
                    {renderSortIndicator('renyi')}
                  </span>
                </th>
                <th scope="col" className="sticky top-0 z-10 bg-[#ECEFF0] dark:bg-[#0E2730] shadow-[inset_0_-1px_0_0_#DDE3E6] dark:shadow-[inset_0_-1px_0_0_#1F4480] py-3 px-4 text-right">Map</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DDE3E6] dark:divide-[#1F4480] text-xs">
              {sortedBlocks.length === 0 && (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-[#193A5A] dark:text-[#ECEFF0]">
                    {wardLoading && !wardCompiled ? (
                      <span className="inline-flex items-center gap-2 font-semibold">
                        <Loader2 className="w-4 h-4 animate-spin text-[#005087] dark:text-[#D3ECEF]" aria-hidden="true" />
                        <span>
                          Compiling ≤40 km/h curbside parking across {activeWardObj?.name || effectiveWardName} Ward…
                        </span>
                      </span>
                    ) : (
                      'No eligible ≤40 km/h blocks match your current filters.'
                    )}
                  </td>
                </tr>
              )}
              {sortedBlocks.map((blk) => {
                const blkNbhd = wardCompiled?.neighbourhoodByBlockId.get(blk.id);
                return (
                  <tr
                    key={blk.id}
                    className="hover:bg-[#F4F2F1] dark:hover:bg-[#0E2730] transition-colors"
                  >
                    <td className="py-2.5 px-4 font-semibold text-[#0E2730] dark:text-white">
                      {blk.streetName} · {blk.blockLabel}
                    </td>
                    <td className="py-2.5 px-3 text-[#193A5A] dark:text-[#D3ECEF]">
                      {blkNbhd ? `${blkNbhd.descriptiveName} · ` : ''}
                      {blk.roadClassCategory} · {blk.speedLimitKmh} km/h ·{' '}
                      {blk.hasRearAlley ? 'Alley-Backed' : 'Front-Driveway'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {blk.trafficVolume ? (
                        <div>
                          <span className="font-semibold text-[#0E2730] dark:text-white">
                            {blk.trafficVolume.avgWeekdayVolume.toLocaleString()}
                          </span>{' '}
                          <span className="text-[11px] text-[#193A5A] dark:text-[#D3ECEF]">
                            veh/day
                          </span>
                          <div className="text-[10px] text-[#193A5A] dark:text-[#839899]">
                            {blk.trafficVolume.matchType === 'direct'
                              ? `Direct · #${blk.trafficVolume.siteNumbers[0] || ''}`
                              : 'Street Avg'}
                          </div>
                        </div>
                      ) : (
                        <span className="text-[#839899]">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {blk.leftCurb.designStalls} + {blk.rightCurb.designStalls}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#89231D] dark:text-[#F8AA1A]">
                      {blk.totalRestrictedCurbM.toFixed(1)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                      {blk.totalUsableCurbM.toFixed(1)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-[#027648] dark:text-[#D8EBCF]">
                      {blk.totalDesignStalls}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-[#0E2730] dark:text-[#F9D41B]">
                      {blk.totalConservativeStalls}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {blk.totalRenyiExpectedStalls.toFixed(1)}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => onInspectBlockOnMap(blk.id, blkNbhd?.id)}
                        className="min-h-[32px] px-2 text-[#005087] dark:text-[#D3ECEF] hover:underline font-semibold whitespace-nowrap cursor-pointer"
                      >
                        Show on Map
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
