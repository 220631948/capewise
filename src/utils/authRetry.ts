import { signInWithEmailAndPassword, Auth } from 'firebase/auth';

/**
 * Signs in a user using Firebase Email & Password authentication with resilient
 * exponential backoff retries when encountering backend unreachable or network signals.
 */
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
