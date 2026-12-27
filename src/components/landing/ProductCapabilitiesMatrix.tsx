/**
 * ============================================================
 * FILE: src/components/landing/ProductCapabilitiesMatrix.tsx
 * PURPOSE:
 *   Comprehensive capability and product feature matrix for the CapeWise
 *   landing page. Maps out the full architecture and feature inventory across
 *   cadastral, zoning, municipal rates, environmental, geoprocessing,
 *   collaboration, security, and AI agent domains.
 *
 * RESPONSIBILITIES:
 *   - Render domain-filtered capability matrix covering all CW-* feature codes
 *   - Display verified implementation statuses (Production, Beta, Planned)
 *   - Provide technical standards metadata (DMS 2015, EPSG:4326, Turf.js)
 *   - Ensure full WCAG 2.2 AA accessibility and keyboard navigation
 *
 * ARCHITECTURE ROLE:
 *   Marketing landing component mounted in src/pages/Landing.tsx.
 *   Provides deep technical and specification transparency for enterprise evaluators.
 *
 * KEY ELEMENTS:
 *   - ProductCapabilitiesMatrix (exported React.FC)
 *   - CAPABILITY_DOMAINS and FEATURE_SPECS data structures
 *
 * DEPENDENCIES:
 *   - react, motion/react (motion, AnimatePresence, useReducedMotion)
 *   - lucide-react icons
 *   - @/components/landing/spatial/SpatialPrimitives (GeoBadge, SpatialSectionHeader)
 *   - @/components/landing/spatial/SpatialCard (SpatialCard)
 *
 * DATA FLOW:
 *   Input: Selected domain filter from user interaction
 *   Output: Rendered grid of feature specification cards with technical tags
 *
 * CHANGE NOTES:
 *   - 2026-10-17: Created as part of the landing page comprehensive product overhaul.
 *   - Design tokens only (surface-950, primary-500, state tokens).
 *   - Strictly obeys AGENTS.md §5 and §18.10 governance rules.
 *   - 2026-12-27: Wired domain filter tablist and feature grid panel to useTablistNavigation
 *     for roving tabIndex, Arrow/Home/End focus navigation, and role="tabpanel" linkage.
 *
 * AI AGENT NOTES:
 *   - No hardcoded municipal rate percentages outside SpatialComputationService.
 *   - Keep governance markers out of rendered UI copy.
 * ============================================================
 */

import React, { useState } from "react";
import { motion, AnimatePresence, useReducedMotion } from "motion/react";
import {
  Layers,
  Building,
  FileSpreadsheet,
  ShieldAlert,
  Compass,
  Kanban,
  Lock,
  Bot,
  CheckCircle,
  Clock,
  Sparkles,
  Search,
} from "lucide-react";
import {
  SpatialSectionHeader,
} from "@/components/landing/spatial/SpatialPrimitives";
import { SpatialCard } from "@/components/landing/spatial/SpatialCard";
import { useTablistNavigation } from "@/hooks/useTablistNavigation";

export interface FeatureSpec {
  code: string;
  domainId: string;
  domainName: string;
  title: string;
  status: "PRODUCTION" | "BETA" | "PLANNED";
  technicalBasis: string;
  description: string;
  highlights: string[];
}

export const CAPABILITY_DOMAINS = [
  { id: "all", name: "All Capabilities", icon: Layers },
  { id: "cadastre", name: "Cadastre & Erf", icon: Search },
  { id: "planning", name: "Zoning & DMS 2015", icon: Building },
  { id: "valuation", name: "Municipal Rates", icon: FileSpreadsheet },
  { id: "environmental", name: "Environmental & Hazard", icon: ShieldAlert },
  { id: "geoprocessing", name: "Geoprocessing & GIS", icon: Compass },
  { id: "deals", name: "Deals & Due Diligence", icon: Kanban },
  { id: "security", name: "Tenancy & Security", icon: Lock },
  { id: "agent", name: "Autonomous Spatial AI", icon: Bot },
];

export const FEATURE_SPECS: FeatureSpec[] = [
  // Cadastre & Parcel Intelligence
  {
    code: "CW-PAR-001",
    domainId: "cadastre",
    domainName: "Cadastre & Erf",
    title: "Erf / Parcel Cadastral Search Engine",
    status: "PRODUCTION",
    technicalBasis: "Esri REST FeatureServer + Algolia / Express Search",
    description:
      "Instant lookup across City of Cape Town cadastre parcels with address, SG26 code, and suburb prefix autocomplete.",
    highlights: [
      "Full 26-digit SG key parsing",
      "Allotment area resolution",
    ],
  },
  {
    code: "CW-PAR-002",
    domainId: "cadastre",
    domainName: "Cadastre & Erf",
    title: "Comprehensive Parcel Identity & Metadata Card",
    status: "PRODUCTION",
    technicalBasis: "WGS84 WCG Provincial Cadastre & CoCT Open Data",
    description:
      "Standardized property identity surfacing Erf number, allotment area, administrative ward, registered extent in m², and official Surveyor-General linkages.",
    highlights: [
      "Official cadastral boundary geometry",
      "Postal code & ward lookup",
      "Title deed reference linking",
    ],
  },
  {
    code: "CW-PAR-004",
    domainId: "cadastre",
    domainName: "Cadastre & Erf",
    title: "Due Diligence Property Dossier PDF Export",
    status: "BETA",
    technicalBasis: "PDFKit + SHA-256 Payload Content Fingerprint",
    description:
      "Automated compilation of property diligence reports combining cadastral boundaries, zoning parameters, and rates calculations with verifiable content hashing.",
    highlights: [
      "Structured executive PDF layout",
      "Layer attribution records",
      "Cryptographic payload hash",
    ],
  },

  // Planning & DMS 2015 Schemes
  {
    code: "CW-PLN-001",
    domainId: "planning",
    domainName: "Zoning & DMS 2015",
    title: "Development Management Scheme 2015 Base Zone Engine",
    status: "PRODUCTION",
    technicalBasis: "CoCT DMS 2015 Statutory Rules Matrix",
    description:
      "Deterministic parameter evaluation for Single Residential (SR1/SR2), General Residential (GR1-GR6), General Business (GB1-GB7), Mixed Use (MU1-MU3), and Industrial zones.",
    highlights: [
      "23 base zones modeled (CoCT DMS 2015)",
      "Primary & additional use rights",
      "Consent use qualification checks",
    ],
  },
  {
    code: "CW-PLN-002",
    domainId: "planning",
    domainName: "Zoning & DMS 2015",
    title: "3D Development Bulk & Massing Envelope",
    status: "PRODUCTION",
    technicalBasis: "Turf.js Polygon Extrusion + MapLibre 3D",
    description:
      "Interactive calculation of maximum Floor Area Ratio (FAR), building coverage percentage, street and common boundary setbacks, and maximum height ceilings.",
    highlights: [
      "Floor Area Ratio (FAR) calculations",
      "Boundary building line stepping rules",
      "Interactive 3D massing preview",
    ],
  },
  {
    code: "CW-PLN-004",
    domainId: "planning",
    domainName: "Zoning & DMS 2015",
    title: "Rezoning & Statutory Departure Screening Wizard",
    status: "BETA",
    technicalBasis: "Municipal Planning By-Law (Section 35 & 42)",
    description:
      "Automated screening comparing proposed architectural massing against municipal zoning limits (DMS 2015) to identify required land-use departure applications.",
    highlights: [
      "Dimensional variance detection",
      "By-law section cross-referencing",
      "Departure justification framework",
    ],
  },

  // Municipal Valuation & Tariffs
  {
    code: "CW-VAL-001",
    domainId: "valuation",
    domainName: "Municipal Rates",
    title: "City of Cape Town General Valuation Rates Engine",
    status: "PRODUCTION",
    technicalBasis: "CoCT Temporal Sliding-Scale Valuation Band Model",
    description:
      "Municipal rates modeling incorporating FY2024, FY2025, and FY2026 sliding rate factors, residential band-model exclusions (FY2025 table), and commercial sliding ratios.",
    highlights: [
      "Residential rebate threshold model",
      "Commercial tariff calculations",
      "Fixed water & refuse service aggregation",
    ],
  },
  {
    code: "CW-VAL-003",
    domainId: "valuation",
    domainName: "Municipal Rates",
    title: "Comparative Valuation Objection Evidence Studio",
    status: "BETA",
    technicalBasis: "Spatial Proximity Regression + CMA Matrix",
    description:
      "Tools for property appraisers and valuers to compile comparative market evidence and submit formal municipal valuation roll objections.",
    highlights: [
      "Proximity-weighted comparative analysis",
      "Sub-market valuation variance index",
      "Exportable objection dossier format",
    ],
  },

  // Environmental & Catchment Risk
  {
    code: "CW-ENV-001",
    domainId: "environmental",
    domainName: "Environmental & Hazard",
    title: "Catchment Floodlines (1:100-Year Risk Analysis)",
    status: "PRODUCTION",
    technicalBasis: "CoCT Stormwater & Catchment Management GIS",
    description:
      "Spatial intersection analysis identifying 1:100-year catchment floodlines (advisory screening), coastal setback buffers, and low-lying wetland detention areas across the metro.",
    highlights: [
      "Catchment floodline collision check",
      "Low-lying stormwater basin detection",
      "Proximity buffer distance telemetry",
    ],
  },
  {
    code: "CW-ENV-002",
    domainId: "environmental",
    domainName: "Environmental & Hazard",
    title: "National Heritage Resources Act (Section 34) Screening",
    status: "PRODUCTION",
    technicalBasis: "NHRA Act 25 of 1999 + Heritage Western Cape Layer",
    description:
      "Automated age estimation and heritage overlay check flagging structures older than 60 years requiring formal Section 34 demolition or alteration permits.",
    highlights: [
      "60-year structure age threshold check",
      "Heritage Protection Overlay Zones (HPOZ)",
      "Permit requirement warning flags",
    ],
  },
  {
    code: "CW-ENV-003",
    domainId: "environmental",
    domainName: "Environmental & Hazard",
    title: "Cape Town BioNet & Critical Biodiversity Areas",
    status: "PRODUCTION",
    technicalBasis: "City of Cape Town Biodiversity Network Layer",
    description:
      "Screening for Critical Biodiversity Areas (CBA 1/2), Ecological Support Areas (ESA), and national park conservation boundaries.",
    highlights: [
      "BioNet core site collision",
      "Flora & fynbos conservation corridors",
      "Environmental impact pre-screening",
    ],
  },

  // Geoprocessing & Spatial Analysis
  {
    code: "CW-ANL-001",
    domainId: "geoprocessing",
    domainName: "Geoprocessing & GIS",
    title: "Client-Side Turf.js Geodesic Buffering Engine",
    status: "PRODUCTION",
    technicalBasis: "Turf.js Geodesic Polygon Buffers (WGS84)",
    description:
      "High-precision in-browser geodesic buffer calculation for point, line, and polygon features with zero server roundtrip latency.",
    highlights: [
      "Geodesic polygon math (standard WGS84 coordinates)",
      "Radius intersection feature counting",
      "Automated coordinate bounds & zero-point validation",
    ],
  },
  {
    code: "CW-ANL-003",
    domainId: "geoprocessing",
    domainName: "Geoprocessing & GIS",
    title: "Spatial Multi-Criteria Decision Analysis (MCDA)",
    status: "PRODUCTION",
    technicalBasis: "Weighted Overlay Suitability Engine",
    description:
      "Multi-parameter site selection scoring parcels by zoning bulk, transit proximity, slope buildability, and municipal infrastructure servicing capacity.",
    highlights: [
      "Customizable criteria weightings",
      "Normalized composite suitability score",
      "Automated site ranking index",
    ],
  },
  {
    code: "CW-ANL-004",
    domainId: "geoprocessing",
    domainName: "Geoprocessing & GIS",
    title: "STAC Sentinel-2 Satellite Change & NDVI Monitor",
    status: "BETA",
    technicalBasis: "STAC API + Sentinel-2 Surface Reflectance COGs",
    description:
      "10m-resolution multi-spectral satellite imagery processing for Normalized Difference Vegetation Index (NDVI) and urban surface change detection.",
    highlights: [
      "Cloud-optimized GeoTIFF streaming",
      "Historical multi-year reflectance comparison",
      "Open planetary computer ingestion",
    ],
  },

  // Deals CRM & Collaboration
  {
    code: "CW-COL-001",
    domainId: "deals",
    domainName: "Deals & Due Diligence",
    title: "10-Stage Property Acquisition Kanban CRM",
    status: "PRODUCTION",
    technicalBasis: "Real-Time Cloud Sync + Local State Store",
    description:
      "Property transaction CRM mapping prospective sites across 10 stage-gates with diligence task tracking, yield estimates, and team assignment.",
    highlights: [
      "Stage-gate diligence checklist verification",
      "Direct cadastre SG26 data binding",
      "Portfolio financial yield rollups",
    ],
  },
  {
    code: "CW-COL-003",
    domainId: "deals",
    domainName: "Deals & Due Diligence",
    title: "Collaborative Map Annotations & Vector Drawings",
    status: "PRODUCTION",
    technicalBasis: "MapboxDraw + GeoJSON FeatureCollections",
    description:
      "Shared drawing canvas allowing team analysts to trace subdivision layouts, measure road frontages, place spatial notes, and export GeoJSON.",
    highlights: [
      "Polygon, polyline & point annotation",
      "Real-time team synchronization",
      "GeoJSON & KML format export",
    ],
  },

  // Tenancy & Security
  {
    code: "CW-SEC-001",
    domainId: "security",
    domainName: "Tenancy & Security",
    title: "Strict Multi-Tenant Isolation & Role-Based Access",
    status: "PRODUCTION",
    technicalBasis: "Role-Based Access Claims + Server Isolation Rules",
    description:
      "Three-tier role model (Platform Administrator, Workspace Administrator, Property Analyst) with server-enforced workspace isolation and anti-escalation safeguards.",
    highlights: [
      "Zero cross-tenant data leakage",
      "Custom claims auth propagation",
      "Audit trail logging for administrative actions",
    ],
  },
  {
    code: "CW-SEC-002",
    domainId: "security",
    domainName: "Tenancy & Security",
    title: "Client-Side Zero-Knowledge PII Sanitization",
    status: "PRODUCTION",
    technicalBasis: "Client-Side Data Sanitizer & POPIA Compliance",
    description:
      "Automatic redaction of property owner names, identity numbers, and sensitive personal data before any spatial query payload reaches external services or AI.",
    highlights: [
      "POPIA regulatory compliance",
      "Zero private identity storage",
      "Deterministic data anonymization",
    ],
  },

  // Autonomous Spatial AI Agent
  {
    code: "CW-AIX-001",
    domainId: "agent",
    domainName: "Autonomous Spatial AI",
    title: "Pure TypeScript Deterministic DAG Spatial Agent",
    status: "PRODUCTION",
    technicalBasis: "src/agent-core Engine + Gemini 3 Flash Hybrid DAG",
    description:
      "Autonomous spatial analyst executing multi-step GIS workflows (cadastre lookup, zoning validation, floodline buffering) with strict evidence provenance.",
    highlights: [
      "Deterministic slot/regex & DAG planner",
      "3-tier evidence classification (Tier 0/1/2)",
      "Strict zero-fabrication numerical guardrails",
    ],
  },
];

const CAPABILITY_DOMAIN_IDS = CAPABILITY_DOMAINS.map((d) => d.id);

export const ProductCapabilitiesMatrix: React.FC = () => {
  const [selectedDomain, setSelectedDomain] = useState<string>("all");
  const reduceMotion = useReducedMotion();
  const { getTabProps, getPanelProps } = useTablistNavigation({
    tabs: CAPABILITY_DOMAIN_IDS,
    activeTab: selectedDomain,
    onSelect: setSelectedDomain,
    idPrefix: "capabilities-domain",
    sharedPanel: true,
  });

  const filteredFeatures =
    selectedDomain === "all"
      ? FEATURE_SPECS
      : FEATURE_SPECS.filter((f) => f.domainId === selectedDomain);

  return (
    <section
      id="product-capabilities-matrix"
      aria-labelledby="capabilities-heading"
      className="relative z-10 px-4 py-20 sm:px-6 lg:px-8 bg-surface-950 text-white"
    >
      <div className="mx-auto max-w-7xl">
        <SpatialSectionHeader
          id="capabilities-heading"
          eyebrow="Feature Specifications"
          title="Product Capabilities & Specifications"
          subtitle="Explore the complete specification matrix powering CapeWise — geoprocessing algorithms, enterprise security, and spatial AI tools."
        />

        {/* Domain Filter Pills */}
        <div
          role="tablist"
          aria-label="Filter features by domain"
          className="mb-10 flex flex-wrap items-center justify-start gap-2 overflow-x-auto pb-2"
        >
          {CAPABILITY_DOMAINS.map((domain) => {
            const Icon = domain.icon;
            const isSelected = selectedDomain === domain.id;
            return (
              <button
                key={domain.id}
                {...getTabProps(domain.id)}
                className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold tracking-wide transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                  isSelected
                    ? "bg-primary-600 text-white shadow-md shadow-primary-600/30 font-bold"
                    : "border border-surface-50/10 bg-surface-900/60 text-surface-300 hover:bg-surface-800 hover:text-white"
                }`}
              >
                <Icon className={`h-3.5 w-3.5 ${isSelected ? "text-white" : "text-surface-400"}`} aria-hidden="true" />
                <span>{domain.name}</span>
              </button>
            );
          })}
        </div>

        {/* Feature Grid */}
        <motion.div
          layout
          {...getPanelProps()}
          className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3"
        >
          <AnimatePresence>
            {filteredFeatures.map((spec) => {
              const isProduction = spec.status === "PRODUCTION";
              const isBeta = spec.status === "BETA";

              return (
                <motion.div
                  key={spec.code}
                  layout
                  initial={reduceMotion ? false : { opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={reduceMotion ? undefined : { opacity: 0, scale: 0.95 }}
                  transition={{ duration: 0.25 }}
                  className="flex flex-col"
                >
                  <SpatialCard
                    accent={isProduction ? "primary" : isBeta ? "cyan" : "amber"}
                    className="p-6 flex-1 flex flex-col justify-between"
                  >
                    <div>
                      {/* Top Badges */}
                      <div className="mb-3 flex items-center justify-between">
                        <span className="font-mono text-[11px] font-bold tracking-wider text-primary-300">
                          {spec.code}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider border ${
                            isProduction
                              ? "border-accent-emerald-500/40 bg-accent-emerald-500/10 text-accent-emerald-300"
                              : isBeta
                              ? "border-accent-cyan-500/40 bg-accent-cyan-500/10 text-accent-cyan-300"
                              : "border-accent-amber-500/40 bg-accent-amber-500/10 text-accent-amber-300"
                          }`}
                        >
                          {isProduction && <CheckCircle className="h-3 w-3" aria-hidden="true" />}
                          {isBeta && <Sparkles className="h-3 w-3" aria-hidden="true" />}
                          {!isProduction && !isBeta && <Clock className="h-3 w-3" aria-hidden="true" />}
                          <span>{spec.status}</span>
                        </span>
                      </div>

                      {/* Title */}
                      <h3 className="mb-2 font-display text-lg font-bold text-white tracking-tight">
                        {spec.title}
                      </h3>

                      {/* Technical Basis Pill */}
                      <div className="mb-3 text-[11px] font-mono text-surface-200 bg-surface-950/80 rounded-lg px-2.5 py-1.5 border border-surface-50/10 truncate">
                        <span className="text-surface-400 font-sans mr-1">Basis:</span>
                        {spec.technicalBasis}
                      </div>

                      {/* Description */}
                      <p className="mb-4 text-xs leading-relaxed text-surface-200 font-light">
                        {spec.description}
                      </p>
                    </div>

                    {/* Highlights List */}
                    <div className="border-t border-surface-50/10 pt-3 space-y-1.5">
                      {spec.highlights.map((h, i) => (
                        <div key={i} className="flex items-center gap-2 text-[11px] text-surface-300">
                          <span className="h-1 w-1 rounded-full bg-primary-400 shrink-0" />
                          <span>{h}</span>
                        </div>
                      ))}
                    </div>
                  </SpatialCard>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </motion.div>
      </div>
    </section>
  );
};

export default ProductCapabilitiesMatrix;
