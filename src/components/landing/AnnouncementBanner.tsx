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
 *   - AnnouncementBanner (exported React.FC)
 *
 * DEPENDENCIES:
 *   - lucide-react (Sparkles, ArrowRight)
 *   - react-router (Link)
 *
 * DATA FLOW:
 *   Static content for MVP launch.
 *
 * CHANGE NOTES:
 *   - Upgraded contrast to bg-primary-600 for WCAG 2.2 AA.
 *   - 2026-09-05 a11y: decorative icons aria-hidden; pulse/transition gated
 *     with motion-reduce; CTA link meets 44px touch target.
 *
 * AI AGENT NOTES:
 *   - Use primary-600 and fynbos-green tokens.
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
        <p className="text-xs sm:text-sm text-white font-medium flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-fynbos-gold animate-pulse motion-reduce:animate-none" aria-hidden="true" />
          <strong className="font-semibold text-primary-400">CapeWise MVP is Live</strong>
          <span className="hidden sm:inline text-surface-300" aria-hidden="true">•</span>
          <span className="hidden sm:inline text-surface-200">Exclusive early access for City of Cape Town urban planners, valuers & analysts.</span>
        </p>
        <Link
          to="/register-tenant"
          className="flex-none rounded-full bg-primary-600 px-3.5 py-1 text-xs font-bold text-white shadow-sm hover:bg-primary-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600 transition-all flex items-center gap-1 group min-h-[44px]"
        >
          Request Access <ArrowRight className="w-3 h-3 group-hover:translate-x-0.5 transition-transform motion-reduce:transition-none" aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
};
