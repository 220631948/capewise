/**
 * ============================================================
 * FILE: src/hooks/usePaymentPolling.ts
 * PURPOSE:
 *   Shared polling, popup management, and timer-cleanup logic used by
 *   both useGuestCheckout.ts (guest checkout) and useDossierEntitlement.ts
 *   (authenticated dossier entitlement). Eliminates code duplication between
 *   the two checkout flows.
 *
 * RESPONSIBILITIES:
 *   - Open a payment popup window and track its lifecycle
 *   - Poll an entitlement status endpoint at a fixed interval with a max attempt cap
 *   - Clean up polling timers and popup on unmount
 *   - Expose polling state (isCheckingOut, attempts, maxAttempts) and control functions
 *
 * ARCHITECTURE ROLE:
 *   Shared hook consumed by useGuestCheckout.ts and useDossierEntitlement.ts.
 *   Single source of truth for payment polling behavior.
 *
 * KEY ELEMENTS:
 *   - usePaymentPolling(options): hook returning polling state and controls
 *
 * DEPENDENCIES:
 *   - react (useState, useEffect, useRef, useCallback)
 *
 * DATA FLOW:
 *   Input:  { pollFn, intervalMs, maxAttempts, onEntitled, onExhausted }
 *   Output: { isCheckingOut, startPolling, stopPolling, openPopup, closePopup, popupRef }
 *
 * CHANGE NOTES:
 *   - 2026-11-09: Created per EGM design document Stage 6. Extracted from
 *     useDossierEntitlement.ts polling + popup logic.
 * ============================================================
 */

import { useState, useEffect, useRef, useCallback } from 'react';

interface UsePaymentPollingOptions {
  pollFn: () => Promise<boolean>;
  intervalMs?: number;
  maxAttempts?: number;
  onEntitled?: () => void;
  onExhausted?: () => void;
}

interface UsePaymentPollingReturn {
  isCheckingOut: boolean;
  attempts: number;
  maxAttempts: number;
  startPolling: () => void;
  stopPolling: () => void;
  openPopup: (url: string, name: string, features?: string) => Window | null;
  closePopup: () => void;
  popupRef: React.MutableRefObject<Window | null>;
}

export function usePaymentPolling({
  pollFn,
  intervalMs = 2000,
  maxAttempts = 30,
  onEntitled,
  onExhausted,
}: UsePaymentPollingOptions): UsePaymentPollingReturn {
  const [isCheckingOut, setIsCheckingOut] = useState(false);
  const [attempts, setAttempts] = useState(0);
  const pollIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const popupRef = useRef<Window | null>(null);

  const clearPolling = useCallback(() => {
    if (pollIntervalRef.current) {
      clearInterval(pollIntervalRef.current);
      pollIntervalRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearPolling();
      if (popupRef.current && !popupRef.current.closed) {
        popupRef.current.close();
      }
    };
  }, [clearPolling]);

  const stopPolling = useCallback(() => {
    setIsCheckingOut(false);
    setAttempts(0);
    clearPolling();
  }, [clearPolling]);

  const startPolling = useCallback(async () => {
    setIsCheckingOut(true);
    setAttempts(0);
    clearPolling();

    pollIntervalRef.current = setInterval(async () => {
      setAttempts((prev) => prev + 1);

      const entitled = await pollFn();

      if (entitled) {
        clearPolling();
        setIsCheckingOut(false);
        setAttempts(0);
        if (popupRef.current && !popupRef.current.closed) {
          popupRef.current.close();
        }
        onEntitled?.();
        return;
      }

      if (attempts + 1 >= maxAttempts) {
        clearPolling();
        setIsCheckingOut(false);
        setAttempts(0);
        onExhausted?.();
      }
    }, intervalMs);
  }, [pollFn, intervalMs, maxAttempts, onEntitled, onExhausted, attempts]);

  const openPopup = useCallback(
    (url: string, name: string, features = 'width=650,height=750,menubar=no,toolbar=no,location=no,status=no') => {
      const popup = window.open(url, name, features);
      popupRef.current = popup;
      return popup;
    },
    []
  );

  const closePopup = useCallback(() => {
    if (popupRef.current && !popupRef.current.closed) {
      popupRef.current.close();
    }
    popupRef.current = null;
  }, []);

  return {
    isCheckingOut,
    attempts,
    maxAttempts,
    startPolling,
    stopPolling,
    openPopup,
    closePopup,
    popupRef,
  };
}
