/**
 * ============================================================
 * FILE: src/lib/firestoreRetry.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's lib layer, contributing to overall system architecture.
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

/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * ============================================================
 * FILE: src/lib/firestoreRetry.ts
 * PURPOSE:
 *   Generic exponential-backoff retry wrapper for Firestore operations.
 *   Retries transient failures (offline, stream, permission-propagation
 *   errors) a configurable number of times before rethrowing.
 *
 * RESPONSIBILITIES:
 *   - Wrap an async Firestore operation with bounded retries
 *   - Classify transient vs fatal errors to decide retry eligibility
 *   - Notify via optional onRetry callback or default console warnings
 *
 * ARCHITECTURE ROLE:
 *   Reusable resilience utility applied around Firestore reads/writes that
 *   may fail on startup or during permission-propagation delays.
 *
 * KEY ELEMENTS:
 *   - withFirestoreRetry (exported generic async function)
 *
 * DEPENDENCIES:
 *   - None (no imports)
 *
 * DATA FLOW:
 *   Input:
 *     operation (() => Promise<T>), options (maxRetries, initialDelayMs, backoffFactor, onRetry)
 *   Output:
 *     resolved operation result, or rethrown error after exhausting retries
 *
 * CHANGE NOTES:
 *   - eslint-disable @typescript-eslint/no-explicit-any preserved at line 1
 *   - Added Unauthenticated to transient classification for retry during auth propagation
 *
 * AI AGENT NOTES:
 *   - Non-transient errors are rethrown immediately (no retry)
 * ============================================================
 */
export async function withFirestoreRetry<T>(
  operation: () => Promise<T>,
  options: {
    maxRetries?: number;
    initialDelayMs?: number;
    backoffFactor?: number;
    onRetry?: (error: any, attempt: number) => void;
  } = {}
): Promise<T> {
  const maxRetries = options.maxRetries ?? 3;
  const initialDelayMs = options.initialDelayMs ?? 500;
  const backoffFactor = options.backoffFactor ?? 2;

  let delay = initialDelayMs;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await operation();
    } catch (error: any) {
      const isPermissionOrTransient =
        error?.message?.includes('permissions') ||
        error?.message?.includes('permission-denied') ||
        error?.message?.includes('Unauthenticated') ||
        error?.message?.includes('unauthenticated') ||
        error?.message?.includes('auth/') ||
        error?.message?.includes('offline') ||
        error?.message?.includes('stream') ||
        error?.code === 'permission-denied' ||
        error?.code === 'unauthenticated' ||
        error?.code === 'unavailable';

      if (attempt === maxRetries || !isPermissionOrTransient) {
        throw error;
      }

      if (options.onRetry) {
        options.onRetry(error, attempt);
      } else {
        console.warn(
          `[firestoreRetry] Attempt ${attempt}/${maxRetries} failed with message: "${error?.message || error}". Retrying in ${delay}ms...`
        );
      }

      await new Promise((resolve) => setTimeout(resolve, delay));
      delay *= backoffFactor;
    }
  }

  throw new Error('[firestoreRetry] Exceeded maximum retry attempts.');
}
