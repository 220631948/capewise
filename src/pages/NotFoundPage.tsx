/**
 * ============================================================
 * FILE: src/pages/NotFoundPage.tsx
 * PURPOSE:
 *   Client-side 404 for any path that matches no registered route.
 *   Replaces the previous silent redirect to the landing page
 *   (QA-F-006 / ADR-QA-013), so typos and retired links are
 *   distinguishable from a successful navigation.
 * RESPONSIBILITIES:
 *   - Render an accessible not-found heading and recovery links.
 *   - Offer both the public landing and the guest-capable map.
 * ARCHITECTURE ROLE:
 *   Leaf page mounted by the wildcard route inside PublicLayout.
 *   No auth, data, or network dependency.
 * KEY ELEMENTS:
 *   - NotFoundPage (named export)
 * DEPENDENCIES:
 *   - react, react-router (Link), lucide-react, @/hooks/useRouteMeta
 * DATA FLOW:
 *   Input: none. Output: static 404 surface + document.title/meta description update.
 * CHANGE NOTES:
 *   - 2026-12-27: Added public-editorial to the root container so bg-surface-950
 *     resolves when rendered under /app manifest fallbacks outside PublicLayout.
 *   - 2026-12-21: Added useRouteMeta call so unknown paths set a descriptive
 *     404 page title instead of retaining the previous route's title.
 *   - 2026-12-21: Updated surface and text tokens to dark public-editorial
 *     tokens (bg-surface-950, text-surface-50, text-surface-300, dark button
 *     borders) so 404 routes blend with PublicLayout without a light-mode band.
 *   - 2026-11-03: created for QA-F-006. The SPA rewrite still returns
 *     HTTP 200; a hosting-level 404 is a separate follow-up.
 * AI AGENT NOTES:
 *   - Keep this page dependency-free; it must render when chunks or
 *     APIs are failing.
 *   - Do not add auth checks here.
 * ============================================================
 */
import React from 'react';
import { Link } from 'react-router';
import { Compass, Map as MapIcon } from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';

export const NotFoundPage: React.FC = () => {
  useRouteMeta({
    title: 'Page not found — CapeWise GIS',
    description:
      'The requested page could not be found on CapeWise GIS. Return to the home page or open the interactive Cape Town spatial map.',
  });

  return (
    <div className="public-editorial flex flex-1 min-h-[70vh] items-center justify-center bg-surface-950 text-surface-50 px-4 py-16">
      <div className="w-full max-w-lg text-center">
        <p className="font-mono text-xs uppercase tracking-[0.2em] text-primary-400">404</p>
        <h1 className="mt-3 font-display text-3xl font-bold tracking-tight text-surface-50 sm:text-4xl">
          Page not found
        </h1>
        <p className="mt-4 text-base leading-relaxed text-surface-300">
          The address you followed does not match any CapeWise page. It may have moved, or the
          link may contain a typo.
        </p>
        <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
          <Link
            to="/"
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-primary-600 px-5 py-2.5 text-sm font-semibold text-surface-50 transition-colors hover:bg-primary-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <Compass className="h-4 w-4" aria-hidden="true" />
            Back to home
          </Link>
          <Link
            to="/app/map"
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-surface-700 bg-surface-900 px-5 py-2.5 text-sm font-semibold text-surface-100 transition-colors hover:bg-surface-800 hover:text-surface-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <MapIcon className="h-4 w-4" aria-hidden="true" />
            Open the map
          </Link>
        </div>
      </div>
    </div>
  );
};
