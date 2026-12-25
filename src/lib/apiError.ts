/**
 * ============================================================
 * FILE: src/lib/apiError.ts
 * PURPOSE:
 *   Structured API error type and global error state for CapeWise.
 *   Maps HTTP status codes (401, 403, etc.) to the 10 core UI states
 *   required by AGENTS.md §9.M: Unauthorized, Forbidden, Partial failure.
 *
 * RESPONSIBILITIES:
 *   - ApiError: typed error with HTTP status code and user-facing message
 *   - apiErrorStore: Zustand store holding the latest API error for UI banner
 *   - setApiError / clearApiError: actions to manage the error state
 *
 * ARCHITECTURE ROLE:
 *   Consumed by ApiErrorBanner (renders Unauthorized/Forbidden/Partial
 *   failure UI) and by fetchJson/apiFetch (populates store on error).
 *
 * KEY ELEMENTS:
 *   - ApiError class (status, message, isAuthError, isAuthzError)
 *   - useApiErrorStore: exported Zustand store hook
 *
 * DEPENDENCIES:
 *   - zustand (create)
 *
 * DATA FLOW:
 *   Input: API errors from fetchJson/apiFetch (status 401, 403, etc.)
 *   Output: ApiErrorBanner renders the appropriate UI state banner
 *
 * CHANGE NOTES:
 *   - Created for Days 8-15 UI state completion (Unauthorized, Forbidden,
 *     Partial failure, Slow network)
 * ============================================================
 */
import { create } from 'zustand';

export class ApiError extends Error {
  readonly status: number;
  readonly isAuthError: boolean;   // 401 -> Unauthorized
  readonly isAuthzError: boolean;  // 403 -> Forbidden

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.isAuthError = status === 401;
    this.isAuthzError = status === 403;
  }
}

interface ApiErrorState {
  error: ApiError | null;
  onRetry: (() => void) | null;
  slowNetwork: boolean;

  setApiError: (error: ApiError | null, onRetry?: () => void) => void;
  clearApiError: () => void;
  setSlowNetwork: (slow: boolean) => void;
}

export const useApiErrorStore = create<ApiErrorState>((set) => ({
  error: null,
  onRetry: null,
  slowNetwork: false,

  setApiError: (error, onRetry) => set({ error, onRetry: onRetry ?? null }),
  clearApiError: () => set({ error: null, onRetry: null }),
  setSlowNetwork: (slow) => set({ slowNetwork: slow }),
}));
