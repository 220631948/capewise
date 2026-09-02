/**
 * ============================================================
 * FILE: src/layouts/PublicLayout.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's layouts layer, contributing to overall system architecture.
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
 *   - No leading directive; header inserted at top of file
 *
 * AI AGENT NOTES:
 *   - Uses surface-* and primary-* design tokens only
 * ============================================================
 */
import React from 'react';
import { Outlet, Link } from 'react-router';
import { MapPin } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/contexts/AuthContext';

export const PublicLayout = () => {
  const { user, logout } = useAuth();
  
  return (
    <div className="min-h-screen flex flex-col bg-surface-950 text-surface-50 relative selection:bg-primary-500/30">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:rounded-lg focus:bg-primary-500 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white focus:shadow-lg"
      >
        Skip to main content
      </a>
      <header className="sticky top-0 z-50 w-full border-b border-white/5 bg-surface-950/80 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-6 h-20 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-4 hover:opacity-80 transition-opacity">
            <div className="w-10 h-10 bg-primary-600 rounded-xl flex items-center justify-center text-white shrink-0 shadow-lg shadow-primary-600/20 rotate-3">
              <MapPin className="h-6 w-6" />
            </div>
            <div className="font-bold text-white leading-none tracking-tighter text-lg hidden sm:block font-display">
              CapeTown Urban<br/><span className="text-surface-400 font-light text-[11px] uppercase tracking-[0.2em]">Spatial System</span>
            </div>
          </Link>
          <nav className="hidden md:flex items-center gap-10 text-[11px] font-bold text-surface-300 uppercase tracking-widest font-mono">
            <Link to="/sources" className="hover:text-white transition-colors">Catalog</Link>
          </nav>
          <div className="flex items-center gap-6">
            {user ? (
              <div className="flex items-center gap-3">
                <Button asChild className="rounded-full bg-surface-50 text-surface-950 hover:bg-surface-200 font-bold px-8 shadow-xl">
                  <Link to="/app/map">Platform</Link>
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
                  className="rounded-full border border-white/20 text-white hover:bg-white/10 hover:text-white font-bold px-6 shadow-xl"
                >
                  Logout
                </Button>
              </div>
            ) : (
              <>
                <Button variant="ghost" asChild className="hidden sm:inline-flex text-surface-400 hover:text-white hover:bg-white/5 font-bold">
                  <Link to="/sign-in">Sign In</Link>
                </Button>
                <Button asChild className="bg-primary-600 hover:bg-primary-500 rounded-full font-bold px-8 shadow-[0_10px_30px_-5px_rgba(20,184,166,0.4)]">
                  <Link to="/sign-up">Access</Link>
                </Button>
              </>
            )}
          </div>
        </div>
      </header>
      
      <main id="main-content" tabIndex={-1} className="flex-1 flex flex-col">
        <Outlet />
      </main>
      
      <footer className="border-t border-white/5 bg-surface-950 py-12">
        <div className="max-w-7xl mx-auto px-6 flex flex-col md:flex-row justify-between items-center gap-8">
          <div className="flex flex-col items-center md:items-start gap-4">
            <div className="flex items-center gap-3">
              <div className="w-6 h-6 bg-surface-800 rounded flex items-center justify-center">
                <MapPin className="h-3 w-3 text-surface-400" />
              </div>
              <span className="text-[10px] font-bold text-surface-400 uppercase tracking-[0.4em] font-mono">
                CPT-URBAN Spatial Node
              </span>
            </div>
            <p className="text-[11px] text-surface-400 font-medium">
              &copy; {new Date().getFullYear()} CapeTown Urban Property Intelligence. Verified geospatial provenance.
            </p>
          </div>
          <div className="flex items-center gap-8 text-[11px] font-bold text-surface-300 uppercase tracking-[0.2em] font-mono">
            <Link to="/sources" className="hover:text-white transition-colors">Catalog</Link>
            <span className="w-1 h-1 bg-surface-800 rounded-full" />
            <span className="text-emerald-400">Service Active</span>
          </div>
        </div>
      </footer>
    </div>
  );
};
