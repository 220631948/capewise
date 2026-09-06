/**
 * ============================================================
 * FILE: src/components/landing/WorkflowSection.tsx
 * PURPOSE:
 *   Landing-page "How it works" section presenting the core
 *   GeoVerity / CapeWise project lifecycle:
 *   Project -> Site -> Research -> Evidence -> Finding -> Preflight -> Sealed Delivery.
 *
 * RESPONSIBILITIES:
 *   - Render the 5-step spatial due diligence pipeline
 *   - Animate step cards into view on scroll
 *   - Display data source provenance chip showing CoCT open data/ArcGIS FeatureServer
 *
 * ARCHITECTURE ROLE:
 *   Marketing landing-page section under / (ADR-0007).
 *
 * KEY ELEMENTS:
 *   - WorkflowSection (exported React.FC)
 *   - STEPS array representing the validated project sequence
 *   - DataSourceChip component showing provenance
 *
 * DEPENDENCIES:
 *   - motion/react (motion); lucide-react icons
 *
 * DATA FLOW:
 *   Input:
 *     None (static marketing copy)
 *   Output:
 *     Rendered workflow section
 *
 * CHANGE NOTES:
 *   - Cleaned duplicate header block
 *   - Upgraded to reflect the authentic 5-stage project lifecycle
 *   - 2026-09-05: Added data source provenance chip per specs showing CoCT open data/ArcGIS FeatureServer
 *
 * AI AGENT NOTES:
 *   - Adheres to Tailwind CSS v4 tokens and semantic HTML hierarchy
 */

import React from 'react';
import { motion } from 'motion/react';
import { 
  MapPin, 
  HelpCircle, 
  ShieldCheck, 
  Calculator, 
  FileCheck 
} from 'lucide-react';

const STEPS = [
  { 
    icon: MapPin, 
    title: "1. Project & Site Intake", 
    desc: "Select a candidate property, resolve cadastral Erf ambiguity against the CoCT GIS cadastre, and freeze working coordinates in EPSG:4326." 
  },
  { 
    icon: HelpCircle, 
    title: "2. Socratic Research Brief", 
    desc: "Auto-populate statutory due diligence inquiries (zoning compliance, flood risk, utility access) and probe contextual anomalies." 
  },
  { 
    icon: Calculator, 
    title: "3. Deterministic GIS Math", 
    desc: "Execute geodesic Turf.js buffer catchments, evaluate municipal sliding-tier rate bands, and register empirical evidence." 
  },
  { 
    icon: ShieldCheck, 
    title: "4. Material Finding & Audit Log", 
    desc: "Transform verified spatial computations into defensible due diligence conclusions with auditable data provenance." 
  },
  { 
    icon: FileCheck, 
    title: "5. Preflight Gate & SHA-256 Seal", 
    desc: "Pass publication preflight checks and seal immutable report snapshots with cryptographic SHA-256 digests for legal packaging." 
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

export const WorkflowSection: React.FC = () => {
  return (
    <section className="py-24 sm:py-32 px-4 sm:px-6 relative z-10 border-t border-surface-900 bg-surface-950/60">
      <div className="max-w-7xl mx-auto">
        <div className="mb-16 sm:mb-20 text-center max-w-3xl mx-auto">
          <span className="text-primary-400 text-xs font-mono font-bold uppercase tracking-widest bg-primary-500/10 px-3 py-1 rounded-full border border-primary-500/20 inline-block mb-3">
            Defensible Process
          </span>
          <h2 className="text-3xl sm:text-4xl md:text-5xl font-bold tracking-tight text-white mb-4 text-balance font-display">
            The Evidence-Led <span className="text-primary-400">Due Diligence Pipeline.</span>
          </h2>
          <p className="text-base sm:text-lg text-surface-300 font-light leading-relaxed text-balance">
            Every step is traceable from official source extracts to cryptographic SHA-256 sealed delivery.
          </p>
          
          {/* Data source provenance chip */}
          <div className="mt-4 flex justify-center">
            <DataSourceChip />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-6">
          {STEPS.map((step, i) => {
            const Icon = step.icon;
            return (
              <motion.div
                key={step.title}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.1, duration: 0.4 }}
                className="bg-surface-900/60 border border-surface-800 hover:border-primary-500/40 rounded-2xl p-6 backdrop-blur-md flex flex-col justify-between transition-all"
              >
                <div>
                  <div className="p-3 bg-primary-500/10 text-primary-400 rounded-xl w-fit mb-4">
                    <Icon className="w-6 h-6" />
                  </div>
                  <h3 className="text-base font-bold text-white mb-2 font-display">
                    {step.title}
                  </h3>
                  <p className="text-xs text-surface-400 leading-relaxed">
                    {step.desc}
                  </p>
                </div>
              </motion.div>
            );
          })}
        </div>
      </div>
    </section>
  );
};