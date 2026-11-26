import type {
  CitywidePressurePayload,
  EvaluatedNeighbourhoodPressure,
  ModelParameters,
  NeighbourhoodPressureDetailPayload,
  RawNeighbourhoodPressureRecord,
  SeasonalSimulationMode,
  StructuredPressureExportJson,
} from '../types/pressureExplorer';

export const METHODOLOGY_DISCLAIMER_TEXT =
  'Plain-English Note: Car estimates, possible unrecorded suites, and street crowding scores (0–100) are calculated from public City of Edmonton Open Data (2021 Census, Property Taxes, Building Permits, Business Licences, and 311 Calls). They show patterns for planning and discussion — not official bylaw tickets or proof of illegal suites. Active snow-route notices only appear during declared snow bans; at other times, Phase 1 and Phase 2 lines show the streets that get cleared during a ban.';

function minMaxNormalizer(values: number[]): (val: number) => number {
  if (values.length === 0) return () => 0;
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const span = max - min;
  if (span <= 1e-9) return () => 0.5;
  return (val: number) => Math.min(1, Math.max(0, (val - min) / span));
}

function medianOfNumbers(vals: number[]): number {
  if (vals.length === 0) return 0;
  const sorted = [...vals].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : Number(((sorted[mid - 1] + sorted[mid]) / 2).toFixed(2));
}

/**
 * Dynamically evaluates Modules A, D, and F across all included residential neighbourhoods
 * whenever sliders (V_min, V_max, 311 tier multipliers, 7 composite weights) or Seasonal Mode change.
 */
export function evaluateCitywidePressureMatrix(
  records: RawNeighbourhoodPressureRecord[],
  params: ModelParameters,
  seasonalMode: SeasonalSimulationMode
): EvaluatedNeighbourhoodPressure[] {
  if (records.length === 0) return [];

  const vMin = Math.min(
    params.census_car_ownership_anchors.v_min,
    params.census_car_ownership_anchors.v_max - 0.05
  );
  const vMax = Math.max(vMin + 0.05, params.census_car_ownership_anchors.v_max);
  const m = params.three11_severity_multipliers;

  // Step 1: Precompute dynamic Module A & Module D metrics per neighbourhood
  const stage1 = records.map((r) => {
    const estCarsPerAdult = Number(
      (vMin + (r.car_ownership_score / 100) * (vMax - vMin)).toFixed(3)
    );
    const estTotalCars = Math.round(estCarsPerAdult * r.pop_15_plus);
    const estCarsPerHh = Number(
      (estTotalCars / Math.max(1, r.occupied_private_dwellings)).toFixed(2)
    );

    const winterBoost = seasonalMode === 'active_winter_snow_ban' ? 1.35 : 1.0;
    const weighted311Points = Number(
      (
        r.tier_1_snow_ban_count * m.tier_1_snow_ban * winterBoost +
        r.tier_2_blocked_access_count * m.tier_2_blocked_access_safety +
        r.tier_3_winter_routine_count * m.tier_3_winter_routine * winterBoost +
        r.tier_4_summer_routine_count * m.tier_4_summer_routine
      ).toFixed(1)
    );
    const weighted311Per100 = Number(
      ((weighted311Points / Math.max(1, r.total_res_parcels)) * 100).toFixed(2)
    );

    const unregGapPer100 = (r.estimated_unregistered_suite_gap / Math.max(1, r.total_res_parcels)) * 100;
    const stalledPer100 = (r.stalled_suite_permits / Math.max(1, r.total_res_parcels)) * 100;
    const phase2GapPer100 = (r.phase_2_displacement_gap / Math.max(1, r.total_res_parcels)) * 100;

    return {
      rec: r,
      estCarsPerAdult,
      estTotalCars,
      estCarsPerHh,
      weighted311Points,
      weighted311Per100,
      unregGapPer100,
      stalledPer100,
      phase2GapPer100,
    };
  });

  // Step 2: Build citywide min-max normalizers for Module F sub-components
  const norm311 = minMaxNormalizer(stage1.map((s) => s.weighted311Per100));
  const normSurge = minMaxNormalizer(stage1.map((s) => s.rec.winter_summer_surge_ratio));
  const normUngaragedPct = minMaxNormalizer(stage1.map((s) => s.rec.ungaraged_suite_pct));
  const normHhPerGarage = minMaxNormalizer(stage1.map((s) => s.rec.households_per_garage));
  const normUnregGap = minMaxNormalizer(stage1.map((s) => s.unregGapPer100));
  const normStalled = minMaxNormalizer(stage1.map((s) => s.stalledPer100));
  const normInfill = minMaxNormalizer(stage1.map((s) => s.rec.infill_units_per_100_homes));
  const normCarsPerHh = minMaxNormalizer(stage1.map((s) => s.estCarsPerHh));
  const normPhase1Loss = minMaxNormalizer(stage1.map((s) => s.rec.phase_1_curb_loss_pct));
  const normPhase2Gap = minMaxNormalizer(stage1.map((s) => s.phase2GapPer100));
  const normEpark = minMaxNormalizer(stage1.map((s) => s.rec.epark_350m_buffer_overlap_pct));
  const normContractors = minMaxNormalizer(stage1.map((s) => s.rec.contractors_per_100_homes));

  // Normalize composite weights to sum to 1.0 (applying active winter ban boost when simulated)
  const cw = params.composite_weights;
  const rawWWinter =
    seasonalMode === 'active_winter_snow_ban'
      ? Math.max(0.05, cw.winter_ban_curb_loss_and_displacement * 2.25)
      : cw.winter_ban_curb_loss_and_displacement;

  const weightSum = Math.max(
    1e-6,
    cw.weighted_311_friction +
      cw.ungaraged_suite_and_garage_deficit +
      cw.unregistered_suite_gap_and_stalled_permits +
      cw.post_2021_infill_surge +
      cw.census_baseline_fleet_demand +
      rawWWinter +
      cw.epark_spillover_and_contractor_fleet
  );

  const w311 = cw.weighted_311_friction / weightSum;
  const wSuite = cw.ungaraged_suite_and_garage_deficit / weightSum;
  const wUnreg = cw.unregistered_suite_gap_and_stalled_permits / weightSum;
  const wInfill = cw.post_2021_infill_surge / weightSum;
  const wFleet = cw.census_baseline_fleet_demand / weightSum;
  const wWinter = rawWWinter / weightSum;
  const wEpark = cw.epark_spillover_and_contractor_fleet / weightSum;

  const stage2 = stage1.map((s) => {
    const sub311 =
      seasonalMode === 'active_winter_snow_ban'
        ? 0.78 * norm311(s.weighted311Per100) + 0.22 * normSurge(s.rec.winter_summer_surge_ratio)
        : norm311(s.weighted311Per100);
    const subSuite =
      0.55 * normUngaragedPct(s.rec.ungaraged_suite_pct) +
      0.45 * normHhPerGarage(s.rec.households_per_garage);
    const subUnreg = 0.6 * normUnregGap(s.unregGapPer100) + 0.4 * normStalled(s.stalledPer100);
    const subInfill = normInfill(s.rec.infill_units_per_100_homes);
    const subFleet =
      0.55 * normCarsPerHh(s.estCarsPerHh) + 0.45 * (s.rec.car_ownership_score / 100);
    const subWinter =
      0.5 * normPhase1Loss(s.rec.phase_1_curb_loss_pct) + 0.5 * normPhase2Gap(s.phase2GapPer100);
    const subEpark =
      0.55 * normEpark(s.rec.epark_350m_buffer_overlap_pct) +
      0.45 * normContractors(s.rec.contractors_per_100_homes);

    const rawComposite =
      w311 * sub311 +
      wSuite * subSuite +
      wUnreg * subUnreg +
      wInfill * subInfill +
      wFleet * subFleet +
      wWinter * subWinter +
      wEpark * subEpark;

    return {
      ...s,
      rawComposite,
      subscores: {
        weighted_311_subscore: Number((sub311 * 100).toFixed(1)),
        suite_garage_deficit_subscore: Number((subSuite * 100).toFixed(1)),
        unregistered_gap_subscore: Number((subUnreg * 100).toFixed(1)),
        post_2021_infill_subscore: Number((subInfill * 100).toFixed(1)),
        census_fleet_subscore: Number((subFleet * 100).toFixed(1)),
        winter_ban_subscore: Number((subWinter * 100).toFixed(1)),
        epark_contractor_subscore: Number((subEpark * 100).toFixed(1)),
      },
    };
  });

  const normComposite = minMaxNormalizer(stage2.map((s) => s.rawComposite));

  const evaluated: EvaluatedNeighbourhoodPressure[] = stage2.map((s) => ({
    ...s.rec,
    rank: 0,
    est_cars_per_adult: s.estCarsPerAdult,
    est_total_personal_cars: s.estTotalCars,
    est_cars_per_household: s.estCarsPerHh,
    weighted_311_points: s.weighted311Points,
    weighted_311_per_100_homes: s.weighted311Per100,
    composite_parking_pressure_score: Number((normComposite(s.rawComposite) * 100).toFixed(1)),
    subscores: s.subscores,
  }));

  evaluated.sort((a, b) => {
    if (b.composite_parking_pressure_score !== a.composite_parking_pressure_score) {
      return b.composite_parking_pressure_score - a.composite_parking_pressure_score;
    }
    return b.weighted_311_per_100_homes - a.weighted_311_per_100_homes;
  });

  evaluated.forEach((item, idx) => {
    item.rank = idx + 1;
  });

  return evaluated;
}

function escapeCsvValue(val: unknown): string {
  if (val === null || val === undefined) return '';
  const str = String(val);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function triggerBrowserDownload(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Step 6: Builds the Strict Structured JSON Export Object (v1.1.0)
 */
export function buildStructuredPressureExportJson(params: {
  citywidePayload: CitywidePressurePayload;
  evaluatedList: EvaluatedNeighbourhoodPressure[];
  selectedNbhd: EvaluatedNeighbourhoodPressure | null;
  selectedDetail: NeighbourhoodPressureDetailPayload | null;
  modelParams: ModelParameters;
  seasonalMode: SeasonalSimulationMode;
}): StructuredPressureExportJson {
  const {
    citywidePayload,
    evaluatedList,
    selectedNbhd,
    selectedDetail,
    modelParams,
    seasonalMode,
  } = params;

  const mults = modelParams.three11_severity_multipliers;
  const tierWeight = (tier: 1 | 2 | 3 | 4) =>
    tier === 1
      ? mults.tier_1_snow_ban
      : tier === 2
      ? mults.tier_2_blocked_access_safety
      : tier === 3
      ? mults.tier_3_winter_routine
      : mults.tier_4_summer_routine;

  return {
    schema_version: '1.1.0',
    generated_at_utc: new Date().toISOString(),
    application: 'Edmonton Residential Car Ownership, Infill & Curb Pressure Explorer',
    seasonal_mode: seasonalMode,
    data_sources: citywidePayload.dataSources,
    model_parameters: modelParams,
    filtering_summary: citywidePayload.filteringSummary,
    citywide_summary: {
      included_neighbourhoods: evaluatedList.length,
      total_population_2021: evaluatedList.reduce((acc, n) => acc + n.population_2021, 0),
      total_pop_15_plus: evaluatedList.reduce((acc, n) => acc + n.pop_15_plus, 0),
      total_residential_parcels: evaluatedList.reduce((acc, n) => acc + n.total_res_parcels, 0),
      total_est_personal_cars: evaluatedList.reduce(
        (acc, n) => acc + n.est_total_personal_cars,
        0
      ),
      median_cars_per_household: medianOfNumbers(
        evaluatedList.map((n) => n.est_cars_per_household)
      ),
      total_verified_legal_suites: evaluatedList.reduce((acc, n) => acc + n.legal_suites, 0),
      total_ungaraged_suites: evaluatedList.reduce((acc, n) => acc + n.ungaraged_suites, 0),
      total_estimated_unregistered_suite_gap: evaluatedList.reduce(
        (acc, n) => acc + n.estimated_unregistered_suite_gap,
        0
      ),
      total_post_2021_infill_units: evaluatedList.reduce(
        (acc, n) => acc + n.post_2021_infill_units,
        0
      ),
      total_home_based_contractors: evaluatedList.reduce(
        (acc, n) => acc + n.home_based_contractor_licences,
        0
      ),
      total_311_parking_tickets: evaluatedList.reduce(
        (acc, n) => acc + n.total_311_parking_tickets,
        0
      ),
      median_composite_pressure_score: medianOfNumbers(
        evaluatedList.map((n) => n.composite_parking_pressure_score)
      ),
    },
    citywide_neighbourhood_rankings: evaluatedList.map((n) => ({
      rank: n.rank,
      neighbourhood_id: n.neighbourhood_id,
      neighbourhood_name: n.neighbourhood_name,
      descriptive_name: n.descriptive_name,
      ward_name: n.ward_name,
      neighbourhood_category: n.neighbourhood_category,
      composite_parking_pressure_score: n.composite_parking_pressure_score,
      module_a_census_fleet: {
        population_2021: n.population_2021,
        pop_15_plus: n.pop_15_plus,
        occupied_private_dwellings: n.occupied_private_dwellings,
        median_household_income_2020: n.median_household_income_2020,
        driver_share_pct: n.driver_share_pct,
        long_commute_15km_plus_pct: n.long_commute_15km_plus_pct,
        ground_dwelling_share_pct: n.ground_dwelling_share_pct,
        owner_rate_pct: n.owner_rate_pct,
        log_adult_eq_income: n.log_adult_eq_income,
        shelter_burden_30pct_plus: n.shelter_burden_30pct_plus,
        passenger_share_pct: n.passenger_share_pct,
        raw_car_index: n.raw_car_index,
        car_ownership_score: n.car_ownership_score,
        est_cars_per_adult: n.est_cars_per_adult,
        est_total_personal_cars: n.est_total_personal_cars,
        est_cars_per_household: n.est_cars_per_household,
      },
      module_b_suites_and_garages: {
        total_res_parcels: n.total_res_parcels,
        parcels_with_garage: n.parcels_with_garage,
        garage_coverage_pct: n.garage_coverage_pct,
        legal_suites: n.legal_suites,
        ungaraged_suites: n.ungaraged_suites,
        ungaraged_suite_pct: n.ungaraged_suite_pct,
        effective_households: n.effective_households,
        households_per_garage: n.households_per_garage,
        stalled_suite_permits: n.stalled_suite_permits,
        estimated_unregistered_suite_gap: n.estimated_unregistered_suite_gap,
      },
      module_c_infill_and_contractors: {
        post_2021_infill_permits: n.post_2021_infill_permits,
        post_2021_infill_units: n.post_2021_infill_units,
        infill_units_per_100_homes: n.infill_units_per_100_homes,
        home_based_contractor_licences: n.home_based_contractor_licences,
        contractors_per_100_homes: n.contractors_per_100_homes,
      },
      module_d_311_parking_friction: {
        total_311_parking_tickets: n.total_311_parking_tickets,
        tier_1_snow_ban_count: n.tier_1_snow_ban_count,
        tier_2_blocked_access_count: n.tier_2_blocked_access_count,
        tier_3_winter_routine_count: n.tier_3_winter_routine_count,
        tier_4_summer_routine_count: n.tier_4_summer_routine_count,
        weighted_311_points: n.weighted_311_points,
        weighted_311_per_100_homes: n.weighted_311_per_100_homes,
        winter_5mo_tickets: n.winter_5mo_tickets,
        summer_5mo_tickets: n.summer_5mo_tickets,
        winter_summer_surge_ratio: n.winter_summer_surge_ratio,
      },
      module_e_winter_bans_and_epark: {
        phase_1_ban_and_ets_km: n.phase_1_ban_and_ets_km,
        total_roadway_km: n.total_roadway_km,
        phase_1_curb_loss_pct: n.phase_1_curb_loss_pct,
        phase_2_displacement_gap: n.phase_2_displacement_gap,
        epark_350m_buffer_overlap_pct: n.epark_350m_buffer_overlap_pct,
      },
      module_f_normalized_subscores: n.subscores,
    })),
    selected_neighbourhood_detail:
      selectedNbhd && selectedDetail
        ? {
            neighbourhood_id: selectedNbhd.neighbourhood_id,
            neighbourhood_name: selectedNbhd.neighbourhood_name,
            descriptive_name: selectedNbhd.descriptive_name,
            ward_name: selectedNbhd.ward_name,
            rank: selectedNbhd.rank,
            composite_parking_pressure_score: selectedNbhd.composite_parking_pressure_score,
            live_snow_clearing_status_summary: selectedDetail.snow_status_summary,
            street_level_high_risk_and_suite_parcels: selectedDetail.parcels.map((p) => ({
              account_number: p.account_number,
              address: p.address,
              street_name: p.street_name,
              house_number: p.house_number,
              latitude: p.latitude,
              longitude: p.longitude,
              garage: p.garage ? 'Y' : 'N',
              suite_flag: p.suite_flag ? 'Y' : 'N',
              completed_suite_permit: p.completed_suite_permit,
              stalled_suite_permit: p.stalled_suite_permit,
              assessed_value: p.assessed_value,
              total_gross_area_sqm: p.total_gross_area_sqm,
              year_built: p.year_built,
              unregistered_suite_risk_score: p.unregistered_suite_risk_score,
              risk_signals: p.risk_signals,
              winter_ban_frontage: p.winter_ban_frontage,
              inside_epark_350m_buffer: p.inside_epark_350m_buffer,
            })),
            post_2021_infill_permits: selectedDetail.infill_permits.map((ip) => ({
              permit_number: ip.permit_number,
              permit_date: ip.permit_date,
              source_dataset: ip.source_dataset,
              address: ip.address,
              description: ip.description,
              units_added: ip.units_added,
              latitude: ip.latitude,
              longitude: ip.longitude,
              has_garage_on_parcel: ip.has_garage_on_parcel,
              winter_ban_frontage: ip.winter_ban_frontage,
              inside_epark_350m_buffer: ip.inside_epark_350m_buffer,
            })),
            geotagged_311_parking_incidents: selectedDetail.three11_incidents.map((inc) => ({
              ticket_number: inc.ticket_number,
              ticket_created_date_time: inc.ticket_created_date_time,
              service_category: inc.service_category,
              service_details: inc.service_details,
              severity_tier: inc.severity_tier,
              severity_weight: tierWeight(inc.severity_tier),
              address: inc.address,
              latitude: inc.latitude,
              longitude: inc.longitude,
              winter_ban_frontage: inc.winter_ban_frontage,
              inside_epark_350m_buffer: inc.inside_epark_350m_buffer,
            })),
          }
        : null,
    methodology_disclaimer: METHODOLOGY_DISCLAIMER_TEXT,
  };
}

export function downloadStructuredPressureJson(exportObj: StructuredPressureExportJson): void {
  const jsonStr = JSON.stringify(exportObj, null, 2);
  triggerBrowserDownload(
    jsonStr,
    `edmonton_parking_pressure_export_${todayIsoDate()}.json`,
    'application/json;charset=utf-8;'
  );
}

export function downloadCitywideMatrixCsv(evaluatedList: EvaluatedNeighbourhoodPressure[]): void {
  const headers = [
    'Rank',
    'Neighbourhood_ID',
    'Neighbourhood_Name',
    'Ward',
    'Category',
    'Composite_Pressure_Score_0_100',
    'Population_2021',
    'Pop_15_Plus',
    'Occupied_Private_Dwellings',
    'Est_Cars_Per_Adult',
    'Est_Total_Personal_Cars',
    'Est_Cars_Per_Household',
    'Total_Res_Parcels',
    'Parcels_With_Garage',
    'Garage_Coverage_Pct',
    'Legal_Suites',
    'Ungaraged_Suites',
    'Ungaraged_Suite_Pct',
    'Effective_Households',
    'Households_Per_Garage',
    'Stalled_Suite_Permits',
    'Est_Unregistered_Suite_Gap',
    'Post_2021_Infill_Units',
    'Infill_Units_Per_100_Homes',
    'Home_Based_Contractors',
    'Contractors_Per_100_Homes',
    'Total_311_Parking_Tickets',
    'Tier1_SnowBan_311',
    'Tier2_BlockedAccess_311',
    'Tier3_WinterRoutine_311',
    'Tier4_SummerRoutine_311',
    'Weighted_311_Per_100_Homes',
    'Winter_Summer_311_Surge_Ratio',
    'Phase1_Curb_Loss_Pct',
    'Phase2_Displacement_Gap',
    'EPark_350m_Overlap_Pct',
  ];

  const rows = evaluatedList.map((n) =>
    [
      n.rank,
      n.neighbourhood_id,
      n.descriptive_name,
      n.ward_name,
      n.neighbourhood_category,
      n.composite_parking_pressure_score,
      n.population_2021,
      n.pop_15_plus,
      n.occupied_private_dwellings,
      n.est_cars_per_adult,
      n.est_total_personal_cars,
      n.est_cars_per_household,
      n.total_res_parcels,
      n.parcels_with_garage,
      n.garage_coverage_pct,
      n.legal_suites,
      n.ungaraged_suites,
      n.ungaraged_suite_pct,
      n.effective_households,
      n.households_per_garage,
      n.stalled_suite_permits,
      n.estimated_unregistered_suite_gap,
      n.post_2021_infill_units,
      n.infill_units_per_100_homes,
      n.home_based_contractor_licences,
      n.contractors_per_100_homes,
      n.total_311_parking_tickets,
      n.tier_1_snow_ban_count,
      n.tier_2_blocked_access_count,
      n.tier_3_winter_routine_count,
      n.tier_4_summer_routine_count,
      n.weighted_311_per_100_homes,
      n.winter_summer_surge_ratio,
      n.phase_1_curb_loss_pct,
      n.phase_2_displacement_gap,
      n.epark_350m_buffer_overlap_pct,
    ]
      .map(escapeCsvValue)
      .join(',')
  );

  const csv = [headers.join(','), ...rows].join('\n');
  triggerBrowserDownload(
    csv,
    `edmonton_citywide_neighbourhood_matrix_${todayIsoDate()}.csv`,
    'text/csv;charset=utf-8;'
  );
}

export function downloadSelectedNeighbourhoodStreetCsv(
  detail: NeighbourhoodPressureDetailPayload,
  modelParams: ModelParameters
): void {
  const mults = modelParams.three11_severity_multipliers;
  const headers = [
    'Record_Type',
    'ID_Or_Account',
    'Date',
    'Address',
    'Street_Name',
    'Latitude',
    'Longitude',
    'Marker_Or_Severity_Class',
    'Score_Or_Weight',
    'Garage',
    'Legal_Suite',
    'Units_Or_Gross_Area_Sqm',
    'Year_Built_Or_Calendar_Year',
    'Winter_Ban_Frontage',
    'Inside_EPark_350m_Buffer',
    'Details_Or_Risk_Signals',
  ];

  const lines: string[] = [headers.join(',')];

  for (const p of detail.parcels) {
    lines.push(
      [
        'RESIDENTIAL_PARCEL',
        p.account_number,
        '',
        p.address,
        p.street_name,
        p.latitude,
        p.longitude,
        p.marker_category,
        p.unregistered_suite_risk_score,
        p.garage ? 'Y' : 'N',
        p.suite_flag || p.completed_suite_permit ? 'Y' : 'N',
        p.total_gross_area_sqm ?? '',
        p.year_built ?? '',
        p.winter_ban_frontage,
        p.inside_epark_350m_buffer ? 'true' : 'false',
        p.risk_signals.join(' | '),
      ]
        .map(escapeCsvValue)
        .join(',')
    );
  }

  for (const ip of detail.infill_permits) {
    lines.push(
      [
        'POST_2021_INFILL_PERMIT',
        ip.permit_number,
        ip.permit_date,
        ip.address,
        '',
        ip.latitude,
        ip.longitude,
        ip.source_dataset,
        ip.units_added,
        ip.has_garage_on_parcel ? 'Y' : 'N',
        '',
        ip.units_added,
        ip.permit_date.slice(0, 4),
        ip.winter_ban_frontage,
        ip.inside_epark_350m_buffer ? 'true' : 'false',
        ip.description,
      ]
        .map(escapeCsvValue)
        .join(',')
    );
  }

  for (const inc of detail.three11_incidents) {
    const w =
      inc.severity_tier === 1
        ? mults.tier_1_snow_ban
        : inc.severity_tier === 2
        ? mults.tier_2_blocked_access_safety
        : inc.severity_tier === 3
        ? mults.tier_3_winter_routine
        : mults.tier_4_summer_routine;
    lines.push(
      [
        '311_PARKING_INCIDENT',
        inc.ticket_number,
        inc.ticket_created_date_time,
        inc.address,
        '',
        inc.latitude,
        inc.longitude,
        `Tier_${inc.severity_tier}`,
        w,
        '',
        '',
        '',
        inc.calendar_year,
        inc.winter_ban_frontage,
        inc.inside_epark_350m_buffer ? 'true' : 'false',
        `${inc.service_category}: ${inc.service_details}`,
      ]
        .map(escapeCsvValue)
        .join(',')
    );
  }

  const slug = detail.neighbourhood_name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  triggerBrowserDownload(
    lines.join('\n'),
    `edmonton_street_parcels_311_${slug}_${todayIsoDate()}.csv`,
    'text/csv;charset=utf-8;'
  );
}

export function downloadCombinedSpatialGeoJson(
  selectedNbhd: EvaluatedNeighbourhoodPressure,
  detail: NeighbourhoodPressureDetailPayload
): void {
  const features: any[] = [];

  // 1. Neighbourhood Boundary Polygon (5bk4-5txu)
  features.push({
    type: 'Feature',
    properties: {
      layer: 'neighbourhood_boundary',
      neighbourhood_id: selectedNbhd.neighbourhood_id,
      neighbourhood_name: selectedNbhd.descriptive_name,
      ward_name: selectedNbhd.ward_name,
      rank: selectedNbhd.rank,
      composite_parking_pressure_score: selectedNbhd.composite_parking_pressure_score,
      est_total_personal_cars: selectedNbhd.est_total_personal_cars,
      ungaraged_suites: selectedNbhd.ungaraged_suites,
      estimated_unregistered_suite_gap: selectedNbhd.estimated_unregistered_suite_gap,
    },
    geometry: {
      type: 'MultiPolygon',
      coordinates: detail.boundary_rings.map((ring) => [ring.map(([lat, lng]) => [lng, lat])]),
    },
  });

  // 2. EPark 350m Spillover Polygons
  for (const ep of detail.local_epark_polygons) {
    features.push({
      type: 'Feature',
      properties: {
        layer: 'epark_350m_spillover_buffer',
        id: ep.id,
        zone_codes: ep.zone_codes.join(', '),
      },
      geometry: {
        type: 'MultiPolygon',
        coordinates: ep.rings.map((ring) => [ring.map(([lat, lng]) => [lng, lat])]),
      },
    });
  }

  // 3. Phase 1 & Phase 2 Winter Parking Ban Lines
  for (const l1 of detail.phase_1_lines) {
    features.push({
      type: 'Feature',
      properties: {
        layer: 'winter_phase_1_ban_route',
        id: l1.id,
        kind: l1.kind,
        priority: l1.priority,
        label: l1.label,
        status: l1.status,
        length_km: l1.length_km,
      },
      geometry: {
        type: 'LineString',
        coordinates: l1.coords.map(([lat, lng]) => [lng, lat]),
      },
    });
  }

  for (const l2 of detail.phase_2_lines) {
    features.push({
      type: 'Feature',
      properties: {
        layer: 'winter_phase_2_ban_route',
        id: l2.id,
        priority: l2.priority,
        label: l2.label,
        status: l2.status,
        length_km: l2.length_km,
      },
      geometry: {
        type: 'LineString',
        coordinates: l2.coords.map(([lat, lng]) => [lng, lat]),
      },
    });
  }

  // 4. Scored Parcels
  for (const p of detail.parcels) {
    features.push({
      type: 'Feature',
      properties: {
        layer: 'residential_parcel',
        account_number: p.account_number,
        address: p.address,
        marker_category: p.marker_category,
        unregistered_suite_risk_score: p.unregistered_suite_risk_score,
        garage: p.garage,
        verified_legal_suite: p.suite_flag || p.completed_suite_permit,
        winter_ban_frontage: p.winter_ban_frontage,
        inside_epark_350m_buffer: p.inside_epark_350m_buffer,
        risk_signals: p.risk_signals.join('; '),
      },
      geometry: {
        type: 'Point',
        coordinates: [p.longitude, p.latitude],
      },
    });
  }

  // 5. Post-2021 Infill Permits
  for (const ip of detail.infill_permits) {
    features.push({
      type: 'Feature',
      properties: {
        layer: 'post_2021_infill_permit',
        permit_number: ip.permit_number,
        permit_date: ip.permit_date,
        address: ip.address,
        units_added: ip.units_added,
        has_garage_on_parcel: ip.has_garage_on_parcel,
        winter_ban_frontage: ip.winter_ban_frontage,
        inside_epark_350m_buffer: ip.inside_epark_350m_buffer,
        description: ip.description,
      },
      geometry: {
        type: 'Point',
        coordinates: [ip.longitude, ip.latitude],
      },
    });
  }

  // 6. Geotagged 311 Parking Incidents
  for (const inc of detail.three11_incidents) {
    features.push({
      type: 'Feature',
      properties: {
        layer: 'three11_parking_incident',
        ticket_number: inc.ticket_number,
        date: inc.ticket_created_date_time,
        severity_tier: inc.severity_tier,
        service_category: inc.service_category,
        service_details: inc.service_details,
        winter_ban_frontage: inc.winter_ban_frontage,
        inside_epark_350m_buffer: inc.inside_epark_350m_buffer,
      },
      geometry: {
        type: 'Point',
        coordinates: [inc.longitude, inc.latitude],
      },
    });
  }

  const fc = {
    type: 'FeatureCollection',
    features,
  };
  const slug = detail.neighbourhood_name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  triggerBrowserDownload(
    JSON.stringify(fc, null, 2),
    `edmonton_spatial_layers_${slug}_${todayIsoDate()}.geojson`,
    'application/geo+json;charset=utf-8;'
  );
}

/**
 * JSON Schema Draft 2020-12 Specification displayed in the "Inspect JSON Schema" Modal
 */
export const STRICT_JSON_SCHEMA_V1_1_0 = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://data.edmonton.ca/schemas/edmonton_parking_pressure_export_v1.1.0.json',
  title: 'Edmonton Residential Car Ownership, Infill & Curb Pressure Export',
  version: '1.1.0',
  type: 'object',
  required: [
    'schema_version',
    'generated_at_utc',
    'application',
    'seasonal_mode',
    'data_sources',
    'model_parameters',
    'filtering_summary',
    'citywide_summary',
    'citywide_neighbourhood_rankings',
    'selected_neighbourhood_detail',
    'methodology_disclaimer',
  ],
  properties: {
    schema_version: { const: '1.1.0' },
    generated_at_utc: { type: 'string', format: 'date-time' },
    application: {
      const: 'Edmonton Residential Car Ownership, Infill & Curb Pressure Explorer',
    },
    seasonal_mode: {
      enum: ['year_round_baseline', 'active_winter_snow_ban'],
    },
    model_parameters: {
      type: 'object',
      required: [
        'census_car_ownership_anchors',
        'composite_weights',
        'three11_severity_multipliers',
        'epark_spillover_buffer_meters',
        'infill_cutoff_date',
      ],
    },
    citywide_neighbourhood_rankings: {
      type: 'array',
      description: 'All Edmonton residential neighbourhoods (Pop >= 100 & Res Parcels >= 50) ranked 1..N',
      items: {
        type: 'object',
        required: [
          'rank',
          'neighbourhood_id',
          'neighbourhood_name',
          'composite_parking_pressure_score',
          'module_a_census_fleet',
          'module_b_suites_and_garages',
          'module_c_infill_and_contractors',
          'module_d_311_parking_friction',
          'module_e_winter_bans_and_epark',
          'module_f_normalized_subscores',
        ],
      },
    },
    selected_neighbourhood_detail: {
      type: ['object', 'null'],
      description:
        'Street-level parcel risk scores (0–100), post-2021 infill permits, geotagged 311 incidents, winter_ban_frontage, and inside_epark_350m_buffer flags',
    },
  },
};
