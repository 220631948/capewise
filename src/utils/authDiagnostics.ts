/**
 * ============================================================
 * FILE: src/utils/authDiagnostics.ts
 * PURPOSE:
 *   Runs a localized security and database sync audit on client initialization,
 *   verifying that deployed Firebase Auth records match statutory seed profiles.
 *   If discrepancies are found, compiles console-delivered analytics logs with
 *   remediation guidance.
 *
 * RESPONSIBILITIES:
 *   - Fetch and parse the /api/admin/auth-diagnostics result
 *   - Detect mismatched or absent auth seed records and log a structured alert
 *   - Capture current session, connectivity, and topology context for debugging
 *
 * ARCHITECTURE ROLE:
 *   Client-side diagnostic utility that bridges live Firebase auth state with the
 *   backend admin diagnostics endpoint; invoked during app initialization.
 *
 * KEY ELEMENTS:
 *   - runAuthDiagnostics()
 *
 * DEPENDENCIES:
 *   - firebase/auth (auth from '@/lib/firebase')
 *   - backend endpoint /api/admin/auth-diagnostics
 *
 * DATA FLOW:
 *   Input:
 *     None (reads current Firebase auth session)
 *   Output:
 *     Console warn/error logs; returns the diagnostic result object or undefined
 *
 * CHANGE NOTES:
 *   - 2026-10-18 (QA DEF-001): HTTP 401/403 from the admin-gated diagnostics
 *     endpoint is expected for unauthenticated callers (failed sign-in path) and
 *     is now logged at info level and skipped, instead of a misleading
 *     "CRITICAL: Diagnostics Connectivity Failure" console error on every
 *     failed login. Genuine connectivity failures still log CRITICAL.
 *
 * AI AGENT NOTES:
 *   - Remediation text must never suggest a browser-reachable privileged
 *     account-creation path; that surface is server-only by design.
 *   - This utility is operator-facing console tooling, not a user-visible UI
 *     element; keep messages diagnostic, never block auth flows on its result.
 *     when the request fails.
 *
 * CHANGE NOTES:
 *   - Console-only diagnostics; no UI surface.
 *   - Mismatch detection filters records where !d.authExists || !d.match.
 *
 * AI AGENT NOTES:
 *   - Records flagged as mismatched used to reference the
 *     /api/auth/seed-if-empty endpoint as remediation. That endpoint is now an
 *     operator-only bootstrap that is unregistered (404) unless the server is
 *     started with ALLOW_DEV_SEED=true and BOOTSTRAP_SEED_USERS. Remediation
 *     text must not imply a browser can trigger it.
 * ============================================================
 */
import { auth } from '@/lib/firebase';

export async function runAuthDiagnostics() {
  try {
    const response = await fetch('/api/admin/auth-diagnostics');
    if (!response.ok) {
      throw new Error(`Diagnostic service returned status ${response.status}`);
    }
    const result = await response.json();
    const diagnosticsList = result.diagnostics || [];

    // Evaluate if user state matches expected seed profile mappings
    const mismatches = diagnosticsList.filter((d: any) => !d.authExists || !d.match);

    if (mismatches.length > 0) {
      const debugLog = {
        timestamp: new Date().toISOString(),
        status: 'ALERT: Auth User Mismatch Detected',
        mismatchedCount: mismatches.length,
        mismatchedRecords: mismatches,
        userPersistenceState: {
          currentUserEmail: auth.currentUser?.email || 'N/A (No verified session)',
          currentUserUid: auth.currentUser?.uid || 'N/A (No active session token)',
          emailVerified: auth.currentUser?.emailVerified || false,
          isAnonymous: auth.currentUser?.isAnonymous || false,
          providerData: auth.currentUser?.providerData || [],
        },
        connectionTopology: {
          online: navigator.onLine,
          userAgent: navigator.userAgent,
          currentTimeUTC: new Date().toUTCString(),
        },
        remediationAction:
          'Reconcile these Firebase Auth profiles through an authenticated admin surface or the server-side operator bootstrap (ALLOW_DEV_SEED=true + BOOTSTRAP_SEED_USERS). No browser-reachable endpoint can create privileged accounts.',
      };

      console.warn('⚠️ [CAPEWISE DEEP INTEGRITY CHECK] AUTH STATE INCONSISTENCY IN WORKSPACE:');
      console.info(
        '%c%s',
        'color: #fb7185; font-weight: bold; background-color: #4c0519; padding: 4px 8px; border-radius: 4px;',
        'DIAGNOSTIC WARN DETAILS:'
      );
      console.dir(debugLog);
    } else {
      console.log(
        '✅ [CAPEWISE DEEP INTEGRITY CHECK] Firebase Authentication profiles verified successfully against expected seed records.'
      );
    }
    return result;
  } catch (err: any) {
    const statusText = typeof err?.message === 'string' ? err.message : '';
    // HTTP 401/403 is the EXPECTED outcome for an unauthenticated caller: the
    // diagnostics endpoint is admin-gated, and runAuthDiagnostics also runs on
    // failed sign-in attempts when no session exists. Logging that as CRITICAL
    // produced misleading console noise on every failed login (QA 2026-10-18,
    // DEF-001). Downgrade to info; keep genuine connectivity failures loud.
    if (statusText.includes('status 401') || statusText.includes('status 403')) {
      console.info(
        'ℹ️ [CAPEWISE AUTH DIAGNOSTICS] Skipped: admin diagnostics are unavailable to unauthenticated sessions (expected after a failed sign-in attempt).'
      );
      return;
    }
    const errorDetails = {
      timestamp: new Date().toISOString(),
      status: 'CRITICAL: Diagnostics Connectivity Failure',
      unreachableError: err instanceof Error ? { message: err.message, stack: err.stack } : err,
      topologyStatus: {
        online: navigator.onLine,
      },
    };
    console.error('❌ [CAPEWISE DIAGNOSTICS FAILURE]', errorDetails);
  }
}
