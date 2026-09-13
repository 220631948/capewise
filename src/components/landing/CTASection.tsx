/**
 * ============================================================
 * FILE: src/components/landing/CTASection.tsx
 * PURPOSE:
 *   Landing-page call-to-action section with a large headline and two
 *   navigation buttons: "Launch Interactive Map" (/app/map) and "Start Free Trial"
 *   (/register-tenant).
 *
 * RESPONSIBILITIES:
 *   - Render the closing CTA heading with scroll-triggered animations.
 *   - Provide primary/outline button navigation to the map and tenant onboarding.
 *   - Display data source provenance chip showing CoCT open data/ArcGIS FeatureServer
 *
 * ARCHITECTURE ROLE:
 *   Marketing landing-page section.
 *
 * KEY ELEMENTS:
 *   - CTASection (exported React.FC).
 *
 * DEPENDENCIES:
 *   - motion/react (motion); @/components/ui/Button (asChild); react-router (Link); lucide-react.
 *
 * DATA FLOW:
 *   Input:
 *     None (static content).
 *   Output:
 *     Rendered landing CTA with internal navigation links.
 *
 * CHANGE NOTES:
 *   - Upgraded contrast to bg-primary-600 for WCAG 2.2 AA (5.85:1)
 *   - Uses Button asChild with Link for accessible routing.
 *   - 2026-09-05: Added data source provenance chip per specs showing CoCT open data/ArcGIS FeatureServer
 *
 * AI AGENT NOTES:
 *   - Presentational; links only, no data logic.
 */

import React from 'react';
import { motion } from 'motion/react';
import { Button } from '@/components/ui/Button';
import { Link } from 'react-router';
import { ArrowRight, Sparkles } from 'lucide-react';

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

export const CTASection: React.FC = () => {
  return (
    <section className="py-24 sm:py-32 px-4 sm:px-6 relative z-10 overflow-hidden border-t border-surface-900 bg-surface-950/80">
      <div className="max-w-5xl mx-auto text-center relative z-10">
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          whileInView={{ opacity: 1, scale: 1 }}
          viewport={{ once: true }}
          className="mb-6 inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-primary-500/10 border border-primary-500/30 text-primary-300 text-xs font-semibold uppercase tracking-wider"
        >
          <Sparkles className="w-3.5 h-3.5 text-fynbos-gold" aria-hidden="true" /> Start Your Spatial Workflow Today
        </motion.div>

        <motion.h2
          initial={{ opacity: 0, scale: 0.95 }}
          whileInView={{ opacity: 1, scale: 1 }}
          viewport={{ once: true }}
          className="text-3xl sm:text-4xl md:text-5xl lg:text-6xl font-bold tracking-tight text-white mb-6 font-display text-balance"
        >
          Transform how you evaluate property in the <span className="text-primary-400">Western Cape.</span>
        </motion.h2>

        <motion.p
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ delay: 0.05 }}
          className="text-base sm:text-lg text-surface-300 max-w-2xl mx-auto mb-10 font-light text-balance"
        >
          Join leading property developers, municipal valuers, and spatial planners using CapeWise for verified urban intelligence.
        </motion.p>

        {/* Data source provenance chip */}
        <div className="mt-4 flex justify-center">
          <DataSourceChip />
        </div>

        <motion.div
          initial={{ opacity: 0, y: 30 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ delay: 0.1 }}
          className="flex flex-col sm:flex-row items-center justify-center gap-4 sm:gap-6"
        >
<Button asChild size="lg" className="w-full sm:w-auto px-8 py-4 text-base rounded-xl bg-primary-600 hover:bg-primary-500 text-white font-bold shadow-xl shadow-primary-600/25 transition-transform hover:scale-105 active:scale-95 border-0">
             <Link to="/app/map">
               Launch Interactive Map <ArrowRight className="w-4 h-4 ml-2" aria-hidden="true" />
             </Link>
           </Button>

<Button asChild size="lg" variant="outline" className="w-full sm:w-auto px-8 py-4 text-base rounded-xl border border-surface-50/20 hover:border-surface-50/40 hover:bg-surface-50/5 transition-transform hover:scale-105 backdrop-blur-xl text-white font-semibold">
             <Link to="/register-tenant">
               Start 14-Day Free Trial <ArrowRight className="w-4 h-4" aria-hidden="true" />
             </Link>
           </Button>
        </motion.div>
      </div>
    </section>
  );
};