/**
 * ============================================================
 * FILE: src/components/landing/HeroSection.tsx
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
 * FILE: src/components/landing/HeroSection.tsx
 * PURPOSE:
 *   Primary landing-page hero section for GeoVerity / CapeWise.
 *   Articulates statutory municipal valuation, Surveyor-General cadastre,
 *   deterministic GIS math, and cryptographic SHA-256 sealed due diligence.
 *
 * RESPONSIBILITIES:
 *   - Render high-impact headline, sub-copy, and navigation CTAs
 *   - Display interactive mockup previewing Omni-Search (Cmd+K) and EPSG:4326 metadata
 *
 * ARCHITECTURE ROLE:
 *   Marketing landing-page hero section under / (ADR-0007).
 *
 * KEY ELEMENTS:
 *   - HeroSection (exported React.FC)
 *
 * DEPENDENCIES:
 *   - motion/react (motion); @/components/ui/Button; react-router (Link); lucide-react
 *
 * DATA FLOW:
 *   Input:
 *     None (static marketing copy)
 *   Output:
 *     Rendered hero section
 *
 * CHANGE NOTES:
 *   - Aligned with Antigravity 3.0 Evidence-Led Due Diligence architecture
 *
 * AI AGENT NOTES:
 *   - Decorative floating elements are aria-hidden for 100% accessibility
 * ============================================================
 */

import React from 'react';
import { motion } from 'motion/react';
import { Button } from '@/components/ui/Button';
import { Link } from 'react-router';
import { Search, MapPin, ShieldCheck, Command } from 'lucide-react';

export const HeroSection: React.FC = () => {
  return (
    <section className="relative min-h-screen flex flex-col items-center justify-center pt-20 px-6 overflow-hidden pointer-events-none">
      <div className="max-w-6xl mx-auto w-full flex flex-col items-center text-center pointer-events-auto mt-16 md:mt-0">

        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.05 }}
          className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary-500/10 border border-primary-500/30 text-primary-300 text-xs font-semibold uppercase tracking-wider mb-6"
        >
          <ShieldCheck className="w-3.5 h-3.5" /> City of Cape Town Statutory Valuation Roll (GV2025)
        </motion.div>

        <motion.h1
          initial={{ opacity: 0, y: 30 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          className="text-4xl sm:text-5xl md:text-6xl lg:text-7xl font-bold tracking-tight text-white mb-8 leading-[0.98] text-balance"
        >
          Evidence-Led Spatial Intelligence & <br className="hidden md:block" />
          <span className="text-transparent bg-clip-text bg-gradient-to-br from-white via-white/90 to-primary-400">
            Urban Property Due Diligence.
          </span>
        </motion.h1>

        <motion.p
          initial={{ opacity: 0, y: 30 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2 }}
          className="text-base sm:text-lg md:text-xl lg:text-2xl text-surface-200 mb-12 max-w-3xl leading-relaxed mx-auto font-light text-balance"
        >
          Automate municipal property research, deterministic spatial buffer analytics, and cryptographic SHA-256 sealed due diligence reports for the Western Cape.
        </motion.p>

        <motion.div
          initial={{ opacity: 0, y: 30 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.3 }}
          className="flex flex-col sm:flex-row items-center justify-center gap-4 w-full max-w-lg"
        >
          <Button asChild size="lg" className="w-full sm:w-auto px-8 py-4 text-base rounded-xl bg-primary-500 hover:bg-primary-400 text-white shadow-lg font-semibold transition-transform hover:scale-105 active:scale-95">
            <Link to="/app/dashboard">
              Open Workbench
            </Link>
          </Button>
          <Button asChild size="lg" variant="outline" className="w-full sm:w-auto px-8 py-4 text-base rounded-xl border border-white/20 hover:border-white/40 hover:bg-white/5 transition-transform hover:scale-105 backdrop-blur-xl text-white">
            <Link to="/app/map">
              Explore Map
            </Link>
          </Button>
        </motion.div>

        {/* Floating Product Mockups */}
        <div className="relative mt-16 w-full max-w-4xl h-48 md:h-64 pointer-events-none hidden sm:block">
          {/* Omni Search Mockup */}
          <motion.div
            initial={{ opacity: 0, y: 50 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.5, duration: 0.8 }}
            className="absolute left-1/2 -translate-x-1/2 top-4 w-full max-w-lg bg-surface-900/80 border border-white/15 backdrop-blur-xl rounded-full p-2.5 shadow-2xl flex items-center justify-between gap-3 text-left"
            aria-hidden="true"
          >
            <div className="flex items-center gap-2.5 pl-2">
              <Search className="w-4 h-4 text-primary-400" />
              <span className="text-surface-300 text-xs font-medium">Search 5 Retreat Rd, Erf 1029, or zoning layers...</span>
            </div>
            <div className="flex items-center gap-1 bg-surface-800 border border-surface-700 text-[10px] text-surface-400 px-2 py-0.5 rounded font-mono">
              <Command className="w-3 h-3" /> K
            </div>
          </motion.div>

          {/* Coordinate Datum Label */}
          <motion.div
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ delay: 0.7 }}
            className="absolute bottom-8 left-12 bg-surface-900/80 border border-white/10 text-[10px] text-primary-300 rounded-full px-3 py-1 font-mono tracking-wider uppercase shadow-xl"
            aria-hidden="true"
          >
            EPSG:4326 • 34.0531° S, 18.4721° E
          </motion.div>

          {/* Layer Verification Chips */}
          <motion.div
            initial={{ opacity: 0, x: 50 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: 0.8 }}
            className="absolute top-12 right-12 flex flex-col gap-2"
            aria-hidden="true"
          >
            <div className="bg-surface-900/80 backdrop-blur-md border border-emerald-500/30 text-[10px] text-emerald-300 rounded-full px-3 py-1 uppercase tracking-wider shadow-xl flex items-center gap-2">
              <div className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" /> 100% Provenance Verified
            </div>
            <div className="bg-surface-900/80 border border-white/10 text-[10px] text-surface-300 rounded-full px-3 py-1 uppercase tracking-wider shadow-xl flex items-center gap-2">
              <div className="w-2 h-2 rounded-full bg-primary-400" /> Statutory Rates GV2025
            </div>
          </motion.div>

          {/* Target Location Tag */}
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.9 }}
            className="absolute bottom-16 right-1/4 flex flex-col items-center"
            aria-hidden="true"
          >
            <div className="text-[10px] uppercase tracking-wider font-bold text-white bg-surface-900/90 px-2.5 py-1 rounded shadow-lg border border-white/10 mb-1">
              Erf 1029, Cafda Village
            </div>
            <MapPin className="w-6 h-6 text-primary-400 drop-shadow-md" />
          </motion.div>
        </div>
      </div>
    </section>
  );
};
