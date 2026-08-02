/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Exponential backoff retry utility function for Firestore data fetches and operations.
 * Gracefully handles transient network issues, authorization propagation delays, and stream reconnects.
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
        error?.message?.includes('offline') ||
        error?.message?.includes('stream') ||
        error?.code === 'permission-denied' ||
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
