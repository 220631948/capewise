/**
 * ============================================================
 * FILE: src/components/partners/partnerVerticals.ts
 * PURPOSE:
 *   Canonical domain metadata and workflow definitions for CapeWise's
 *   three public B2B vertical partner pages: Estate Agencies, Conveyancers,
 *   and Town Planners.
 *
 * RESPONSIBILITIES:
 *   - Provide unique route metadata (title, description) per vertical
 *   - Define truthful, repository-substantiated workflows and deliverables
 *   - Provide default white-label preview presets and /pilot pre-fill params
 *   - Keep all municipal, zoning, and statutory statements explicitly advisory
 *
 * ARCHITECTURE ROLE:
 *   Pure data module consumed by PartnerVerticalPage, PartnersHubPage,
 *   and PartnerVerticalLayout.
 *
 * KEY ELEMENTS:
 *   - PartnerVerticalSlug, PartnerVerticalConfig
 *   - PARTNER_VERTICALS, PARTNER_VERTICAL_LIST
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial B2B vertical partner configuration.
 * ============================================================
 */

export type PartnerVerticalSlug = 'estate-agencies' | 'conveyancers' | 'town-planners';

export interface PartnerWorkflowStep {
  step: string;
  title: string;
  detail: string;
}

export interface PartnerVerticalConfig {
  slug: PartnerVerticalSlug;
  path: `/partners/${PartnerVerticalSlug}`;
  navLabel: string;
  shortTitle: string;
  eyebrow: string;
  metaTitle: string;
  metaDescription: string;
  headline: string;
  subheadline: string;
  heroBadge: string;
  audienceSummary: string;
  previewDefaultAgency: string;
  previewDefaultAccent: 'indigo' | 'teal' | 'emerald' | 'slate';
  previewSampleSuffix: string;
  previewDefaultFilename: string;
  previewDocumentLabel: string;
  deliverablesHeading: string;
  deliverables: readonly string[];
  workflowSteps: readonly PartnerWorkflowStep[];
  advisoryNote: string;
  pilotIntent: 'white_label_enterprise' | 'partner_program';
  pilotSource: string;
  pilotCtaLabel: string;
}

export const PARTNER_VERTICALS: Readonly<Record<PartnerVerticalSlug, PartnerVerticalConfig>> = {
  'estate-agencies': {
    slug: 'estate-agencies',
    path: '/partners/estate-agencies',
    navLabel: 'Estate Agencies',
    shortTitle: 'Estate Agencies & Brokerages',
    eyebrow: 'Cape Town Estate Agencies',
    metaTitle: 'CapeWise for Estate Agencies — White-Label Disclosure Packs',
    metaDescription:
      'Produce agency-branded Cape Town property dossiers to support PPRA Section 67 disclosure packs, zoning context, and advisory municipal rates.',
    headline: 'Agency-branded property packs for every Cape Town listing.',
    subheadline:
      'Equip agents with structured cadastral, zoning, and advisory rates context to support PPRA Section 67 mandatory disclosure packs — exported with your brokerage identity on Enterprise.',
    heroBadge: 'PPRA Section 67 Disclosure Packs',
    audienceSummary:
      'For principals, branch managers, and listing agents preparing transparent buyer packs across City of Cape Town suburbs.',
    previewDefaultAgency: 'Atlantic Seaboard Realty',
    previewDefaultAccent: 'indigo',
    previewSampleSuffix: 'Erf_1042_Sea_Point_Disclosure_Pack.pdf',
    previewDefaultFilename: 'CapeWise_Erf_1042_Sea_Point_Disclosure_Pack.pdf',
    previewDocumentLabel: 'Listing Disclosure & Cadastral Pack',
    deliverablesHeading: 'What your agents deliver on every mandate',
    deliverables: [
      'Structured parcel extent, DMS 2015 zoning code, and suburb context to support PPRA Section 67 mandatory disclosure workflows',
      'Enterprise white-label PDF headers, corporate accent colours, monogram badges, and agency-prefixed export filenames',
      'Advisory municipal rates modelling from the FY2025 band table alongside valuation roll summaries',
      'Public /verify report seal lookup so buyers, sellers, and bond originators can check the report content fingerprint',
    ],
    workflowSteps: [
      {
        step: '01',
        title: 'Look up the mandate erf',
        detail:
          'Search any City of Cape Town erf number or street address with suburb disambiguation before the listing appointment.',
      },
      {
        step: '02',
        title: 'Attach disclosure & zoning context',
        detail:
          'Review advisory zoning parameters, environmental overlay flags where layers exist, and indicative monthly municipal rates.',
      },
      {
        step: '03',
        title: 'Export under your brokerage brand',
        detail:
          'Generate client-ready PDF packs with your Enterprise workspace branding and a verifiable SHA-256 report data fingerprint.',
      },
    ],
    advisoryNote:
      'CapeWise outputs are advisory screening aids and do not replace legal advice, formal municipal rates clearance certificates, or a seller-signed PPRA Section 67 disclosure form. CapeWise is independent and not endorsed by the City of Cape Town or the Surveyor-General.',
    pilotIntent: 'white_label_enterprise',
    pilotSource: 'partner_estate_agencies',
    pilotCtaLabel: 'Request agency white-label pilot',
  },
  conveyancers: {
    slug: 'conveyancers',
    path: '/partners/conveyancers',
    navLabel: 'Conveyancers',
    shortTitle: 'Conveyancers & Property Law Firms',
    eyebrow: 'Conveyancers & Legal Teams',
    metaTitle: 'CapeWise for Conveyancers — Traceable Due Diligence & Seals',
    metaDescription:
      'Assemble traceable Cape Town due diligence packs with source provenance, SHA-256 report content fingerprints, public /verify seal checks, and multi-seat firm workspaces.',
    headline: 'Traceable due diligence trails with verifiable report fingerprints.',
    subheadline:
      'Give conveyancing attorneys and paralegals source-attributed cadastral records, preflight checks, and SHA-256 report content fingerprints verifiable at /verify.',
    heroBadge: 'SHA-256 Content Fingerprint & /verify',
    audienceSummary:
      'For conveyancing practices, property attorneys, and transfer teams assembling reviewable pre-transfer evidence packs.',
    previewDefaultAgency: 'Peninsula Conveyancing Inc.',
    previewDefaultAccent: 'slate',
    previewSampleSuffix: 'Erf_1928_Camps_Bay_Due_Diligence.pdf',
    previewDefaultFilename: 'CapeWise_Erf_1928_Camps_Bay_Due_Diligence.pdf',
    previewDocumentLabel: 'Pre-Transfer Due Diligence Pack',
    deliverablesHeading: 'Built for reviewable legal due diligence',
    deliverables: [
      'Source-attributed cadastral and deed trail references where licensed data sources are connected, clearly flagging missing fields',
      'Report preflight checks and SHA-256 content fingerprints over the structured report data, verifiable publicly at /verify',
      'Multi-seat workspace access with role permissions and firm-scoped project libraries for transfer files',
      'Enterprise white-label PDF covers and custom legal disclaimer footers for client-facing diligence packs',
    ],
    workflowSteps: [
      {
        step: '01',
        title: 'Run pre-transfer parcel screening',
        detail:
          'Pull parcel boundaries, zoning scheme classifications, and general plan diagram reference layers into a single matter workspace.',
      },
      {
        step: '02',
        title: 'Verify source trail & preflight',
        detail:
          'Inspect source attribution on every field before export so gaps are surfaced plainly rather than hidden.',
      },
      {
        step: '03',
        title: 'Share verifiable diligence packs',
        detail:
          'Export branded PDF packs carrying a SHA-256 content fingerprint of the report data that counterparties can inspect at /verify.',
      },
    ],
    advisoryNote:
      'SHA-256 fingerprints cover the structured report data at export time so two exports from the same record can be compared; they do not certify delivered PDF bytes, replace official Deeds Office searches, or imply City of Cape Town or Surveyor-General endorsement.',
    pilotIntent: 'partner_program',
    pilotSource: 'partner_conveyancers',
    pilotCtaLabel: 'Request conveyancing firm pilot',
  },
  'town-planners': {
    slug: 'town-planners',
    path: '/partners/town-planners',
    navLabel: 'Town Planners',
    shortTitle: 'Town Planners & GIS Consultancies',
    eyebrow: 'Town Planners & Spatial Analysts',
    metaTitle: 'CapeWise for Town Planners — GeoJSON, ArcGIS REST & DMS Screening',
    metaDescription:
      'Screen Cape Town parcels with custom GeoJSON imports, proxied ArcGIS REST layers, DMS 2015 zoning envelopes, and white-label client feasibility reports.',
    headline: 'Custom GeoJSON and ArcGIS REST screening over Cape Town cadastre.',
    subheadline:
      'Combine your consultancy layers with City of Cape Town open geodata, client-side Turf.js buffers, and DMS 2015 envelope screening — then hand clients branded feasibility reports.',
    heroBadge: 'GeoJSON & ArcGIS REST Screening',
    audienceSummary:
      'For town planning consultancies, urban designers, and GIS specialists screening rezoning, departure, and consolidation sites.',
    previewDefaultAgency: 'Table Bay Planning Studio',
    previewDefaultAccent: 'teal',
    previewSampleSuffix: 'Erf_2045_Gardens_Planning_Screening.pdf',
    previewDefaultFilename: 'CapeWise_Erf_2045_Gardens_Planning_Screening.pdf',
    previewDocumentLabel: 'Zoning & Spatial Screening Report',
    deliverablesHeading: 'Spatial screening built for planning practices',
    deliverables: [
      'Bring-your-own GeoJSON imports with dynamic styling alongside server-proxied ArcGIS REST feature layers',
      'DMS 2015 zoning envelope and Section 42 departure screening for supported scheme codes (SR1, SR2, GB1, GB5, MU1, MU3), with explicit advisory fallbacks',
      'EPSG:4326 (WGS84) coordinate interchange with partial Hartebeesthoek94 Lo19/Lo27 support — always verify a known control point before relying on a transform',
      'Enterprise white-label PDF feasibility packs and multi-seat team workspaces for collaborative site reviews',
    ],
    workflowSteps: [
      {
        step: '01',
        title: 'Overlay your spatial datasets',
        detail:
          'Import custom GeoJSON files or connect proxied ArcGIS REST services directly over Cape Town cadastral and zoning layers.',
      },
      {
        step: '02',
        title: 'Screen envelopes & departures',
        detail:
          'Run client-side Turf.js buffers, parcel assembly checks, and advisory DMS 2015 bulk and setback screening.',
      },
      {
        step: '03',
        title: 'Deliver branded client dossiers',
        detail:
          'Export client-billable PDF screening reports under your consultancy identity with public /verify seal references.',
      },
    ],
    advisoryNote:
      'DMS 2015 planning tables cover a subset of scheme codes and fall back to default parameters where unmapped; treat all envelopes and Hartebeesthoek94 transforms as advisory screening aids and verify against official municipal records. Independent of the City of Cape Town and the Surveyor-General.',
    pilotIntent: 'partner_program',
    pilotSource: 'partner_town_planners',
    pilotCtaLabel: 'Request planning consultancy pilot',
  },
};

export const PARTNER_VERTICAL_LIST: readonly PartnerVerticalConfig[] = [
  PARTNER_VERTICALS['estate-agencies'],
  PARTNER_VERTICALS['conveyancers'],
  PARTNER_VERTICALS['town-planners'],
];
