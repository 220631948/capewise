/**
 * ============================================================
 * FILE: src/test/reactWrappers.tsx
 * PURPOSE:
 *   Composable React test provider wrappers (`MemoryRouter` and stub
 *   `AuthContext.Provider`) with sensible defaults and per-test overrides.
 *
 * RESPONSIBILITIES:
 *   - Provide `createStubAuthContextValue(overrides?)` with deterministic
 *     unauthenticated/guest defaults matching `AuthContext`
 *   - Provide `StubAuthProvider` for components/hooks that call `useAuth()`
 *   - Provide `TestRouterWrapper` wrapping `MemoryRouter` with `initialEntries`
 *   - Provide `TestProviders` composing router and auth wrappers cleanly
 *
 * ARCHITECTURE ROLE:
 *   Test-only wrapper module consumed by React component unit tests.
 *
 * KEY ELEMENTS:
 *   - StubAuthContextValue
 *   - createStubAuthContextValue, StubAuthProvider, TestRouterWrapper, TestProviders
 *
 * DEPENDENCIES:
 *   - react, react-router
 *   - @/contexts/AuthContext (AuthContext)
 *
 * DATA FLOW:
 *   Input:  Optional router initialEntries and/or partial AuthContext overrides
 *   Output: React element tree wrapped with requested test context providers
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to standardize router and auth provider wiring across
 *     unit tests without duplicating mock AuthContext boilerplate.
 * ============================================================
 */

import React from 'react';
import { MemoryRouter } from 'react-router';
import { AuthContext } from '@/contexts/AuthContext';

export type StubAuthContextValue = NonNullable<React.ContextType<typeof AuthContext>>;

/**
 * Create a complete `AuthContext` stub value with sensible defaults and
 * optional per-test overrides.
 */
export function createStubAuthContextValue(
  overrides: Partial<StubAuthContextValue> = {},
): StubAuthContextValue {
  return {
    user: null,
    claims: null,
    loading: false,
    isAuthReady: true,
    googleAccessToken: null,
    signInWithGoogle: async () => ({} as never),
    signUpWithEmail: async () => {},
    signInWithEmail: async () => {},
    logout: async () => {},
    isSuperAdmin: () => false,
    hasPermission: () => false,
    role: 'guest',
    refreshCustomClaims: async () => {},
    logPermissionDeniedError: () => {},
    ...overrides,
  };
}

export interface StubAuthProviderProps {
  value?: Partial<StubAuthContextValue>;
  children?: React.ReactNode;
}

export function StubAuthProvider({ value, children }: StubAuthProviderProps): React.ReactElement {
  const merged = createStubAuthContextValue(value);
  return <AuthContext.Provider value={merged}>{children}</AuthContext.Provider>;
}

export interface TestRouterWrapperProps {
  initialEntries?: string[];
  children?: React.ReactNode;
}

export function TestRouterWrapper({
  initialEntries = ['/app/map'],
  children,
}: TestRouterWrapperProps): React.ReactElement {
  return <MemoryRouter initialEntries={initialEntries}>{children}</MemoryRouter>;
}

export interface TestProvidersProps {
  router?: boolean | { initialEntries?: string[] };
  auth?: boolean | Partial<StubAuthContextValue>;
  children?: React.ReactNode;
}

/**
 * Composable test wrapper that optionally supplies `MemoryRouter` and/or
 * `AuthContext.Provider` with per-test overrides.
 */
export function TestProviders({
  router = false,
  auth = false,
  children,
}: TestProvidersProps): React.ReactElement {
  let tree: React.ReactNode = children;

  if (auth) {
    const authOverrides = typeof auth === 'object' ? auth : undefined;
    tree = <StubAuthProvider value={authOverrides}>{tree}</StubAuthProvider>;
  }

  if (router) {
    const initialEntries = typeof router === 'object' ? router.initialEntries : undefined;
    tree = <TestRouterWrapper initialEntries={initialEntries}>{tree}</TestRouterWrapper>;
  }

  return <>{tree}</>;
}
