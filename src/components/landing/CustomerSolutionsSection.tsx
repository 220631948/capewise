/**
 * ============================================================
 * FILE: src/components/landing/CustomerSolutionsSection.tsx
 * PURPOSE:
 *   Customer Solutions & Industry Personas showcase section on the CapeWise
 *   landing page. Articulates tailored value propositions for Property Developers,
 *   Valuers, Conveyancers, and Town Planners across the Western Cape.
 *
 * RESPONSIBILITIES:
 *   - Render interactive customer persona selector
 *   - Detail specific workflows, statutory tools, and ROI impacts per persona
 *   - Provide direct onboarding CTAs tailored to each enterprise industry
 *   - Display data source provenance chip showing CoCT open data/ArcGIS FeatureServer
 *   - Expose deterministic spatial computation pipeline and engine metadata per persona
 *
 * ARCHITECTURE ROLE:
 *   Marketing landing-page section mounted on Landing.tsx.
 *
 * KEY ELEMENTS:
 *   - CustomerSolutionsSection (exported React.FC)
 *   - PERSONAS array with verified industry use cases (includes center/erf/zoning, spatialPipeline, enginePill)
 *   - Per-persona LandingMiniMap (180px, 500m buffer, erf polygon)
 *   - DataSourceChip (shared landing component) showing provenance
 *
 * DEPENDENCIES:
 *   - React (useState)
 *   - motion/react (motion, AnimatePresence)
 *   - lucide-react icons; react-router Link
 *   - ./LandingMiniMap (MapLibre mini-map)
 *   - @/components/landing/DataSourceChip
 *   - @/components/ui/SkeletonBlock
 *
 * DATA FLOW:
 *   Input:
 *     User selected persona tab + fixture center
 *   Output:
 *     Rendered industry capability breakdown with live mini-map, pipeline steps, and highlights
 *
 * CHANGE NOTES:
 *   - Upgraded contrast to bg-primary-600 for WCAG 2.2 AA (5.85:1)
 *   - Added per-persona LandingMiniMap (180px) to showcase real GIS, not generic SaaS
 *   - Extended PERSONAS with center/erfNumber/zoningCode for map overlay
 *   - P0 LCP: LandingMiniMap lazy-loaded with SkeletonBlock fallback (MapLibre+Turf out of initial chunk)
 *   - P1 a11y: persona selector uses role=tablist/tab + aria-selected, >=44px targets, focus-visible ring
 *   - 2026-09-05 a11y/responsive: tabs wired to tabpanel via aria-controls/
 *     aria-labelledby; decorative icons aria-hidden; CTA row wraps at 320px.
 *   - P2 keyless: preview basemap CARTO dark_all (keyless, (c) OSM contributors (c) CARTO); satellite path Esri World_Imagery
 *   - 2026-09-05: Added data source provenance chip per specs showing CoCT open data/ArcGIS FeatureServer
 *   - 2026-09-09: Replaced inline DataSourceChip with canonical shared import.
 *   - 2026-09-10: Added deterministic spatial pipeline tags, engine badges, and 2.5D spatial depth styling.
 *
 * AI AGENT NOTES:
 *   - Uses surface-*, primary-*, state-* tokens exclusively; no white/slate
 *   - Mini-map validates EPSG:4326 and Null-Island guard per AGENTS.md Sec.2
 *   - Mini-map is static preview (interactive:false + role=img); full GIS via Open link
 *   - Data source chip reinforces trust and documents third-party data dependencies honestly
 * ============================================================
 */

import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Link } from 'react-router';
import { 
  Building2, 
  Calculator, 
  Scale, 
  Compass, 
  CheckCircle, 
  ArrowRight, 
  ShieldCheck
} from 'lucide-react';
import { DataSourceChip } from '@/components/landing/DataSourceChip';
import { SkeletonBlock } from '@/components/ui/SkeletonBlock';

// P0 LCP: lazy mini-map so CustomerSolutions initial HTML drops MapLibre GL + Turf.js (vendor-gis).
const LandingMiniMap = React.lazy(() => import('./LandingMiniMap'));

interface PersonaSolution {
  id: string;
  role: string;
  title: string;
  badge: string;
  icon: React.ElementType;
  headline: string;
  description: string;
  capabilities: string[];
  statMetric: string;
  statLabel: string;
  ctaText: string;
  ctaLink: string;
  center: [number, number];
  erfNumber: string;
  zoningCode: string;
  spatialPipeline: string[];
  enginePill: string;
}

const PERSONAS: PersonaSolution[] = [
  {
    id: 'developers',
    role: 'Property Developers',
    title: 'Site Acquisition & Feasibility',
    badge: 'High-Density Feasibility',
    icon: Building2,
    headline: 'De-risk multi-parcel site acquisitions with instant zoning compliance',
    description: 'Instantly evaluate development envelopes across City of Cape Town zoning schemes (SR1, GR2-GR5, GB1-GB7, MU1-MU3). Calculate maximum allowable floor space, height limits, setbacks, and parking requirements in seconds.',
    capabilities: [
      'Multi-parcel site assembly buffer & boundary merging',
      'Instant zoning scheme bulk & density calculations',
      'Automated environmental & flood overlay screening',
      'Nearby amenity walkability & infrastructure scoring'
    ],
    statMetric: '4.2x',
    statLabel: 'Faster Feasibility Scoping',
    ctaText: 'Explore Developer Tools',
    ctaLink: '/app/map',
    center: [18.4721, -34.0531],
    erfNumber: 'Erf 1029',
    zoningCode: 'SR1',
    spatialPipeline: ['Parametric Buffer', 'Cadastral Intersect', 'Bulk Envelope (SR1)'],
    enginePill: 'Turf.js + CoCT DMS Zoning'
  },
  {
    id: 'valuers',
    role: 'Municipal Valuers',
    title: 'Statutory Roll Reconciliation',
    badge: 'Statutory GV2025',
    icon: Calculator,
    headline: 'Automated sliding-tier municipal property rates & valuation models',
    description: 'Reconcile General Valuation Roll (GV2025) records against real comparable sales, historical deed transactions, and inflation-indexed market trends. Apply statutory residential rebates and fixed service overheads automatically.',
    capabilities: [
      'Statutory sliding-tier rate calculator with R300k rebate',
      'Algolia cadastre & sub-area median price/m² trends',
      'Comparable sales clustering with distance weighting',
      'Exportable Excel & CSV valuation workbooks'
    ],
    statMetric: '99.8%',
    statLabel: 'CoCT Parcel Match Rate',
    ctaText: 'Test Valuation Engine',
    ctaLink: '/app/analytics',
    center: [18.4112, -33.931],
    erfNumber: 'Erf 4410',
    zoningCode: 'MU2',
    spatialPipeline: ['Parcel Registry Join', 'GV2025 Rate Table', 'Comparable Cluster'],
    enginePill: 'coctFY2025() Statutory Engine'
  },
  {
    id: 'legal',
    role: 'Conveyancers & Legal',
    title: 'Cryptographic Due Diligence',
    badge: 'SHA-256 Verified',
    icon: Scale,
    headline: 'Immutable evidence records and verifiable due diligence packages',
    description: 'Ensure 100% auditable provenance from official City of Cape Town and Surveyor-General source extracts to final legal opinion. Every report snapshot is cryptographically sealed with SHA-256 digests.',
    capabilities: [
      'Zero-orphan claim preflight quality gates',
      'Cryptographically sealed PDF due diligence reports',
      'Historical deed transaction timeline inspection',
      'Official Surveyor-General erf diagram cross-referencing'
    ],
    statMetric: '100%',
    statLabel: 'Provenance Audit Trail',
    ctaText: 'View Evidence Workbench',
    ctaLink: '/app/dashboard',
    center: [18.3792, -33.9515],
    erfNumber: 'Erf 1928',
    zoningCode: 'GR4',
    spatialPipeline: ['Surveyor-General Diagram', 'Deed Audit Trail', 'SHA-256 Evidence Seal'],
    enginePill: 'SHA-256 Provenance Gate'
  },
  {
    id: 'planners',
    role: 'Town Planners & GIS',
    title: 'Advanced Spatial Workbench',
    badge: 'EPSG:4326 / Hartebeesthoek94',
    icon: Compass,
    headline: 'High-precision spatial analysis and OGC data stream integration',
    description: 'Stream live vector tiles, WFS services, and GeoJSON overlays with zero CORS lag. Reproject Hartebeesthoek94 (Lo19/Lo27) coordinates on the fly and generate custom Python/GeoPandas notebooks.',
    capabilities: [
      'Geodesic buffer computation with Turf.js offline',
      'ArcGIS REST / OGC WFS feature streaming',
      'Custom GeoJSON layer imports with dynamic styling',
      'Zero-token offline Python & Jupyter code generation'
    ],
    statMetric: '< 10ms',
    statLabel: 'Local Spatial Query Latency',
    ctaText: 'Launch Spatial Map',
    ctaLink: '/app/map',
    center: [18.4241, -33.9249],
    erfNumber: 'Erf 2045',
    zoningCode: 'GB5',
    spatialPipeline: ['Hartebeesthoek94 Reproject', 'ArcGIS REST Stream', 'Offline GeoJSON Filter'],
    enginePill: 'Lo19/Lo27 On-The-Fly Reprojection'
  }
];

export const CustomerSolutionsSection: React.FC = () => {
  const [activePersona, setActivePersona] = useState(PERSONAS[0].id);

  const current = PERSONAS.find(p => p.id === activePersona) || PERSONAS[0];
  const Icon = current.icon;

  return (
    <section className="py-24 sm:py-32 px-4 sm:px-6 relative z-10 bg-surface-950/80 border-t border-surface-900">
      <div className="max-w-7xl mx-auto">
        <div className="text-center max-w-3xl mx-auto mb-16">
          <span className="text-primary-400 text-xs font-mono font-bold uppercase tracking-widest bg-primary-500/10 px-3 py-1 rounded-full border border-primary-500/20 inline-block mb-3">
            Tailored Industry Solutions
          </span>
          <h2 className="text-3xl sm:text-4xl md:text-5xl font-bold tracking-tight text-white mb-4 text-balance font-display">
            Built for the entire <span className="text-primary-400">property lifecycle.</span>
          </h2>
          <p className="text-base sm:text-lg text-surface-300 font-light leading-relaxed text-balance">
            Whether you are scoping land development, reviewing statutory municipal rates, or sealing due diligence packages.
          </p>
          
          {/* Data source provenance chip */}
          <div className="mt-4 flex justify-center">
            <DataSourceChip />
          </div>
        </div>

        {/* Persona Selector Tabs */}
        <div className="flex items-center justify-center gap-2 sm:gap-4 flex-wrap mb-12" role="tablist" aria-label="Industry personas">
          {PERSONAS.map((p) => {
            const PIcon = p.icon;
            const isSelected = p.id === activePersona;
            return (
              <button
                key={p.id}
                id={`persona-tab-${p.id}`}
                role="tab"
                aria-selected={isSelected}
                aria-controls="persona-showcase"
                onClick={() => setActivePersona(p.id)}
                aria-label={`View solutions for ${p.role}`}
                className={`min-h-[44px] flex items-center gap-2.5 px-4 sm:px-5 py-3 rounded-2xl text-xs sm:text-sm font-bold transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                  isSelected
                    ? 'bg-primary-600 text-white shadow-xl shadow-primary-600/30 scale-105'
                    : 'bg-surface-900 text-surface-200 hover:bg-surface-800 hover:text-white border border-surface-800'
                }`}
              >
                <PIcon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{p.role}</span>
              </button>
            );
          })}
        </div>

        {/* Active Persona Showcase Card */}
        <AnimatePresence mode="wait">
          <motion.div
            key={current.id}
            id="persona-showcase"
            role="tabpanel"
            aria-labelledby={`persona-tab-${activePersona}`}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            transition={{ duration: 0.3 }}
            className="rounded-3xl bg-surface-900/90 border border-surface-800 hover:border-surface-700 p-8 sm:p-12 shadow-2xl backdrop-blur-xl grid grid-cols-1 lg:grid-cols-12 gap-8 items-center text-left transition-colors"
          >
            {/* Left Content */}
            <div className="lg:col-span-7 flex flex-col justify-between">
              <div>
                <div className="flex flex-wrap items-center gap-2 mb-3">
                  <span className="p-2.5 rounded-xl bg-primary-500/10 text-primary-400 border border-primary-500/30">
                    <Icon className="w-6 h-6" aria-hidden="true" />
                  </span>
                  <span className="text-xs font-mono font-bold uppercase tracking-wider text-primary-300 px-2.5 py-1 rounded-md bg-surface-800/80 border border-surface-700/60">
                    {current.badge}
                  </span>
                  <span className="text-[11px] font-mono px-2 py-1 rounded bg-surface-800/90 text-surface-300 border border-surface-700/80">
                    {current.enginePill}
                  </span>
                </div>
                <h3 className="text-2xl sm:text-3xl font-bold text-white mb-3 font-display">
                  {current.headline}
                </h3>
                <p className="text-surface-300 text-sm sm:text-base leading-relaxed mb-6">
                  {current.description}
                </p>

                {/* Capabilities Checklist */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-8">
                  {current.capabilities.map((cap, i) => (
                    <div key={i} className="flex items-start gap-2 text-xs sm:text-sm text-surface-200">
                      <CheckCircle className="w-4 h-4 text-state-success shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{cap}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* flex-wrap: the two px-6 CTAs overflow 320px viewports without it */}
              <div className="flex flex-wrap items-center gap-4 pt-4 border-t border-surface-800">
                <Link
                  to={current.ctaLink}
                  className="min-h-[44px] px-6 py-3 rounded-xl bg-primary-600 hover:bg-primary-500 text-white font-bold text-xs sm:text-sm transition-all inline-flex items-center gap-2 shadow-lg shadow-primary-600/20 hover:scale-105 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  {current.ctaText} <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </Link>
                <Link
                  to="/register-tenant"
                  className="min-h-[44px] px-6 py-3 rounded-xl bg-surface-800 hover:bg-surface-700 text-surface-100 hover:text-white font-semibold text-xs sm:text-sm transition-all border border-surface-700 inline-flex items-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  Start Organization Trial
                </Link>
              </div>
            </div>

            {/* Right Metric + Mini Map */}
            <div className="lg:col-span-5 flex flex-col gap-4">
              <div className="bg-surface-950/80 rounded-2xl border border-surface-800 p-4">
                <React.Suspense
                  fallback={
                    <div aria-hidden="true">
                      <SkeletonBlock height={180} rounded="lg" />
                      <span className="sr-only">Loading mini map preview…</span>
                    </div>
                  }
                >
                  <LandingMiniMap center={current.center} erfNumber={current.erfNumber} zoningCode={current.zoningCode} height={180} />
                </React.Suspense>
                <div className="mt-2 flex items-center justify-between text-[10px] font-mono text-surface-400">
                  <span>
                    {current.erfNumber} · {current.zoningCode} · 500m buffer
                  </span>
                  <Link to={`${current.ctaLink}?erf=${encodeURIComponent(current.erfNumber)}`} className="min-h-[44px] inline-flex items-center text-primary-400 hover:text-primary-300 font-semibold rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]">
                    Open {">"}
                  </Link>
                </div>

                <div className="mt-4 bg-surface-900/60 rounded-xl border border-surface-800/80 p-5 flex flex-col justify-center items-center text-center">
                  <div className="text-4xl sm:text-5xl font-extrabold text-transparent bg-clip-text bg-gradient-to-br from-primary-400 via-state-info to-state-success font-mono mb-1">
                    {current.statMetric}
                  </div>
                  <div className="text-xs font-bold text-surface-300 uppercase tracking-wider font-mono mb-3">
                    {current.statLabel}
                  </div>

                  {/* Deterministic Pipeline Flow */}
                  <div className="w-full mb-3 p-2.5 rounded-lg bg-surface-950/80 border border-surface-800/80 text-left">
                    <span className="text-[10px] font-mono uppercase tracking-wider text-surface-400 block mb-1.5 font-semibold">
                      Spatial Compute Pipeline
                    </span>
                    <div className="flex flex-wrap gap-1">
                      {current.spatialPipeline.map((step, idx) => (
                        <span key={idx} className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-surface-800 text-primary-300 border border-surface-700/60">
                          {idx + 1}. {step}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="w-full pt-3 border-t border-surface-800/80 text-left space-y-1.5 text-xs text-surface-300">
                    <div className="flex justify-between items-center">
                      <span>Data Jurisdiction:</span>
                      <span className="font-mono text-surface-100 font-semibold">City of Cape Town</span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span>Spatial Standard:</span>
                      <span className="font-mono text-surface-100 font-semibold">EPSG:4326 / EPSG:3857</span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span>Audit Assurance:</span>
                      <span className="font-mono text-state-success font-semibold flex items-center gap-1">
                        <ShieldCheck className="w-3.5 h-3.5" /> Cryptographically Sealed
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </motion.div>
        </AnimatePresence>
      </div>
    </section>
  );
};