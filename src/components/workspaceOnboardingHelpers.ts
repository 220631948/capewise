/**
 * ============================================================
 * FILE: src/components/workspaceOnboardingHelpers.ts
 * PURPOSE:
 *   Pure helper utilities for the inline workspace onboarding modal
 *   and return-to-route redirects.
 *
 * RESPONSIBILITIES:
 *   - Derive a prefilled personal workspace name from user displayName or email
 *   - Validate custom team organization names before submission
 *   - Validate safe internal return-to-route paths
 *
 * ARCHITECTURE ROLE:
 *   Framework-free helper module consumed by WorkspaceOnboardingModal
 *   and tested directly under Node's test runner without browser/Firebase globals.
 *
 * KEY ELEMENTS:
 *   - derivePersonalWorkspaceName
 *   - validateWorkspaceName
 *   - resolveInternalReturnTarget
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript)
 *
 * DATA FLOW:
 *   Input: User identity metadata, organization name strings, router location state
 *   Output: Prefilled workspace names, validation errors (or null), safe route targets
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Extracted from WorkspaceOnboardingModal for zero-dependency unit testing.
 *
 * AI AGENT NOTES:
 *   - Keep this module free of React, DOM, and Firebase imports.
 * ============================================================
 */

export interface WorkspaceUserIdentity {
  displayName?: string | null;
  email?: string | null;
}

export interface ReturnLocationLike {
  pathname?: unknown;
  search?: unknown;
  hash?: unknown;
}

export const MAX_WORKSPACE_NAME_LENGTH = 80;

/**
 * Derives a clean, human-readable personal workspace name from a user's
 * display name or email address.
 */
export function derivePersonalWorkspaceName(
  user: WorkspaceUserIdentity | null | undefined
): string {
  const displayName = user?.displayName?.trim();
  if (displayName) {
    const possessive = displayName.endsWith('s') || displayName.endsWith('S') ? "'" : "'s";
    return `${displayName}${possessive} Workspace`;
  }

  const email = user?.email?.trim();
  if (email) {
    const localPart = email.split('@')[0]?.trim() || '';
    const cleanedWords = localPart
      .replace(/[._-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .split(' ')
      .filter(Boolean)
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase());

    if (cleanedWords.length > 0) {
      const formattedName = cleanedWords.join(' ');
      const possessive = formattedName.endsWith('s') ? "'" : "'s";
      return `${formattedName}${possessive} Workspace`;
    }
  }

  return 'Personal Workspace';
}

/**
 * Validates a workspace or organization name before submission.
 * Returns null when valid, or a user-facing error message when invalid.
 */
export function validateWorkspaceName(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) {
    return 'Please enter an organization name to continue.';
  }
  if (trimmed.length < 2) {
    return 'Organization name must be at least 2 characters.';
  }
  if (trimmed.length > MAX_WORKSPACE_NAME_LENGTH) {
    return `Organization name must be ${MAX_WORKSPACE_NAME_LENGTH} characters or fewer.`;
  }
  return null;
}

/**
 * Resolves a safe internal navigation target from router location state.
 * Rejects protocol-relative URLs, external URLs, backslash tricks, and
 * optionally excluded paths (such as /register-tenant).
 */
export function resolveInternalReturnTarget(
  from: ReturnLocationLike | null | undefined,
  fallback = '/app/map',
  excludePaths: string[] = []
): { pathname: string; search: string; hash: string } | string {
  const pathname = typeof from?.pathname === 'string' ? from.pathname : '';
  const isInternalPath =
    pathname.startsWith('/') &&
    !pathname.startsWith('//') &&
    !pathname.includes('\\') &&
    !excludePaths.includes(pathname);

  if (!isInternalPath) {
    return fallback;
  }

  return {
    pathname,
    search: typeof from?.search === 'string' ? from.search : '',
    hash: typeof from?.hash === 'string' ? from.hash : '',
  };
}
