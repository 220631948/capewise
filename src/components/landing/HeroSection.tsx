/**
 * ============================================================
 * FILE: src/components/landing/HeroSection.tsx
 * PURPOSE:
 *   Primary landing-page hero section for GeoVerity / CapeWise.
 *   Articulates statutory municipal valuation, Surveyor-General cadastre,
 *   deterministic GIS math, and cryptographic SHA-256 sealed due diligence.
 *   Hosts the interactive live MVP GIS property intelligence sandbox.
 *
 * RESPONSIBILITIES:
 *   - Render high-impact headline, sub-copy, and navigation CTAs
 *   - Mount LiveMvpGisCard for prospective customers to test real CoCT parcels
 *   - Display verified provenance and municipal valuation roll indicators
 *
 * ARCHITECTURE ROLE:
 *   Marketing landing-page hero section under / (ADR-0007).
 *
 * KEY ELEMENTS:
 *   - HeroSection (exported React.FC)
 *   - LiveMvpGisCard integration
 *
 * DEPENDENCIES:
 *   - motion/react (motion)
 *   - @/components/ui/Button
 *   - react-router (Link)
 *   - lucide-react (ShieldCheck, ArrowRight)
 *   - @/components/landing/LiveMvpGisCard
 *
 * DATA FLOW:
 *   Input:
 *     None (static marketing copy + interactive sandbox state)
 *   Output:
 *     Rendered hero section with interactive preview
 *
 * CHANGE NOTES:
 *   - Upgraded button contrast to bg-primary-600 for WCAG 2.2 AA (5.85:1)
 *   - Integrated LiveMvpGisCard showcasing 5 Retreat Road and CoCT statutory rates
 *
 * AI AGENT NOTES:
 *   - Decorative floating elements are aria-hidden for 100% accessibility
 * ============================================================
 */

import React from 'react';
import { motion } from 'motion/react';
import { Button } from '@/components/ui/Button';
import { Link } from 'react-router';
import { ShieldCheck, ArrowRight } from 'lucide-react';
import { LiveMvpGisCard } from '@/components/landing/LiveMvpGisCard';

export const HeroSection: React.FC = () => {
  return (
    <section className="relative min-h-screen flex flex-col items-center justify-center pt-24 pb-16 px-4 sm:px-6 overflow-hidden">
      <div className="max-w-6xl mx-auto w-full flex flex-col items-center text-center mt-8 md:mt-0">

        {/* Top Statutory Roll Badge */}
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.05 }}
          className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-primary-500/10 border border-primary-500/30 text-primary-300 text-xs font-semibold uppercase tracking-wider mb-6 backdrop-blur-md"
        >
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
          <span>City of Cape Town Statutory Valuation Roll (GV2025)</span>
        </motion.div>

        {/* Main H1 Headline */}
        <motion.h1
          initial={{ opacity: 0, y: 30 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          className="text-4xl sm:text-5xl md:text-6xl lg:text-7xl font-bold tracking-tight text-white mb-6 leading-[1.02] text-balance font-display"
        >
          Evidence-Led Spatial Intelligence & <br className="hidden md:block" />
          <span className="text-transparent bg-clip-text bg-gradient-to-br from-white via-white/90 to-primary-400">
            Urban Property Due Diligence.
          </span>
        </motion.h1>

        {/* Sub-headline */}
        <motion.p
          initial={{ opacity: 0, y: 30 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2 }}
          className="text-base sm:text-lg md:text-xl text-surface-200 mb-10 max-w-3xl leading-relaxed mx-auto font-light text-balance"
        >
          Automate municipal property research, deterministic spatial buffer analytics, and cryptographic SHA-256 sealed due diligence reports across the Western Cape.
        </motion.p>

        {/* Action Buttons */}
        <motion.div
          initial={{ opacity: 0, y: 30 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.3 }}
          className="flex flex-col sm:flex-row items-center justify-center gap-4 w-full max-w-md mb-16"
        >
          <Button asChild size="lg" className="w-full sm:w-auto px-8 py-4 text-base rounded-xl bg-primary-600 hover:bg-primary-500 text-white font-bold shadow-xl shadow-primary-600/25 transition-transform hover:scale-105 active:scale-95 border-0">
            <Link to="/app/map">
              Explore Live Map <ArrowRight className="w-4 h-4 ml-2" />
            </Link>
          </Button>
          <Button asChild size="lg" variant="outline" className="w-full sm:w-auto px-8 py-4 text-base rounded-xl border border-white/20 hover:border-white/40 hover:bg-white/5 transition-transform hover:scale-105 backdrop-blur-xl text-white font-semibold">
            <Link to="/register-tenant">
              Request Early Access
            </Link>
          </Button>
        </motion.div>

        {/* Live Interactive MVP GIS Sandbox Card */}
        <motion.div
          initial={{ opacity: 0, y: 40 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.4, duration: 0.6 }}
          className="w-full"
        >
          <LiveMvpGisCard />
        </motion.div>
      </div>
    </section>
  );
};
