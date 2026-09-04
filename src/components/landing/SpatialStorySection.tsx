/**
 * ============================================================
 * FILE: src/components/landing/SpatialStorySection.tsx
 * PURPOSE:
 *   Landing-page narrative section showcasing Cape Town spatial domain
 *   layers: Transport, Facilities, Land Use, Environmental Risk, Water Systems,
 *   and Municipal Boundaries.
 *
 * RESPONSIBILITIES:
 *   - Render the story headline with scroll-triggered animation.
 *   - Display the USE_CASES chip grid with high contrast.
 *
 * ARCHITECTURE ROLE:
 *   Marketing landing-page section.
 *
 * KEY ELEMENTS:
 *   - SpatialStorySection (exported React.FC).
 *   - USE_CASES static array (icon, label).
 *
 * DEPENDENCIES:
 *   - motion/react (motion); lucide-react icons.
 *
 * DATA FLOW:
 *   Input:
 *     None (static content).
 *   Output:
 *     Rendered landing section.
 *
 * CHANGE NOTES:
 *   - Cleaned duplicate header block.
 *
 * AI AGENT NOTES:
 *   - Uses surface-* tokens and semantic HTML.
 * ============================================================
 */

import React from 'react';
import { motion } from 'motion/react';
import { 
  Bus, 
  Building2, 
  Briefcase, 
  ShieldAlert, 
  Droplets, 
  Map as MapIcon 
} from 'lucide-react';

const USE_CASES = [
  { icon: Bus, label: "Transport Corridors & Rail" },
  { icon: Building2, label: "Public Health & Schools" },
  { icon: Briefcase, label: "Zoning Schemes & Land Use" },
  { icon: ShieldAlert, label: "Environmental & Flood Risk" },
  { icon: Droplets, label: "Water & Catchment Systems" },
  { icon: MapIcon, label: "Cadastral Boundaries & Erven" },
];

export const SpatialStorySection: React.FC = () => {
  return (
    <section id="spatial-story" className="py-24 sm:py-32 px-4 sm:px-6 relative z-10 bg-transparent">
      <div className="max-w-7xl mx-auto flex flex-col items-center text-center">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          className="max-w-3xl mb-12"
        >
          <span className="text-primary-400 text-xs font-mono font-bold uppercase tracking-widest bg-primary-500/10 px-3 py-1 rounded-full border border-primary-500/20 inline-block mb-3">
            Spatial Data Integration
          </span>
          <h2 className="text-3xl sm:text-4xl md:text-5xl font-bold tracking-tight text-white mb-4 font-display text-balance">
            Explore authoritative data from the <span className="text-primary-400">City & Western Cape.</span>
          </h2>
          <p className="text-base sm:text-lg text-surface-300 font-light leading-relaxed text-balance">
            Seamlessly combine statutory property registers, topological cadastre boundaries, and spatial amenity layers in one unified viewport.
          </p>
        </motion.div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 w-full">
          {USE_CASES.map((uc, i) => {
            const Icon = uc.icon;
            return (
              <motion.div
                key={uc.label}
                initial={{ opacity: 0, scale: 0.95 }}
                whileInView={{ opacity: 1, scale: 1 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.05 }}
                className="bg-surface-900/60 border border-surface-800 hover:border-primary-500/40 rounded-2xl p-4 flex flex-col items-center justify-center gap-3 backdrop-blur-md transition-all hover:scale-105"
              >
                <div className="p-3 bg-primary-500/10 text-primary-400 rounded-xl">
                  <Icon className="w-5 h-5" />
                </div>
                <span className="text-xs font-semibold text-surface-200 text-center">
                  {uc.label}
                </span>
              </motion.div>
            );
          })}
        </div>
      </div>
    </section>
  );
};
