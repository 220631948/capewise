/**
 * ============================================================
 * FILE: src/components/routing/PreserveRouteRedirect.tsx
 * PURPOSE:
 *   Route alias redirect helper that forwards query parameters (location.search),
 *   router state (location.state), and hash fragments to canonical routes.
 *
 * RESPONSIBILITIES:
 *   - Redirect alias routes (/signin, /login, /signup, /pricing) with replace semantics
 *   - Preserve location.search and location.state across the redirect
 *   - Support an explicit target hash override (e.g. #pricing on /)
 *
 * ARCHITECTURE ROLE:
 *   Mounted inside src/App.tsx for canonical public route aliases so deep-link
 *   parameters (?plan=, ?returnTo=, ?erf=, ?source=) and router state survive
 *   redirects intact.
 *
 * KEY ELEMENTS:
 *   - PreserveRouteRedirectProps
 *   - PreserveRouteRedirect (exported React.FC)
 *
 * DEPENDENCIES:
 *   - react
 *   - react-router (Navigate, useLocation)
 *
 * DATA FLOW:
 *   Input: current router location (search, hash, state) + target pathname/hash
 *   Output: <Navigate replace /> preserving search and state
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created to replace bare <Navigate> aliases in src/App.tsx that
 *     dropped query parameters and router state.
 * ============================================================
 */

import React from 'react';
import { Navigate, useLocation } from 'react-router';

export interface PreserveRouteRedirectProps {
  to: string;
  hash?: string;
}

export const PreserveRouteRedirect: React.FC<PreserveRouteRedirectProps> = ({ to, hash }) => {
  const location = useLocation();

  return (
    <Navigate
      to={{
        pathname: to,
        search: location.search,
        hash: hash ?? location.hash,
      }}
      state={location.state}
      replace
    />
  );
};
