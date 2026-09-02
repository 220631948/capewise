/**
 * ============================================================
 * FILE: src/components/landing/WorkflowSection.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's components layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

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
 *
 * ARCHITECTURE ROLE:
 *   Marketing landing-page section under / (ADR-0007).
 *
 * KEY ELEMENTS:
 *   - WorkflowSection (exported React.FC)
 *   - STEPS array representing the validated project sequence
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
 *   - Upgraded to reflect the authentic 5-stage project lifecycle
 *
 * AI AGENT NOTES:
 *   - Adheres to Tailwind CSS v4 tokens and semantic HTML hierarchy
 * ============================================================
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
    title: "4. Finding Synthesis", 
    desc: "Compile verified material findings backed by 100% linked evidence items, surfacing contradictory sources with explicit review tags." 
  },
  { 
    icon: FileCheck, 
    title: "5. Preflight & Sealed Delivery", 
    desc: "Run automated preflight verification, block fatal orphan claims, seal an immutable SHA-256 snapshot, and export client-ready PDFs." 
  }
];

export const WorkflowSection: React.FC = () => {
  return (
    <section className="py-24 sm:py-32 px-4 sm:px-6 relative z-10">
      <div className="max-w-7xl mx-auto">
        <div className="mb-12 sm:mb-16 text-center max-w-3xl mx-auto">
          <h2 className="text-2xl sm:text-3xl md:text-4xl lg:text-5xl font-bold tracking-tight text-white mb-4">
            The Evidence-Led Due Diligence Pipeline
          </h2>
          <p className="text-surface-400 text-sm sm:text-base font-light">
            Every material claim is verified by empirical spatial calculations and authoritative municipal registries.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-5 gap-4 max-w-6xl mx-auto">
          {STEPS.map((step, i) => {
            const Icon = step.icon;
            return (
              <motion.div
                key={step.title}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: "-50px" }}
                transition={{ delay: i * 0.1, duration: 0.4 }}
                className="bg-surface-900/60 border border-surface-800 hover:border-primary-500/40 p-5 rounded-2xl backdrop-blur-sm flex flex-col justify-between"
              >
                <div>
                  <div className="w-10 h-10 rounded-xl bg-primary-500/10 text-primary-400 flex items-center justify-center mb-4">
                    <Icon className="w-5 h-5" />
                  </div>
                  <h3 className="text-sm font-bold text-white mb-2">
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
