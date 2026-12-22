/**
 * ============================================================
 * FILE: src/hooks/useAsyncAction.ts
 * PURPOSE:
 *   Reusable React hook for guarding async mutations against duplicate
 *   re-entrant clicks, exposing pending state for UI controls, and
 *   surfacing destructive toasts when mutations reject.
 *
 * RESPONSIBILITIES:
 *   - Synchronously block re-entrant calls via a ref while an action is in flight
 *   - Track reactive isPending and error state for buttons and spinners
 *   - Emit destructive toast feedback via useToast on rejected promises
 *   - Avoid state updates after component unmount
 *
 * ARCHITECTURE ROLE:
 *   Shared mutation-safety hook consumed by workspace pages and panels.
 *
 * KEY ELEMENTS:
 *   - useAsyncAction<TArgs, TResult>
 *   - UseAsyncActionOptions interface
 *   - UseAsyncActionReturn interface
 *
 * DEPENDENCIES:
 *   - react (useCallback, useEffect, useRef, useState)
 *   - @/components/ui/useToast
 *
 * DATA FLOW:
 *   Input:
 *     async action function + optional success/error callbacks and toast config
 *   Output:
 *     { execute, isPending, error, reset }
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created reusable mutation guard hook with ref-based re-entrancy lock.
 *
 * AI AGENT NOTES:
 *   - Use execute() directly in click handlers; rapid double-clicks within
 *     a single render frame are blocked synchronously by inFlightRef.
 * ============================================================
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '@/components/ui/useToast';

export interface UseAsyncActionOptions<TArgs extends unknown[], TResult> {
  onSuccess?: (result: TResult, ...args: TArgs) => void;
  onError?: (error: Error, ...args: TArgs) => void;
  errorTitle?: string;
  errorDescription?: string | ((error: Error) => string);
  showErrorToast?: boolean;
}

export interface UseAsyncActionReturn<TArgs extends unknown[], TResult> {
  execute: (...args: TArgs) => Promise<TResult | undefined>;
  isPending: boolean;
  error: Error | null;
  reset: () => void;
}

export function useAsyncAction<TArgs extends unknown[] = [], TResult = void>(
  action: (...args: TArgs) => Promise<TResult>,
  options: UseAsyncActionOptions<TArgs, TResult> = {}
): UseAsyncActionReturn<TArgs, TResult> {
  const { toast } = useToast();
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const inFlightRef = useRef(false);
  const isMountedRef = useRef(true);
  const actionRef = useRef(action);
  const optionsRef = useRef(options);

  actionRef.current = action;
  optionsRef.current = options;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const reset = useCallback(() => {
    if (isMountedRef.current) {
      setError(null);
    }
  }, []);

  const execute = useCallback(
    async (...args: TArgs): Promise<TResult | undefined> => {
      if (inFlightRef.current) {
        return undefined;
      }

      inFlightRef.current = true;
      if (isMountedRef.current) {
        setIsPending(true);
        setError(null);
      }

      try {
        const result = await actionRef.current(...args);
        optionsRef.current.onSuccess?.(result, ...args);
        return result;
      } catch (err: unknown) {
        const normalizedError =
          err instanceof Error
            ? err
            : new Error(
                typeof err === 'string' && err.trim() ? err : 'An unexpected error occurred.'
              );

        if (isMountedRef.current) {
          setError(normalizedError);
        }

        const {
          showErrorToast = true,
          errorTitle = 'Action failed',
          errorDescription,
          onError,
        } = optionsRef.current;

        if (showErrorToast) {
          const description =
            typeof errorDescription === 'function'
              ? errorDescription(normalizedError)
              : (errorDescription ?? normalizedError.message);

          toast({
            title: errorTitle,
            description,
            variant: 'destructive',
          });
        }

        onError?.(normalizedError, ...args);
        return undefined;
      } finally {
        inFlightRef.current = false;
        if (isMountedRef.current) {
          setIsPending(false);
        }
      }
    },
    [toast]
  );

  return { execute, isPending, error, reset };
}
