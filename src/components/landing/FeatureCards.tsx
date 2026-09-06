/**
 * ============================================================
 * FILE: src/components/landing/FeatureCards.tsx
 * PURPOSE:
 *   Landing-page feature grid showcasing CapeWise core SaaS capabilities:
 *   ArcGIS Pro-style spatial geoprocessing, Salesforce-grade 10-stage deal pipeline,
 *   statutory CoCT General Valuation Roll (GV2025), Excel-like cadastre spreadsheet,
 *   cryptographic SHA-256 evidence provenance, and unified OmniSearch.
 *
 * RESPONSIBILITIES:
 *   - Render feature cards with authentic South African spatial intelligence copy
 *   - Provide direct 1-click CTA links into live map and deal CRM workflows
 *   - Animate scroll-triggered entrance and hover effects with Framer Motion
 *   - Display data source provenance chip showing CoCT open data/ArcGIS FeatureServer
 *
 * ARCHITECTURE ROLE:
 *   Marketing landing-page section under / (ADR-0007).
 *
 * KEY ELEMENTS:
 *   - FeatureCards (exported React.FC)
 *   - FEATURES array with 6 verified platform capabilities
 *   - DataSourceChip component showing provenance
 *
 * DEPENDENCIES:
 *   - motion/react (motion); lucide-react icons; react-router (Link)
 *
 * DATA FLOW:
 *   Input:
 *     None (static marketing copy with direct app navigation)
*   Output:
 *     Rendered feature card grid with interactive CTAs
 *
 * CHANGE NOTES:
 *   - Upgraded to 6 core pillars: ArcGIS Pro GIS, Salesforce CRM, GV2025 Roll, Cadastre Spreadsheet, SHA-256 Seal, OmniSearch
 *   - 2026-09-04: Added Open Geospatial Hub & Earth Engine feature pillar highlighting
 *     live statutory municipal registries and Sentinel-2 satellite feeds.
 *   - Added direct interactive link transitions to /app/map and /app/deals
 *   - Adheres to Section 10 documentation rules and Tailwind 4 valid tokens
 *   - 2026-09-05 a11y: decorative icons aria-hidden; card CTAs meet 44px
 *     target; arrow transition gated with motion-reduce.
 *   - 2026-09-05: Added data source provenance chip per specs showing CoCT open data/ArcGIS FeatureServer
 *
 * AI AGENT NOTES:
 *   - Uses surface-* and primary-* tokens strictly
 */

import React from 'react';
import { motion } from 'motion/react';
import { 
  Layers, 
  Calculator, 
  ShieldCheck, 
  FileSpreadsheet, 
  Building2, 
  Globe,
  ArrowRight
} from 'lucide-react';
import { Link } from 'react-router';

interface FeatureItem {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  desc: string;
  badge: string;
  href: string;
  ctaText: string;
}

const FEATURES: FeatureItem[] = [
  {
    icon: Layers,
    title: "ArcGIS Pro Spatial Geoprocessing",
    desc: "Geodesic parametric buffer generation with Turf.js steps 64, polygon lasso multi-select, and real-time cadastral intersection matrices.",
    badge: "Interactive GIS",
    href: "/app/map",
    ctaText: "Launch Geoprocessing"
  },
  {
    icon: Globe,
    title: "Open Geospatial Hub & Earth Engine",
    desc: "Direct live proxying across City of Cape Town statutory registries, Western Cape spatial data, and Google Earth Engine Sentinel-2 multispectral feeds.",
    badge: "Open Geospatial Data",
    href: "/app/map",
    ctaText: "Launch Open Data Hub"
  },
  {
    icon: Calculator,
    title: "Statutory Valuation Roll (GV2025)",
    desc: "City of Cape Town sliding-tier municipal property rates, residential R300,000 statutory rebates, and multi-year fiscal band simulations.",
    badge: "Statutory Rates",
    href: "/app/map",
    ctaText: "Explore Valuation Roll"
  },
  {
    icon: Building2,
    title: "Salesforce-Grade 10-Stage Pipeline",
    desc: "Full acquisition CRM lifecycle from Discovery to Transfer Registered, complete with deal valuation scoring and statutory rate overheads.",
    badge: "Acquisition CRM",
    href: "/app/deals",
    ctaText: "Open Deal Pipeline"
  },
  {
    icon: FileSpreadsheet,
    title: "Excel-Like Cadastre Spreadsheet",
    desc: "Interactive attribute explorer for Western Cape erven with multi-row checkbox selection, instant 1-click deal creation, and CSV/GeoJSON export.",
    badge: "Attribute Table",
    href: "/app/map",
    ctaText: "Inspect Cadastre"
  },
  {
    icon: ShieldCheck,
    title: "Cryptographic Provenance & OmniSearch",
    desc: "100% auditable provenance chain from Surveyor-General extracts with instant Erf number and address resolution powered by Algolia and Google Places.",
    badge: "Audit & Search",
    href: "/app/deals",
    ctaText: "View Due Diligence"
  }
];

// Data source provenance chip component
const DataSourceChip: React.FC = () => {
  return (
    <div className="flex items-center gap-1 text-xs font-mono bg-surface-900/50 px-2 py-0.5 rounded-full border border-surface-800/50 backdrop-blur">
      <span className="text-primary-400">CoCT Open Data</span>
      <span className="text-surface-400">/</span>
      <span className="text-primary-400">ArcGIS FeatureServer</span>
    </div>
  );
};

export const FeatureCards: React.FC = () => {
  return (
    <section className="py-24 sm:py-32 px-4 sm:px-6 relative z-10">
      <div className="max-w-7xl mx-auto">
        <div className="mb-16 sm:mb-20 text-center max-w-3xl mx-auto">
          <span className="text-primary-400 text-xs font-mono font-bold uppercase tracking-widest bg-primary-500/10 px-3 py-1 rounded-full border border-primary-500/20 inline-block mb-3">
            Enterprise Architecture & Workflows
          </span>
          <h2 className="text-3xl sm:text-4xl md:text-5xl font-bold tracking-tight text-white mb-4 text-balance font-display">
            ArcGIS Pro Mapping Meets <span className="text-primary-400">Salesforce Acquisition CRM.</span>
          </h2>
          <p className="text-base sm:text-lg text-surface-300 font-light leading-relaxed text-balance">
            A deterministic spatial intelligence platform purpose-built for property acquisitions, municipal planning, and statutory due diligence across Cape Town and the Western Cape.
          </p>
          
          {/* Data source provenance chip */}
          <div className="mt-4 flex justify-center">
            <DataSourceChip />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 sm:gap-8">
          {FEATURES.map((feature, i) => {
            const Icon = feature.icon;
            return (
              <motion.div
                key={feature.title}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: "-50px" }}
                transition={{ delay: i * 0.08, duration: 0.4 }}
                className="bg-surface-900/60 border border-surface-800 hover:border-primary-500/50 rounded-2xl p-6 backdrop-blur-md transition-all group flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between mb-4">
                    <div className="p-3 bg-primary-500/10 text-primary-400 rounded-xl w-fit group-hover:bg-primary-500/20 transition-colors">
                      <Icon className="w-6 h-6" aria-hidden="true" />
                    </div>
                    <span className="text-[10px] font-mono font-bold uppercase px-2 py-0.5 rounded bg-surface-800 text-surface-300 border border-surface-700">
                      {feature.badge}
                    </span>
                  </div>

                  <h3 className="text-lg font-semibold text-white mb-2 group-hover:text-primary-300 transition-colors font-display">
                    {feature.title}
                  </h3>
                  <p className="text-sm text-surface-400 leading-relaxed mb-6 font-light">
                    {feature.desc}
                  </p>
                </div>

                <div className="pt-4 border-t border-surface-800/80">
                  <Link
                    to={feature.href}
                    className="text-xs font-mono font-bold text-primary-400 hover:text-primary-300 inline-flex items-center gap-1.5 transition-colors group/link min-h-[44px]"
                  >
                    <span>{feature.ctaText}</span>
                    <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover/link:translate-x-1 motion-reduce:transition-none" aria-hidden="true" />
                  </Link>
                </div>
              </motion.div>
            );
          })}
        </div>
      </div>
    </section>
  );
};