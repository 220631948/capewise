/**
 * ============================================================
 * FILE: src/layouts/PublicLayout.tsx
 * PURPOSE:
 *   Public-facing layout shell for unauthenticated routes (landing, sources,
 *   sign-in/sign-up). Renders a sticky header with brand, nav, and
 *   auth-state-dependent CTAs, plus a footer, around an Outlet.
 *
 * RESPONSIBILITIES:
 *   - Render the public header with brand, nav links, and auth actions
 *   - Render the public footer with provenance and copyright info
 *   - Mount child route content via <Outlet/>
 *
 * ARCHITECTURE ROLE:
 *   Public layout complementing AppLayout; wraps marketing/auth/catalog routes
 *   for visitors who are not yet signed in.
 *
 * KEY ELEMENTS:
 *   - PublicLayout (exported functional component)
 *
 * DEPENDENCIES:
 *   - react, react-router (Outlet, Link)
 *   - @/contexts/AuthContext (useAuth)
 *   - @/components/ui/Button
 *
 * DATA FLOW:
 *   Input:
 *     current auth user and logout action from useAuth()
 *   Output:
 *     rendered public header/footer with routed child content via <Outlet/>
 *
 * CHANGE NOTES:
 *   - Upgraded header and footer contrast for WCAG 2.2 AA (5.85:1)
 *   - Added direct links to Live Map and Registration
 *   - ADD-ONLY mobile nav (<md) mirroring desktop destinations; >=44px targets + focus-visible ring
 *   - 2026-09-04: Aligned brand link accessible name with visible text to eliminate Lighthouse label-content-name-mismatch.
 *   - 2026-09-09: Integrated Beta badge directly into brand header, replacing separate AnnouncementBanner, and aligned aria-label with visible text.
 *
 * AI AGENT NOTES:
 *   - Uses surface-* and primary-* design tokens only
 *   - Public shell wraps landing; do not mount GIS vendor chunks here (keep lazy in sections)
 * ============================================================
 */

import React from 'react';
import { Outlet, Link } from 'react-router';
import { MapPin } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/contexts/AuthContext';

export const PublicLayout: React.FC = () => {
  const { user, logout } = useAuth();
  
  return (
    <div className="min-h-screen flex flex-col bg-surface-950 text-surface-50 relative selection:bg-primary-500/30">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-toast focus:rounded-lg focus:bg-primary-600 focus:px-4 focus:py-2 focus:text-sm focus:font-bold focus:text-surface-50 focus:shadow-lg"
      >
        Skip to main content
      </a>
      <header className="sticky top-0 z-50 w-full border-b border-surface-800 bg-surface-950/80 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-6 h-20 flex items-center justify-between">
          <Link to="/" aria-label="CapeWise GIS Beta — Urban Property Intelligence" className="flex items-center gap-4 rounded-lg hover:opacity-80 transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]">
            <div className="w-10 h-10 bg-primary-600 rounded-xl flex items-center justify-center text-surface-50 shrink-0 shadow-lg shadow-primary-600/20 rotate-3">
              <MapPin className="h-6 w-6" />
            </div>
            <div className="font-bold text-surface-50 leading-none tracking-tighter text-lg hidden sm:block font-display">
              CapeWise GIS
              <span className="ml-2 inline-flex items-center rounded-full border border-primary-500/30 bg-primary-500/10 px-2 py-0.5 align-middle text-[10px] font-mono font-bold uppercase tracking-widest text-primary-400">Beta</span>
              <br/><span className="text-surface-300 font-light text-[11px] uppercase tracking-[0.2em]">Urban Property Intelligence</span>
            </div>
          </Link>
          <nav aria-label="Primary" className="hidden md:flex items-center gap-8 text-xs font-bold text-surface-200 uppercase tracking-wider font-mono">
            <Link to="/app/map" className="rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] hover:text-primary-400 transition-colors">Live Map</Link>
            <a href="#pricing" className="rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] hover:text-primary-400 transition-colors">Pricing</a>
            <a href="#faq" className="rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] hover:text-primary-400 transition-colors">FAQ</a>
            <Link to="/sources" className="rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] hover:text-primary-400 transition-colors">Catalog</Link>
          </nav>
          <div className="flex items-center gap-4">
            {user ? (
              <div className="flex items-center gap-3">
                <Button asChild className="rounded-full bg-primary-600 hover:bg-primary-500 text-surface-50 font-bold px-6 shadow-xl border-0">
                  <Link to="/app/map">Workbench</Link>
                </Button>
                <Button 
                  onClick={async () => {
                    try {
                      await logout();
                    } catch (err) {
                      console.error("Logout failed:", err);
                    }
                  }}
                  variant="outline" 
                  className="rounded-full border border-surface-700 text-surface-200 hover:bg-surface-800 hover:text-surface-50 font-semibold px-4 shadow-xl"
                >
                  Sign Out
                </Button>
              </div>
            ) : (
              <>
                <Button variant="ghost" asChild className="hidden sm:inline-flex text-surface-200 hover:text-surface-50 hover:bg-surface-800 font-semibold text-xs">
                  <Link to="/sign-in">Sign In</Link>
                </Button>
                <Button asChild className="bg-primary-600 hover:bg-primary-500 text-surface-50 font-bold rounded-full px-6 shadow-lg shadow-primary-600/20 border-0 text-xs">
                  <Link to="/register-tenant">Get Started</Link>
                </Button>
              </>
            )}
          </div>
        </div>
      </header>
      {/* ADD-ONLY mobile nav (<md): same destinations as desktop, >=44px targets, focus-visible ring. */}
      <nav aria-label="Mobile" className="md:hidden border-b border-surface-800 bg-surface-950/95 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-6 py-2 flex items-center gap-2 text-xs font-bold text-surface-200 uppercase tracking-wider font-mono">
          <Link
            to="/app/map"
            className="min-h-[44px] inline-flex items-center px-3 rounded-lg hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Live Map
          </Link>
          <a
            href="#pricing"
            className="min-h-[44px] inline-flex items-center px-3 rounded-lg hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Pricing
          </a>
          <a
            href="#faq"
            className="min-h-[44px] inline-flex items-center px-3 rounded-lg hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            FAQ
          </a>
          <Link
            to="/sources"
            className="min-h-[44px] inline-flex items-center px-3 rounded-lg hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Catalog
          </Link>
        </div>
      </nav>
      
      <main id="main-content" tabIndex={-1} className="flex-1 flex flex-col">
        <Outlet />
      </main>
      
      <footer className="border-t border-surface-800 bg-surface-950 py-12">
        <div className="max-w-7xl mx-auto px-6 flex flex-col md:flex-row justify-between items-center gap-8">
          <div className="flex flex-col items-center md:items-start gap-4">
            <div className="flex items-center gap-3">
              <div className="w-6 h-6 bg-surface-800 rounded flex items-center justify-center">
                <MapPin className="h-3 w-3 text-primary-400" />
              </div>
              <span className="text-[10px] font-bold text-surface-300 uppercase tracking-[0.3em] font-mono">
                CapeWise Spatial Node • City of Cape Town
              </span>
            </div>
            <p className="text-xs text-surface-300 font-medium">
              &copy; {new Date().getFullYear()} CapeWise Urban Property Intelligence. Verified geospatial provenance.
            </p>
          </div>
          <div className="flex items-center gap-6 text-xs font-bold text-surface-300 uppercase tracking-wider font-mono">
            <Link to="/app/map" className="rounded hover:text-surface-50 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]">Live Map</Link>
            <Link to="/sources" className="rounded hover:text-surface-50 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]">Data Catalog</Link>
            <span className="w-1 h-1 bg-surface-700 rounded-full" />
            <span className="text-emerald-400 font-bold">100% Online</span>
          </div>
        </div>
      </footer>
    </div>
  );
};
