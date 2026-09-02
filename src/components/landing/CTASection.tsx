/**
 * ============================================================
 * FILE: src/components/landing/CTASection.tsx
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
 * FILE: src/components/landing/CTASection.tsx
 * PURPOSE:
 *   Landing-page call-to-action section with a large headline and two
 *   navigation buttons: "Launch Map" (/app/map) and "View Demo Layers"
 *   (/sources).
 *
 * RESPONSIBILITIES:
 *   - Render the closing CTA heading with scroll-triggered animations.
 *   - Provide primary/outline button navigation to the map and sources.
 *
 * ARCHITECTURE ROLE:
 *   Marketing landing-page section.
 *
 * KEY ELEMENTS:
 *   - CTASection (exported React.FC).
 *
 * DEPENDENCIES:
 *   - motion/react (motion); @/components/ui/Button (asChild); react-router (Link).
 *
 * DATA FLOW:
 *   Input:
 *     None (static content).
 *   Output:
 *     Rendered landing CTA with internal navigation links.
 *
 * CHANGE NOTES:
 *   - Uses Button asChild with Link for accessible routing.
 *
 * AI AGENT NOTES:
 *   - Presentational; links only, no data logic.
 * ============================================================
 */
import React from 'react';
import { motion } from 'motion/react';
import { Button } from '@/components/ui/Button';
import { Link } from 'react-router';

export const CTASection = () => {
  return (
    <section className="py-24 sm:py-32 px-4 sm:px-6 relative z-10 overflow-hidden">
      <div className="max-w-5xl mx-auto text-center relative z-10">
        <motion.h2
          initial={{ opacity: 0, scale: 0.95 }}
          whileInView={{ opacity: 1, scale: 1 }}
          viewport={{ once: true }}
          className="text-3xl sm:text-4xl md:text-5xl lg:text-6xl font-bold tracking-tight text-white mb-12 sm:mb-16"
        >
          Start exploring the Western Cape spatially.
        </motion.h2>

        <motion.div
          initial={{ opacity: 0, y: 30 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ delay: 0.1 }}
          className="flex flex-col sm:flex-row items-center justify-center gap-4 sm:gap-6"
        >
          <Button asChild size="lg" className="w-full sm:w-auto px-8 py-4 text-base rounded-xl bg-primary-500 hover:bg-primary-400 text-white shadow-[0_0_40px_-10px_rgba(14,152,217,0.5)] font-semibold transition-transform hover:scale-105 active:scale-95 focus-visible:ring-2 focus-visible:ring-primary-400 focus-visible:ring-offset-2 focus-visible:ring-offset-surface-950 border-0">
            <Link to="/app/map">
              Launch Map
            </Link>
          </Button>
          <Button asChild size="lg" variant="outline" className="w-full sm:w-auto px-8 py-4 text-base rounded-xl border border-white/20 hover:border-white/40 hover:bg-white/5 transition-transform hover:scale-105 backdrop-blur-xl text-white focus-visible:ring-2 focus-visible:ring-primary-400 focus-visible:ring-offset-2 focus-visible:ring-offset-surface-950">
            <Link to="/sources">
              View Demo Layers
            </Link>
          </Button>
        </motion.div>
      </div>
    </section>
  );
};

