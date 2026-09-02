/**
 * ============================================================
 * FILE: src/components/landing/AnnouncementBanner.tsx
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
 * FILE: src/components/landing/AnnouncementBanner.tsx
 * PURPOSE:
 *   An animated, sticky announcement banner for the landing page to drive
 *   conversions and highlight MVP availability for Cape Town planners.
 *
 * RESPONSIBILITIES:
 *   - Render a dismissible or static banner at the very top of the layout.
 *   - Use generative UI styling (glowing borders, primary gradients).
 *
 * ARCHITECTURE ROLE:
 *   Presentational marketing component.
 *
 * KEY ELEMENTS:
 *   - AnnouncementBanner
 *
 * DEPENDENCIES:
 *   - lucide-react (Sparkles, ArrowRight)
 *
 * DATA FLOW:
 *   Static content for MVP launch.
 *
 * CHANGE NOTES:
 *   - Created for MVP marketing push.
 *
 * AI AGENT NOTES:
 *   - Use primary-500 and fynbos-green tokens.
 * ============================================================
 */
import React from 'react';
import { Sparkles, ArrowRight } from 'lucide-react';
import { Link } from 'react-router';

export const AnnouncementBanner: React.FC = () => {
  return (
    <div className="relative isolate flex items-center gap-x-6 overflow-hidden bg-surface-900 px-6 py-2.5 sm:px-3.5 justify-center border-b border-primary-500/30">
      <div className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_center,_var(--tw-gradient-stops))] from-primary-500/20 via-surface-900 to-surface-900 opacity-50" />
      <div className="flex items-center gap-x-4">
        <p className="text-sm/6 text-white font-medium flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-fynbos-gold animate-pulse" />
          <strong className="font-semibold text-primary-400">CapeWise MVP is Live</strong>
          <svg viewBox="0 0 2 2" className="mx-2 inline h-0.5 w-0.5 fill-current"><circle cx={1} cy={1} r={1} /></svg>
          Exclusive early access for City of Cape Town urban planners and GIS analysts.
        </p>
        <Link
          to="/signup"
          className="flex-none rounded-full bg-primary-500 px-3.5 py-1 text-xs font-semibold text-white shadow-sm hover:bg-primary-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-500 transition-all flex items-center gap-1 group"
        >
          Request Access <ArrowRight className="w-3 h-3 group-hover:translate-x-0.5 transition-transform" />
        </Link>
      </div>
    </div>
  );
};
