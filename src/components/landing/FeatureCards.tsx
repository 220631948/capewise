/**
 * ============================================================
 * FILE: src/components/landing/FeatureCards.tsx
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
 * FILE: src/components/landing/FeatureCards.tsx
 * PURPOSE:
 *   Landing-page feature grid showcasing GeoVerity / CapeWise core
 *   capabilities: Statutory Valuation Roll, Deterministic Spatial Engine,
 *   Evidence Workbench, Preflight PDF Publishing, Supervised Agent Runtime,
 *   and Multi-Tenant Enterprise Security.
 *
 * RESPONSIBILITIES:
 *   - Render feature cards with authentic South African spatial intelligence copy
 *   - Animate scroll-triggered entrance and hover effects
 *
 * ARCHITECTURE ROLE:
 *   Marketing landing-page section under / (ADR-0007).
 *
 * KEY ELEMENTS:
 *   - FeatureCards (exported React.FC)
 *   - FEATURES array with verified platform capabilities
 *
 * DEPENDENCIES:
 *   - motion/react (motion); lucide-react icons
 *
 * DATA FLOW:
 *   Input:
 *     None (static marketing copy)
 *   Output:
 *     Rendered feature card grid
 *
 * CHANGE NOTES:
 *   - Updated copy to align with Antigravity 3.0 Evidence-Led Due Diligence architecture
 *
 * AI AGENT NOTES:
 *   - Uses valid Tailwind CSS v4 design tokens and semantic HTML
 * ============================================================
 */

import React from 'react';
import { motion } from 'motion/react';
import { 
  Layers, 
  Calculator, 
  ShieldCheck, 
  FileCheck, 
  Bot, 
  Building2 
} from 'lucide-react';

const FEATURES = [
  {
    icon: Calculator,
    title: "Statutory Valuation Roll (GV2025)",
    desc: "City of Cape Town sliding-tier municipal property rates, residential R300,000 statutory rebates, and multi-year fiscal band simulations.",
  },
  {
    icon: Layers,
    title: "Deterministic Spatial Engine",
    desc: "Geodesic buffer computation with Turf.js, Surveyor-General cadastre queries, and Hartebeesthoek94 coordinate reprojection to EPSG:4326/3857.",
  },
  {
    icon: ShieldCheck,
    title: "Evidence Workbench & Provenance",
    desc: "100% auditable provenance chain from official source extract to empirical calculation and validated material finding.",
  },
  {
    icon: FileCheck,
    title: "Publication Preflight & SHA-256 Seal",
    desc: "Deterministic preflight quality gates that block orphan claims and seal immutable report snapshots with cryptographic SHA-256 digests.",
  },
  {
    icon: Bot,
    title: "Supervised Agent Orchestrator",
    desc: "Observable execution lifecycle (Frame -> Plan -> Act -> Verify -> Close) with human-in-the-loop approval gates for consequential actions.",
  },
  {
    icon: Building2,
    title: "Multi-Tenant Enterprise Security",
    desc: "3-tier custom claim authorization (super_admin, tenant_admin, standard_user) with strict project-scoped data isolation.",
  }
];

export const FeatureCards: React.FC = () => {
  return (
    <section className="py-24 sm:py-32 px-4 sm:px-6 relative z-10">
      <div className="max-w-7xl mx-auto">
        <div className="mb-16 sm:mb-20 text-center max-w-3xl mx-auto">
          <h2 className="text-3xl sm:text-4xl md:text-5xl font-bold tracking-tight text-white mb-4 text-balance">
            Evidence-Led <span className="text-primary-400">Urban Property Intelligence.</span>
          </h2>
          <p className="text-base sm:text-lg text-surface-300 font-light leading-relaxed text-balance">
            A deterministic spatial workbench built for property analysts, town planners, and due diligence reviewers across the City of Cape Town and Western Cape.
          </p>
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
                  <div className="p-3 bg-primary-500/10 text-primary-400 rounded-xl w-fit mb-4 group-hover:bg-primary-500/20 transition-colors">
                    <Icon className="w-6 h-6" />
                  </div>
                  <h3 className="text-lg font-semibold text-white mb-2 group-hover:text-primary-300 transition-colors">
                    {feature.title}
                  </h3>
                  <p className="text-sm text-surface-400 leading-relaxed">
                    {feature.desc}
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
