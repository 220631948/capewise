import { auth } from '@/lib/firebase';

/**
 * Runs a localized security and database sync audit on client initialization.
 * Verifies that the deployed Firebase Auth records match statutory seeds.
 * If discrepancies are present, compiles clear console-delivered analytics logs.
 */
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
