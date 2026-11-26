export type RestrictionType =
  | 'hydrant'
  | 'alley_junction'
  | 'bus_stop'
  | 'dats_stop'
  | 'accessible_stall'
  | 'loading_zone'
  | 'driveway'
  | 'intersection_setback'
  | 'no_parking_zone'
  | 'snow_windrow';

export type SeasonMode = 'summer' | 'winter';

export interface RuleConfig {
  seasonMode: SeasonMode; // 'summer' bare pavement vs 'winter' snow-clearing windrow mode
  winterClearedWidthM: number; // 5.0m..8.5m bladed winter roadway width (default 6.5m)
  hydrantBufferEachSideM: number; // 5.0m either direction = 10.0m
  alleyBufferEachSideM: number; // 1.5m either side of alley throat
  alleyThroatWidthM: number; // standard 6.0m residential alley throat
  busStopLengthM: number; // 30.0m ETS bus stop
  datsStopLengthM: number; // 10.5m DATS stop
  accessibleStallLengthM: number; // 7.0m accessible stall
  loadingZoneLengthM: number; // 10.5m loading zone
  drivewayBufferEachSideM: number; // 1.5m either side of driveway
  drivewayApronWidthM: number; // 4.5m typical residential driveway apron
  intersectionSetbackM: number; // 5.0m Bylaw 5590 intersection corner setback
  includeIntersectionSetback: boolean;
  enableHydrants: boolean;
  enableAlleyJunctions: boolean;
  enableBusStops: boolean;
  enableDatsStops: boolean;
  enableAccessibleStalls: boolean;
  enableLoadingZones: boolean;
  enableDriveways: boolean;
  designStallLengthM: number; // 7.0m "Design Standard"
  conservativeStallLengthM: number; // 10.5m "Conservative Estimate"
}

export const DEFAULT_RULE_CONFIG: RuleConfig = {
  seasonMode: 'summer',
  winterClearedWidthM: 6.5,
  hydrantBufferEachSideM: 5.0,
  alleyBufferEachSideM: 1.5,
  alleyThroatWidthM: 6.0,
  busStopLengthM: 30.0,
  datsStopLengthM: 10.5,
  accessibleStallLengthM: 7.0,
  loadingZoneLengthM: 10.5,
  drivewayBufferEachSideM: 1.5,
  drivewayApronWidthM: 4.5,
  intersectionSetbackM: 5.0,
  includeIntersectionSetback: true,
  enableHydrants: true,
  enableAlleyJunctions: true,
  enableBusStops: true,
  enableDatsStops: true,
  enableAccessibleStalls: true,
  enableLoadingZones: true,
  enableDriveways: true,
  designStallLengthM: 7.0,
  conservativeStallLengthM: 10.5,
};

export interface BBox {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

export interface TrafficVolumeSummary {
  totalWeekdayVolume: number; // Total AAWDT across eligible <=40 km/h non-arterial stations (vehicles/day)
  avgWeekdayVolume: number; // Average Annual Weekday Traffic (AAWDT, vehicles/day)
  medianWeekdayVolume: number;
  minWeekdayVolume: number;
  maxWeekdayVolume: number;
  stationCount: number;
  year: number;
}

export interface TrafficStationPoint {
  siteNumber: string;
  siteName: string;
  averageDailyVolume: number;
  year: number;
  lat: number;
  lng: number;
  matchedBlockId?: string;
  matchedStreetName?: string;
}

export interface BlockTrafficVolume {
  avgWeekdayVolume: number;
  stationCount: number;
  matchType: 'direct' | 'street_corridor';
  year: number;
  siteNumbers: string[];
  siteNames: string[];
}

export interface StatCanCityCommuteDistanceBracket {
  label: string;
  commuters: number;
  sharePct: number;
}

export interface StatCanCityCommuteDistanceSummary {
  tableId: '98-10-0461-01';
  edmontonTotalUsualWorkplaceCommuters: number;
  edmontonAvgDistanceKm: number; // Straight-line home-to-work average (km)
  edmontonMedianDistanceKm: number; // Straight-line home-to-work median (km)
  edmontonAvgDurationMin: number; // Official StatCan average commuting duration (min)
  canadaAvgDistanceKm: number; // National straight-line average (km)
  canadaAvgDurationMin: number; // National average commuting duration (min)
  byModeAvgDistanceKm: {
    carTruckVan: number;
    publicTransit: number;
    activeTransport: number; // Walked + Bicycle
    otherMethod: number;
  };
  brackets: StatCanCityCommuteDistanceBracket[];
}

export interface CensusCommutingSummary {
  totalCommuters: number; // Code 2573: Employed labour force aged 15+ with usual place of work or no fixed workplace address
  usualPlaceOfWork?: number; // Code 2567: Employed labour force aged 15+ with a usual place of work
  avgCommuteDistanceKm?: number | null; // Average straight-line commute distance (km), calibrated with StatCan Table 98-10-0461-01
  avgCommuteDurationMin?: number | null; // Average one-way commuting duration (minutes), from codes 2581–2586
  durationUnder15Min?: number; // Code 2582: Less than 15 minutes
  duration15To29Min?: number; // Code 2583: 15 to 29 minutes
  duration30To44Min?: number; // Code 2584: 30 to 44 minutes
  duration45To59Min?: number; // Code 2585: 45 to 59 minutes
  duration60PlusMin?: number; // Code 2586: 60 minutes and over
  carTruckVanTotal: number; // Code 2574: Car, truck or van (driver + passenger)
  driver: number; // Code 2575: Car, truck or van - as a driver
  passenger: number; // Code 2576: Car, truck or van - as a passenger
  publicTransit: number; // Code 2577: Public transit
  walked: number; // Code 2578: Walked
  bicycle: number; // Code 2579: Bicycle
  otherMethod: number; // Code 2580: Other method
}

export interface CensusHousingAndHouseholdSummary {
  privateHouseholds100Pct: number; // rw8s-vqrs code 43: Total private households (100% data)
  personsInPrivateHouseholds: number; // rw8s-vqrs code 50: Persons in private households (100% data)
  adults15PlusInHouseholds: number; // 100% data: persons in private households aged 15+
  avgAdultsPerHousehold: number | null; // Average adults (15+) per private household
  avgHouseholdSize: number | null; // rw8s-vqrs code 49: Average total household size
  medianHouseholdIncome: number | null; // 9325-erna code 242: Median total income of household in 2020 ($)
  medianAfterTaxHouseholdIncome: number | null; // 9325-erna code 244: Median after-tax income of household in 2020 ($)
  incomeSampleHouseholds: number; // 9325-erna code 241: Private households in 25% income sample
  tenureTotalHouseholds: number; // 9325-erna code 297: Total private households by tenure
  ownerHouseholds: number; // 9325-erna code 298: Owner households
  renterHouseholds: number; // 9325-erna code 299: Renter households
  ownerPct: number | null; // % Homeownership (Owner / Total by tenure)
  renterPct: number | null; // % Renter (Renter / Total by tenure)
  shelterEvaluatedHouseholds: number; // 9325-erna code 358: Households evaluated for shelter-cost-to-income ratio
  spending30PctPlusHouseholds: number; // 9325-erna code 360: Spending 30% or more of income on shelter costs
  spending30PctPlusPct: number | null; // % Spending 30%+ of income on housing/shelter costs
}

export interface CensusDwellingStructuralTypes {
  singleDetached: number; // rw8s-vqrs code 35: Single-detached house
  semiDetached: number; // rw8s-vqrs code 36: Semi-detached house
  rowHouse: number; // rw8s-vqrs code 37: Row house
  apartmentDuplex: number; // rw8s-vqrs code 38: Apartment or flat in a duplex
  apartmentUnder5Storeys: number; // rw8s-vqrs code 39: Apartment in a building that has fewer than five storeys
  apartment5PlusStoreys: number; // rw8s-vqrs code 40: Apartment in a building that has five or more storeys
  otherSingleAttached: number; // rw8s-vqrs code 41: Other single-attached house
  movableDwelling: number; // rw8s-vqrs code 42: Movable dwelling
}

export interface CensusDwellingSummary {
  occupiedByStructuralTypeTotal: number; // rw8s-vqrs code 34: Total - Occupied private dwellings by structural type of dwelling - 100% data
  structuralTypes: CensusDwellingStructuralTypes;
  totalPrivateDwellings: number | null; // StatCan 2021 Census (98-10-0014-01 / 98-10-0002-01): Total private dwellings
  occupiedByUsualResidents: number | null; // StatCan 2021 Census (98-10-0014-01 / rw8s-vqrs): Private dwellings occupied by usual residents
  unoccupiedPrivateDwellings: number | null; // Total private dwellings - Private dwellings occupied by usual residents
  vacancyRatePct: number | null; // ((Total - Occupied) / Total) * 100
  censusTractIds?: string[]; // Matched StatCan 2021 Census Tract CTUID(s)
  isExactTractMatch?: boolean; // True when CT boundaries align 1:1 with neighbourhood
  edmontonTotalPrivateDwellings?: number; // City of Edmonton CSD (98-10-0002-01): Total private dwellings
  edmontonOccupiedByUsualResidents?: number; // City of Edmonton CSD (98-10-0002-01): Occupied by usual residents
  edmontonVacancyRatePct?: number; // City of Edmonton CSD vacancy rate (%)
}

export interface CensusCarOwnershipEstimate {
  rank: number | null; // 1..N across citywide included neighbourhoods (null on Ward rollups)
  includedCount: number; // Total included neighbourhoods N in citywide normalization
  pop15Plus: number; // Population aged 15+ (100% data)
  occupiedPrivateDwellings: number; // Occupied private dwellings by structural type (code 34)
  driverPct: number; // D_i * 100
  longCommute15KmPlusPct: number; // L_i * 100
  groundDwellingPct: number; // G_i * 100
  ownerPct: number; // O_i * 100
  logAdultEqIncome: number | null; // I_i = LN(MedianIncome / (AvgHHSize * (Pop15+ / TotalPop)))
  shelterBurden30Pct: number; // B_i * 100
  passengerPct: number; // S_i * 100
  rawIndex: number | null; // RawIndex_i
  compositeScore: number | null; // Score_i (0..100)
  estCarsPerAdult: number; // V_adult_i = V_min + (Score_i / 100) * (V_max - V_min)
  estTotalCars: number; // ROUND(V_adult_i * Pop_15_Plus_i, 0)
  estCarsPerHousehold: number; // Est_Total_Neighbourhood_Cars / Occupied_Private_Dwellings_i
}

export interface CarOwnershipModelCitySummary {
  vMin: number; // 0.30
  vMax: number; // 1.05
  totalNeighbourhoodsEvaluated: number;
  includedCount: number;
  excludedCount: number;
  excludedLowPopOrNonResCount: number;
  excludedSuppressedCount: number;
  excludedSuppressedNames: string[];
  citywidePop15Plus: number;
  citywideOccupiedDwellings: number;
  citywideEstTotalCars: number;
  citywideAvgCarsPerAdult: number;
  citywideAvgCarsPerHousehold: number;
}

export interface Census2021Summary {
  year: 2021;
  totalPopulation: number; // 2021 Federal Census Population (eg3i-f4bj / rw8s-vqrs code 1)
  pop15Plus?: number; // 2021 Federal Census Population aged 15+ (rw8s-vqrs code 51)
  workingAge15To64: number; // 2021 Federal Census Working-Age Population 15–64 years (rw8s-vqrs code 6)
  workingAgeSharePct: number; // Percentage of total population aged 15–64 years
  household: CensusHousingAndHouseholdSummary; // Income, % 30%+ housing, Own vs. Rent, Avg adults/household
  dwellings?: CensusDwellingSummary | null; // 2021 Federal Census Private Dwellings, Structural Types & Vacancy Rate (100% data)
  carOwnership?: CensusCarOwnershipEstimate | null; // 7-Variable Composite Car Ownership Model estimate
  commuting: CensusCommutingSummary | null; // 2021 Federal Census Main Mode of Commuting (9325-erna codes 2573–2580)
  commutingSuppressed?: boolean; // True when Statistics Canada suppressed 25% sample counts ('x')
  reportedNeighbourhoodCount?: number; // Populated on Ward-level rollups
}

export type GarageSuiteTypology =
  | 'High-Volume Greenfield Suite Zone'
  | 'Acute Curb-Spillover Core/Transit Zone'
  | 'Moderate Infill / Transitional Zone'
  | 'Low-Density Single-Household Zone';

export interface PropertyGarageSuiteSummary {
  rank: number | null; // 1..N sorted by suitesNoGarage DESC, tie-broken by suitePenetrationPct DESC (null on Ward rollups)
  includedCount: number; // Total included residential neighbourhoods N
  totalResParcels: number; // Valid residential living units (tax_class = 'Residential' AND total_gross_area > 30)
  legalSuites: number; // Parcels with legal secondary / garage / garden suites
  suitesNoGarage: number; // Legal suite parcels where garage = 'N' (highest curb spillover risk)
  parcelsWithGarage: number; // Valid residential parcels where garage = 'Y'
  garageCoveragePct: number; // (parcelsWithGarage / totalResParcels) * 100 (1 decimal)
  suitePenetrationPct: number; // (legalSuites / totalResParcels) * 100 (1 decimal)
  ungaragedSuitePct: number; // (suitesNoGarage / totalResParcels) * 100 (1 decimal)
  effectiveHouseholds: number; // totalResParcels + legalSuites
  householdsPerGarage: number | null; // Effective_Households / parcelsWithGarage (2 decimals)
  typology: GarageSuiteTypology;
  analyticalBriefing?: string;
}

export interface GarageSuiteCitySummary {
  totalMunicipalNeighbourhoods: number;
  totalAssessmentTractsEvaluated: number;
  includedCount: number;
  excludedMunicipalCount: number;
  excludedZeroParcelTractCount: number;
  excludedUnder50ParcelCount: number;
  excludedNullNeighbourhoodIdTractCount: number;
  excludedNullNeighbourhoodIdRecordCount: number;
  excludedSmallGrossAreaRecordCount: number;
  citywideResParcels: number;
  citywideParcelsWithGarage: number;
  citywideLegalSuites: number;
  citywideSuitesNoGarage: number;
  citywideSuitePenetrationPct: number;
  citywideUngaragedSuitePct: number;
  citywideEffectiveHouseholds: number;
  citywideHouseholdsPerGarage: number;
  typologyCounts: Record<GarageSuiteTypology, number>;
}

export interface WardSummary {
  id: string;
  name: string;
  fullName: string;
  councillor: string;
  neighbourhoodCount: number;
  bbox: BBox;
  centroid: [number, number]; // [lat, lng]
  rings: [number, number][][]; // polygon outer rings in [lat, lng]
  trafficVolume?: TrafficVolumeSummary | null;
  census2021?: Census2021Summary | null;
  garageSuite?: PropertyGarageSuiteSummary | null;
}

export interface NeighbourhoodSummary {
  id: string;
  number: string;
  name: string;
  descriptiveName: string;
  wardName: string;
  district: string;
  isMature: boolean;
  neighbourhoodCategory?: string;
  bbox: BBox;
  centroid: [number, number]; // [lat, lng]
  rings: [number, number][][]; // polygon outer rings in [lat, lng]
  trafficVolume?: TrafficVolumeSummary | null;
  census2021?: Census2021Summary | null;
  garageSuite?: PropertyGarageSuiteSummary | null;
}

export interface AddressSearchResult {
  address: string;
  houseNumber: string;
  streetName: string;
  neighbourhoodId: string;
  neighbourhoodName: string;
  wardName: string;
  lat: number;
  lng: number;
}

export interface MapFocusRequest {
  seq: number;
  kind: 'address' | 'neighbourhood' | 'block';
  lat?: number;
  lng?: number;
  addressLabel?: string;
  bbox?: BBox;
  blockId?: string;
}

export interface DirectoryPayload {
  wards: WardSummary[];
  neighbourhoods: NeighbourhoodSummary[];
  cityCommuteDistance?: StatCanCityCommuteDistanceSummary | null;
  carOwnershipModel?: CarOwnershipModelCitySummary | null;
  garageSuiteModel?: GarageSuiteCitySummary | null;
  fetchedAt: string;
}

export interface RawCurbFeature {
  id: string;
  type: RestrictionType;
  side: 'left' | 'right';
  centerOffsetM: number; // chainage along segment [0..lengthM]
  explicitSpanM?: number; // if linear zone has mapped length
  sourceDataset: string;
  label: string;
  lat: number;
  lng: number;
  isInferred?: boolean;
  isCustom?: boolean;
}

export type RoadClassCategory = 'Local' | 'Collector' | 'Service';

export interface RoadSegmentRaw {
  id: string;
  streetName: string;
  streetAbbrev: string;
  blockLabel: string;
  addressRangeLeft: string;
  addressRangeRight: string;
  functionalClass: string;
  roadClassCategory: RoadClassCategory;
  speedLimitKmh: number;
  speedSource: string;
  hasRearAlleyLeft: boolean;
  hasRearAlleyRight: boolean;
  hasRearAlley: boolean;
  parcelCountLeft: number;
  parcelCountRight: number;
  curbCutCountLeft: number;
  curbCutCountRight: number;
  hasSidewalkLeft: boolean;
  hasSidewalkRight: boolean;
  lengthM: number;
  coords: [number, number][]; // [lat, lng][]
  leftSideCompass: string; // e.g., "North", "West"
  rightSideCompass: string; // e.g., "South", "East"
  features: RawCurbFeature[];
  trafficVolume?: BlockTrafficVolume | null;
}

export interface AlleySegment {
  id: string;
  lengthM: number;
  coords: [number, number][]; // [lat, lng][]
}

export interface ExcludedRoadSegment {
  id: string;
  streetName: string;
  functionalClass: string;
  speedLimitKmh: number;
  reason: string;
  coords: [number, number][]; // [lat, lng][]
}

export interface MapPointFeature {
  id: string;
  type: RestrictionType | 'intersection' | 'parcel';
  label: string;
  lat: number;
  lng: number;
  sourceDataset: string;
}

export interface DatasetFeedStat {
  datasetId: string;
  name: string;
  featureCount: number;
  role: string;
  url: string;
}

export interface NeighbourhoodInventoryPayload {
  neighbourhood: NeighbourhoodSummary;
  eligibleBlocks: RoadSegmentRaw[];
  alleys: AlleySegment[];
  excludedRoads: ExcludedRoadSegment[];
  mapPoints: MapPointFeature[];
  trafficStations?: TrafficStationPoint[];
  datasetStats: DatasetFeedStat[];
  queryDurationMs: number;
  fetchedAt: string;
}

export interface WardInventoryPayload {
  ward: WardSummary;
  items: {
    neighbourhood: NeighbourhoodSummary;
    eligibleBlocks: RoadSegmentRaw[];
  }[];
  neighbourhoodCount: number;
  totalBlockCount: number;
  totalAlleyCount: number;
  queryDurationMs: number;
  fetchedAt: string;
}

export interface RestrictionInterval {
  id: string;
  type: RestrictionType;
  startM: number;
  endM: number;
  lengthM: number;
  label: string;
  sourceDataset: string;
  isInferred?: boolean;
  isCustom?: boolean;
}

export interface MergedInterval {
  startM: number;
  endM: number;
  lengthM: number;
  types: RestrictionType[];
  labels: string[];
}

export interface UsableCurbIsland {
  index: number;
  startM: number;
  endM: number;
  lengthM: number;
  designStalls7m: number;
  conservativeStalls10_5m: number;
  renyiExpectedStalls: number;
  wastedDesignRemainderM: number;
}

export interface CurbSideEvaluation {
  side: 'left' | 'right';
  compassLabel: string;
  hasRearAlley: boolean;
  hasSidewalk: boolean;
  grossLengthM: number;
  rawRestrictions: RestrictionInterval[];
  unionedRestrictions: MergedInterval[];
  usableIslands: UsableCurbIsland[];
  restrictedLengthM: number;
  usableLengthM: number;
  designStalls: number;
  conservativeStalls: number;
  renyiExpectedStalls: number;
  fragmentationLossM: number; // usable metres stranded in islands < 7.0m or remainders
  offsetCoords: [number, number][]; // [lat, lng][] laterally shifted for dual-curb visualization
}

export type MapColorMode = 'efficiency' | 'capacity' | 'typology' | 'renyi_loss';

export type CongestionTier = 'critical' | 'constrained' | 'moderate' | 'optimal';

export interface EvaluatedBlock extends RoadSegmentRaw {
  leftCurb: CurbSideEvaluation;
  rightCurb: CurbSideEvaluation;
  totalGrossCurbM: number;
  totalRestrictedCurbM: number;
  totalUsableCurbM: number;
  summerUsableCurbM: number;
  summerDesignStalls: number;
  winterCurbLossM: number;
  winterStallLoss: number;
  usableEfficiencyRatio: number; // 0..1 (usable curb metres / gross curb metres)
  congestionTier: CongestionTier;
  totalDesignStalls: number;
  totalConservativeStalls: number;
  totalRenyiExpectedStalls: number;
  renyiGapStalls: number; // difference between Design Standard and Conservative Estimate
  restrictionBreakdownM: Record<RestrictionType, number>;
}

export interface StreetRollup {
  streetName: string;
  blockCount: number;
  roadClasses: string[];
  alleyBackedBlocks: number;
  frontDrivewayBlocks: number;
  grossCurbM: number;
  restrictedCurbM: number;
  usableCurbM: number;
  winterCurbLossM: number;
  designStalls: number;
  conservativeStalls: number;
  renyiExpectedStalls: number;
  trafficVolume?: TrafficVolumeSummary | null;
  blocks: EvaluatedBlock[];
}

export interface CustomPinOverride {
  id: string;
  type: RestrictionType;
  lat: number;
  lng: number;
  label: string;
  explicitSpanM?: number;
  neighbourhoodId?: string;
  createdAt: string;
}
