/**
 * ============================================================
 * FILE: src/components/landing/AppScreensExplorer.tsx
 * PURPOSE:
 *   Interactive application screen and workstation explorer for the CapeWise
 *   landing page. Provides prospective analysts, developers, and planners
 *   with an in-depth breakdown of primary app modules, functional screens,
 *   cadastral workflows, and workspace interfaces with direct routing actions.
 *
 * RESPONSIBILITIES:
 *   - Render interactive workstation selector tabs for all primary app suites
 *   - Display high-fidelity module mockups, HUD telemetry, and capability badges
 *   - Provide direct navigation links to guest-accessible and workspace routes
 *   - Maintain WCAG 2.2 AA accessibility with tablist/tab semantics and focus rings
 *   - Support reduced-motion preferences across all animated transitions
 *
 * ARCHITECTURE ROLE:
 *   Marketing landing component mounted in src/pages/Landing.tsx.
 *   Consumes spatial UI primitives and renders comprehensive product copy.
 *
 * KEY ELEMENTS:
 *   - AppScreensExplorer (exported React.FC)
 *   - APP_WORKSTATIONS array with verified app screen specifications
 *   - WorkstationTab, ScreenPreviewHUD, and CapabilityPill child components
 *
 * DEPENDENCIES:
 *   - react, motion/react (motion, AnimatePresence, useReducedMotion)
 *   - react-router (Link)
 *   - lucide-react icons
 *   - @/components/landing/spatial/SpatialPrimitives (GeoBadge, LayerChip, SpatialSectionHeader)
 *   - @/components/landing/spatial/SpatialCard (SpatialCard)
 *   - @/components/landing/DataSourceChip (DataSourceChip)
 *
 * DATA FLOW:
 *   Input: Active workstation tab state selected by user
 *   Output: Rendered module showcase with live metrics, key capabilities, and CTAs
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Updated heritage-env (/app/heritage) to isAuthGated: false
 *     with "Live Public Access" badge to match public guest route access.
 *   - 2026-10-17: Created as part of the landing page comprehensive product overhaul.
 *   - Adheres strictly to design tokens (surface-950/surface-900, primary-500, state tokens).
 *   - Links to authenticated routes are explicitly labeled with sign-in requirements.
 *
 * AI AGENT NOTES:
 *   - Never hardcode statutory municipal rate factors outside SpatialComputationService.
 *   - Maintain >=44px minimum target sizes for all interactive controls.
 *   - Keep governance markers out of rendered UI copy.
 * ============================================================
 */

import React, { useState } from "react";
import { motion, AnimatePresence, useReducedMotion } from "motion/react";
import { Link } from "react-router";
import {
  Map,
  Building2,
  FileSpreadsheet,
  Kanban,
  ShieldAlert,
  Users,
  Activity,
  ArrowRight,
  Layers,
  CheckCircle2,
  Lock,
  Globe,
} from "lucide-react";
import {
  GeoBadge,
  LayerChip,
  SpatialSectionHeader,
} from "@/components/landing/spatial/SpatialPrimitives";
import { SpatialCard } from "@/components/landing/spatial/SpatialCard";

export interface AppWorkstation {
  id: string;
  name: string;
  category: string;
  icon: React.ComponentType<{ className?: string }>;
  accentColor: string;
  badgeLabel: string;
  route: string;
  isAuthGated: boolean;
  headline: string;
  description: string;
  keyFeatures: string[];
  telemetry: { label: string; value: string }[];
  sources: string[];
  mockupData: {
    status: string;
    hudTitle: string;
    activeLayers: string[];
    sampleStats: { label: string; val: string }[];
  };
}

export const APP_WORKSTATIONS: AppWorkstation[] = [
  {
    id: "webgis-map",
    name: "WebGIS Core Studio",
    category: "Geospatial Canvas",
    icon: Map,
    accentColor: "border-primary-500/40 text-primary-400 bg-primary-500/10",
    badgeLabel: "Live Public Access",
    route: "/app/map",
    isAuthGated: false,
    headline: "High-Performance 3D Cadastral & Parcel Intelligence Studio",
    description:
      "Explore high-resolution Cape Town cadastral boundaries, AWS Terrarium 3D Table Mountain terrain, and OpenFreeMap building extrusions. Perform geodesic buffer measurements, radius spatial intersections, and time-series historical urban layer comparisons.",
    keyFeatures: [
      "Erf parcel lookup with SG26 cadastral code search and address autocomplete",
      "WGS84 EPSG:4326 geodesic buffer geoprocessing powered by client-side Turf.js engine",
      "Interactive 3D building massing and Table Mountain digital elevation model (DEM)",
      "Multi-layer vector switchboard: zoning schemes, heritage protection, and environmental floodlines",
    ],
    telemetry: [
      { label: "Rendering Engine", value: "MapLibre GL v5 + WebGL2" },
      { label: "Cadastral Parcels", value: "City of Cape Town cadastre parcels" },
      { label: "Interchange CRS", value: "WGS84 (EPSG:4326)" },
      { label: "Default Resolution", value: "Sub-meter Geodetic" },
    ],
    sources: ["coct-cadastre", "wcg-cadastre", "openfreemap-buildings", "aws-terrarium"],
    mockupData: {
      status: "3D Viewport Synchronized",
      hudTitle: "City of Cape Town Metro • Allotment Cape Town",
      activeLayers: ["Cadastral Erf Boundaries", "DMS 2015 Zoning", "1:100yr Catchment Floodlines"],
      sampleStats: [
        { label: "Selected Erf", val: "Erf 14209 Cape Town" },
        { label: "Extent", val: "1,245 m²" },
        { label: "Base Zone", val: "GB5 (General Business)" },
        { label: "Buffer Radius", val: "500m Geodesic" },
      ],
    },
  },
  {
    id: "planning-engine",
    name: "Planning & Zoning Engine",
    category: "Development Rights",
    icon: Building2,
    accentColor: "border-accent-cyan-500/40 text-accent-cyan-400 bg-accent-cyan-500/10",
    badgeLabel: "Workspace Suite",
    route: "/app/planning",
    isAuthGated: true,
    headline: "Development Management Scheme (DMS 2015) Envelope Calculator",
    description:
      "DMS 2015 development parameters for all 23 Cape Town base zoning categories (SR1, GR, GB, MU, GI). Instantly calculate allowable Floor Area Ratio (FAR), maximum building heights, boundary building lines, coverage percentages, and secondary dwelling permissions.",
    keyFeatures: [
      "Automated development bulk envelope calculations: maximum GFA, coverage, and height limits",
      "Boundary setback matrix with street building lines, common boundary lines, and stepping rules",
      "Rezoning departure screening wizard identifying required municipal planning applications",
      "Parking bay requirement matrices based on PT1/PT2 public transport zone classifications",
    ],
    telemetry: [
      { label: "Statutory Scheme", value: "City of Cape Town DMS 2015" },
      { label: "Base Zones Modeled", value: "23 Statutory Categories" },
      { label: "Parking Policy", value: "PT1 & PT2 Overlay Zones" },
      { label: "Bulk Variance Check", value: "Sub-meter Precision" },
    ],
    sources: ["coct-zoning", "coct-cadastre"],
    mockupData: {
      status: "DMS 2015 Calculation Active",
      hudTitle: "Statutory Rights Evaluation • SR1 to GB1 Transition",
      activeLayers: ["Base Zoning Envelope", "Street Setback 3.5m", "Common Boundary 1.5m"],
      sampleStats: [
        { label: "Max Floor Factor (FAR)", val: "1.50 (Max 1,867 m²)" },
        { label: "Max Coverage", val: "60% (747 m² Footprint)" },
        { label: "Height Ceiling", val: "15.0m to Wall Plate" },
        { label: "Secondary Dwelling", val: "Permitted As-of-Right" },
      ],
    },
  },
  {
    id: "valuation-studio",
    name: "General Valuation Studio",
    category: "Fiscal Analytics",
    icon: FileSpreadsheet,
    accentColor: "border-accent-emerald-500/40 text-accent-emerald-400 bg-accent-emerald-500/10",
    badgeLabel: "Analytics Suite",
    route: "/app/analytics",
    isAuthGated: true,
    headline: "Municipal Rates Modeling & Valuation Appeal Dossier Studio",
    description:
      "Model property rates using City of Cape Town FY2026/27 post-SAPOA uniform rating factors. Calculate the R 620,000 residential exemption threshold (confirm current tariffs with the City), non-residential rating ratios, water and refuse availability overheads, and generate comparative evidence dossiers for municipal valuation objections.",
    keyFeatures: [
      "Rate formula calculation using City of Cape Town FY2026/27 post-SAPOA uniform factors",
      "R 620,000 statutory residential exemption threshold modelling",
      "Valuation appeal evidence compiler with radius comparative market analysis (CMA)",
      "Municipal utility availability overhead tracking alongside rates estimates",
    ],
    telemetry: [
      { label: "Tariff Schedule", value: "CoCT FY2026/27 Post-SAPOA" },
      { label: "Residential Exemption", value: "R 620,000 threshold (FY2026/27)" },
      { label: "Rating Structure", value: "Uniform Rating Factors" },
      { label: "Dossier Export", value: "SHA-256 Fingerprinted" },
    ],
    sources: ["coct-valuation", "coct-cadastre"],
    mockupData: {
      status: "Rates Computation Active",
      hudTitle: "Municipal Property Rates Model • Fiscal Year 2026/27",
      activeLayers: ["Valuation Roll Cadastre", "Comparative Sales Radius", "Sub-Market Tiers"],
      sampleStats: [
        { label: "Roll Valuation", val: "See live map" },
        { label: "Taxable Valuation", val: "See live map" },
        { label: "Monthly Property Rates", val: "See live map" },
        { label: "Service Overheads", val: "See live map" },
      ],
    },
  },
  {
    id: "deals-crm",
    name: "Deals & Acquisition CRM",
    category: "Transaction Pipeline",
    icon: Kanban,
    accentColor: "border-accent-amber-500/40 text-accent-amber-400 bg-accent-amber-500/10",
    badgeLabel: "Workspace Suite",
    route: "/app/deals",
    isAuthGated: true,
    headline: "10-Stage Property Acquisition & Due Diligence Pipeline",
    description:
      "Manage real estate opportunities from initial spatial site identification through feasibility, town planning review, title deed verification, municipal valuation objections, and acquisition closing with stage-gated due diligence checklists.",
    keyFeatures: [
      "10-stage acquisition Kanban with customizable deal cards and Erf property metadata linkage",
      "Interactive stage-gate diligence checklists verifying title restrictions, zoning, and flood risk",
      "Yield underwriting modeling and projected Internal Rate of Return (IRR) calculator",
      "Multi-parcel portfolio summary with combined land area and bulk potential tracking",
    ],
    telemetry: [
      { label: "Pipeline Workflow", value: "10 Stage Gates" },
      { label: "Data Association", value: "Direct SG26 Cadastre Link" },
      { label: "Team Permissions", value: "Role-Based Tenancy" },
      { label: "Diligence Protocol", value: "Statutory Checklist Verification" },
    ],
    sources: ["coct-cadastre", "coct-zoning"],
    mockupData: {
      status: "Active Acquisition Pipeline",
      hudTitle: "Deal Pipeline • Cape Town CBD & Atlantic Seaboard Portfolio",
      activeLayers: ["Pipeline Erven (7)", "Zoning Overlay", "Active Offers"],
      sampleStats: [
        { label: "Active Deals", val: "12 Properties" },
        { label: "Portfolio Value", val: "R 142.5M" },
        { label: "Pipeline Stage", val: "Due Diligence Review" },
        { label: "Underwritten Yield", val: "9.2% Net Initial" },
      ],
    },
  },
  {
    id: "heritage-env",
    name: "Heritage & Environmental Studio",
    category: "Site Constraints",
    icon: ShieldAlert,
    accentColor: "border-fynbos-green/40 text-accent-emerald-400 bg-fynbos-green/10",
    badgeLabel: "Live Public Access",
    route: "/app/heritage",
    isAuthGated: false,
    headline: "NHRA Section 34 & Environmental Catchment Constraint Mapping",
    description:
      "Screen properties for National Heritage Resources Act (NHRA) Section 34 demolition permit requirements (>60-year building structures), City of Cape Town 1:100-year catchment flood lines, Critical Biodiversity Areas (CBA/ESA), and coastal setback buffers.",
    keyFeatures: [
      "NHRA Section 34 heritage screening flagging structures exceeding 60 years of age",
      "Statutory 1:100-year stormwater catchment floodline intersection analysis",
      "Critical Biodiversity Area (CBA 1/2) and Ecological Support Area (ESA) constraint overlays",
      "Coastal management line and high-voltage transmission servitude setback detection",
    ],
    telemetry: [
      { label: "Heritage Act", value: "NHRA Act 25 of 1999 (Section 34)" },
      { label: "Flood Risk Model", value: "CoCT 1:100-Year Catchment" },
      { label: "Biodiversity Map", value: "Cape Town BioNet (CBA/ESA)" },
      { label: "Constraint Filter", value: "Automated Buffer Collision" },
    ],
    sources: ["coct-heritage", "coct-floodlines", "coct-biodiversity"],
    mockupData: {
      status: "Site Constraint Screening Active",
      hudTitle: "Environmental & Heritage Screening • Table Valley Catchment",
      activeLayers: ["NHRA Section 34 Heritage Layer", "1:100yr Floodlines", "BioNet Core Sites"],
      sampleStats: [
        { label: "Structure Age", val: "Est. 1948 (>60 Years)" },
        { label: "Heritage Permit", val: "HWC Section 34 Required" },
        { label: "Floodline Proximity", val: "Clear (>120m to 1:100yr)" },
        { label: "Biodiversity Impact", val: "Urban Infill (No CBA)" },
      ],
    },
  },
  {
    id: "workspace-tenancy",
    name: "Workspaces & Multi-Tenancy",
    category: "Collaboration",
    icon: Users,
    accentColor: "border-primary-500/40 text-primary-400 bg-primary-500/10",
    badgeLabel: "Enterprise Suite",
    route: "/app/workspaces",
    isAuthGated: true,
    headline: "Role-Based Team Collaboration & Tenant-Isolated Workspaces",
    description:
      "Enterprise multi-tenancy with strict data isolation. Organize real estate analysis by projects, share custom spatial drawings, vector polygon annotations, and parcel watchlists with role-based access control (Platform Administrator, Workspace Administrator, Property Analyst).",
    keyFeatures: [
      "Strict multi-tenant security boundary enforcing server-side workspace isolation",
      "Shared project workspaces with custom parcel bookmarks, map views, and drawing layers",
      "Collaborative vector map annotations with polygon notes, distance markers, and area tags",
      "Workspace user management with invitations, custom roles, and immutable audit logs",
    ],
    telemetry: [
      { label: "Tenancy Model", value: "Strict Workspace Isolation" },
      { label: "Access Roles", value: "Platform Admin / Workspace Admin / Analyst" },
      { label: "Drawing Formats", value: "GeoJSON FeatureCollections" },
      { label: "Cloud Storage", value: "Encrypted Cloud Storage" },
    ],
    sources: ["capewise-workspace-directory", "server-access-controls"],
    mockupData: {
      status: "Tenant Workspace Active",
      hudTitle: "Workspace: Atlantic Seaboard Development Group • 8 Analysts",
      activeLayers: ["Shared Portfolio Erven", "Team Spatial Notes (24)", "Draft Subdivisions"],
      sampleStats: [
        { label: "Active Workspace", val: "CapeWise Enterprise" },
        { label: "Team Members", val: "14 Verified Analysts" },
        { label: "Shared Projects", val: "6 Active Studies" },
        { label: "Custom Annotations", val: "148 Polygons & Lines" },
      ],
    },
  },
  {
    id: "diagnostics-lab",
    name: "Diagnostics & Attribution Lab",
    category: "System Health",
    icon: Activity,
    accentColor: "border-accent-cyan-500/40 text-accent-cyan-400 bg-accent-cyan-500/10",
    badgeLabel: "Diagnostics",
    route: "/app/verification",
    isAuthGated: true,
    headline: "Esri REST Health Monitoring & Spatial Data Provenance Lab",
    description:
      "Real-time visibility into open data service availability, upstream City of Cape Town Esri REST FeatureServer endpoints, GeoJSON topology verification, and open spatial catalog retrieval timestamps.",
    keyFeatures: [
      "Live endpoint monitoring across CoCT ArcGIS Open Data, Western Cape Government, and OSM",
      "Spatial computation verification laboratory testing Turf.js geodesic buffers and centroid math",
      "GeoJSON topology validation detecting self-intersecting rings and invalid coordinate ranges",
      "Comprehensive spatial data catalog with source licenses, update frequencies, and metadata",
    ],
    telemetry: [
      { label: "Monitored Endpoints", value: "14 Upstream GIS Services" },
      { label: "Topology Checker", value: "Self-Intersection & Range Gate" },
      { label: "Health Probes", value: "Automated Latency & Status" },
      { label: "Catalog Transparency", value: "CC-BY-4.0 & Open Data" },
    ],
    sources: ["coct-open-data", "wcg-spatial", "openstreetmap"],
    mockupData: {
      status: "All Spatial Endpoints Healthy",
      hudTitle: "Data Diagnostics Lab • Realtime Service Health & Provenance",
      activeLayers: ["ArcGIS REST Proxy", "Turf.js Geoprocessing Engine", "Topology Gatekeeper"],
      sampleStats: [
        { label: "CoCT Cadastre", val: "Active • 200 OK (34ms)" },
        { label: "DMS 2015 Zoning", val: "Active • 200 OK (42ms)" },
        { label: "Catchment Floodlines", val: "Active • 200 OK (28ms)" },
        { label: "Topology Status", val: "Zero Vertex Anomalies" },
      ],
    },
  },
];

export const AppScreensExplorer: React.FC = () => {
  const [activeTab, setActiveTab] = useState<string>("webgis-map");
  const reduceMotion = useReducedMotion();

  const selectedWorkstation =
    APP_WORKSTATIONS.find((w) => w.id === activeTab) || APP_WORKSTATIONS[0];

  return (
    <section
      id="app-screens-explorer"
      aria-labelledby="app-screens-heading"
      className="relative z-10 px-4 py-20 sm:px-6 lg:px-8 bg-surface-950 text-white"
    >
      <div className="mx-auto max-w-7xl">
        {/* Section Header */}
        <SpatialSectionHeader
          id="app-screens-heading"
          eyebrow="Platform Architecture"
          title="App Workstations & Core Screens"
          subtitle="Explore the purpose-built modules comprising the CapeWise Urban Property Intelligence platform — from public-first WebGIS to development screening and multi-tenant diligence."
        />

        {/* Tab Navigation Strip */}
        <div
          role="tablist"
          aria-label="CapeWise Workstations"
          className="mb-10 flex flex-wrap items-center justify-start gap-2.5 rounded-2xl border border-surface-50/15 bg-surface-900/80 p-2 backdrop-blur-md overflow-x-auto"
        >
          {APP_WORKSTATIONS.map((workstation) => {
            const Icon = workstation.icon;
            const isActive = workstation.id === activeTab;
            return (
              <button
                key={workstation.id}
                role="tab"
                aria-selected={isActive}
                aria-controls={`workstation-panel-${workstation.id}`}
                id={`workstation-tab-${workstation.id}`}
                onClick={() => setActiveTab(workstation.id)}
                className={`inline-flex min-h-[44px] items-center gap-2.5 rounded-xl px-4 py-2.5 text-xs font-semibold tracking-wide transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                  isActive
                    ? "bg-primary-600 text-white shadow-lg shadow-primary-600/30 font-bold"
                    : "text-surface-200 hover:bg-surface-800/80 hover:text-white"
                }`}
              >
                <Icon className={`h-4 w-4 ${isActive ? "text-white" : "text-surface-300"}`} aria-hidden="true" />
                <span>{workstation.name}</span>
                {workstation.isAuthGated && (
                  <span className="hidden sm:inline-block rounded-full bg-surface-800 px-1.5 py-0.5 text-caption font-medium text-surface-200 border border-surface-700/60">
                    Pro
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Active Workstation Display */}
        <AnimatePresence mode="wait">
          <motion.div
            key={selectedWorkstation.id}
            id={`workstation-panel-${selectedWorkstation.id}`}
            role="tabpanel"
            aria-labelledby={`workstation-tab-${selectedWorkstation.id}`}
            initial={reduceMotion ? false : { opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduceMotion ? undefined : { opacity: 0, y: -16 }}
            transition={{ duration: 0.35 }}
            className="grid grid-cols-1 gap-8 lg:grid-cols-12 items-stretch"
          >
            {/* Left Narrative Panel (7 cols) */}
            <div className="lg:col-span-7 flex flex-col justify-between space-y-6">
              <SpatialCard accent="primary" className="p-6 sm:p-8 flex-1 flex flex-col justify-between">
                <div>
                  {/* Category & Badges */}
                  <div className="mb-4 flex flex-wrap items-center gap-2.5">
                    <GeoBadge label={selectedWorkstation.category} variant="live" />
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider ${selectedWorkstation.accentColor}`}
                    >
                      {selectedWorkstation.badgeLabel}
                    </span>
                    {selectedWorkstation.isAuthGated && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-surface-400">
                        <Lock className="h-3 w-3 text-surface-400" aria-hidden="true" /> (sign-in required)
                      </span>
                    )}
                  </div>

                  {/* Headline & Description */}
                  <h3 className="mb-3 font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
                    {selectedWorkstation.headline}
                  </h3>
                  <p className="mb-6 text-sm leading-relaxed text-surface-200 sm:text-base font-light">
                    {selectedWorkstation.description}
                  </p>

                  {/* Key Capabilities List */}
                  <div className="mb-8 space-y-3">
                    <h4 className="text-xs font-bold uppercase tracking-widest text-primary-300">
                      Core Workstation Capabilities
                    </h4>
                    <ul className="space-y-2.5">
                      {selectedWorkstation.keyFeatures.map((feat, idx) => (
                        <li key={idx} className="flex items-start gap-2.5 text-xs sm:text-sm text-surface-100">
                          <CheckCircle2
                            className="h-4 w-4 shrink-0 text-accent-emerald-400 mt-0.5"
                            aria-hidden="true"
                          />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                {/* Telemetry Grid */}
                <div className="border-t border-surface-50/15 pt-6">
                  <h4 className="mb-3 text-xs font-bold uppercase tracking-widest text-surface-400">
                    Technical Specifications
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    {selectedWorkstation.telemetry.map((t, idx) => (
                      <div
                        key={idx}
                        className="min-w-0 rounded-xl border border-surface-50/10 bg-surface-950/70 p-2.5 backdrop-blur-sm"
                      >
                        <div className="text-[10px] font-medium text-surface-400 uppercase tracking-wider whitespace-normal break-words">
                          {t.label}
                        </div>
                        <div className="text-xs font-bold text-white whitespace-normal break-words mt-0.5">
                          {t.value}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* CTA Actions */}
                  <div className="mt-6 flex flex-wrap items-center gap-3">
                    <Link
                      to={selectedWorkstation.route}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-primary-600 px-5 py-2.5 text-xs sm:text-sm font-bold text-white shadow-lg shadow-primary-600/30 transition-transform hover:scale-105 hover:bg-primary-500 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      <span>Open {selectedWorkstation.name}</span>
                      <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
                    </Link>
                    <Link
                      to="/sources"
                      className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-surface-50/20 bg-surface-800/60 px-4 py-2.5 text-xs sm:text-sm font-semibold text-surface-200 transition-colors hover:border-surface-50/40 hover:bg-surface-800 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      <Globe className="mr-1.5 h-3.5 w-3.5 text-primary-400" aria-hidden="true" />
                      <span>Data Provenance</span>
                    </Link>
                  </div>
                </div>
              </SpatialCard>
            </div>

            {/* Right Screen Telemetry & HUD Mockup (5 cols) */}
            <div className="lg:col-span-5 flex flex-col">
              <SpatialCard accent="cyan" className="p-6 flex-1 flex flex-col justify-between">
                <div>
                  {/* Mockup Topbar */}
                  <div className="mb-4 flex items-center justify-between border-b border-surface-50/15 pb-3">
                    <div className="flex items-center gap-2">
                      <div className="h-2.5 w-2.5 rounded-full bg-accent-emerald-400 animate-pulse" />
                      <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-accent-emerald-300">
                        {selectedWorkstation.mockupData.status}
                      </span>
                    </div>
                    <span className="text-[11px] font-mono text-surface-400">
                      EPSG:4326 • Cape Town
                    </span>
                  </div>

                  {/* HUD Title & Target */}
                  <div className="mb-4">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-primary-400">
                      Active Spatial Context
                    </div>
                    <div className="font-display text-sm font-bold text-white mt-0.5">
                      {selectedWorkstation.mockupData.hudTitle}
                    </div>
                  </div>

                  {/* Simulated Visual Screen Canvas */}
                  <div className="mb-5 rounded-xl border border-surface-50/20 bg-surface-950/90 p-4 shadow-inner">
                    <div className="mb-3 flex items-center justify-between text-[11px] font-medium text-surface-400">
                      <span>Simulated Layer Switchboard</span>
                      <Layers className="h-3.5 w-3.5 text-primary-400" aria-hidden="true" />
                    </div>

                    <div className="flex flex-wrap gap-1.5 mb-4">
                      {selectedWorkstation.mockupData.activeLayers.map((layer, idx) => (
                        <LayerChip
                          key={idx}
                          label={layer}
                          active={true}
                        />
                      ))}
                    </div>

                    <div className="space-y-2 border-t border-surface-50/10 pt-3">
                      {selectedWorkstation.mockupData.sampleStats.map((stat, idx) => (
                        <div key={idx} className="flex items-center justify-between text-xs">
                          <span className="text-surface-400">{stat.label}</span>
                          <span className="font-mono font-semibold text-white">
                            {stat.val}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Source Chips */}
                  <div className="space-y-2">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-surface-400">
                      Verified Data Ingestion Feeds
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {selectedWorkstation.sources.map((srcId) => (
                        <div
                          key={srcId}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-surface-50/10 bg-surface-950/60 px-2.5 py-1 text-[11px] font-mono text-surface-300"
                        >
                          <span className="h-1.5 w-1.5 rounded-full bg-primary-400" />
                          <span>{srcId}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Footer Attribution Note */}
                <div className="mt-6 border-t border-surface-50/15 pt-3 text-[11px] text-surface-400 flex items-center justify-between">
                  <span>Advisory spatial intelligence · CoCT Connected</span>
                  <Link
                    to={selectedWorkstation.route}
                    className="inline-flex min-h-[24px] items-center px-1 py-0.5 rounded text-primary-300 hover:text-primary-200 underline font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    Launch Workstation →
                  </Link>
                </div>
              </SpatialCard>
            </div>
          </motion.div>
        </AnimatePresence>
      </div>
    </section>
  );
};

export default AppScreensExplorer;
