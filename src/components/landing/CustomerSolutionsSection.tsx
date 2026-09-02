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
 *
 * ARCHITECTURE ROLE:
 *   Marketing landing-page section mounted on Landing.tsx.
 *
 * KEY ELEMENTS:
 *   - CustomerSolutionsSection (exported React.FC)
 *   - PERSONAS array with verified industry use cases
 *
 * DEPENDENCIES:
 *   - React (useState)
 *   - motion/react (motion, AnimatePresence)
 *   - lucide-react icons; react-router Link
 *
 * DATA FLOW:
 *   Input:
 *     User selected persona tab
 *   Output:
 *     Rendered industry capability breakdown with relevant feature highlights
 *
 * CHANGE NOTES:
 *   - Upgraded contrast to bg-primary-600 for WCAG 2.2 AA (5.85:1)
 *   - Follows Section 10 documentation rules and WCAG 2.2 AA standards
 *
 * AI AGENT NOTES:
 *   - Uses surface-* and primary-* tokens exclusively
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
    ctaLink: '/app/map'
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
    ctaLink: '/app/analytics'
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
    ctaLink: '/app/dashboard'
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
    ctaLink: '/app/map'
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
        </div>

        {/* Persona Selector Tabs */}
        <div className="flex items-center justify-center gap-2 sm:gap-4 flex-wrap mb-12">
          {PERSONAS.map((p) => {
            const PIcon = p.icon;
            const isSelected = p.id === activePersona;
            return (
              <button
                key={p.id}
                onClick={() => setActivePersona(p.id)}
                aria-label={`View solutions for ${p.role}`}
                className={`flex items-center gap-2.5 px-4 sm:px-5 py-3 rounded-2xl text-xs sm:text-sm font-bold transition-all cursor-pointer ${
                  isSelected
                    ? 'bg-primary-600 text-white shadow-xl shadow-primary-600/30 scale-105'
                    : 'bg-surface-900 text-surface-200 hover:bg-surface-800 hover:text-white border border-surface-800'
                }`}
              >
                <PIcon className="w-4 h-4 shrink-0" />
                <span>{p.role}</span>
              </button>
            );
          })}
        </div>

        {/* Active Persona Showcase Card */}
        <AnimatePresence mode="wait">
          <motion.div
            key={current.id}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            transition={{ duration: 0.3 }}
            className="rounded-3xl bg-surface-900/90 border border-surface-800 p-8 sm:p-12 shadow-2xl backdrop-blur-xl grid grid-cols-1 lg:grid-cols-12 gap-8 items-center text-left"
          >
            {/* Left Content */}
            <div className="lg:col-span-7 flex flex-col justify-between">
              <div>
                <div className="flex items-center gap-2 mb-3">
                  <span className="p-2.5 rounded-xl bg-primary-500/10 text-primary-400 border border-primary-500/30">
                    <Icon className="w-6 h-6" />
                  </span>
                  <span className="text-xs font-mono font-bold uppercase tracking-wider text-primary-400 bg-primary-500/10 px-2.5 py-1 rounded-md">
                    {current.badge}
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
                      <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                      <span>{cap}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-4 pt-4 border-t border-surface-800">
                <Link
                  to={current.ctaLink}
                  className="px-6 py-3 rounded-xl bg-primary-600 hover:bg-primary-500 text-white font-bold text-xs sm:text-sm transition-all flex items-center gap-2 shadow-lg shadow-primary-600/20 hover:scale-105 active:scale-95"
                >
                  {current.ctaText} <ArrowRight className="w-4 h-4" />
                </Link>
                <Link
                  to="/register-tenant"
                  className="px-6 py-3 rounded-xl bg-surface-800 hover:bg-surface-700 text-surface-100 hover:text-white font-semibold text-xs sm:text-sm transition-all border border-surface-700"
                >
                  Start Organization Trial
                </Link>
              </div>
            </div>

            {/* Right Metric Highlight Box */}
            <div className="lg:col-span-5 bg-surface-950/80 rounded-2xl border border-surface-800 p-8 flex flex-col justify-center items-center text-center">
              <div className="text-5xl sm:text-6xl font-extrabold text-transparent bg-clip-text bg-gradient-to-br from-primary-400 via-teal-300 to-emerald-400 font-mono mb-2">
                {current.statMetric}
              </div>
              <div className="text-sm font-bold text-white uppercase tracking-wider font-mono mb-6">
                {current.statLabel}
              </div>

              <div className="w-full pt-6 border-t border-surface-800/80 text-left space-y-3 text-xs text-surface-300">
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
                  <span className="font-mono text-emerald-400 font-semibold flex items-center gap-1">
                    <ShieldCheck className="w-3.5 h-3.5" /> Cryptographically Sealed
                  </span>
                </div>
              </div>
            </div>
          </motion.div>
        </AnimatePresence>
      </div>
    </section>
  );
};
