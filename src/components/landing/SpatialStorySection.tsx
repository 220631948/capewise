/**
 * ============================================================
 * FILE: src/components/landing/SpatialStorySection.tsx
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
 * FILE: src/components/landing/SpatialStorySection.tsx
 * PURPOSE:
 *   Landing-page narrative section with a headline about exploring local
 *   Cape Town data and a row of use-case chips (Transport, Facilities,
 *   Land Use, Environmental Risk, Water Systems, Municipal Boundaries).
 *
 * RESPONSIBILITIES:
 *   - Render the story headline with scroll-triggered animation.
 *   - Display the USE_CASES chip grid.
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
 *   - Presentational; copy and chips are hard-coded.
 *
 * AI AGENT NOTES:
 *   - No state or data logic.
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
  { icon: Bus, label: "Transport" },
  { icon: Building2, label: "Public Facilities" },
  { icon: Briefcase, label: "Land Use" },
  { icon: ShieldAlert, label: "Environmental Risk" },
  { icon: Droplets, label: "Water Systems" },
  { icon: MapIcon, label: "Municipal Boundaries" },
];

export const SpatialStorySection = () => {
  return (
    <section className="py-24 sm:py-32 px-4 sm:px-6 relative z-10 bg-transparent">
      <div className="max-w-7xl mx-auto flex flex-col items-center text-center">
        <motion.h2
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          className="text-2xl sm:text-3xl md:text-4xl lg:text-5xl font-bold tracking-tight text-white mb-6 sm:mb-8 max-w-4xl leading-snug"
        >
          From the City Bowl to the Cape Flats, from False Bay to the Winelands — explore local data in its geographic context.
        </motion.h2>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ delay: 0.2 }}
          className="flex flex-wrap justify-center gap-3 sm:gap-4 mt-6 sm:mt-8"
        >
          {USE_CASES.map((item) => (
            <div
              key={item.label}
              className="px-4 sm:px-5 py-3 sm:py-4 rounded-xl sm:rounded-2xl bg-white/5 border border-white/10 flex items-center gap-2 sm:gap-3 hover:bg-white/10 transition-colors backdrop-blur-md"
            >
              <item.icon className="w-4 sm:w-5 h-4 sm:h-5 text-primary-400" strokeWidth={1.5} />
              <span className="text-xs sm:text-sm font-semibold text-white/80 tracking-wide whitespace-nowrap">
                {item.label}
              </span>
            </div>
          ))}
        </motion.div>
      </div>
    </section>
  );
};
