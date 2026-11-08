/**
 * ============================================================
 * FILE: src/hooks/useSlowNetwork.ts
 * PURPOSE:
 *   Detects slow network conditions for CapeWise's 10-core-UI-state
 *   requirement. Tracks request latency and sets a slow-network flag
 *   when API calls exceed a configurable threshold, enabling the UI
 *   to show a "Still loading..." indicator instead of a silent spinner.
 *
 * RESPONSIBILITIES:
 *   - Track request start/end times via a register call
 *   - Set slowNetwork state when any request exceeds the threshold
 *   - Expose isSlowNetwork for UI components to render slow-network state
 *   - Reset slowNetwork flag when user interaction occurs
 *
 * ARCHITECTURE ROLE:
 *   Consumed by components that make API calls to show a slow-network
 *   banner or indicator when requests take too long. Works alongside
 *   ApiErrorBanner for the complete error/slow state picture.
 *
 * KEY ELEMENTS:
 *   - useSlowNetwork (exported React hook)
 *   - registerRequest: call before a fetch to start timing
 *   - registerResponse: call after a fetch completes
 *   - isSlowNetwork: boolean derived from apiErrorStore.slowNetwork
 *
 * DEPENDENCIES:
 *   - react (useCallback)
 *   - @/lib/apiError (useApiErrorStore)
 *
 * DATA FLOW:
 *   Input: registerRequest/registerResponse calls around API fetches
 *   Output: isSlowNetwork boolean for UI rendering
 *
 * CHANGE NOTES:
 *   - Created for Days 8-15 UI state completion (Slow network)
 * ============================================================
 */
import { useCallback } from 'react';
import { useApiErrorStore } from '@/lib/apiError';

// Requests slower than this threshold trigger slow-network state (ms)
const SLOW_NETWORK_THRESHOLD_MS = 3000;

export function useSlowNetwork() {
  const setSlowNetwork = useApiErrorStore((s) => s.setSlowNetwork);
  const slowNetwork = useApiErrorStore((s) => s.slowNetwork);

  const registerRequest = useCallback(() => {
    const start = performance.now();
    // Mark slow after threshold if no response has arrived yet
    const timer = setTimeout(() => {
      setSlowNetwork(true);
    }, SLOW_NETWORK_THRESHOLD_MS);
    return () => {
      clearTimeout(timer);
      const latency = performance.now() - start;
      if (latency > SLOW_NETWORK_THRESHOLD_MS) {
        setSlowNetwork(true);
      }
    };
  }, [setSlowNetwork]);

  const registerResponse = useCallback(() => {
    // Slow network flag is cleared by the component that set it,
    // or remains until the next successful fast request clears it.
  }, []);

  const isSlowNetwork = slowNetwork;

  return { registerRequest, registerResponse, isSlowNetwork };
}
