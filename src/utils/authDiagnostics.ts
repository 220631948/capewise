/**
 * ============================================================
 * FILE: src/utils/authDiagnostics.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's utils layer, contributing to overall system architecture.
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
 *     when the request fails.
 *
 * CHANGE NOTES:
 *   - Console-only diagnostics; no UI surface.
 *   - Mismatch detection filters records where !d.authExists || !d.match.
 *
 * AI AGENT NOTES:
 *   - Records flagged as mismatched reference the /api/auth/seed-if-empty endpoint
 *     as the suggested remediation action.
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
        status: "ALERT: Auth User Mismatch Detected",
        mismatchedCount: mismatches.length,
        mismatchedRecords: mismatches,
        userPersistenceState: {
          currentUserEmail: auth.currentUser?.email || 'N/A (No verified session)',
          currentUserUid: auth.currentUser?.uid || 'N/A (No active session token)',
          emailVerified: auth.currentUser?.emailVerified || false,
          isAnonymous: auth.currentUser?.isAnonymous || false,
          providerData: auth.currentUser?.providerData || []
        },
        connectionTopology: {
          online: navigator.onLine,
          userAgent: navigator.userAgent,
          currentTimeUTC: new Date().toUTCString()
        },
        remediationAction: "Invoke CapeWise bootstrap seeding endpoint /api/auth/seed-if-empty to deploy static default profiles."
      };
      
      console.warn("⚠️ [CAPEWISE DEEP INTEGRITY CHECK] AUTH STATE INCONSISTENCY IN WORKSPACE:");
      console.info("%c%s", "color: #fb7185; font-weight: bold; background-color: #4c0519; padding: 4px 8px; border-radius: 4px;", "DIAGNOSTIC WARN DETAILS:");
      console.dir(debugLog);
    } else {
      console.log("✅ [CAPEWISE DEEP INTEGRITY CHECK] Firebase Authentication profiles verified successfully against expected seed records.");
    }
    return result;
  } catch (err: any) {
    const errorDetails = {
      timestamp: new Date().toISOString(),
      status: "CRITICAL: Diagnostics Connectivity Failure",
      unreachableError: err instanceof Error ? { message: err.message, stack: err.stack } : err,
      topologyStatus: {
        online: navigator.onLine
      }
    };
    console.error("❌ [CAPEWISE DIAGNOSTICS FAILURE]", errorDetails);
  }
}
