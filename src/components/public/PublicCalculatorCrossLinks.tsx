/**
 * ============================================================
 * FILE: src/components/public/PublicCalculatorCrossLinks.tsx
 * PURPOSE:
 *   Consistent cross-navigation strip and statutory legal footer for
 *   CapeWise's public calculator pages (/zoning, /solar, /udz).
 *
 * RESPONSIBILITIES:
 *   - Link visitors across /zoning, /solar, /udz, /rates, and /app/map
 *   - Render plain-text statutory disclaimer and links to /terms, /privacy, /paia
 *   - Enforce >=44px touch targets and visible focus-ring outlines
 *
 * ARCHITECTURE ROLE:
 *   Shared navigation footer block under .public-editorial pages.
 *
 * KEY ELEMENTS:
 *   - PublicCalculatorCrossLinks (exported component)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link)
 *   - lucide-react
 *
 * DATA FLOW:
 *   Input: currentRoute identifier and plain-text disclaimer copy
 *   Output: Cross-navigation cards + legal footer
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for public statutory calculators suite (/zoning, /solar, /udz).
 *
 * AI AGENT NOTES:
 *   - Keep zero heavy GIS imports here; pure Link navigation only.
 * ============================================================
 */

import React from 'react';
import { Link } from 'react-router';
import { Building2, Sun, Landmark, Calculator, MapPin } from 'lucide-react';

export type PublicCalculatorRouteId = 'zoning' | 'solar' | 'udz';

interface CrossLinkItem {
  id: string;
  to: string;
  label: string;
  caption: string;
  icon: React.ElementType;
}

const CROSS_LINKS: readonly CrossLinkItem[] = [
  {
    id: 'zoning',
    to: '/zoning',
    label: 'DMS 2015 Zoning',
    caption: 'Second-dwelling & primary rights',
    icon: Building2,
  },
  {
    id: 'solar',
    to: '/solar',
    label: 'Solar Payback & SSEG',
    caption: 'Suburb ROI & CoCT tariffs',
    icon: Sun,
  },
  {
    id: 'udz',
    to: '/udz',
    label: 'UDZ Tax Incentive',
    caption: 'Section 13quat zone check',
    icon: Landmark,
  },
  {
    id: 'rates',
    to: '/rates',
    label: 'Municipal Rates',
    caption: 'FY2026/27 CoCT rates estimate',
    icon: Calculator,
  },
  {
    id: 'map',
    to: '/app/map',
    label: 'Live Cape Town Map',
    caption: 'Explore parcels & overlays',
    icon: MapPin,
  },
];

export interface PublicCalculatorCrossLinksProps {
  currentRoute: PublicCalculatorRouteId;
  disclaimer: string;
}

export const PublicCalculatorCrossLinks: React.FC<PublicCalculatorCrossLinksProps> = ({
  currentRoute,
  disclaimer,
}) => {
  const otherLinks = CROSS_LINKS.filter((item) => item.id !== currentRoute);

  return (
    <div className="space-y-6">
      <section aria-labelledby="more-public-tools-heading" className="space-y-3">
        <h2
          id="more-public-tools-heading"
          className="text-sm font-bold uppercase tracking-wider text-surface-200 font-mono"
        >
          More Cape Town Property Calculators
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {otherLinks.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.id}
                to={item.to}
                className="flex min-h-[44px] flex-col justify-between gap-1 rounded-xl border border-surface-800 bg-surface-900 p-4 hover:border-primary-500/40 hover:bg-surface-800 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <span className="inline-flex items-center gap-2 text-sm font-bold text-surface-50">
                  <Icon className="h-4 w-4 text-primary-400 shrink-0" aria-hidden="true" />
                  {item.label}
                </span>
                <span className="text-xs text-surface-300">{item.caption}</span>
              </Link>
            );
          })}
        </div>
      </section>

      <footer className="rounded-xl border border-surface-800 bg-surface-900 p-5 text-xs text-surface-300 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl leading-relaxed">{disclaimer}</p>
        <div className="flex flex-wrap items-center gap-4">
          <Link
            to="/terms"
            className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Terms of Use
          </Link>
          <Link
            to="/privacy"
            className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Privacy Policy
          </Link>
          <Link
            to="/paia"
            className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            PAIA Manual
          </Link>
        </div>
      </footer>
    </div>
  );
};
