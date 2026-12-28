/**
 * ============================================================
 * FILE: src/components/routing/PreservingRedirect.tsx
 * PURPOSE:
 *   Route alias redirect component that forwards visitors to a canonical
 *   pathname while preserving router location.state, query string
 *   (location.search), and hash fragment (location.hash).
 *
 * RESPONSIBILITIES:
 *   - Read current router location via useLocation()
 *   - Redirect with replace to the target pathname while keeping search, hash, and state
 *
 * ARCHITECTURE ROLE:
 *   Mounted in src/App.tsx for auth route aliases (/signin, /login, /signup)
 *   so callers passing state or query params do not lose them on alias redirects.
 *
 * KEY ELEMENTS:
 *   - PreservingRedirect (exported functional React component)
 *
 * DEPENDENCIES:
 *   - react, react-router (Navigate, useLocation)
 *
 * DATA FLOW:
 *   Input: target pathname (`to`) and current router location
 *   Output: <Navigate replace /> preserving search, hash, and state
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to replace bare <Navigate> auth aliases in src/App.tsx.
 * ============================================================
 */

import React from 'react';
import { Navigate, useLocation } from 'react-router';

export interface PreservingRedirectProps {
  to: string;
}

export const PreservingRedirect: React.FC<PreservingRedirectProps> = ({ to }) => {
  const location = useLocation();
  return (
    <Navigate
      to={{
        pathname: to,
        search: location.search,
        hash: location.hash,
      }}
      state={location.state}
      replace
    />
  );
};
