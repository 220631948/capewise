/**
 * ============================================================
 * FILE: src/components/AppIndexRedirect.tsx
 * PURPOSE:
 *   Role-aware index redirect for the `/app` root route. Extracted from
 *   src/App.tsx so the global app entry does not statically import
 *   useProfile (and transitively Firebase).
 *
 * RESPONSIBILITIES:
 *   - Read isSuperAdmin, isTenantAdmin, and browseMode from useProfile()
 *   - Redirect admin users in admin browseMode to their respective dashboard
 *   - Redirect all other users (including guests) to `/app/map`
 *
 * ARCHITECTURE ROLE:
 *   Lazy index route element under `/app` in src/App.tsx.
 *
 * KEY ELEMENTS:
 *   - AppIndexRedirect (named export)
 *
 * DEPENDENCIES:
 *   - react, react-router (Navigate)
 *   - @/contexts/useProfile (useProfile)
 *
 * DATA FLOW:
 *   Input: ProfileContext role and browseMode
 *   Output: <Navigate> to admin-dashboard, tenant-dashboard, or map
 *
 * CHANGE NOTES:
 *   - Extracted from src/App.tsx to eliminate static ProfileContext import
 *     from the public landing chunk.
 * ============================================================
 */
import React from 'react';
import { Navigate } from 'react-router';
import { useProfile } from '@/contexts/useProfile';

export const AppIndexRedirect: React.FC = () => {
  const { isSuperAdmin, isTenantAdmin, browseMode } = useProfile();
  if (isSuperAdmin && browseMode === 'admin') {
    return <Navigate to="admin-dashboard" replace />;
  }
  if (isTenantAdmin && browseMode === 'admin') {
    return <Navigate to="tenant-dashboard" replace />;
  }
  return <Navigate to="map" replace />;
};
