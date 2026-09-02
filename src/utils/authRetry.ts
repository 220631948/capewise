/**
 * ============================================================
 * FILE: src/utils/authRetry.ts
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
 * FILE: src/utils/authRetry.ts
 * PURPOSE:
 *   Wraps Firebase email/password sign-in with resilient exponential backoff
 *   retries for transient network/backend signals, while immediately rejecting
 *   hard invalid-credential failures without retrying.
 *
 * RESPONSIBILITIES:
 *   - Attempt signInWithEmailAndPassword against the provided Auth instance
 *   - Classify errors as retryable (network/unreachable) or hard (invalid credentials)
 *   - Dispatch an 'auth-invalid-credentials' CustomEvent and tag isInvalidCredential on hard failure
 *   - Retry recursively with a doubling delay until retries are exhausted
 *
 * ARCHITECTURE ROLE:
 *   Authentication resilience helper used by login flows to survive transient
 *   backend unavailability.
 *
 * KEY ELEMENTS:
 *   - signInWithRetry()
 *
 * DEPENDENCIES:
 *   - firebase/auth (signInWithEmailAndPassword, Auth)
 *
 * DATA FLOW:
 *   Input:
 *     auth: Auth, email, password, retries (default 3), delay (default 1000)
 *   Output:
 *     Resolved Firebase user credential, or throws the final error.
 *
 * CHANGE NOTES:
 *   - Retryable codes: auth/network-request-failed, auth/internal-error,
 *     auth/service-unavailable, or a "backend unreachable" message.
 *   - Invalid-credential codes are never retried.
 *
 * AI AGENT NOTES:
 *   - The err.isInvalidCredential flag and window CustomEvent allow UI listeners
 *     to render a specific "User Alert" card.
 * ============================================================
 */
import { signInWithEmailAndPassword, Auth } from 'firebase/auth';

export async function signInWithRetry(
  auth: Auth,
  email: string,
  password: string,
  retries = 3,
  delay = 1000
): Promise<any> {
  try {
    return await signInWithEmailAndPassword(auth, email, password);
  } catch (err: any) {
    const unreachableSignals = [
      'auth/network-request-failed',
      'auth/internal-error',
      'auth/service-unavailable'
    ];

    const invalidCredentialsSignals = [
      'auth/invalid-credential',
      'auth/user-not-found',
      'auth/wrong-password',
      'auth/invalid-email'
    ];

    // If it's an invalid credential error, do NOT retry under any circumstances and throw immediately
    if (invalidCredentialsSignals.includes(err.code)) {
      console.error(`[AUTH RETRY ENGINE] Hard credential failure detected: ${err.code}. Terminating retry loop immediately.`);
      // Dispatch custom event to notify UI listeners to render the specific "User Alert" card
      window.dispatchEvent(new CustomEvent('auth-invalid-credentials', { 
        detail: { email, code: err.code, message: 'Invalid safety credentials provided.' } 
      }));
      err.isInvalidCredential = true;
      throw err;
    }

    const isUnreachable = unreachableSignals.includes(err.code) || 
      (err.message && err.message.toLowerCase().includes('backend unreachable'));

    if (retries > 0 && isUnreachable) {
      console.warn(
        `[AUTH RETRY ENGINE] Target backend signal intercepted (${err.code || 'backend-unreachable'}). ` +
        `Retrying in ${delay}ms. Attempts remaining: ${retries}`
      );
      
      await new Promise(resolve => setTimeout(resolve, delay));
      return signInWithRetry(auth, email, password, retries - 1, delay * 2);
    }
    
    // Throw final error if retries are exhausted or other non-retryable error
    throw err;
  }
}
