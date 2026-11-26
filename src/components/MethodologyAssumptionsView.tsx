import React, { useMemo } from 'react';
import { ArrowRight, BookOpen, Download, Map as MapIcon, Printer } from 'lucide-react';
import type {
  CarOwnershipModelCitySummary,
  GarageSuiteCitySummary,
  NeighbourhoodSummary,
  RuleConfig,
} from '../types/parking';

interface MethodologyAssumptionsViewProps {
  rules: RuleConfig;
  activeNeighbourhood: NeighbourhoodSummary | null;
  carOwnershipModel: CarOwnershipModelCitySummary | null;
  garageSuiteModel: GarageSuiteCitySummary | null;
  onJumpToMap: () => void;
}

interface ChapterNavItem {
  id: string;
  number: string;
  title: string;
}

const CHAPTERS: ChapterNavItem[] = [
  { id: 'overview', number: '01', title: 'What This Tool Does' },
  { id: 'data-sources', number: '02', title: 'Where the Data Comes From' },
  { id: 'how-data-is-used', number: '03', title: 'How the Data Is Used' },
  { id: 'assumptions-and-why', number: '04', title: 'Assumptions & Why We Made Them' },
  { id: 'other-cities-and-research', number: '05', title: 'Other Cities & Research' },
  { id: 'limits-and-tips', number: '06', title: 'What the Data Cannot See' },
];

interface DataSourceRow {
  sourceName: string;
  publisher: string;
  datasetCode: string;
  whatItTellsUs: string;
  howWeUseIt: string;
}

const CITY_OPEN_DATA_SOURCES: DataSourceRow[] = [
  {
    sourceName: 'Ward & Neighbourhood Boundaries',
    publisher: 'City of Edmonton Open Data',
    datasetCode: 'b4er-5rp2 · 65fr-66s6 · gnzw-67i5',
    whatItTellsUs: 'Exact map outlines for all 12 City wards and more than 400 neighbourhoods, plus which neighbourhoods are older, established areas.',
    howWeUseIt: 'Groups streets, homes, and Census counts into the right neighbourhood and ward.',
  },
  {
    sourceName: 'Streets, Alleys, Speed Limits & Corners',
    publisher: 'City of Edmonton Open Data',
    datasetCode: '9j8t-zm52 · 6vjs-shqe · b75n-4qt9',
    whatItTellsUs: 'Where every road, back alley, and intersection sits, and the legal speed limit on each street.',
    howWeUseIt: 'Keeps residential streets with speed limits of 40 km/h or slower, leaves out fast main roads, and marks corners and alley entrances where cars cannot park.',
  },
  {
    sourceName: 'Fire Hydrants, Bus Stops, Curbs & Signs',
    publisher: 'City of Edmonton Open Data',
    datasetCode: 'x4n2-2ke2 · 4vt2-8zrq · 3tne-sxfm · 4feb-tv8p',
    whatItTellsUs: 'Locations of fire hydrants, Edmonton Transit bus stops, no-parking or loading zones, and curb and sidewalk edges.',
    howWeUseIt: 'Subtracts the exact no-parking space around hydrants, bus stops, and restricted signs from both sides of each street block.',
  },
  {
    sourceName: 'Property Tax, Building Size & Lot Maps',
    publisher: 'City of Edmonton Open Data',
    datasetCode: 'q7d6-ambg · dkk9-cj3x · 9tyx-zfd4',
    whatItTellsUs: 'Every residential home lot, its building floor size, whether it has a garage, and whether it has a legal basement or garage suite.',
    howWeUseIt: 'Counts real lived-in homes, garages, and legal suites while removing empty lots and tiny underground condo parking stall tax accounts.',
  },
  {
    sourceName: 'Completed Secondary Suite Permits',
    publisher: 'City of Edmonton Open Data',
    datasetCode: 'uz9h-ceya',
    whatItTellsUs: 'City building permits for finished basement suites, garden suites, and garage suites.',
    howWeUseIt: 'Cross-checks property tax suite counts and shows recent secondary-suite growth in each neighbourhood.',
  },
  {
    sourceName: 'Local Weekday Traffic Counts',
    publisher: 'City of Edmonton Open Data',
    datasetCode: 'b58q-nxjr',
    whatItTellsUs: 'How many vehicles drive down local and collector streets on a typical weekday.',
    howWeUseIt: 'Shows whether a residential street is quiet or carries heavier cut-through traffic alongside parked cars.',
  },
  {
    sourceName: '2021 Census Neighbourhood Profiles',
    publisher: 'City of Edmonton Open Data (from Statistics Canada)',
    datasetCode: 'eg3i-f4bj · rw8s-vqrs · 9325-erna',
    whatItTellsUs: 'Population, age groups, house and apartment counts, owning vs. renting, household income, housing cost burden, and how people get to work.',
    howWeUseIt: 'Feeds the 7 everyday neighbourhood facts used to estimate how many cars residents own.',
  },
];

const STATCAN_DATA_SOURCES: DataSourceRow[] = [
  {
    sourceName: 'Home-to-Work Commute Distance & Travel Time',
    publisher: 'Statistics Canada (2021 Census)',
    datasetCode: 'Table 98-10-0461-01',
    whatItTellsUs: 'Straight-line distance from home to work (under 5 km, 5–14.9 km, 15–29.9 km, and 30 km+) and average travel time.',
    howWeUseIt: 'Measures how many workers travel 15 km or farther to work, where owning a car is much more common.',
  },
  {
    sourceName: 'Total Homes, Lived-In Homes & Empty Homes',
    publisher: 'Statistics Canada (2021 Census)',
    datasetCode: 'Tables 98-10-0014-01 & 98-10-0002-01',
    whatItTellsUs: 'Total private homes built vs. homes occupied by full-time residents.',
    howWeUseIt: 'Calculates the empty-home (vacancy) rate by subtracting lived-in homes from total homes, and makes sure car counts are only based on occupied homes.',
  },
];

interface AssumptionRow {
  topic: string;
  assumptionUsed: string;
  whyWeMadeIt: string;
  howItIsSupported: string;
}

const CORE_ASSUMPTIONS: AssumptionRow[] = [
  {
    topic: 'Space needed for one parked car',
    assumptionUsed: '7.0 m (neatly parked) vs. 10.5 m (everyday unmarked curb)',
    whyWeMadeIt: 'Most residential streets in Edmonton do not have painted stall lines. Drivers leave extra room to pull in and out, or park near the middle of a short curb strip and block a second car from fitting.',
    howItIsSupported: 'Calgary and Edmonton design painted parallel stalls at 6.0 m to 7.0 m. Classic unmarked-curb spacing studies (Alfréd Rényi, 1958) show random parking wastes roughly one-quarter of curb length, matching ~10.5 m per car in everyday use.',
  },
  {
    topic: 'Safety gaps at corners, hydrants, alleys & bus stops',
    assumptionUsed: '5.0 m at corners & hydrants (each side), 1.5 m at driveways & alleys, 30.0 m at bus stops',
    whyWeMadeIt: 'Firefighters need clear access to hydrants, buses need room to pull to the curb, and drivers turning at corners or alleys need clear sightlines to see pedestrians and cyclists.',
    howItIsSupported: 'Taken directly from City of Edmonton Traffic Bylaw 5590 legal stopping and parking rules.',
  },
  {
    topic: 'Zero street spaces counted inside alleys & on fast roads',
    assumptionUsed: '0 spaces in alleys; only streets 40 km/h and slower are counted',
    whyWeMadeIt: 'Back alleys must stay clear for waste trucks, emergency vehicles, and garage access. Roads over 40 km/h are main traffic routes, not everyday front-door residential parking.',
    howItIsSupported: 'Edmonton Traffic Bylaw 5590 bans blocking alleys, and municipal curb studies in Edmonton, Calgary, and Vancouver separate residential local streets from main arterial roads.',
  },
  {
    topic: 'Front driveways on streets without back alleys',
    assumptionUsed: '4.5 m driveway opening + 1.5 m gap on each side (7.5 m total) where unmapped',
    whyWeMadeIt: 'The City does not publish an exact GPS map of every private driveway cutout. On streets without a back alley, almost every house needs a front driveway to reach its garage or pad, which removes curb space.',
    howItIsSupported: 'Matches Edmonton residential driveway width standards and Bylaw 5590 (1.5 m clearance on both sides of a driveway).',
  },
  {
    topic: 'Winter snowbanks & narrow cleared streets',
    assumptionUsed: '6.5 m default cleared road width; wider gaps at hydrants and driveways',
    whyWeMadeIt: 'When snowplows push snow toward the curb, windrows shrink the drivable lane and pile up near corners and driveways. On narrow streets, parking on both sides can block a fire truck.',
    howItIsSupported: 'Edmonton Seasonal Parking Ban rules and winter fire-access standards in Ottawa, Toronto, Montreal, and Winnipeg require keeping at least 3.0 m to 3.5 m of clear emergency travel lane.',
  },
  {
    topic: 'Removing industrial parks & tiny parking-stall tax records',
    assumptionUsed: 'Skip areas under 100 residents or 50 homes; skip residential tax units 30 m² or smaller',
    whyWeMadeIt: 'In condo towers, underground parking stalls often get their own separate property tax bill. Counting a 12 m² concrete stall as a "home without a garage" would falsely inflate housing counts. Industrial parks also distort averages.',
    howItIsSupported: 'Standard Statistics Canada Census data-cleaning practice and municipal property-assessment filtering in Edmonton and Calgary.',
  },
  {
    topic: 'Low and high limits for cars per adult',
    assumptionUsed: '0.30 cars per adult (downtown high-rise floor) up to 1.05 cars per adult (outer suburbs)',
    whyWeMadeIt: 'Canada’s Census does not ask how many cars sit in each driveway. Anchoring the lowest-car downtown tower neighbourhoods at ~1 car per 3 adults and outer car-dependent suburbs at ~1 car per adult turns neighbourhood travel habits into realistic car totals.',
    howItIsSupported: 'Matches regional household travel surveys in Edmonton, Calgary, and Winnipeg, and research from the Victoria Transport Policy Institute (VTPI).',
  },
  {
    topic: 'Cars parked in garages, driveways & apartment parkades',
    assumptionUsed: '1.35 to 1.80 cars per garaged lot; 0.70 to 0.85 per apartment; +0.85 street cars per un-garaged suite',
    whyWeMadeIt: 'Houses with a front driveway can park cars both inside the garage and on the apron, while alley garages usually have no long driveway apron. Meanwhile, some garages hold bikes or storage instead of cars, and basement suites without garage access usually park at the curb.',
    howItIsSupported: 'Supported by VTPI Canadian residential parking studies, Vancouver and Calgary secondary-suite parking reviews, and Edmonton Open Option Parking monitoring.',
  },
  {
    topic: 'When a block feels "full" to residents',
    assumptionUsed: '85% of realistic street spaces filled marks acute parking pressure',
    whyWeMadeIt: 'A street does not need to hit 100% full before parking becomes frustrating. Once 6 out of every 7 spots are taken, newly arriving neighbours or visitors have to circle adjacent blocks to find an open space.',
    howItIsSupported: 'Universal urban parking benchmark established by Donald Shoup (UCLA) and used by Edmonton, Calgary, Vancouver, Toronto, and Seattle.',
  },
];

interface CityScanCard {
  cityOrSource: string;
  regionLabel: string;
  whatTheyDo: string;
  howItSupportsOurTool: string;
}

const JURISDICTIONAL_SCANS: CityScanCard[] = [
  {
    cityOrSource: 'City of Edmonton',
    regionLabel: 'Traffic Bylaw 5590 · Open Option Parking (2020) · Zoning Bylaw 20001',
    whatTheyDo: 'In 2020, Edmonton became the first major Canadian city to remove mandatory minimum off-street parking rules ("Open Option Parking"), letting homeowners and builders decide how much private parking to build while focusing City efforts on managing the public curb.',
    howItSupportsOurTool: 'Provides our exact legal no-parking distances (5.0 m corners and hydrants, 1.5 m driveways and alleys, 30.0 m bus stops), winter snow-ban rules, and Curbside Management Strategy priorities.',
  },
  {
    cityOrSource: 'City of Calgary',
    regionLabel: 'Residential Parking Permit (RPP) Reform & Suite Reviews',
    whatTheyDo: 'Calgary updated its residential permit pricing, studied spillover around LRT stations, hospitals, and post-secondary campuses, and tracked how secondary suites affect curb demand on blocks with and without rear lanes.',
    howItSupportsOurTool: 'Backs up our focus on un-garaged secondary suites, our household-to-garage ratio checks, and comparing 6.0 m–7.0 m painted stalls against looser spacing on unmarked residential curbs.',
  },
  {
    cityOrSource: 'City of Vancouver',
    regionLabel: 'Laneway / Multiplex Alley Access & Curbside Permits',
    whatTheyDo: 'Vancouver protects front boulevards, street trees, and public curb spaces by requiring parking pads for multiplexes and laneway homes to load from the back alley whenever a lane exists, rather than cutting new front driveways.',
    howItSupportsOurTool: 'Supports our separation of alley-backed blocks from front-driveway blocks and our recommendation to place new suite parking pads off rear alleys instead of adding front curb cuts.',
  },
  {
    cityOrSource: 'Toronto, Ottawa & Montreal',
    regionLabel: 'Winter Emergency Lanes & Permit Caps',
    whatTheyDo: 'Older Canadian neighbourhoods with narrow streets cap on-street permits at real block capacity and restrict two-sided winter parking whenever snowbanks narrow the clear centre lane below 3.0 m to 3.5 m for fire trucks.',
    howItSupportsOurTool: 'Directly supports our Winter Snow Mode (default 6.5 m cleared width) and winter loss warnings on narrow mature blocks.',
  },
  {
    cityOrSource: 'Donald Shoup (UCLA) & Alfréd Rényi',
    regionLabel: 'Curb Occupancy & Unmarked Street Spacing Research',
    whatTheyDo: 'Donald Shoup’s parking studies showed that 85% curb occupancy is the tipping point where streets feel full and cruising begins. Mathematician Alfréd Rényi proved that cars parking randomly on unmarked curbs leave unusable leftover gaps (~25% lost space).',
    howItSupportsOurTool: 'Explains why we use 85% saturation as our high-pressure trigger and why we use 10.5 m per car (instead of 7.0 m) as our realistic unmarked-street estimate.',
  },
  {
    cityOrSource: 'Victoria Transport Policy Institute & Car-Share Studies',
    regionLabel: 'Todd Litman (VTPI) · Martin & Shaheen (UC Berkeley)',
    whatTheyDo: 'Canadian research by VTPI shows household car ownership is strongly tied to home type, adult income, housing cost burden, and transit access. UC Berkeley studies found each dedicated car-share vehicle replaces 5 to 11 private cars.',
    howItSupportsOurTool: 'Supports our 7 Census car-ownership factors, realistic garage use rates, and transit/car-share recommendations near LRT and frequent bus corridors.',
  },
];

function buildPlainLanguageGuideMarkdown(
  rules: RuleConfig,
  carModel: CarOwnershipModelCitySummary | null,
  suiteModel: GarageSuiteCitySummary | null
): string {
  const lines: string[] = [
    '# How This Tool Works: Plain-Language Methodology & Assumptions',
    '',
    'Written in everyday language with no technical jargon.',
    '',
    '## 1. What This Tool Does',
    'This tool helps residents, community leagues, planners, and City Council understand residential street parking in Edmonton. It answers four everyday questions for each neighbourhood:',
    '1. How many cars can legally park at the curb on local residential streets (40 km/h and slower) in summer and in winter?',
    '2. Roughly how many personal vehicles do residents in the neighbourhood own?',
    '3. How many garages, driveways, apartment parkades, and basement or garden suites exist off the street?',
    '4. Where is street parking likely to feel crowded, and what practical steps can ease that pressure?',
    '',
    '## 2. Where the Data Comes From',
    'All information comes from free, public government records:',
    ...CITY_OPEN_DATA_SOURCES.map(
      (s) => `- **${s.sourceName}** (${s.publisher} — \`${s.datasetCode}\`): ${s.whatItTellsUs} *How we use it:* ${s.howWeUseIt}`
    ),
    ...STATCAN_DATA_SOURCES.map(
      (s) => `- **${s.sourceName}** (${s.publisher} — \`${s.datasetCode}\`): ${s.whatItTellsUs} *How we use it:* ${s.howWeUseIt}`
    ),
    '',
    '## 3. How the Data Is Used Step by Step',
    '1. **Measure usable street curbs:** Start with both sides of every residential street rated 40 km/h or slower. Subtract legal no-parking zones at street corners, fire hydrants, bus stops, alley openings, driveways, and no-parking signs. Count how many whole cars fit inside each leftover curb strip.',
    '2. **Estimate neighbourhood cars:** Combine 7 everyday 2021 Census facts — driving to work (+25%), commuting 15 km or farther (+15%), living in a house or townhome (+20%), owning a home (+15%), income per adult (+15%), spending 30%+ of income on housing (-6%), and riding as a carpool passenger (-4%) — to estimate cars per adult between 0.30 and 1.05.',
    `   - Current citywide filter: ${
      carModel
        ? `${carModel.includedCount} residential neighbourhoods included; ${carModel.excludedCount} industrial or very small areas excluded.`
        : 'Industrial and unpopulated tracts (<100 residents) are excluded.'
    }`,
    '3. **Count garages and secondary suites:** Use City property tax and building size records to count real homes (over 30 m²), garages, and legal secondary suites, highlighting suites on lots without a garage.',
    `   - Current citywide filter: ${
      suiteModel
        ? `${suiteModel.includedCount} residential neighbourhoods included; ${suiteModel.excludedMunicipalCount} non-residential or tiny tracts (<50 homes) excluded.`
        : 'Tracts with fewer than 50 residential lots are excluded.'
    }`,
    '4. **Compare cars against spaces & match solutions:** Subtract home garage, driveway, and apartment parkade space from total neighbourhood cars, add spillover from suites without garages, and compare the remaining cars against legal summer and winter street spaces.',
    '',
    '## 4. Key Assumptions & Why We Made Them',
    ...CORE_ASSUMPTIONS.map(
      (a) => `- **${a.topic}** (*${a.assumptionUsed}*): ${a.whyWeMadeIt} *Support:* ${a.howItIsSupported}`
    ),
    '',
    `*(Note: Your current active settings use ${rules.designStallLengthM.toFixed(1)} m for neat painted-style spacing, ${rules.conservativeStallLengthM.toFixed(1)} m for everyday unmarked spacing, and ${rules.winterClearedWidthM.toFixed(1)} m for winter snow-cleared road width.)*`,
    '',
    '## 5. Support From Other Cities & Research',
    ...JURISDICTIONAL_SCANS.map(
      (c) => `- **${c.cityOrSource}** (${c.regionLabel}): ${c.whatTheyDo} *Why it matters here:* ${c.howItSupportsOurTool}`
    ),
    '',
    '## 6. What the Data Cannot See',
    '- **Garages used for storage:** Tax records show if a garage exists, not whether it is full of boxes instead of a car.',
    '- **Unpermitted basement suites:** City records count legal, permitted suites; unpermitted suites can add extra cars on some blocks.',
    '- **Visitors, shoppers, and hospital or school parking:** Census data reflects people who live in the neighbourhood, not daytime commuters or restaurant visitors.',
    '- **Exact private driveway widths:** Where City maps do not show exact curb cuts on front-driveway streets, typical driveway spacing is estimated. You can add custom pins or change rule sliders on the Map Explorer at any time.',
    '',
  ];
  return lines.join('\n');
}

export const MethodologyAssumptionsView: React.FC<MethodologyAssumptionsViewProps> = ({
  rules,
  activeNeighbourhood,
  carOwnershipModel,
  garageSuiteModel,
  onJumpToMap,
}) => {
  const plainLanguageMarkdown = useMemo(
    () => buildPlainLanguageGuideMarkdown(rules, carOwnershipModel, garageSuiteModel),
    [rules, carOwnershipModel, garageSuiteModel]
  );

  const handleDownloadGuide = () => {
    const blob = new Blob([plainLanguageMarkdown], {
      type: 'text/markdown;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'edmonton_curbside_parking_plain_language_methodology.md';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handlePrintGuide = () => {
    document.body.classList.add('printing-methodology-guide');
    const cleanup = () => {
      document.body.classList.remove('printing-methodology-guide');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
    window.setTimeout(cleanup, 1200);
  };

  return (
    <div
      id="methodology-guide-print-root"
      className="flex-1 bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-[#F4F2F1]"
    >
      {/* Editorial Top Banner */}
      <div className="bg-white dark:bg-[#193A5A] border-b border-[#DDE3E6] dark:border-[#1F4480]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
          <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-5">
            <div className="max-w-3xl space-y-2.5">
              <div className="text-xs font-semibold text-[#005087] dark:text-[#7DD3FC] flex flex-wrap items-center gap-1.5">
                <BookOpen className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Plain-Language Guide</span>
                <span aria-hidden="true">·</span>
                <span>Public Data Sources, Everyday Math &amp; City Comparisons</span>
              </div>
              <h1 className="font-display text-[1.9rem] sm:text-[2.25rem] leading-[1.1] font-bold tracking-tight text-[#0E2730] dark:text-white">
                How This Tool Works: Data Sources, Methods &amp; Assumptions
              </h1>
              <p className="text-sm sm:text-base text-[#193A5A] dark:text-[#ECEFF0] leading-relaxed">
                This guide explains where all the numbers in this app come from, how we turn raw street and Census records into parking estimates, what practical assumptions we make, and how rules from Edmonton and other Canadian cities back them up — in plain, everyday English.
              </p>
            </div>

            <div className="methodology-no-print flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={handleDownloadGuide}
                className="min-h-[42px] px-3.5 py-2 inline-flex items-center gap-1.5 text-xs font-semibold rounded-md border border-[#C7D0D4] dark:border-[#0081BC] bg-[#F4F2F1] dark:bg-[#0E2730] text-[#0E2730] dark:text-[#F4F2F1] hover:bg-[#ECEFF0] dark:hover:bg-[#1F4480] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Download Guide (.md)</span>
              </button>
              <button
                type="button"
                onClick={handlePrintGuide}
                className="min-h-[42px] px-3.5 py-2 inline-flex items-center gap-1.5 text-xs font-semibold rounded-md bg-[#005087] hover:bg-[#0071AD] text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Printer className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Print Guide</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Main Two-Column Asymmetric Layout (Sticky Chapter Rail + Readable Guide Body) */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 flex flex-col lg:flex-row items-start gap-8">
        {/* Left Sticky Chapter Navigation Rail */}
        <aside
          aria-label="Guide chapters"
          className="methodology-no-print w-full lg:w-64 shrink-0 lg:sticky lg:top-20 bg-white dark:bg-[#193A5A] border border-[#DDE3E6] dark:border-[#1F4480] rounded-lg p-4 space-y-4"
        >
          <div className="text-xs font-bold uppercase tracking-wider text-[#193A5A] dark:text-[#D3ECEF]">
            On This Page
          </div>
          <nav className="space-y-1">
            {CHAPTERS.map((ch) => (
              <a
                key={ch.id}
                href={`#${ch.id}`}
                className="min-h-[38px] px-2.5 py-1.5 rounded-md flex items-center gap-2.5 text-xs sm:text-sm font-semibold text-[#0E2730] dark:text-[#ECEFF0] hover:bg-[#F4F2F1] dark:hover:bg-[#0E2730] hover:text-[#005087] dark:hover:text-white transition-colors"
              >
                <span className="font-mono tabular-nums text-xs text-[#005087] dark:text-[#7DD3FC] shrink-0">
                  {ch.number}
                </span>
                <span>{ch.title}</span>
              </a>
            ))}
          </nav>

          <div className="pt-3 border-t border-[#DDE3E6] dark:border-[#1F4480] space-y-2">
            <div className="text-xs text-[#193A5A] dark:text-[#D3ECEF]">
              Active Settings Snapshot
            </div>
            <div className="text-xs font-mono tabular-nums text-[#0E2730] dark:text-white space-y-1">
              <div>Neat stall: {rules.designStallLengthM.toFixed(1)} m</div>
              <div>Everyday stall: {rules.conservativeStallLengthM.toFixed(1)} m</div>
              <div>Winter lane: {rules.winterClearedWidthM.toFixed(1)} m</div>
              {activeNeighbourhood && (
                <div className="pt-1 text-[#005087] dark:text-[#7DD3FC] truncate">
                  Viewing: {activeNeighbourhood.descriptiveName}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={onJumpToMap}
              className="w-full min-h-[38px] mt-1 px-3 py-1.5 inline-flex items-center justify-center gap-1.5 text-xs font-semibold rounded-md border border-[#C7D0D4] dark:border-[#0081BC] bg-[#F4F2F1] dark:bg-[#0E2730] text-[#005087] dark:text-white hover:bg-[#ECEFF0] dark:hover:bg-[#1F4480] transition-colors whitespace-nowrap cursor-pointer"
            >
              <MapIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Return to Map Explorer</span>
            </button>
          </div>
        </aside>

        {/* Right Main Content Column */}
        <div className="flex-1 min-w-0 space-y-8">
          {/* CHAPTER 01: WHAT THIS TOOL DOES */}
          <section
            id="overview"
            className="bg-white dark:bg-[#193A5A] border border-[#DDE3E6] dark:border-[#1F4480] rounded-lg p-5 sm:p-7 space-y-4"
          >
            <div className="flex items-baseline gap-2.5">
              <span className="font-mono tabular-nums text-sm font-bold text-[#005087] dark:text-[#7DD3FC]">
                01
              </span>
              <h2 className="font-display text-[1.4rem] sm:text-[1.6rem] leading-[1.2] font-bold text-[#0E2730] dark:text-white">
                What This Tool Does (In Plain Words)
              </h2>
            </div>

            <div className="max-w-[74ch] space-y-3 text-sm sm:text-base text-[#0E2730] dark:text-[#ECEFF0] leading-relaxed">
              <p>
                No city in Canada has a live sensor on every residential street curb, or a public list showing how many cars sit inside every private garage. Yet neighbours, planners, and City Council still need clear, fair answers when streets feel crowded.
              </p>
              <p>
                This tool brings together public street maps, traffic bylaws, property tax records, and Canadian Census numbers in one place. For any residential neighbourhood in Edmonton, it answers four straightforward questions:
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
              <div className="p-4 rounded-md bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#DDE3E6] dark:border-[#1F4480] space-y-1.5">
                <div className="font-bold text-sm text-[#0E2730] dark:text-white">
                  1. How many street spots exist?
                </div>
                <p className="text-xs sm:text-sm text-[#193A5A] dark:text-[#D3ECEF] leading-relaxed">
                  We measure both sides of local residential streets (40 km/h and slower) and subtract corners, fire hydrants, bus stops, alleys, driveways, and no-parking signs to count legal curb spaces in summer and winter.
                </p>
              </div>

              <div className="p-4 rounded-md bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#DDE3E6] dark:border-[#1F4480] space-y-1.5">
                <div className="font-bold text-sm text-[#0E2730] dark:text-white">
                  2. How many cars live nearby?
                </div>
                <p className="text-xs sm:text-sm text-[#193A5A] dark:text-[#D3ECEF] leading-relaxed">
                  Because the Census does not ask how many cars a family owns, we estimate neighbourhood vehicle counts using seven everyday Census facts, such as how people get to work, commute distance, home types, and income.
                </p>
              </div>

              <div className="p-4 rounded-md bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#DDE3E6] dark:border-[#1F4480] space-y-1.5">
                <div className="font-bold text-sm text-[#0E2730] dark:text-white">
                  3. How many cars fit on private lots?
                </div>
                <p className="text-xs sm:text-sm text-[#193A5A] dark:text-[#D3ECEF] leading-relaxed">
                  We check City property records to see how many homes have garages, front driveways, or apartment parkades — and how many basement or garden suites are on lots without a garage.
                </p>
              </div>

              <div className="p-4 rounded-md bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#DDE3E6] dark:border-[#1F4480] space-y-1.5">
                <div className="font-bold text-sm text-[#0E2730] dark:text-white">
                  4. Where does parking spill onto the street?
                </div>
                <p className="text-xs sm:text-sm text-[#193A5A] dark:text-[#D3ECEF] leading-relaxed">
                  When a neighbourhood has more cars than private garage and driveway spaces, the extra cars park on the street. We compare that spillover against legal curb supply and suggest practical local fixes.
                </p>
              </div>
            </div>
          </section>

          {/* CHAPTER 02: WHERE THE DATA COMES FROM */}
          <section
            id="data-sources"
            className="bg-white dark:bg-[#193A5A] border border-[#DDE3E6] dark:border-[#1F4480] rounded-lg p-5 sm:p-7 space-y-5"
          >
            <div className="flex items-baseline gap-2.5">
              <span className="font-mono tabular-nums text-sm font-bold text-[#005087] dark:text-[#7DD3FC]">
                02
              </span>
              <h2 className="font-display text-[1.4rem] sm:text-[1.6rem] leading-[1.2] font-bold text-[#0E2730] dark:text-white">
                Where the Data Comes From
              </h2>
            </div>

            <div className="max-w-[74ch] space-y-3 text-sm sm:text-base text-[#0E2730] dark:text-[#ECEFF0] leading-relaxed">
              <p>
                Every number in this tool comes from official, publicly available government records. Nothing is hidden behind private paywalls, and no personal names or licence plates are ever used.
              </p>
              <p>
                We pull live map and property files from the <strong>City of Edmonton Open Data Portal</strong> (<span className="font-mono text-xs sm:text-sm">data.edmonton.ca</span>) and combine them with neighbourhood results from <strong>Statistics Canada’s 2021 Census of Population</strong>.
              </p>
            </div>

            {/* City of Edmonton Open Data Table */}
            <div className="space-y-2">
              <h3 className="font-display text-[1.1rem] sm:text-[1.2rem] leading-[1.2] font-bold text-[#0E2730] dark:text-white">
                A. City of Edmonton Open Data Portal (Live Municipal Records)
              </h3>
              <div className="overflow-x-auto border border-[#DDE3E6] dark:border-[#1F4480] rounded-md">
                <table className="w-full text-left border-collapse text-xs sm:text-sm">
                  <thead>
                    <tr className="bg-[#F4F2F1] dark:bg-[#0E2730] border-b border-[#DDE3E6] dark:border-[#1F4480] text-[#193A5A] dark:text-[#D3ECEF]">
                      <th className="py-2.5 px-3.5 font-bold">Record Group &amp; Dataset ID</th>
                      <th className="py-2.5 px-3.5 font-bold">What It Contains</th>
                      <th className="py-2.5 px-3.5 font-bold">How This Tool Uses It</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DDE3E6] dark:divide-[#1F4480]">
                    {CITY_OPEN_DATA_SOURCES.map((row) => (
                      <tr key={row.sourceName} className="align-top">
                        <td className="py-3 px-3.5 font-semibold text-[#0E2730] dark:text-white">
                          <div>{row.sourceName}</div>
                          <div className="font-mono tabular-nums text-[11px] font-normal text-[#005087] dark:text-[#7DD3FC] mt-0.5">
                            {row.datasetCode}
                          </div>
                        </td>
                        <td className="py-3 px-3.5 text-[#0E2730] dark:text-[#ECEFF0] leading-relaxed">
                          {row.whatItTellsUs}
                        </td>
                        <td className="py-3 px-3.5 text-[#193A5A] dark:text-[#D3ECEF] leading-relaxed">
                          {row.howWeUseIt}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Statistics Canada Table */}
            <div className="space-y-2 pt-2">
              <h3 className="font-display text-[1.1rem] sm:text-[1.2rem] leading-[1.2] font-bold text-[#0E2730] dark:text-white">
                B. Statistics Canada (2021 Federal Census of Population)
              </h3>
              <div className="overflow-x-auto border border-[#DDE3E6] dark:border-[#1F4480] rounded-md">
                <table className="w-full text-left border-collapse text-xs sm:text-sm">
                  <thead>
                    <tr className="bg-[#F4F2F1] dark:bg-[#0E2730] border-b border-[#DDE3E6] dark:border-[#1F4480] text-[#193A5A] dark:text-[#D3ECEF]">
                      <th className="py-2.5 px-3.5 font-bold">Census Table</th>
                      <th className="py-2.5 px-3.5 font-bold">What It Contains</th>
                      <th className="py-2.5 px-3.5 font-bold">How This Tool Uses It</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DDE3E6] dark:divide-[#1F4480]">
                    {STATCAN_DATA_SOURCES.map((row) => (
                      <tr key={row.sourceName} className="align-top">
                        <td className="py-3 px-3.5 font-semibold text-[#0E2730] dark:text-white">
                          <div>{row.sourceName}</div>
                          <div className="font-mono tabular-nums text-[11px] font-normal text-[#005087] dark:text-[#7DD3FC] mt-0.5">
                            {row.datasetCode}
                          </div>
                        </td>
                        <td className="py-3 px-3.5 text-[#0E2730] dark:text-[#ECEFF0] leading-relaxed">
                          {row.whatItTellsUs}
                        </td>
                        <td className="py-3 px-3.5 text-[#193A5A] dark:text-[#D3ECEF] leading-relaxed">
                          {row.howWeUseIt}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>

          {/* CHAPTER 03: HOW THE DATA IS USED */}
          <section
            id="how-data-is-used"
            className="bg-white dark:bg-[#193A5A] border border-[#DDE3E6] dark:border-[#1F4480] rounded-lg p-5 sm:p-7 space-y-6"
          >
            <div className="flex items-baseline gap-2.5">
              <span className="font-mono tabular-nums text-sm font-bold text-[#005087] dark:text-[#7DD3FC]">
                03
              </span>
              <h2 className="font-display text-[1.4rem] sm:text-[1.6rem] leading-[1.2] font-bold text-[#0E2730] dark:text-white">
                How the Data Is Used (Step by Step)
              </h2>
            </div>

            <p className="max-w-[74ch] text-sm sm:text-base text-[#0E2730] dark:text-[#ECEFF0] leading-relaxed">
              We combine these public records in four clear steps. Each step builds on the one before it so you can trace every number from the street block up to the whole neighbourhood.
            </p>

            {/* Step 1 */}
            <div className="p-4 sm:p-5 rounded-md bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#DDE3E6] dark:border-[#1F4480] space-y-3">
              <h3 className="font-display text-[1.15rem] sm:text-[1.35rem] leading-[1.2] font-bold text-[#0E2730] dark:text-white">
                Step 1: Measure Legal Street Parking on Local Blocks
              </h3>
              <div className="max-w-[74ch] space-y-2.5 text-xs sm:text-sm text-[#0E2730] dark:text-[#ECEFF0] leading-relaxed">
                <p>
                  First, we select residential streets where the speed limit is <strong>40 km/h or slower</strong>. Fast arterial roads and back alleys are left out because alleys cannot be blocked and main roads are built to move traffic and buses.
                </p>
                <p>
                  Next, we measure both sides of each street block from corner to corner. We cut out every place where City of Edmonton Traffic Bylaw 5590 says a car cannot park:
                </p>
                <ul className="list-disc pl-5 space-y-1">
                  <li>
                    <strong className="font-mono tabular-nums">5.0 m</strong> back from every street corner
                  </li>
                  <li>
                    <strong className="font-mono tabular-nums">5.0 m</strong> on both sides of a fire hydrant (<span className="font-mono tabular-nums">10.0 m</span> total curb removed)
                  </li>
                  <li>
                    <strong className="font-mono tabular-nums">30.0 m</strong> at an Edmonton Transit bus stop (and <span className="font-mono tabular-nums">10.5 m</span> at a DATS stop or loading zone)
                  </li>
                  <li>
                    <strong className="font-mono tabular-nums">6.0 m</strong> across an alley opening plus <strong className="font-mono tabular-nums">1.5 m</strong> on each side (<span className="font-mono tabular-nums">9.0 m</span> total)
                  </li>
                  <li>
                    <strong className="font-mono tabular-nums">4.5 m</strong> across a private driveway plus <strong className="font-mono tabular-nums">1.5 m</strong> on each side (<span className="font-mono tabular-nums">7.5 m</span> total), along with any signed no-parking zones
                  </li>
                </ul>
                <p>
                  What remains is a set of unbroken legal curb strips between driveways, hydrants, and corners. Importantly, <strong>leftover scraps do not combine across driveways</strong>: if you have <span className="font-mono tabular-nums">4.0 m</span> of curb on the left of a driveway and <span className="font-mono tabular-nums">4.0 m</span> on the right, zero cars fit, even though they add up to <span className="font-mono tabular-nums">8.0 m</span>. We count whole cars inside each unbroken strip one by one.
                </p>
              </div>
            </div>

            {/* Step 2 */}
            <div className="p-4 sm:p-5 rounded-md bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#DDE3E6] dark:border-[#1F4480] space-y-3">
              <h3 className="font-display text-[1.15rem] sm:text-[1.35rem] leading-[1.2] font-bold text-[#0E2730] dark:text-white">
                Step 2: Estimate How Many Cars Residents Own (7 Everyday Census Facts)
              </h3>
              <div className="max-w-[74ch] space-y-2.5 text-xs sm:text-sm text-[#0E2730] dark:text-[#ECEFF0] leading-relaxed">
                <p>
                  First, we clean the list by skipping industrial parks, river valley parks, and tiny areas with <strong>fewer than 100 residents</strong> or missing Census numbers
                  {carOwnershipModel ? (
                    <>
                      {' '}
                      (currently <strong className="font-mono tabular-nums">{carOwnershipModel.includedCount}</strong> residential neighbourhoods are included and{' '}
                      <strong className="font-mono tabular-nums">{carOwnershipModel.excludedCount}</strong> non-residential or tiny areas are skipped).
                    </>
                  ) : (
                    '.'
                  )}
                </p>
                <p>
                  Then we score each neighbourhood from <strong className="font-mono tabular-nums">0 to 100</strong> by combining five Census facts that push car ownership up and two Census facts that pull car ownership down:
                </p>
              </div>

              <div className="overflow-x-auto bg-white dark:bg-[#193A5A] border border-[#DDE3E6] dark:border-[#1F4480] rounded-md">
                <table className="w-full text-left border-collapse text-xs sm:text-sm">
                  <thead>
                    <tr className="border-b border-[#DDE3E6] dark:border-[#1F4480] text-[#193A5A] dark:text-[#D3ECEF]">
                      <th className="py-2 px-3 font-bold">Everyday Census Fact</th>
                      <th className="py-2 px-3 font-bold">Weight</th>
                      <th className="py-2 px-3 font-bold">Plain-English Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DDE3E6] dark:divide-[#1F4480]">
                    <tr>
                      <td className="py-2 px-3 font-semibold">1. Share of workers who drive a car, truck, or van to work</td>
                      <td className="py-2 px-3 font-mono tabular-nums text-[#027648] dark:text-[#D8EBCF] font-bold">+25%</td>
                      <td className="py-2 px-3">Direct sign that households rely on a vehicle every weekday.</td>
                    </tr>
                    <tr>
                      <td className="py-2 px-3 font-semibold">2. Share of homes that are houses or townhomes (not apartments)</td>
                      <td className="py-2 px-3 font-mono tabular-nums text-[#027648] dark:text-[#D8EBCF] font-bold">+20%</td>
                      <td className="py-2 px-3">Detached, duplex, and row homes typically hold more vehicles than high-rise apartments.</td>
                    </tr>
                    <tr>
                      <td className="py-2 px-3 font-semibold">3. Share of workers travelling 15 km or farther to work</td>
                      <td className="py-2 px-3 font-mono tabular-nums text-[#027648] dark:text-[#D8EBCF] font-bold">+15%</td>
                      <td className="py-2 px-3">Long trips across the region are harder to make on foot, by bike, or on a single bus.</td>
                    </tr>
                    <tr>
                      <td className="py-2 px-3 font-semibold">4. Share of households who own their home (vs. rent)</td>
                      <td className="py-2 px-3 font-mono tabular-nums text-[#027648] dark:text-[#D8EBCF] font-bold">+15%</td>
                      <td className="py-2 px-3">Across Canadian travel surveys, homeowners own more vehicles on average than renters.</td>
                    </tr>
                    <tr>
                      <td className="py-2 px-3 font-semibold">5. Typical household income per adult</td>
                      <td className="py-2 px-3 font-mono tabular-nums text-[#027648] dark:text-[#D8EBCF] font-bold">+15%</td>
                      <td className="py-2 px-3">Higher income per adult makes buying, insuring, and fueling a second car easier (levelled off so millionaire outliers do not skew the scale).</td>
                    </tr>
                    <tr>
                      <td className="py-2 px-3 font-semibold">6. Share of households spending 30%+ of income on housing</td>
                      <td className="py-2 px-3 font-mono tabular-nums text-[#89231D] dark:text-[#F9D41B] font-bold">−6%</td>
                      <td className="py-2 px-3">When rent or mortgage payments take a big bite out of paycheques, less money is left to own multiple cars.</td>
                    </tr>
                    <tr>
                      <td className="py-2 px-3 font-semibold">7. Share of workers riding to work as a passenger</td>
                      <td className="py-2 px-3 font-mono tabular-nums text-[#89231D] dark:text-[#F9D41B] font-bold">−4%</td>
                      <td className="py-2 px-3">Shows two adults are sharing one car rather than driving two separate vehicles.</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <p className="max-w-[74ch] text-xs sm:text-sm text-[#0E2730] dark:text-[#ECEFF0] leading-relaxed">
                A score of <strong className="font-mono tabular-nums">0</strong> corresponds to <strong className="font-mono tabular-nums">0.30 cars per adult</strong> (dense downtown high-rise towers), and a score of <strong className="font-mono tabular-nums">100</strong> corresponds to <strong className="font-mono tabular-nums">1.05 cars per adult</strong> (outer car-oriented suburbs). Multiplying cars per adult by the number of residents aged 15 and older gives the estimated neighbourhood vehicle total, and dividing by occupied homes gives estimated cars per household.
              </p>
            </div>

            {/* Step 3 */}
            <div className="p-4 sm:p-5 rounded-md bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#DDE3E6] dark:border-[#1F4480] space-y-3">
              <h3 className="font-display text-[1.15rem] sm:text-[1.35rem] leading-[1.2] font-bold text-[#0E2730] dark:text-white">
                Step 3: Count Garages &amp; Basement or Garden Suites
              </h3>
              <div className="max-w-[74ch] space-y-2.5 text-xs sm:text-sm text-[#0E2730] dark:text-[#ECEFF0] leading-relaxed">
                <p>
                  We check every residential property tax account in Edmonton, keeping only real living units larger than <strong className="font-mono tabular-nums">30 m²</strong> (about 323 sq. ft.) and neighbourhoods with at least <strong className="font-mono tabular-nums">50 residential lots</strong>
                  {garageSuiteModel ? (
                    <>
                      {' '}
                      (<strong className="font-mono tabular-nums">{garageSuiteModel.includedCount}</strong> residential neighbourhoods included;{' '}
                      <strong className="font-mono tabular-nums">{garageSuiteModel.excludedMunicipalCount}</strong> industrial or small tracts excluded).
                    </>
                  ) : (
                    '.'
                  )}
                </p>
                <p>
                  Why filter out units 30 m² and smaller? In many Edmonton condo buildings, each underground parking stall or storage locker has its own separate property tax title. Removing those tiny non-living units ensures we only count actual homes.
                </p>
                <p>
                  For each neighbourhood, we count how many homes have a garage, how many have a legal secondary suite (basement, garden, or garage suite), and how many suites sit on a lot <strong>with no garage at all</strong>. Because a lot with a main house and a basement suite holds two separate households, we also compare total households (main homes + suites) against the number of garages.
                </p>
              </div>
            </div>

            {/* Step 4 */}
            <div className="p-4 sm:p-5 rounded-md bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#DDE3E6] dark:border-[#1F4480] space-y-3">
              <h3 className="font-display text-[1.15rem] sm:text-[1.35rem] leading-[1.2] font-bold text-[#0E2730] dark:text-white">
                Step 4: Compare Cars Against Off-Street &amp; Curb Spaces
              </h3>
              <div className="max-w-[74ch] space-y-2.5 text-xs sm:text-sm text-[#0E2730] dark:text-[#ECEFF0] leading-relaxed">
                <p>
                  Finally, we subtract the cars that reasonably fit inside private garages, front driveways, and apartment underground parkades from the neighbourhood’s total vehicles, and add spillover from un-garaged secondary suites.
                </p>
                <p>
                  We compare those remaining street-parked cars against the neighbourhood’s realistic (<span className="font-mono tabular-nums">10.5 m</span>) legal curb spaces in both <strong>Summer</strong> and <strong>Winter</strong>. Depending on how full the curb gets and what is causing the crunch (suites without garages, narrow winter roads, driveway curb cuts, or commuter spillover), the tool groups the neighbourhood into one of four plain pressure levels — from <em>Surplus Curb Capacity</em> up to <em>Acute Curb Deficit</em> — and recommends matching solutions.
                </p>
              </div>
            </div>
          </section>

          {/* CHAPTER 04: ASSUMPTIONS & WHY WE MADE THEM */}
          <section
            id="assumptions-and-why"
            className="bg-white dark:bg-[#193A5A] border border-[#DDE3E6] dark:border-[#1F4480] rounded-lg p-5 sm:p-7 space-y-5"
          >
            <div className="flex items-baseline gap-2.5">
              <span className="font-mono tabular-nums text-sm font-bold text-[#005087] dark:text-[#7DD3FC]">
                04
              </span>
              <h2 className="font-display text-[1.4rem] sm:text-[1.6rem] leading-[1.2] font-bold text-[#0E2730] dark:text-white">
                What Assumptions Were Made &amp; Why
              </h2>
            </div>

            <div className="max-w-[74ch] space-y-3 text-sm sm:text-base text-[#0E2730] dark:text-[#ECEFF0] leading-relaxed">
              <p>
                Whenever public records do not measure something directly — like how far apart drivers park on an unmarked street, or how wide snowbanks get in January — we have to make sensible, transparent assumptions.
              </p>
              <p>
                Our guiding rule is simple: <strong>it is better to be slightly cautious than to promise parking spaces that do not actually work on the street.</strong> You can also test your own numbers anytime using the sliders on the{' '}
                <button
                  type="button"
                  onClick={onJumpToMap}
                  className="font-semibold text-[#005087] dark:text-[#7DD3FC] underline hover:no-underline cursor-pointer"
                >
                  Street Map
                </button>
                .
              </p>
            </div>

            <div className="overflow-x-auto border border-[#DDE3E6] dark:border-[#1F4480] rounded-md">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="bg-[#F4F2F1] dark:bg-[#0E2730] border-b border-[#DDE3E6] dark:border-[#1F4480] text-[#193A5A] dark:text-[#D3ECEF]">
                    <th className="py-2.5 px-3.5 font-bold w-[20%]">Topic</th>
                    <th className="py-2.5 px-3.5 font-bold w-[22%]">Assumption Used</th>
                    <th className="py-2.5 px-3.5 font-bold w-[31%]">Why We Made It</th>
                    <th className="py-2.5 px-3.5 font-bold w-[27%]">Bylaw, City Scan or Study Support</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DDE3E6] dark:divide-[#1F4480]">
                  {CORE_ASSUMPTIONS.map((item) => (
                    <tr key={item.topic} className="align-top">
                      <td className="py-3.5 px-3.5 font-bold text-[#0E2730] dark:text-white">
                        {item.topic}
                      </td>
                      <td className="py-3.5 px-3.5 font-mono tabular-nums text-xs font-semibold text-[#005087] dark:text-[#7DD3FC]">
                        {item.assumptionUsed}
                      </td>
                      <td className="py-3.5 px-3.5 text-[#0E2730] dark:text-[#ECEFF0] leading-relaxed">
                        {item.whyWeMadeIt}
                      </td>
                      <td className="py-3.5 px-3.5 text-[#193A5A] dark:text-[#D3ECEF] leading-relaxed">
                        {item.howItIsSupported}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* CHAPTER 05: RESEARCH & OTHER CITIES */}
          <section
            id="other-cities-and-research"
            className="bg-white dark:bg-[#193A5A] border border-[#DDE3E6] dark:border-[#1F4480] rounded-lg p-5 sm:p-7 space-y-5"
          >
            <div className="flex items-baseline gap-2.5">
              <span className="font-mono tabular-nums text-sm font-bold text-[#005087] dark:text-[#7DD3FC]">
                05
              </span>
              <h2 className="font-display text-[1.4rem] sm:text-[1.6rem] leading-[1.2] font-bold text-[#0E2730] dark:text-white">
                How Other Cities &amp; Studies Back This Up
              </h2>
            </div>

            <p className="max-w-[74ch] text-sm sm:text-base text-[#0E2730] dark:text-[#ECEFF0] leading-relaxed">
              None of these challenges are unique to one Edmonton block. Before choosing our rules and mitigation ideas, we looked at how Edmonton and peer Canadian winter and infill cities measure curb space, manage secondary suites, and keep winter streets passable, alongside well-known parking studies.
            </p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {JURISDICTIONAL_SCANS.map((scan) => (
                <div
                  key={scan.cityOrSource}
                  className="p-4 sm:p-5 rounded-md bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#DDE3E6] dark:border-[#1F4480] flex flex-col justify-between space-y-3"
                >
                  <div className="space-y-1.5">
                    <div className="font-bold text-base text-[#0E2730] dark:text-white">
                      {scan.cityOrSource}
                    </div>
                    <div className="text-xs font-semibold text-[#005087] dark:text-[#7DD3FC]">
                      {scan.regionLabel}
                    </div>
                    <p className="text-xs sm:text-sm text-[#0E2730] dark:text-[#ECEFF0] leading-relaxed pt-1">
                      {scan.whatTheyDo}
                    </p>
                  </div>
                  <div className="pt-2.5 border-t border-[#DDE3E6] dark:border-[#1F4480] text-xs text-[#193A5A] dark:text-[#D3ECEF] leading-relaxed">
                    <strong className="text-[#0E2730] dark:text-white">How it supports this tool:</strong>{' '}
                    {scan.howItSupportsOurTool}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* CHAPTER 06: HONEST LIMITS & HOW TO TEST YOUR BLOCK */}
          <section
            id="limits-and-tips"
            className="bg-white dark:bg-[#193A5A] border border-[#DDE3E6] dark:border-[#1F4480] rounded-lg p-5 sm:p-7 space-y-5"
          >
            <div className="flex items-baseline gap-2.5">
              <span className="font-mono tabular-nums text-sm font-bold text-[#005087] dark:text-[#7DD3FC]">
                06
              </span>
              <h2 className="font-display text-[1.4rem] sm:text-[1.6rem] leading-[1.2] font-bold text-[#0E2730] dark:text-white">
                What the Data Cannot See (And How You Can Fine-Tune It)
              </h2>
            </div>

            <p className="max-w-[74ch] text-sm sm:text-base text-[#0E2730] dark:text-[#ECEFF0] leading-relaxed">
              Good planning starts with being honest about what open data can and cannot measure from a desk. Keep these four everyday limits in mind when looking at any block or neighbourhood:
            </p>

            <div className="divide-y divide-[#DDE3E6] dark:divide-[#1F4480] border border-[#DDE3E6] dark:border-[#1F4480] rounded-md">
              <div className="p-4 space-y-1">
                <div className="font-bold text-sm text-[#0E2730] dark:text-white">
                  1. Garages used for storage, workshops, or home gyms
                </div>
                <p className="text-xs sm:text-sm text-[#193A5A] dark:text-[#D3ECEF] leading-relaxed">
                  Property tax records tell us whether a lot has a garage, not whether a car actually parks inside it every night. Even though our off-street math leaves room for some garages not holding two cars, blocks where many garages are used for storage will see extra cars on the street.
                </p>
              </div>

              <div className="p-4 space-y-1">
                <div className="font-bold text-sm text-[#0E2730] dark:text-white">
                  2. Unpermitted basement suites and shared rooming houses
                </div>
                <p className="text-xs sm:text-sm text-[#193A5A] dark:text-[#D3ECEF] leading-relaxed">
                  City assessment and permit files track legal secondary suites. In neighbourhoods near universities, colleges, or major hospitals, informal shared houses or older unpermitted suites can add extra vehicles beyond official records.
                </p>
              </div>

              <div className="p-4 space-y-1">
                <div className="font-bold text-sm text-[#0E2730] dark:text-white">
                  3. Visitors, shoppers, hospitals, and LRT park-and-ride spillover
                </div>
                <p className="text-xs sm:text-sm text-[#193A5A] dark:text-[#D3ECEF] leading-relaxed">
                  Census numbers count people who live in the neighbourhood. Daytime parking near hospitals, schools, main-street restaurants, or LRT stations often comes from people visiting from elsewhere in the city. That is why time-limited 2-hour daytime zones or residential permits are recommended when busy destinations sit nearby.
                </p>
              </div>

              <div className="p-4 space-y-1">
                <div className="font-bold text-sm text-[#0E2730] dark:text-white">
                  4. Exact private driveway widths and newly installed signs
                </div>
                <p className="text-xs sm:text-sm text-[#193A5A] dark:text-[#D3ECEF] leading-relaxed">
                  Where City maps do not trace every private driveway edge, our street solver spaces out typical residential driveways along front-drive blocks. Before making permanent sign changes on a specific block, a quick walk down the street is always the best final check.
                </p>
              </div>
            </div>

            {/* Action Callout Footer */}
            <div className="methodology-no-print p-4 rounded-md bg-[#F4F2F1] dark:bg-[#0E2730] border border-[#DDE3E6] dark:border-[#1F4480] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div className="space-y-1">
                <div className="font-bold text-sm text-[#0E2730] dark:text-white">
                  Want to test a custom driveway, hydrant, or winter snow width on your own street?
                </div>
                <p className="text-xs text-[#193A5A] dark:text-[#D3ECEF]">
                  Open the Map Explorer to adjust any distance slider, toggle Summer vs. Winter, or drop custom restriction pins right onto your block.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={onJumpToMap}
                  className="min-h-[40px] px-4 py-2 inline-flex items-center gap-1.5 text-xs font-semibold rounded-md bg-[#005087] hover:bg-[#0071AD] text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span>Explore Your Street</span>
                  <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                </button>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
