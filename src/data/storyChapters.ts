/**
 * ============================================================
 * FILE: src/data/storyChapters.ts
 * PURPOSE:
 *   Zero-React static metadata for the six landing-page "Cape Town Layer by
 *   Layer" spatial story chapters. Decoupled from SpatialStorySection.tsx so
 *   Node CLI drift verifiers and offline tests can import chapter definitions
 *   without pulling React, motion/react, react-router, or lucide-react.
 *
 * RESPONSIBILITIES:
 *   - Export StoryCameraState, StoryChapterIconKey, StoryChapterData types
 *   - Export STORY_CHAPTER_DATA with verified EPSG:4326 [lng, lat] centers
 *     and CURATED_OPEN_DATASETS deep-link IDs
 *
 * ARCHITECTURE ROLE:
 *   Pure data module consumed by src/components/landing/SpatialStorySection.tsx
 *   (which attaches lucide-react Icon components) and
 *   scripts/verify-open-data-catalog.ts (Node CLI drift verifier).
 *
 * KEY ELEMENTS:
 *   - StoryCameraState
 *   - StoryChapterIconKey
 *   - StoryChapterData
 *   - STORY_CHAPTER_DATA (6 chapters)
 *
 * DEPENDENCIES:
 *   - None (zero external or DOM/React dependencies)
 *
 * DATA FLOW:
 *   Input:  none (static authored chapter catalog)
 *   Output: Readonly array of chapter metadata records
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Extracted from src/components/landing/SpatialStorySection.tsx
 *     so scripts/verify-open-data-catalog.ts runs cleanly under Node without
 *     React JSX runtime dependencies.
 * ============================================================
 */

export interface StoryCameraState {
  id: string;
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
}

export type StoryChapterIconKey =
  | 'bus'
  | 'building-2'
  | 'briefcase'
  | 'shield-alert'
  | 'droplets'
  | 'map';

export interface StoryChapterData extends StoryCameraState {
  label: string;
  heading: string;
  category: string;
  description: string;
  sourceNote: string;
  limitationNote: string;
  /** Verified Open Data catalog ID in CURATED_OPEN_DATASETS for /app/map?dataset= deep links. */
  datasetId: string;
  iconKey: StoryChapterIconKey;
}

export const STORY_CHAPTER_DATA: readonly StoryChapterData[] = [
  {
    id: 'transport',
    label: 'Transport & Rail',
    category: 'Infrastructure',
    iconKey: 'bus',
    heading: 'CBD Transport Nexus',
    description:
      'Rail corridors, MyCiTi trunk routes, and the N2 freeway converge near the Central Station. The CapeWise buffer engine rings fixed distances around any selected erf to report intersecting transport infrastructure.',
    sourceNote: 'City of Cape Town Open Data · Transport & Urban Mobility',
    limitationNote: 'Evaluates mapped spatial assets; live vehicle telemetry is not connected.',
    datasetId: 'cct-myciti-stations',
    center: [18.4241, -33.9249],
    zoom: 14,
    pitch: 60,
    bearing: 0,
  },
  {
    id: 'health-education',
    label: 'Health & Education',
    category: 'Social Facilities',
    iconKey: 'building-2',
    heading: 'Hospital & Tertiary Corridor',
    description:
      "Groote Schuur, the Red Cross Children's Hospital, and the University of Cape Town anchor this southern corridor. Evaluates catchment radius and accessibility to civic amenities.",
    sourceNote: 'Western Cape Government & CoCT Social Infrastructure',
    limitationNote:
      'Catchment analysis reports assets within buffer; walkability scores reflect spatial proximity.',
    datasetId: 'cct-health-facilities',
    center: [18.4557, -33.941],
    zoom: 13,
    pitch: 58,
    bearing: 45,
  },
  {
    id: 'zoning',
    label: 'Zoning & Land Use',
    category: 'Planning Bylaw',
    iconKey: 'briefcase',
    heading: 'Mixed-Use Zoning Corridor',
    description:
      'Covers City of Cape Town Municipal Planning By-Law schemes (MU, GB1, GR1, SR2, GN1). CapeWise screens proposed site uses against codified primary rights and development envelopes.',
    sourceNote: 'City of Cape Town Development Management Scheme (DMS)',
    limitationNote:
      'Pre-feasibility screening only; does not replace formal land-use application or surveyor general lodgement.',
    datasetId: 'cct-zoning-dms',
    center: [18.4721, -34.0531],
    zoom: 13,
    pitch: 55,
    bearing: -30,
  },
  {
    id: 'environment',
    label: 'Environment & Flood',
    category: 'Environmental Risk',
    iconKey: 'shield-alert',
    heading: 'Coastal Flood & Setback Belt',
    description:
      'Atlantic seaboard coastal overlay, storm surge setback lines, and stormwater catchments critical for property due diligence and insurance risk assessment.',
    sourceNote: 'CoCT Catchment Stormwater & Coastal Management',
    limitationNote:
      'Advisory screening against documented environmental layers; not a statutory flood certificate.',
    datasetId: 'cct-wetlands',
    center: [18.3775, -33.9055],
    zoom: 12,
    pitch: 50,
    bearing: -75,
  },
  {
    id: 'water',
    label: 'Water & Catchment',
    category: 'Hydrology',
    iconKey: 'droplets',
    heading: 'Mountain Catchment Belt',
    description:
      'Table Mountain water catchments and sub-surface aquifers feeding the Peninsula network. Evaluates ecological buffer zones and municipal infrastructure proximity.',
    sourceNote: 'Department of Water and Sanitation & CoCT Water Services',
    limitationNote: 'Rate and utility figures model base service tariffs from published tariff bands.',
    datasetId: 'cct-wetlands',
    center: [18.4184, -33.9628],
    zoom: 11.5,
    pitch: 48,
    bearing: 30,
  },
  {
    id: 'cadastre',
    label: 'Cadastral Fabric',
    category: 'Land Registry',
    iconKey: 'map',
    heading: 'Cadastral Fabric & Urban Extent',
    description:
      'Official surveyor-general erf boundaries and registered land parcel extents across the Western Cape. Provides accurate spatial boundary matching and parcel indexing.',
    sourceNote: 'Chief Surveyor General & CoCT Spatial Cadastre',
    limitationNote:
      'Displays current published spatial records; legal conveyancing requires deed office confirmation.',
    datasetId: 'cct-land-parcels',
    center: [18.4241, -33.9249],
    zoom: 15,
    pitch: 62,
    bearing: 0,
  },
];
