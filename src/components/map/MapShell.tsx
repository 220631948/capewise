/**
 * ============================================================
 * FILE: src/components/map/MapShell.tsx
 * PURPOSE:
 *   Server-renderable shell component for /app/map. Renders the
 *   lightweight page structure (title, rail skeleton, layer panel
 *   header with LCP-critical text, map placeholder, status bar
 *   skeleton) without any browser APIs, maplibre-gl, or client-only
 *   hooks. Used by the Express SSR route to send paint-ready HTML
 *   before the client JS bundle parses, improving FCP and LCP on
 *   mobile devices where main-thread JS execution blocks rendering.
 * RESPONSIBILITIES:
 *   - Render sr-only page title
 *   - Render left discovery rail skeleton
 *   - Render layer panel header with LCP text content
 *   - Render map canvas placeholder div
 *   - Render status bar skeleton
 *   - Contain zero imports of window, document, localStorage, or maplibre-gl
 * ARCHITECTURE ROLE:
 *   SSR boundary component for CapeWise map page. Imported by
 *   src/entry-server.tsx for server-side HTML generation. Not imported
 *   by client-side MapPage.tsx (client renders full MapPage instead).
 * KEY ELEMENTS:
 *   - MapShell (default export, functional component)
 *   - No props (renders static shell content)
 * DEPENDENCIES:
 *   - React only (no maplibre-gl, no browser globals)
 * DATA FLOW:
 *   Input: none. Output: static JSX markup for server renderToString.
 * CHANGE NOTES:
 *   - Chrome-only unslop: loading skeletons now honour reduced-motion preferences.
 *   - 2026-10-30: Created for SSR implementation. Provides paint-ready
 *     HTML shell for /app/map before client JS hydration.
 * AI AGENT NOTES:
 *   - Never import maplibre-gl, react-map-gl, or any browser API.
 *   - Keep this component purely presentational with no hooks or state.
 *   - Any addition must remain safe for renderToString (no window/document).
 * ============================================================
 */
import React from "react";
import { cn } from "@/lib/utils";

function MapShell(): React.ReactNode {
  return (
    <div
      id="app-root-container"
      role="region"
      aria-label="Interactive Spatial Intelligence Map"
      className="relative isolate flex flex-col h-full w-full bg-surface-50 overflow-hidden"
    >
      {/* Page title (sr-only) */}
      <h1 className="sr-only">CapeWise Interactive Spatial Intelligence Map</h1>

      {/* Left discovery rail skeleton */}
      <aside
        className={cn(
          "hidden lg:flex flex-col w-64 bg-surface-50 dark:bg-surface-100 border-r border-surface-200 dark:border-surface-300",
          "flex-shrink-0"
        )}
      >
        <div className="p-4 text-xs text-surface-400 animate-pulse motion-reduce:animate-none">
          Loading spatial intelligence rail…
        </div>
      </aside>

      {/* Main map viewport area */}
      <main className="flex-1 relative w-full h-full bg-surface-100 dark:bg-surface-200 overflow-hidden">
        {/* Map canvas placeholder */}
        <div
          id="map-canvas-placeholder"
          className="w-full h-full relative bg-surface-100 dark:bg-surface-200"
          aria-label="Map canvas placeholder"
        >
          <div className="absolute inset-0 flex flex-col items-center justify-center text-surface-500 dark:text-surface-600">
            <div className="animate-pulse motion-reduce:animate-none h-8 w-8 rounded-full border-2 border-primary-500 border-t-transparent mb-3" />
            <p className="text-xs font-mono">Initializing GIS canvas…</p>
          </div>
        </div>

        {/* Top-center HUD skeleton */}
        <div
          className="absolute top-3 left-1/2 -translate-x-1/2 z-[var(--z-tool-strip,30)] pointer-events-none max-w-[calc(100vw-1rem)]"
        >
          <div className="h-10 w-48 rounded-full bg-surface-100 dark:bg-surface-200 animate-pulse motion-reduce:animate-none" />
        </div>

        {/* Bottom status bar skeleton */}
        <div
          className="absolute bottom-2 left-1/2 -translate-x-1/2 z-[var(--z-tool-strip,30)] h-8 rounded-full bg-surface-100 dark:bg-surface-200 animate-pulse motion-reduce:animate-none w-40"
        />
      </main>

      {/* Layer panel content (LCP-critical text) */}
      <section
        className={cn(
          "hidden lg:block w-64 bg-surface-50 dark:bg-surface-100 border-l border-surface-200 dark:border-surface-300",
          "flex-shrink-0"
        )}
      >
        <div className="px-4 py-1 border-b border-surface-100 dark:border-surface-300 bg-surface-50 dark:bg-surface-100 shrink-0 h-14 flex items-center justify-between">
          <h2 className="text-xs font-bold text-surface-900 tracking-tight uppercase truncate">
            Property Intelligence
          </h2>
        </div>
        <div className="p-3 bg-surface-50 dark:bg-surface-100">
          <p className="text-[10px] text-surface-700 mb-2 leading-tight px-1 font-medium">
            15-minute accessibility isochrones, statutory catchment floodlines,
            and municipal C3 maintenance hotspots.
          </p>
          <div className="text-xs text-surface-500 space-y-2">
            <p>Cadastre, zoning, and infrastructure layers available.</p>
            <p>Select a parcel to view statutory rates and valuation data.</p>
          </div>
        </div>
      </section>
    </div>
  );
}

export default MapShell;
