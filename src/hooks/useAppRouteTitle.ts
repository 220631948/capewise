/**
 * ============================================================
 * FILE: src/hooks/useAppRouteTitle.ts
 * PURPOSE:
 *   Manage document.title and polite screen-reader route announcements for all
 *   authenticated /app/* routes under AppLayout, with an optional context-backed
 *   override mechanism for dynamic detail pages (Parcel, Project, Area).
 *
 * RESPONSIBILITIES:
 *   - Resolve the active /app/* route title from APP_ROUTE_TITLES via useLocation
 *   - Write document.title without modifying <meta name="description">
 *   - Announce route transitions via a debounced polite live-region string while
 *     skipping initial page mount to prevent duplicate speech
 *   - Allow detail pages to refine the title with loaded entity names and
 *     automatically clear overrides on pathname change or unmount
 *
 * ARCHITECTURE ROLE:
 *   Shell hook consumed unconditionally in src/layouts/AppLayout.tsx (above the
 *   !isAuthReady early return) and paired with useAppTitleOverride in detail pages.
 *
 * KEY ELEMENTS:
 *   - AppTitleContext (React context carrying setTitleOverride)
 *   - useAppRouteTitle (layout hook returning announcement, contextValue, documentTitle)
 *   - useAppTitleOverride (detail-page hook for dynamic entity title refinement)
 *
 * DEPENDENCIES:
 *   - react (createContext, useCallback, useContext, useEffect, useMemo, useRef, useState)
 *   - react-router (useLocation)
 *   - @/config/appRouteTitles (formatAppTitle, resolveAppRouteTitle)
 *
 * DATA FLOW:
 *   Input: current location pathname + optional detail-page title override
 *   Output: document.title mutation + polite live-region announcement string
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created to satisfy WCAG 2.2 SC 2.4.2 on all /app/* routes
 *     without modifying <meta name="description"> (preserving useRouteMeta SEO
 *     separation). Overrides are scoped to the pathname that set them so stale
 *     entity names never leak across navigations.
 *
 * AI AGENT NOTES:
 *   - Always call useAppRouteTitle() unconditionally before any early return in
 *     AppLayout.tsx to avoid React error #310 on guest loads.
 *   - Always import useLocation from 'react-router', never 'react-router-dom'.
 *   - Do not touch <meta name="description"> here; private /app/* routes stay
 *     excluded from SEO metadata updates.
 * ============================================================
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useLocation } from 'react-router';
import { formatAppTitle, resolveAppRouteTitle } from '@/config/appRouteTitles';

/** Delay before updating the polite live region so focus resets and rapid detail overrides settle. */
const ANNOUNCEMENT_DEBOUNCE_MS = 150;

export interface AppTitleContextValue {
  setTitleOverride: (title: string | null) => void;
}

const noopSetTitleOverride = (): void => {};

export const AppTitleContext = createContext<AppTitleContextValue>({
  setTitleOverride: noopSetTitleOverride,
});

interface PathScopedOverride {
  pathname: string;
  title: string;
}

export interface UseAppRouteTitleResult {
  announcement: string;
  documentTitle: string;
  contextValue: AppTitleContextValue;
}

/**
 * Resolves and applies document.title for the active /app/* route and produces
 * a polite live-region announcement string for client-side route transitions.
 */
export function useAppRouteTitle(): UseAppRouteTitleResult {
  const { pathname } = useLocation();
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;

  const [override, setOverride] = useState<PathScopedOverride | null>(null);
  const [announcement, setAnnouncement] = useState('');

  const isFirstMountRef = useRef(true);
  const prevPathnameRef = useRef(pathname);
  const hasNavigatedRef = useRef(false);

  const setTitleOverride = useCallback((title: string | null) => {
    const trimmed = title?.trim() ?? '';
    if (!trimmed) {
      setOverride((prev) => (prev === null ? prev : null));
      return;
    }
    const currentPath = pathnameRef.current;
    setOverride((prev) =>
      prev && prev.pathname === currentPath && prev.title === trimmed
        ? prev
        : { pathname: currentPath, title: trimmed },
    );
  }, []);

  // Clear any stale override when navigating to a different pathname.
  useEffect(() => {
    setOverride((prev) => (prev && prev.pathname !== pathname ? null : prev));
  }, [pathname]);

  const isAppPath = pathname === '/app' || pathname.startsWith('/app/');
  const baseTitle = resolveAppRouteTitle(pathname);
  const activeOverride = override && override.pathname === pathname ? override.title : null;
  const pageTitle = activeOverride ?? baseTitle;
  const documentTitle = formatAppTitle(pageTitle);

  // Sync document.title only for /app/* routes; top-level public tools own their
  // SEO title and description via useRouteMeta. <meta name="description"> is untouched.
  useEffect(() => {
    if (typeof document === 'undefined' || !isAppPath) return;
    document.title = documentTitle;
  }, [documentTitle, isAppPath]);

  // Announce client-side route transitions in a polite live region, skipping initial mount.
  useEffect(() => {
    if (isFirstMountRef.current) {
      isFirstMountRef.current = false;
      prevPathnameRef.current = pathname;
      return;
    }

    if (prevPathnameRef.current !== pathname) {
      prevPathnameRef.current = pathname;
      hasNavigatedRef.current = true;
      setAnnouncement('');
    }

    if (!hasNavigatedRef.current) {
      return;
    }

    const timer = setTimeout(() => {
      const announcedTitle =
        !isAppPath && typeof document !== 'undefined' && document.title
          ? document.title
          : documentTitle;
      setAnnouncement(announcedTitle);
    }, ANNOUNCEMENT_DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
    };
  }, [pathname, documentTitle, isAppPath]);

  const contextValue = useMemo<AppTitleContextValue>(
    () => ({ setTitleOverride }),
    [setTitleOverride],
  );

  return { announcement, documentTitle, contextValue };
}

/**
 * Lightweight hook for dynamic detail pages (Parcel, Project, Area) to refine
 * document.title once entity metadata resolves. Automatically resets on unmount.
 */
export function useAppTitleOverride(title: string | null | undefined): void {
  const { setTitleOverride } = useContext(AppTitleContext);

  useEffect(() => {
    setTitleOverride(title ?? null);
    return () => {
      setTitleOverride(null);
    };
  }, [title, setTitleOverride]);
}
