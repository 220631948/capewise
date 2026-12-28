/**
 * ============================================================
 * FILE: src/components/auth/AuthAliasRedirect.tsx
 * PURPOSE:
 *   Redirect helper component for authentication route aliases
 *   (/signin, /login, /signup) that forwards location.search,
 *   location.hash, and location.state intact to the canonical
 *   /sign-in or /sign-up route.
 *
 * RESPONSIBILITIES:
 *   - Forward query parameters, hash fragments, and router state
 *     when redirecting legacy/shorthand auth aliases
 *
 * ARCHITECTURE ROLE:
 *   Mounted by src/App.tsx for /signin, /login, and /signup routes.
 *
 * KEY ELEMENTS:
 *   - AuthAliasRedirect (exported React.FC)
 *
 * DEPENDENCIES:
 *   - react, react-router (Navigate, useLocation)
 *
 * DATA FLOW:
 *   Input: target canonical auth path ('/sign-in' | '/sign-up') and current router location
 *   Output: <Navigate replace /> preserving search, hash, and state
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to replace bare <Navigate> aliases in src/App.tsx
 *     that previously dropped location.search, location.hash, and location.state.
 * ============================================================
 */

import React from 'react';
import { Navigate, useLocation } from 'react-router';

export interface AuthAliasRedirectProps {
  to: '/sign-in' | '/sign-up';
}

export const AuthAliasRedirect: React.FC<AuthAliasRedirectProps> = ({ to }) => {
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
