/**
 * ============================================================
 * FILE: src/layouts/SourcesHealthLayout.tsx
 * PURPOSE:
 *   Route-scoped wrapper for the public /sources and /sources/:sourceId
 *   catalog routes. Mounts ConnectionHealthProvider around the Outlet so
 *   DataStatusBanner and ConnectionDashboard receive live service health
 *   without pulling ConnectionHealthContext into the `/` landing bundle.
 *
 * RESPONSIBILITIES:
 *   - Mount ConnectionHealthProvider for /sources* routes
 *   - Render child routes via <Outlet /> without adding a <main> landmark
 *
 * ARCHITECTURE ROLE:
 *   Lazy nested route layout under PublicLayout for the public data catalog.
 *
 * KEY ELEMENTS:
 *   - SourcesHealthLayout (named export)
 *
 * DEPENDENCIES:
 *   - react, react-router (Outlet)
 *   - @/contexts/ConnectionHealthContext (ConnectionHealthProvider)
 *
 * DATA FLOW:
 *   Input: router outlet children
 *   Output: ConnectionHealthProvider-wrapped outlet
 *
 * CHANGE NOTES:
 *   - Created to scope ConnectionHealthProvider to /app/* and /sources*
 *     while keeping the public landing page preload graph lean.
 *
 * AI AGENT NOTES:
 *   - Do not render a <main> landmark here; PublicLayout owns the sole <main>.
 * ============================================================
 */
import React from 'react';
import { Outlet } from 'react-router';
import { ConnectionHealthProvider } from '@/contexts/ConnectionHealthContext';

export const SourcesHealthLayout: React.FC = () => (
  <ConnectionHealthProvider>
    <Outlet />
  </ConnectionHealthProvider>
);
