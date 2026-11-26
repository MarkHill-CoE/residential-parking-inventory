export type SeasonalSimulationMode = 'year_round_baseline' | 'active_winter_snow_ban';

export type Three11SeverityFilter = 'all' | 'high_severity_only';

export type WinterBanFrontage = 'Phase 1' | 'Phase 2' | 'Off-Ban';

export interface LayerToggleState {
  heatMap: boolean;
  winterPhase1Ban: boolean;
  winterPhase2Ban: boolean;
  three11Complaints: boolean;
  post2021InfillPermits: boolean;
  epark350mSpillover: boolean;
  verifiedLegalSuites: boolean;
}

export const DEFAULT_LAYER_TOGGLES: LayerToggleState = {
  heatMap: true,
  winterPhase1Ban: true,
  winterPhase2Ban: false,
  three11Complaints: true,
  post2021InfillPermits: true,
  epark350mSpillover: true,
  verifiedLegalSuites: true,
};

export interface ModelParameters {
  census_car_ownership_anchors: {
    v_min: number; // Default 0.30
    v_max: number; // Default 1.05
    variable_weights: {
      driver_share: number; // +0.25
      long_commute_share: number; // +0.15
      ground_oriented_dwelling_share: number; // +0.20
      homeownership_rate: number; // +0.15
      log_adult_equivalized_income: number; // +0.15
      shelter_cost_burden_drag: number; // -0.06
      passenger_sharing_drag: number; // -0.04
    };
  };
  composite_weights: {
    weighted_311_friction: number; // Default 0.22 (22%)
    ungaraged_suite_and_garage_deficit: number; // Default 0.18 (18%)
    unregistered_suite_gap_and_stalled_permits: number; // Default 0.16 (16%)
    post_2021_infill_surge: number; // Default 0.14 (14%)
    census_baseline_fleet_demand: number; // Default 0.12 (12%)
    winter_ban_curb_loss_and_displacement: number; // Default 0.10 (10%)
    epark_spillover_and_contractor_fleet: number; // Default 0.08 (8%)
  };
  three11_severity_multipliers: {
    tier_1_snow_ban: number; // Default 3.0
    tier_2_blocked_access_safety: number; // Default 2.0
    tier_3_winter_routine: number; // Default 1.5
    tier_4_summer_routine: number; // Default 1.0
  };
  epark_spillover_buffer_meters: number; // 350
  infill_cutoff_date: string; // '2021-05-11T00:00:00'
}

export const DEFAULT_MODEL_PARAMETERS: ModelParameters = {
  census_car_ownership_anchors: {
    v_min: 0.30,
    v_max: 1.05,
    variable_weights: {
      driver_share: 0.25,
      long_commute_share: 0.15,
      ground_oriented_dwelling_share: 0.20,
      homeownership_rate: 0.15,
      log_adult_equivalized_income: 0.15,
      shelter_cost_burden_drag: -0.06,
      passenger_sharing_drag: -0.04,
    },
  },
  composite_weights: {
    weighted_311_friction: 0.22,
    ungaraged_suite_and_garage_deficit: 0.18,
    unregistered_suite_gap_and_stalled_permits: 0.16,
    post_2021_infill_surge: 0.14,
    census_baseline_fleet_demand: 0.12,
    winter_ban_curb_loss_and_displacement: 0.10,
    epark_spillover_and_contractor_fleet: 0.08,
  },
  three11_severity_multipliers: {
    tier_1_snow_ban: 3.0,
    tier_2_blocked_access_safety: 2.0,
    tier_3_winter_routine: 1.5,
    tier_4_summer_routine: 1.0,
  },
  epark_spillover_buffer_meters: 350,
  infill_cutoff_date: '2021-05-11T00:00:00',
};

export interface QuickSelectPreset {
  label: string;
  matchNames: string[];
  fallbackId?: string;
}

export const QUICK_SELECT_NEIGHBOURHOODS: QuickSelectPreset[] = [
  { label: 'Garneau', matchNames: ['GARNEAU'], fallbackId: '5200' },
  {
    label: 'Wîhkwêntôwin (Oliver)',
    matchNames: ['WÎHKWÊNTÔWIN', 'WIHKWENTOWIN', 'OLIVER'],
    fallbackId: '1151',
  },
  { label: 'McKernan', matchNames: ['MCKERNAN'], fallbackId: '5280' },
  { label: 'Spruce Avenue', matchNames: ['SPRUCE AVENUE'], fallbackId: '3410' },
  { label: 'Walker', matchNames: ['WALKER'], fallbackId: '6663' },
  { label: 'Westmount', matchNames: ['WESTMOUNT'], fallbackId: '3440' },
  { label: 'Ritchie', matchNames: ['RITCHIE'], fallbackId: '5390' },
];

export interface DataSourceManifestEntry {
  dataset_id: string;
  name: string;
  endpoint: string;
  records_ingested: number;
  role: string;
}

export interface RawNeighbourhoodPressureRecord {
  neighbourhood_id: string;
  neighbourhood_name: string;
  descriptive_name: string;
  ward_name: string;
  neighbourhood_category: string;
  bbox: {
    minLat: number;
    maxLat: number;
    minLng: number;
    maxLng: number;
  };
  centroid: [number, number];
  rings: [number, number][][]; // [lat, lng][][] from 5bk4-5txu / 65fr-66s6

  // Module A: 2021 Census 7-Variable Car Ownership Raw Components
  population_2021: number;
  pop_15_plus: number;
  occupied_private_dwellings: number;
  avg_household_size: number;
  median_household_income_2020: number;
  driver_share_pct: number; // D_i * 100
  long_commute_15km_plus_pct: number; // L_i * 100
  ground_dwelling_share_pct: number; // G_i * 100
  owner_rate_pct: number; // O_i * 100
  log_adult_eq_income: number; // I_i
  shelter_burden_30pct_plus: number; // B_i * 100
  passenger_share_pct: number; // S_i * 100
  raw_car_index: number;
  car_ownership_score: number; // 0..100 normalized citywide

  // Module B: Garages, Legal Suites & Unregistered Suite Gap
  total_res_parcels: number;
  parcels_with_garage: number;
  garage_coverage_pct: number;
  legal_suites: number;
  ungaraged_suites: number;
  ungaraged_suite_pct: number;
  effective_households: number;
  households_per_garage: number;
  stalled_suite_permits: number;
  estimated_unregistered_suite_gap: number;

  // Module C: Post-2021 Infill Surge & Home-Based Contractor Fleet
  post_2021_infill_permits: number;
  post_2021_infill_units: number;
  infill_units_per_100_homes: number;
  home_based_contractor_licences: number;
  contractors_per_100_homes: number;

  // Module D: Raw 311 Parking Ticket Tier Counts & Seasonal Split
  total_311_parking_tickets: number;
  tier_1_snow_ban_count: number;
  tier_2_blocked_access_count: number;
  tier_3_winter_routine_count: number;
  tier_4_summer_routine_count: number;
  winter_5mo_tickets: number; // Months 11, 12, 1, 2, 3
  summer_5mo_tickets: number; // Months 5, 6, 7, 8, 9
  winter_summer_surge_ratio: number; // (Winter_5Mo + 1) / (Summer_5Mo + 1)

  // Module E: Winter Ban Curb-Loss & EPark 350m Spillover
  phase_1_ban_and_ets_km: number;
  total_roadway_km: number;
  phase_1_curb_loss_pct: number;
  phase_2_displacement_gap: number;
  epark_350m_buffer_overlap_pct: number;
}

export interface EvaluatedNeighbourhoodPressure extends RawNeighbourhoodPressureRecord {
  rank: number; // 1..N sorted by composite_parking_pressure_score DESC
  est_cars_per_adult: number;
  est_total_personal_cars: number;
  est_cars_per_household: number;
  weighted_311_points: number;
  weighted_311_per_100_homes: number;
  composite_parking_pressure_score: number; // 0..100
  subscores: {
    weighted_311_subscore: number; // 0..100
    suite_garage_deficit_subscore: number; // 0..100
    unregistered_gap_subscore: number; // 0..100
    post_2021_infill_subscore: number; // 0..100
    census_fleet_subscore: number; // 0..100
    winter_ban_subscore: number; // 0..100
    epark_contractor_subscore: number; // 0..100
  };
}

export interface EparkBufferPolygon {
  id: string;
  zone_codes: string[];
  rings: [number, number][][]; // [lat, lng][][] outer + optional hole rings
}

export interface SnowClearingStatusSummary {
  total_segments: number;
  active_or_in_progress_segments: number;
  completed_segments: number;
  na_or_scheduled_segments: number;
  status_note: string;
}

export interface CitywidePressurePayload {
  neighbourhoods: RawNeighbourhoodPressureRecord[];
  epark350mPolygons: EparkBufferPolygon[];
  dataSources: DataSourceManifestEntry[];
  filteringSummary: {
    min_population_2021: number;
    min_residential_parcels: number;
    min_parcel_gross_area_sqm: number;
    total_boundaries_evaluated: number;
    included_residential_neighbourhoods: number;
    excluded_non_residential_or_suppressed: number;
  };
  snowClearingStatus: SnowClearingStatusSummary;
  fetchedAt: string;
}

export interface StreetParcelPoint {
  account_number: string;
  address: string;
  house_number: string;
  street_name: string;
  latitude: number;
  longitude: number;
  garage: boolean;
  suite_flag: boolean;
  completed_suite_permit: boolean;
  stalled_suite_permit: boolean;
  stalled_permit_description?: string;
  assessed_value: number;
  total_gross_area_sqm: number | null;
  year_built: number | null;
  unregistered_suite_risk_score: number; // 0..100
  risk_signals: string[];
  marker_category: 'verified_legal_suite' | 'high_risk_unregistered' | 'standard_parcel';
  winter_ban_frontage: WinterBanFrontage;
  inside_epark_350m_buffer: boolean;
}

export interface InfillPermitPoint {
  permit_number: string;
  permit_date: string;
  source_dataset: '2ccn-pwtu' | '24uj-dj8v';
  address: string;
  description: string;
  units_added: number;
  latitude: number;
  longitude: number;
  has_garage_on_parcel: boolean;
  winter_ban_frontage: WinterBanFrontage;
  inside_epark_350m_buffer: boolean;
}

export interface Three11IncidentPoint {
  ticket_number: string;
  ticket_created_date_time: string;
  calendar_year: number;
  month: number;
  service_category: string;
  service_details: string;
  status_detail: string;
  severity_tier: 1 | 2 | 3 | 4;
  address: string;
  latitude: number;
  longitude: number;
  winter_ban_frontage: WinterBanFrontage;
  inside_epark_350m_buffer: boolean;
}

export interface SpatialRouteLine {
  id: string;
  kind: 'phase_1_snow' | 'phase_1_ets_bus' | 'phase_2_snow';
  priority: string;
  label: string;
  status: string;
  length_km: number;
  coords: [number, number][]; // [lat, lng][]
}

export interface NeighbourhoodPressureDetailPayload {
  neighbourhood_id: string;
  neighbourhood_name: string;
  descriptive_name: string;
  ward_name: string;
  boundary_rings: [number, number][][];
  bbox: {
    minLat: number;
    maxLat: number;
    minLng: number;
    maxLng: number;
  };
  total_parcels_evaluated: number;
  verified_legal_suite_count: number;
  high_risk_unregistered_parcel_count: number;
  parcels: StreetParcelPoint[]; // Includes all Verified Legal Suites, High/Moderate Risk Unregistered Parcels, & representative street sample
  infill_permits: InfillPermitPoint[];
  three11_incidents: Three11IncidentPoint[];
  phase_1_lines: SpatialRouteLine[];
  phase_2_lines: SpatialRouteLine[];
  local_epark_polygons: EparkBufferPolygon[];
  snow_status_summary: SnowClearingStatusSummary;
  fetched_at: string;
}

/**
 * Step 6: Strict Structured JSON Export Schema (v1.1.0)
 */
export interface StructuredPressureExportJson {
  schema_version: '1.1.0';
  generated_at_utc: string;
  application: 'Edmonton Residential Car Ownership, Infill & Curb Pressure Explorer';
  seasonal_mode: SeasonalSimulationMode;
  data_sources: DataSourceManifestEntry[];
  model_parameters: ModelParameters;
  filtering_summary: {
    min_population_2021: number;
    min_residential_parcels: number;
    min_parcel_gross_area_sqm: number;
    total_boundaries_evaluated: number;
    included_residential_neighbourhoods: number;
    excluded_non_residential_or_suppressed: number;
  };
  citywide_summary: {
    included_neighbourhoods: number;
    total_population_2021: number;
    total_pop_15_plus: number;
    total_residential_parcels: number;
    total_est_personal_cars: number;
    median_cars_per_household: number;
    total_verified_legal_suites: number;
    total_ungaraged_suites: number;
    total_estimated_unregistered_suite_gap: number;
    total_post_2021_infill_units: number;
    total_home_based_contractors: number;
    total_311_parking_tickets: number;
    median_composite_pressure_score: number;
  };
  citywide_neighbourhood_rankings: Array<{
    rank: number;
    neighbourhood_id: string;
    neighbourhood_name: string;
    descriptive_name: string;
    ward_name: string;
    neighbourhood_category: string;
    composite_parking_pressure_score: number;
    module_a_census_fleet: {
      population_2021: number;
      pop_15_plus: number;
      occupied_private_dwellings: number;
      median_household_income_2020: number;
      driver_share_pct: number;
      long_commute_15km_plus_pct: number;
      ground_dwelling_share_pct: number;
      owner_rate_pct: number;
      log_adult_eq_income: number;
      shelter_burden_30pct_plus: number;
      passenger_share_pct: number;
      raw_car_index: number;
      car_ownership_score: number;
      est_cars_per_adult: number;
      est_total_personal_cars: number;
      est_cars_per_household: number;
    };
    module_b_suites_and_garages: {
      total_res_parcels: number;
      parcels_with_garage: number;
      garage_coverage_pct: number;
      legal_suites: number;
      ungaraged_suites: number;
      ungaraged_suite_pct: number;
      effective_households: number;
      households_per_garage: number;
      stalled_suite_permits: number;
      estimated_unregistered_suite_gap: number;
    };
    module_c_infill_and_contractors: {
      post_2021_infill_permits: number;
      post_2021_infill_units: number;
      infill_units_per_100_homes: number;
      home_based_contractor_licences: number;
      contractors_per_100_homes: number;
    };
    module_d_311_parking_friction: {
      total_311_parking_tickets: number;
      tier_1_snow_ban_count: number;
      tier_2_blocked_access_count: number;
      tier_3_winter_routine_count: number;
      tier_4_summer_routine_count: number;
      weighted_311_points: number;
      weighted_311_per_100_homes: number;
      winter_5mo_tickets: number;
      summer_5mo_tickets: number;
      winter_summer_surge_ratio: number;
    };
    module_e_winter_bans_and_epark: {
      phase_1_ban_and_ets_km: number;
      total_roadway_km: number;
      phase_1_curb_loss_pct: number;
      phase_2_displacement_gap: number;
      epark_350m_buffer_overlap_pct: number;
    };
    module_f_normalized_subscores: {
      weighted_311_subscore: number;
      suite_garage_deficit_subscore: number;
      unregistered_gap_subscore: number;
      post_2021_infill_subscore: number;
      census_fleet_subscore: number;
      winter_ban_subscore: number;
      epark_contractor_subscore: number;
    };
  }>;
  selected_neighbourhood_detail: {
    neighbourhood_id: string;
    neighbourhood_name: string;
    descriptive_name: string;
    ward_name: string;
    rank: number;
    composite_parking_pressure_score: number;
    live_snow_clearing_status_summary: SnowClearingStatusSummary;
    street_level_high_risk_and_suite_parcels: Array<{
      account_number: string;
      address: string;
      street_name: string;
      house_number: string;
      latitude: number;
      longitude: number;
      garage: 'Y' | 'N';
      suite_flag: 'Y' | 'N';
      completed_suite_permit: boolean;
      stalled_suite_permit: boolean;
      assessed_value: number;
      total_gross_area_sqm: number | null;
      year_built: number | null;
      unregistered_suite_risk_score: number;
      risk_signals: string[];
      winter_ban_frontage: WinterBanFrontage;
      inside_epark_350m_buffer: boolean;
    }>;
    post_2021_infill_permits: Array<{
      permit_number: string;
      permit_date: string;
      source_dataset: string;
      address: string;
      description: string;
      units_added: number;
      latitude: number;
      longitude: number;
      has_garage_on_parcel: boolean;
      winter_ban_frontage: WinterBanFrontage;
      inside_epark_350m_buffer: boolean;
    }>;
    geotagged_311_parking_incidents: Array<{
      ticket_number: string;
      ticket_created_date_time: string;
      service_category: string;
      service_details: string;
      severity_tier: 1 | 2 | 3 | 4;
      severity_weight: number;
      address: string;
      latitude: number;
      longitude: number;
      winter_ban_frontage: WinterBanFrontage;
      inside_epark_350m_buffer: boolean;
    }>;
  } | null;
  methodology_disclaimer: string;
}
