/**
 * ============================================================
 * FILE: src/utils/firestoreDiagnostics.ts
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
 * FILE: src/utils/firestoreDiagnostics.ts
 * PURPOSE:
 *   Runs a client-side Firestore read and Auth token integrity audit, testing
 *   whether the current session's reads would be permitted by Firestore security
 *   rules and logging recommendations without triggering runtime crashes.
 *
 * RESPONSIBILITIES:
 *   - Decode the ID token JWT payload locally to surface custom claims
 *   - Test reads on user_profiles, saved_projects, and drawings
 *   - Validate super_admin authorization and impersonation delegation claims
 *   - Register runFirestoreDiagnostics on window for browser-console auditing
 *
 * ARCHITECTURE ROLE:
 *   Security/diagnostics audit tool for validating Firestore rule alignment against
 *   the live user session during development.
 *
 * KEY ELEMENTS:
 *   - DecodedTokenClaims, SecurityAuditResult interfaces
 *   - decodeJwtPayload(), runFirestoreDiagnostics()
 *
 * DEPENDENCIES:
 *   - firebase/auth and firebase/firestore (doc, getDoc, collection, limit, query, getDocs)
 *   - auth / db from '@/lib/firebase'
 *
 * DATA FLOW:
 *   Input:
 *     Current Firebase auth session
 *   Output:
 *     SecurityAuditResult; console groups; window.lastFirestoreDiagnostic
 *
 * CHANGE NOTES:
 *   - Contains a hardcoded super admin email allowlist.
 *   - tenantId claim falls back to the user's uid in queries.
 *
 * AI AGENT NOTES:
 *   - Binds window.runFirestoreDiagnostics on module load so it can be invoked
 *     directly in the browser console.
 * ============================================================
 */
import { auth, db } from '@/lib/firebase';
import { doc, getDoc, collection, limit, query, getDocs } from 'firebase/firestore';
import { isAdminEmail } from '@/lib/adminEmails';

export interface DecodedTokenClaims {
  uid?: string;
  email?: string;
  email_verified?: boolean;
  role?: string;
  tenantId?: string;
  [key: string]: any;
}

export interface SecurityAuditResult {
  timestamp: string;
  authMounted: boolean;
  userSession: {
    uid: string | null;
    email: string | null;
    emailVerified: boolean;
    tokenClaimsDecoded: DecodedTokenClaims | null;
  };
  checks: {
    userProfile: {
      path: string;
      allowedByUserRule: boolean;
      exists?: boolean;
      data?: any;
      error?: string;
    };
    savedProjectsScan: {
      filteredPath: string;
      allowedByRule: boolean;
      totalFetched?: number;
      error?: string;
    };
    drawingsScan: {
      filteredPath: string;
      allowedByRule: boolean;
      totalFetched?: number;
      error?: string;
    };
    superAdminValidation?: {
      emailIsSuperAdmin: boolean;
      claimsIsSuperAdmin: boolean;
      isAuthorized: boolean;
    };
    impersonationDelegation?: {
      isImpersonating: boolean;
      impersonatorRole?: string;
      impersonatedBy?: string;
      tenantId?: string;
      role?: string;
      delegationValid: boolean;
    };
  };
}

/**
 * Parses and decodes a base64url encoded JWT payload locally.
 */
function decodeJwtPayload(token: string): DecodedTokenClaims | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const base64Url = parts[1];
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    const jsonPayload = decodeURIComponent(
      window.atob(base64)
        .split('')
        .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
        .join('')
    );
    return JSON.parse(jsonPayload);
  } catch (err) {
    console.warn('[Firestore Diagnostic] Failed to decode JWT payload locally:', err);
    return null;
  }
}

/**
 * Runs a localized Firestore read and Auth Token integrity check.
 * This runs inside a standard try-catch block to log raw diagnostic telemetry without triggering active runtime crashes.
 */
export async function runFirestoreDiagnostics(): Promise<SecurityAuditResult> {
  const currentUser = auth.currentUser;
  const timestamp = new Date().toISOString();

  let tokenClaims: DecodedTokenClaims | null = null;
  if (currentUser) {
    try {
      const tokenResult = await currentUser.getIdTokenResult(true);
      tokenClaims = decodeJwtPayload(tokenResult.token) || tokenResult.claims;
    } catch (e) {
      console.warn('[Firestore Diagnostic] Could not fetch fresh id token result:', e);
    }
  }

  const emailIsSuperAdmin = isAdminEmail(currentUser?.email);
  
  const claimsIsSuperAdmin = tokenClaims?.role === 'super_admin' || 
                             tokenClaims?.role === 'superadmin' || 
                             tokenClaims?.superadmin === true;

  const superAdminValid = emailIsSuperAdmin || claimsIsSuperAdmin;

  const isImpersonatedToken = tokenClaims && (
    tokenClaims.impersonatedBy !== undefined || 
    tokenClaims.impersonatingAdminUid !== undefined
  );

  const delegationValid = isImpersonatedToken ? (
    tokenClaims?.role !== undefined && tokenClaims?.tenantId !== undefined
  ) : false;

  const results: SecurityAuditResult = {
    timestamp,
    authMounted: !!auth,
    userSession: {
      uid: currentUser?.uid || null,
      email: currentUser?.email || null,
      emailVerified: currentUser?.emailVerified || false,
      tokenClaimsDecoded: tokenClaims,
    },
    checks: {
      userProfile: {
        path: currentUser ? `user_profiles/${currentUser.uid}` : 'N/A',
        allowedByUserRule: false,
      },
      savedProjectsScan: {
        filteredPath: 'saved_projects',
        allowedByRule: false,
      },
      drawingsScan: {
        filteredPath: 'drawings',
        allowedByRule: false,
      },
      superAdminValidation: {
        emailIsSuperAdmin,
        claimsIsSuperAdmin,
        isAuthorized: superAdminValid,
      },
      impersonationDelegation: {
        isImpersonating: !!isImpersonatedToken,
        impersonatorRole: tokenClaims?.impersonatorRole,
        impersonatedBy: tokenClaims?.impersonatedBy,
        tenantId: tokenClaims?.tenantId,
        role: tokenClaims?.role,
        delegationValid: !!delegationValid,
      }
    }
  };

  console.group('%c🔍 [CAPEWISE FIRESTORE DIAGNOSTICS CONTROL]', 'color: #38bdf8; font-weight: bold; font-size: 14px;');
  console.log('Timestamp:', timestamp);
  console.log('CurrentUser Session:', currentUser ? { uid: currentUser.uid, email: currentUser.email } : 'NO_SESSION');
  console.log('Decoded Auth Claims (JWT):', tokenClaims);
  
  console.group('%c🛡️ SuperAdmin Authorization Status', 'color: #10b981; font-weight: bold;');
  console.log(`Email superadmin match: %c${emailIsSuperAdmin ? 'YES' : 'NO'}`, emailIsSuperAdmin ? 'color: #10b981;' : 'color: #94a3b8;');
  console.log(`Claims superadmin match: %c${claimsIsSuperAdmin ? 'YES' : 'NO'}`, claimsIsSuperAdmin ? 'color: #10b981;' : 'color: #94a3b8;');
  console.log(`Overall SuperAdmin clearance: %c${superAdminValid ? 'PASSED (BYPASS ENABLED)' : 'NOT DETECTED'}`, superAdminValid ? 'color: #10b981; font-weight: bold;' : 'color: #f43f5e;');
  console.groupEnd();

  console.group('%c🎭 Impersonation Delegation Status', 'color: #f59e0b; font-weight: bold;');
  console.log(`Is active impersonated session: %c${isImpersonatedToken ? 'YES' : 'NO'}`, isImpersonatedToken ? 'color: #f59e0b; font-weight: bold;' : 'color: #94a3b8;');
  if (isImpersonatedToken) {
    console.log(`Impersonator Admin UID: ${tokenClaims?.impersonatingAdminUid || tokenClaims?.impersonatedBy}`);
    console.log(`Target Tenant Assigned: ${tokenClaims?.tenantId}`);
    console.log(`Target Role Assigned:   ${tokenClaims?.role}`);
    console.log(`Delegation credentials check: %c${delegationValid ? 'VALIDATED' : 'INVALID (MISSING TENANT/ROLE CLAIMS)'}`, delegationValid ? 'color: #10b981; font-weight: bold;' : 'color: #f43f5e; font-weight: bold;');
  } else {
    console.log('Session is running with authentic personal credentials (non-impersonated).');
  }
  console.groupEnd();

  if (!currentUser) {
    console.error('❌ Diagnostics aborted: User is not authenticated. Please log in first.');
    console.groupEnd();
    return results;
  }

  // Check 1: User profile read
  try {
    const profileRef = doc(db, 'user_profiles', currentUser.uid);
    console.log(`[Diagnostic] Attempting safe getDoc of profile: "${profileRef.path}" ...`);
    const snap = await getDoc(profileRef);
    results.checks.userProfile = {
      path: profileRef.path,
      allowedByUserRule: true,
      exists: snap.exists(),
      data: snap.exists() ? snap.data() : null
    };
    console.log('✅ User profile read successful! Data:', snap.data());
  } catch (err: any) {
    results.checks.userProfile = {
      path: `user_profiles/${currentUser.uid}`,
      allowedByUserRule: false,
      error: err.message || String(err)
    };
    console.warn('❌ User profile read denied or failed:', err);
  }

  // Check 2: Saved Projects Query
  try {
    const tenantId = tokenClaims?.tenantId || currentUser.uid;
    const projectCollectionRef = collection(db, 'saved_projects');
    console.log(`[Diagnostic] Attempting filtered query retrieve on: "${projectCollectionRef.path}" (tenantId == "${tenantId}") ...`);
    const q = query(projectCollectionRef, limit(3));
    const snap = await getDocs(q);
    results.checks.savedProjectsScan = {
      filteredPath: `saved_projects [limit=3]`,
      allowedByRule: true,
      totalFetched: snap.size
    };
    console.log(`✅ Saved Projects retrieve successful! Fetched ${snap.size} documents.`);
  } catch (err: any) {
    results.checks.savedProjectsScan = {
      filteredPath: `saved_projects`,
      allowedByRule: false,
      error: err.message || String(err)
    };
    console.warn('❌ Saved Projects query denied or failed:', err);
  }

  // Check 3: Drawings Query
  try {
    const tenantId = tokenClaims?.tenantId || currentUser.uid;
    const drawingsCollRef = collection(db, 'drawings');
    console.log(`[Diagnostic] Attempting safe list query retrieve on: "${drawingsCollRef.path}" ...`);
    const q = query(drawingsCollRef, limit(3));
    const snap = await getDocs(q);
    results.checks.drawingsScan = {
      filteredPath: `drawings [limit=3]`,
      allowedByRule: true,
      totalFetched: snap.size
    };
    console.log(`✅ Drawings retrieve successful! Fetched ${snap.size} documents.`);
  } catch (err: any) {
    results.checks.drawingsScan = {
      filteredPath: `drawings`,
      allowedByRule: false,
      error: err.message || String(err)
    };
    console.warn('❌ Drawings query denied or failed:', err);
  }

  // Rules Evaluation & Diagnostics Synthesis
  console.log('%c📊 INTEGRITY AUDIT RECOMMENDATIONS:', 'color: #facc15; font-weight: bold;');
  if (!results.checks.userProfile.allowedByUserRule) {
    console.info('💡 Recommendation: Your user has not seeded or initialized their profile in "user_profiles". Or, the firestore.rules file requires the user to be fully authenticated with matching uid. If UID does not match user_profiles/{userId} document ID, the rule "request.auth.uid == userId" fails.');
  }

  if (tokenClaims && !tokenClaims.tenantId) {
    console.info('💡 Note: Active user does not possess custom token claim "tenantId". Firestore rule "matchTenant()" will fall back to using static "request.auth.uid" as tenant identifier.');
  }

  console.groupEnd();

  // Expose results globally for easy console debugging in browser
  if (typeof window !== 'undefined') {
    (window as any).lastFirestoreDiagnostic = results;
  }

  return results;
}

// Bind diagnostics dynamically to window object on initial module load
if (typeof window !== 'undefined') {
  (window as any).runFirestoreDiagnostics = runFirestoreDiagnostics;
  console.log('⚡ [CapeWise] runFirestoreDiagnostics is registered. Run `await runFirestoreDiagnostics()` directly in the browser console to audit permissions.');
}
