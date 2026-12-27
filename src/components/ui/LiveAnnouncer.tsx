/**
 * ============================================================
 * FILE: src/components/ui/LiveAnnouncer.tsx
 * PURPOSE:
 *   Application-wide persistent ARIA live-region provider and hook
 *   (WCAG 2.2 SC 4.1.3) for announcing dynamic status updates and
 *   asynchronous error messages without moving keyboard focus.
 *
 * RESPONSIBILITIES:
 *   - Mount persistent sr-only polite (role="status", aria-live="polite")
 *     and assertive (role="alert", aria-live="assertive") live regions
 *     with aria-atomic="true" once at the application root
 *   - Schedule clear-then-set text updates so repeated identical messages
 *     reliably trigger fresh screen reader announcements
 *   - Clean up pending announcement timers on unmount
 *   - Provide a safe no-op default context when used outside a provider
 *
 * ARCHITECTURE ROLE:
 *   Shared accessibility primitive mounted once in src/App.tsx and
 *   consumed via useLiveAnnouncer across interactive workflows whose
 *   compact visual indicators do not use InlineAlert or Toaster.
 *
 * KEY ELEMENTS:
 *   - LiveAnnouncerProvider (named export)
 *   - useLiveAnnouncer (named export)
 *   - LiveAnnouncerContextValue, LiveAnnouncerProviderProps types
 *
 * DEPENDENCIES:
 *   - react (createContext, useCallback, useContext, useEffect, useMemo, useRef, useState)
 *
 * DATA FLOW:
 *   Input: announcePolite(message), announceAssertive(message), clear()
 *   Output: Text mutations inside persistent sr-only live-region DOM nodes
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial implementation of persistent polite/assertive live-region
 *     announcer provider and hook for WCAG 2.2 SC 4.1.3 (ARIA19 / ARIA22).
 *
 * AI AGENT NOTES:
 *   - Never invoke useLiveAnnouncer for messages already rendered by InlineAlert,
 *     DataStatusBanner, Toaster, or native role="alert" / role="status" containers
 *     to prevent double screen reader announcements.
 * ============================================================
 */

import * as React from 'react';

const CLEAR_REPOPULATE_DELAY_MS = 20;

export interface LiveAnnouncerContextValue {
  /** Announce a non-blocking status or confirmation update via role="status" (ARIA22). */
  announcePolite: (message: string) => void;
  /** Announce an error or urgent failure via role="alert" (ARIA19). */
  announceAssertive: (message: string) => void;
  /** Clear both live regions and cancel any pending scheduled announcements. */
  clear: () => void;
}

export interface LiveAnnouncerProviderProps {
  children: React.ReactNode;
}

const noop = () => {};

const DEFAULT_LIVE_ANNOUNCER_VALUE: LiveAnnouncerContextValue = {
  announcePolite: noop,
  announceAssertive: noop,
  clear: noop,
};

const LiveAnnouncerContext = React.createContext<LiveAnnouncerContextValue>(
  DEFAULT_LIVE_ANNOUNCER_VALUE,
);

export const LiveAnnouncerProvider: React.FC<LiveAnnouncerProviderProps> = ({ children }) => {
  const [politeMessage, setPoliteMessage] = React.useState('');
  const [assertiveMessage, setAssertiveMessage] = React.useState('');

  const politeTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const assertiveTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearPoliteTimer = React.useCallback(() => {
    if (politeTimerRef.current !== null) {
      clearTimeout(politeTimerRef.current);
      politeTimerRef.current = null;
    }
  }, []);

  const clearAssertiveTimer = React.useCallback(() => {
    if (assertiveTimerRef.current !== null) {
      clearTimeout(assertiveTimerRef.current);
      assertiveTimerRef.current = null;
    }
  }, []);

  const announcePolite = React.useCallback(
    (message: string) => {
      const normalized = message.trim();
      if (!normalized) return;

      clearPoliteTimer();
      setPoliteMessage('');
      politeTimerRef.current = setTimeout(() => {
        politeTimerRef.current = null;
        setPoliteMessage(normalized);
      }, CLEAR_REPOPULATE_DELAY_MS);
    },
    [clearPoliteTimer],
  );

  const announceAssertive = React.useCallback(
    (message: string) => {
      const normalized = message.trim();
      if (!normalized) return;

      clearAssertiveTimer();
      setAssertiveMessage('');
      assertiveTimerRef.current = setTimeout(() => {
        assertiveTimerRef.current = null;
        setAssertiveMessage(normalized);
      }, CLEAR_REPOPULATE_DELAY_MS);
    },
    [clearAssertiveTimer],
  );

  const clear = React.useCallback(() => {
    clearPoliteTimer();
    clearAssertiveTimer();
    setPoliteMessage('');
    setAssertiveMessage('');
  }, [clearPoliteTimer, clearAssertiveTimer]);

  React.useEffect(() => {
    return () => {
      clearPoliteTimer();
      clearAssertiveTimer();
    };
  }, [clearPoliteTimer, clearAssertiveTimer]);

  const contextValue = React.useMemo<LiveAnnouncerContextValue>(
    () => ({
      announcePolite,
      announceAssertive,
      clear,
    }),
    [announcePolite, announceAssertive, clear],
  );

  return (
    <LiveAnnouncerContext.Provider value={contextValue}>
      {children}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
        data-live-announcer="polite"
      >
        {politeMessage}
      </div>
      <div
        role="alert"
        aria-live="assertive"
        aria-atomic="true"
        className="sr-only"
        data-live-announcer="assertive"
      >
        {assertiveMessage}
      </div>
    </LiveAnnouncerContext.Provider>
  );
};
LiveAnnouncerProvider.displayName = 'LiveAnnouncerProvider';

export function useLiveAnnouncer(): LiveAnnouncerContextValue {
  return React.useContext(LiveAnnouncerContext);
}
