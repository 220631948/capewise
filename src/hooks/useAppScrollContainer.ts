/**
 * ============================================================
 * FILE: src/hooks/useAppScrollContainer.ts
 * PURPOSE:
 *   React context exposing AppLayout's primary overflow-y-auto scroll
 *   container ref to routed workspace pages so pages with fixed overlays
 *   (such as TenantSettingsPage's bottom action bar) can dynamically sync
 *   scroll-padding offsets on the shell scroll container.
 *
 * RESPONSIBILITIES:
 *   - Provide AppScrollContainerContext for AppLayout to populate
 *   - Expose useAppScrollContainer() returning the scroll container ref or null
 *
 * ARCHITECTURE ROLE:
 *   Lightweight cross-component bridge between AppLayout and child /app/* pages.
 *   Safely returns null when a page is rendered standalone (e.g., in unit tests).
 *
 * KEY ELEMENTS:
 *   - AppScrollContainerContext
 *   - useAppScrollContainer
 *
 * DEPENDENCIES:
 *   - react (createContext, useContext)
 *
 * DATA FLOW:
 *   Input:  RefObject<HTMLDivElement | null> provided by AppLayout
 *   Output: Same RefObject consumed by child workspace pages
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial creation for dynamic scroll-padding-bottom sync
 *     between TenantSettingsPage and AppLayout.
 * ============================================================
 */

import { createContext, useContext, type RefObject } from 'react';

export const AppScrollContainerContext = createContext<RefObject<HTMLDivElement | null> | null>(null);

export function useAppScrollContainer(): RefObject<HTMLDivElement | null> | null {
  return useContext(AppScrollContainerContext);
}
