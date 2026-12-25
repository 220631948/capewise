/**
 * ============================================================
 * FILE: src/components/layout/WorkspacePanelLayout.tsx
 * PURPOSE:
 *   Production-grade workspace panel orchestration system for CapeWise GIS.
 *   Wraps CollapsibleSidebar, LayerPanel (Property Intelligence), Map Viewport,
 *   and RightDetailDrawer in a root horizontal Group powered by
 *   react-resizable-panels with local persistence, SSR/Next.js hydration
 *   safeguards, accessible Tailwind resize handles, pointer-event shielding,
 *   and responsive mobile/tablet slide-over adaptation.
 *
 * RESPONSIBILITIES:
 *   - Mount root horizontal Group with useDefaultLayout persistence (or 3-panel workbench)
 *   - Enforce declarative percentage constraints across all panels:
 *       * Left Discovery / Sidebar: minSize 15-16%, maxSize 30-35%, collapsible to 0%
 *       * LayerPanel: minSize 15%, maxSize 25%, collapsible to 0%
 *       * Map Viewport: minSize 30% (fluidly expands to 100% of remaining width)
 *       * RightDetailDrawer: minSize 20%, maxSize 45%, collapsible to 0%
 *   - Provide hybrid cookie/localStorage storage adapter with isMounted hydration guard
 *   - Render ergonomic, accessible Separator handle with pill affordance and focus rings
 *   - Shield MapLibre WebGL canvas from pointer capture during active dragging
 *   - Trigger map.resize() on all expand, collapse, drag, and layout update events
 *   - Adapt responsively: >=1024px desktop horizontal dragging; <1024px mobile/tablet
 *     slide-over sheets with backdrop overlays isolated from desktop layout persistence
 *
 * ARCHITECTURE ROLE:
 *   Primary layout scaffold for /app/map workspace, coordinating between
 *   AppLayout, MapPage, CollapsibleSidebar, LayerPanel, and RightDetailDrawer.
 *
 * KEY ELEMENTS:
 *   - WorkspacePanelLayout (main exported component)
 *   - WorkspaceResizeHandle (custom styled resize handle)
 *   - workspaceLayoutStorage (hybrid cookie + localStorage adapter with sanitization)
 *   - PanelImperativeHandle refs for programmatic toggle preservation
 *
 * DEPENDENCIES:
 *   - react, react-resizable-panels (Group, Panel, Separator, useDefaultLayout)
 *   - @/lib/utils (cn)
 *   - lucide-react (ChevronRight, Layers, X)
 *
 * DATA FLOW:
 *   Input:
 *     leftPanelContent, sidebarContent, layerPanelContent, mapViewportContent, detailDrawerContent,
 *     isDetailOpen, isLayerOpen, isSidebarOpen, isLeftOpen, imperative handle refs, callbacks
 *   Output:
 *     Fluidly resizable, persistent 3-panel or 4-panel layout on desktop; gesture-safe
 *     slide-over sheets on mobile/tablet. Dispatches capewise:map:resize events.
 *
 * CHANGE NOTES:
 *   - 2026-11-30 (a11y restoration): the <1024px discovery bottom sheet had lost
 *     the keyboard semantics of the portalled dialog it replaced — no
 *     role="dialog", Escape did not close it, Tab focus escaped into the obscured
 *     map, and focus never returned to its trigger. Sheet now carries
 *     role="dialog" / aria-modal (from the 'mid' snap upward, matching the
 *     backdrop's own visibility rule) / aria-label="Discovery & Intelligence";
 *     Escape closes it, focus enters on open, Tab is contained while modal, and
 *     focus returns to the trigger on close. Confined to the !isDesktop branch;
 *     desktop panel behaviour untouched.
 *   - 2026-11-11 (RESP-001/RESP-002): The <1024px branch rendered the discovery and
 *     layer panels as full-height side slide-overs whose fixed-inset backdrop covered
 *     the entire map viewport, so opening a panel left nothing on screen. Both are now
 *     bottom sheets sharing the detail drawer's existing three-snap pattern (peek/mid/full),
 *     which keeps the map visible above the peek height and interactive. Handles gained
 *     role="slider" with aria-valuetext and ArrowUp/ArrowDown cycling, plus touch-none so a
 *     drag on the handle is not stolen by MapLibre's pan handler. Snap choices are persisted
 *     per panel in localStorage and drive the desktop counterpart's restored width on the
 *     next >=1024px visit. Desktop percentage constraints are deliberately untouched here.
 *   - 2026-11-08: Added md:ml-12 left offset to tablet slide-over discovery sheet to prevent occluding the secondary vertical navigation rail (UI-003).
 *   - 2026-09-13: Initial implementation of react-resizable-panels layout system
 *     per specification with autoSaveId="map-workspace-layout", hybrid storage
 *     adapter, MapLibre pointer shield, and WCAG AA accessible resize handles.
 *   - 2026-09-14: Ensured 44x44px touch targets on mobile slide-over close button;
 *     gated collapsed sidebar and layer panel DOM with hidden and display:none
 *     to prevent Lighthouse 0x0 touch-target failures.
 *   - 2026-09-15: Upgraded to support Phase 2/4 Tri-Panel Spatial Workbench
 *     architecture (Left Discovery Rail, Center Canvas, Right Context Intelligence)
 *     with autoSaveId="map-workbench-3panel-v1" and camera padding synchronization.
 *   - 2026-09-16 a11y (touch-target audit round 2): the three collapsed-panel
 *     edge affordances (Discovery Rail, Navigation Sidebar, Property
 *     Intelligence) raised from p-2 (~32px) to explicit min-h/min-w 44px.
 *   - 2026-09-20 Task 1 (Canvas Flex-Collapse Repair): Removed `hidden` (display: none)
 *     from Panel wrappers that broke flex calculations in react-resizable-panels,
 *     ensured imperative collapseSize(0) redistributes 100% of reclaimed width to map-viewport,
 *     switched to useIsomorphicLayoutEffect for synchronous pre-paint synchronization,
 *     applied accessible inert attribute to collapsed content, and sanitized
 *     workspaceLayoutStorage deserialization to direct unallocated delta to map-viewport.
 *   - 2026-10-03 (Workspace Composition Remediation): Set defaultSize={isDetailOpen ? 28 : 0}
 *     and added post-settle collapse guard when isDetailOpen is false to expand map canvas to 100% of remaining width;
 *     anchored explicit data-panel-id and data-overlay-id tokens for deterministic layout measurement.
 *   - 2026-10-22 (react-resizable-panels v4): Migrated PanelGroup/PanelResizeHandle to
 *     Group/Separator, converted numeric constraints to explicit percentages, replaced
 *     autoSaveId with useDefaultLayout, and moved collapse tracking to onResize because
 *     v4 removed onCollapse/onExpand.
 *   - 2026-10-22 (edge affordance): Expand controls notify the parent toggle only when
 *     the controlled prop says the panel is closed. A drag-collapse leaves that prop
 *     open, so the previous unconditional toggle collapsed the panel again after expand.
 *   - 2026-10-28 (L1 stability): Track and clear map-resize dispatch timers on unmount
 *     and coalesce consecutive drag resize dispatches to prevent memory leaks and post-unmount dispatches.
 *
 * AI AGENT NOTES:
 *   - Supports both 3-panel workbench (when leftPanelContent is passed) and legacy 4-panel
 *   - Design system tokens only: primary-*, surface-*, state-*, fynbos-*, focus-ring.
 *   - Never apply display: none or hidden to <Panel> components directly.
 * ============================================================
 */

import React, { useState, useEffect, useLayoutEffect, useCallback, useRef, type ReactNode, type RefObject } from 'react';
import {
  Group,
  Panel,
  Separator,
  useDefaultLayout,
  type LayoutStorage,
  type PanelImperativeHandle,
  type PanelSize,
} from 'react-resizable-panels';
import { cn } from '@/lib/utils';
import { ChevronRight, Layers, X } from 'lucide-react';
import { ResizePresetMenu } from '@/components/ui';
import { useTheme } from '@/contexts/ThemeContext';
import { Drawer, DrawerContent, DrawerTitle, DrawerDescription } from '@/components/ui/Drawer';
import { useOverlayRegistry } from '@/store/overlayRegistryStore';

/**
 * Client-safe layout effect that runs synchronously before browser paint on client,
 * falling back to useEffect during SSR to prevent hydration warnings.
 */
const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

/**
 * Trigger MapLibre GL WebGL canvas resize via custom event and window resize dispatch.
 * Flushes on next animation frame and after CSS transitions complete.
 */
/**
 * Trigger MapLibre GL WebGL canvas resize via custom event and window resize dispatch.
 * Flushes on next animation frame and after CSS transitions complete.
 * Throttled to at most once per 100ms during continuous drags to avoid
 * forcing MapLibre to repaint the WebGL canvas on every animation frame.
 */
const triggerMapResize = (() => {
  let lastCall = 0;
  const THROTTLE_MS = 100;
  return (): ReturnType<typeof setTimeout> | null => {
    if (typeof window === 'undefined') return null;
    const now = Date.now();
    if (now - lastCall < THROTTLE_MS) return null;
    lastCall = now;
    requestAnimationFrame(() => {
      window.dispatchEvent(new CustomEvent('capewise:map:resize'));
      window.dispatchEvent(new Event('resize'));
    });
    return setTimeout(() => {
      window.dispatchEvent(new CustomEvent('capewise:map:resize'));
    }, 120);
  };
})();

/**
 * Storage adapter implementing LayoutStorage.
 * Reads synchronously from document.cookie first (for zero-CLS pre-rendering readiness),
 * falling back to localStorage. Validates legacy v2 payloads and normalizes flat v4 layouts
 * so totals sum to 100% where possible and collapsed panels do not squeeze the map viewport.
 * Writes mirror to both storage targets with a 1-year max-age.
 *
 * Reads are cached for a short TTL to avoid synchronous cookie/localStorage I/O
 * on every render cycle (the cookie read was a ~5% main-thread cost during map load).
 */
const layoutReadCache = new Map<string, { value: string | null; time: number }>();
const LAYOUT_CACHE_TTL_MS = 5000;

export const workspaceLayoutStorage: LayoutStorage = {
  getItem: (name: string): string | null => {
    if (typeof window === 'undefined') return null;
    try {
      // Check cache first
      const cached = layoutReadCache.get(name);
      if (cached && Date.now() - cached.time < LAYOUT_CACHE_TTL_MS) {
        return cached.value;
      }

      let raw: string | null = null;
      const safeKey = encodeURIComponent(name);
      const escapedKey = safeKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const match =
        document.cookie.match(new RegExp('(?:^|;\\s*)' + escapedKey + '=([^;]+)')) ||
        document.cookie.match(new RegExp('(?:^|;\\s*)' + escapedName + '=([^;]+)'));
      if (match && match[1]) {
        raw = decodeURIComponent(match[1]);
      } else {
        raw = window.localStorage.getItem(name);
      }
      if (!raw) {
        layoutReadCache.set(name, { value: null, time: Date.now() });
        return null;
      }

      // Validate & sanitize stored layout
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') {
        layoutReadCache.set(name, { value: null, time: Date.now() });
        return null;
      }

      // v4 writes a flat Record<panelId, percentage>; normalize it before Group reads it.
      const parsedValues = Object.values(parsed as Record<string, unknown>);
      const isFlatLayout =
        parsedValues.length > 0 &&
        parsedValues.every(
          (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0
        );

      if (isFlatLayout) {
        const flatLayout = parsed as Record<string, number>;
        const sum = Object.values(flatLayout).reduce((acc, value) => acc + value, 0);
        if (sum > 0 && Math.abs(sum - 100) > 0.5) {
          const panelIds = Object.keys(flatLayout);
          const mapKey = panelIds.includes('map-viewport')
            ? 'map-viewport'
            : panelIds[Math.min(1, panelIds.length - 1)];
          const diff = Number((100 - sum).toFixed(1));
          if ((flatLayout[mapKey] ?? 0) + diff >= 30) {
            flatLayout[mapKey] = Number(((flatLayout[mapKey] ?? 0) + diff).toFixed(1));
          } else {
            panelIds.forEach((panelId) => {
              flatLayout[panelId] = Number(((flatLayout[panelId] / sum) * 100).toFixed(1));
            });
          }
        }
        const result = JSON.stringify(flatLayout);
        layoutReadCache.set(name, { value: result, time: Date.now() });
        return result;
      }

      // Legacy v2 format: Record<panelKey, { layout: number[], expandToSizes?: Record<string, number> }>
      for (const [panelKey, groupState] of Object.entries(parsed)) {
        if (!groupState || typeof groupState !== 'object') continue;
        const stateObj = groupState as { layout?: unknown[]; expandToSizes?: Record<string, number> };
        if (!Array.isArray(stateObj.layout)) continue;

        const layout = stateObj.layout;
        const isValid = layout.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0);
        if (!isValid || layout.length === 0) {
          delete (parsed as Record<string, unknown>)[panelKey];
          continue;
        }

        const numLayout = layout as number[];
        const sum = numLayout.reduce((acc, v) => acc + v, 0);

        // If the sum is not near 100% (e.g. broken or squeezed layout from unallocated collapsed panels)
        if (Math.abs(sum - 100) > 0.5 && sum > 0) {
          // Reclaim missing percentage directly to the map viewport panel rather than inflating side panels
          // In a 3-panel workbench: [left-discovery (0), map-viewport (1), detail-drawer (2)]
          // In a 4-panel layout: [sidebar (0), layer-panel (1), map-viewport (2), detail-drawer (3)]
          const mapIdx = numLayout.length === 4 ? 2 : numLayout.length === 3 ? 1 : 0;
          const diff = Number((100 - sum).toFixed(1));
          if (numLayout[mapIdx] + diff >= 30) {
            numLayout[mapIdx] = Number((numLayout[mapIdx] + diff).toFixed(1));
            stateObj.layout = numLayout;
          } else {
            // Proportional fallback if mapIdx cannot absorb the difference
            stateObj.layout = numLayout.map((v) => Number(((v / sum) * 100).toFixed(1)));
          }
        }
      }

      return JSON.stringify(parsed);
    } catch {
      return null;
    }
  },
  setItem: (name: string, value: string): void => {
    if (typeof window === 'undefined') return;
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === 'object') {
        layoutReadCache.delete(name);
        window.localStorage.setItem(name, value);
        const safeKey = encodeURIComponent(name);
        document.cookie = `${safeKey}=${encodeURIComponent(value)}; path=/; max-age=31536000; SameSite=Lax`;
      }
    } catch {
      // Storage quota or sandboxed iframe restriction fallback
    }
  },
};

/**
 * Ordered multi-snap heights for the mobile/tablet bottom sheets (RESP-002).
 * Peek keeps the map interactive; mid and full cover progressively more of it.
 */
const SNAP_HEIGHTS = { peek: 'h-[22vh]', mid: 'h-[54vh]', full: 'h-[92vh]' } as const;

type SheetSnap = keyof typeof SNAP_HEIGHTS;

const SNAP_ORDER: SheetSnap[] = ['peek', 'mid', 'full'];

/** Click-to-cycle order shared by all three sheet handles: peek -> mid -> full -> peek. */
const nextSnap = (snap: SheetSnap): SheetSnap =>
  snap === 'peek' ? 'mid' : snap === 'mid' ? 'full' : 'peek';

/** localStorage key holding the per-panel snap choice carried across sessions. */
const MOBILE_SNAP_STORAGE_KEY = 'capewise.workspace.mobile-snaps.v1';

type StoredSnaps = Partial<Record<'left' | 'layer' | 'detail', SheetSnap>>;

const isSheetSnap = (value: unknown): value is SheetSnap =>
  value === 'peek' || value === 'mid' || value === 'full';

/** Reads persisted snap choices, tolerating unparsable or partially-valid payloads. */
const readStoredSnaps = (): StoredSnaps => {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(MOBILE_SNAP_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const source = parsed as Record<string, unknown>;
    const next: StoredSnaps = {};
    for (const key of ['left', 'layer', 'detail'] as const) {
      if (isSheetSnap(source[key])) next[key] = source[key];
    }
    return next;
  } catch {
    // Private mode, disabled storage, or malformed JSON: fall back to defaults.
    return {};
  }
};

/**
 * Custom accessible resize handle component styled with Tailwind CSS tokens.
 * Features an enlarged hit-area (w-2.5) with centered visual divider and pill affordance.
 * When disabled, cleanly zeroes out width and interaction without disrupting panel registry.
 */
interface WorkspaceResizeHandleProps {
  className?: string;
  disabled?: boolean;
  onDragging?: (isDragging: boolean) => void;
  id?: string;
  label?: string;
}

export const WorkspaceResizeHandle: React.FC<WorkspaceResizeHandleProps> = ({
  className,
  disabled = false,
  onDragging,
  id,
  label = 'Resize panel',
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const draggingRef = useRef(false);

  const setDragging = useCallback(
    (next: boolean) => {
      if (draggingRef.current === next) return;
      draggingRef.current = next;
      setIsDragging(next);
      onDragging?.(next);
    },
    [onDragging]
  );

  // Separator no longer exposes onDragging; track the gesture at the DOM boundary.
  useEffect(() => {
    if (!isDragging) return;

    const stopDragging = () => setDragging(false);
    window.addEventListener('pointerup', stopDragging);
    window.addEventListener('pointercancel', stopDragging);

    return () => {
      window.removeEventListener('pointerup', stopDragging);
      window.removeEventListener('pointercancel', stopDragging);
    };
  }, [isDragging, setDragging]);

  return (
    <Separator
      id={id}
      disabled={disabled}
      onPointerDown={(event) => {
        if (event.button === 0) setDragging(true);
      }}
      onPointerUp={() => setDragging(false)}
      onPointerCancel={() => setDragging(false)}
      onLostPointerCapture={() => setDragging(false)}
      className={cn(
        'relative flex items-center justify-center w-2.5 -mx-1 select-none z-[var(--z-tool-strip,30)] group cursor-col-resize outline-none',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-1',
        disabled && 'pointer-events-none opacity-0 !w-0 !-mx-0 !border-0 overflow-hidden',
        className
      )}
      aria-label={label}
    >
      {/* Visible centered divider track */}
      <div
        className={cn(
          'w-px h-full bg-surface-200 dark:bg-surface-800 transition-colors duration-150 group-hover:bg-primary-500/50 group-data-[separator=active]:bg-primary-500 group-data-[separator=active]:w-1',
          disabled && 'hidden'
        )}
      />

      {/* Pill affordance indicator */}
      <div
        className={cn(
          'absolute top-1/2 -translate-y-1/2 flex items-center justify-center pointer-events-none',
          disabled && 'hidden'
        )}
      >
        <div className="h-8 w-1 rounded-full bg-surface-400/40 group-hover:bg-primary-500/70 group-data-[separator=active]:bg-primary-500 transition-colors duration-150 shadow-2xs" />
      </div>
    </Separator>
  );
};

export interface WorkspacePanelLayoutProps {
  /** Unified Left Discovery Rail content (Phase 4 Tri-Panel Workbench) */
  leftPanelContent?: ReactNode;
  /** Sidebar content (CollapsibleSidebar, fallback) */
  sidebarContent?: ReactNode;
  /** Property intelligence / layer panel content (fallback) */
  layerPanelContent?: ReactNode;
  /** Map canvas area (MapLibre viewport) */
  mapViewportContent: ReactNode;
  /** Right detail drawer content */
  detailDrawerContent: ReactNode;

  /** Controlled panel toggle states */
  isLeftOpen?: boolean;
  isSidebarOpen?: boolean;
  isLayerOpen?: boolean;
  isDetailOpen?: boolean;

  /** Toggle callback handlers */
  onToggleLeft?: () => void;
  onToggleSidebar?: () => void;
  onToggleLayer?: () => void;
  onToggleDetail?: (open: boolean) => void;

  /** Imperative panel handle refs (optional external exposure) */
  leftPanelRef?: RefObject<PanelImperativeHandle | null>;
  sidebarRef?: RefObject<PanelImperativeHandle | null>;
  layerPanelRef?: RefObject<PanelImperativeHandle | null>;
  detailDrawerRef?: RefObject<PanelImperativeHandle | null>;

  className?: string;
}

export const WorkspacePanelLayout: React.FC<WorkspacePanelLayoutProps> = ({
  leftPanelContent,
  sidebarContent,
  layerPanelContent,
  mapViewportContent,
  detailDrawerContent,
  isLeftOpen,
  isSidebarOpen = true,
  isLayerOpen = true,
  isDetailOpen = false,
  onToggleLeft,
  onToggleSidebar,
  onToggleLayer,
  onToggleDetail,
  leftPanelRef: externalLeftPanelRef,
  sidebarRef: externalSidebarRef,
  layerPanelRef: externalLayerPanelRef,
  detailDrawerRef: externalDetailDrawerRef,
  className,
}) => {
  // Client-only mount guard to eliminate SSR hydration mismatches (Option B)
  const [isMounted, setIsMounted] = useState(false);
  const { isMapFullscreen } = useTheme();
  const isGuestMapTipVisible = useOverlayRegistry((s) => s.isGuestMapTipVisible);
  const isMobileSheetOpen = useOverlayRegistry((s) => s.isMobileSheetOpen);

  // Responsive breakpoint tracking (desktop: >=1024px; mobile/tablet: <1024px)
  const [isDesktop, setIsDesktop] = useState(true);

  // Mobile multi-snap point state for the three slide-over bottom sheets (DEC-UX-03, RESP-002).
  // Seeded from localStorage so a user's chosen sheet height survives a reload.
  const [sheetSnaps, setSheetSnaps] = useState<Record<'left' | 'layer' | 'detail', SheetSnap>>(
    () => {
      const stored = readStoredSnaps();
      return {
        left: stored.left ?? 'mid',
        layer: stored.layer ?? 'mid',
        detail: stored.detail ?? 'mid',
      };
    },
  );
  const leftSnap = sheetSnaps.left;
  const layerSnap = sheetSnaps.layer;
  const mobileSnap = sheetSnaps.detail;

  /** Updates one panel's snap and persists the whole map; failures are non-fatal. */
  const setSheetSnap = useCallback((panel: 'left' | 'layer' | 'detail', snap: SheetSnap) => {
    setSheetSnaps((prev) => {
      const next = { ...prev, [panel]: snap };
      try {
        window.localStorage.setItem(MOBILE_SNAP_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Storage quota or sandboxed iframe restriction: keep the in-memory choice.
      }
      return next;
    });
  }, []);
  const setLeftSnap = useCallback((snap: SheetSnap) => setSheetSnap('left', snap), [setSheetSnap]);
  const setLayerSnap = useCallback((snap: SheetSnap) => setSheetSnap('layer', snap), [setSheetSnap]);
  const setMobileSnap = useCallback((snap: SheetSnap) => setSheetSnap('detail', snap), [setSheetSnap]);

  // Active dragging state across any resize handle (used to shield map canvas)
  const [isDraggingHandle, setIsDraggingHandle] = useState(false);

  // Mobile/tablet (<1024px) sheet keyboard semantics. The bottom-sheet rebuild
  // (RESP-001/002) replaced the portalled Radix dialog and lost its Escape /
  // focus-containment / focus-return contract; these refs restore it.
  const mobileSheetRef = useRef<HTMLDivElement | null>(null);
  const mobileSheetReturnFocusRef = useRef<HTMLElement | null>(null);

  // Local imperative refs if external ones are not supplied
  const internalLeftPanelRef = useRef<PanelImperativeHandle | null>(null);
  const internalSidebarRef = useRef<PanelImperativeHandle | null>(null);
  const internalLayerPanelRef = useRef<PanelImperativeHandle | null>(null);
  const internalDetailDrawerRef = useRef<PanelImperativeHandle | null>(null);

  const activeLeftPanelRef = externalLeftPanelRef || internalLeftPanelRef;
  const activeSidebarRef = externalSidebarRef || internalSidebarRef;
  const activeLayerPanelRef = externalLayerPanelRef || internalLayerPanelRef;
  const activeDetailDrawerRef = externalDetailDrawerRef || internalDetailDrawerRef;

  const effectiveLeftOpen = isLeftOpen ?? (isLayerOpen || isSidebarOpen);
  const effectiveToggleLeft = onToggleLeft ?? onToggleLayer ?? onToggleSidebar;

  // Track collapsed state of panels to show edge affordances
  const [leftCollapsed, setLeftCollapsed] = useState(!effectiveLeftOpen);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(!isSidebarOpen);
  const [layerCollapsed, setLayerCollapsed] = useState(!isLayerOpen);
  const [detailCollapsed, setDetailCollapsed] = useState(!isDetailOpen);

  // Preserve the previous detail collapse state so onResize only notifies the
  // parent on a true transition rather than on every drag frame.
  const detailCollapsedRef = useRef(!isDetailOpen);
  const updateDetailCollapsed = useCallback(
    (collapsed: boolean) => {
      if (detailCollapsedRef.current === collapsed) return;
      detailCollapsedRef.current = collapsed;
      setDetailCollapsed(collapsed);
      onToggleDetail?.(!collapsed);
    },
    [onToggleDetail]
  );

  const expandPanel = useCallback((handle: PanelImperativeHandle | null, size: string) => {
    if (!handle) return;
    handle.expand();
    handle.resize(size);
  }, []);

  const applyPanelPreset = useCallback(
    (handle: PanelImperativeHandle | null, size: string) => {
      if (!handle) return;
      handle.expand();
      handle.resize(size);
      triggerMapResize();
    },
    []
  );

  const collapsePanelWithResize = useCallback(
    (handle: PanelImperativeHandle | null, onAfterCollapse?: () => void) => {
      if (!handle) return;
      handle.collapse();
      onAfterCollapse?.();
      triggerMapResize();
    },
    []
  );

  // v4 uses Group.defaultLayout + onLayoutChanged instead of autoSaveId/storage.
  // The legacy v2 payload is still accepted by useDefaultLayout when present.
  const triPanelLayout = useDefaultLayout({
    id: 'map-workbench-3panel-v1',
    storage: workspaceLayoutStorage,
  });
  const legacyPanelLayout = useDefaultLayout({
    id: 'map-workspace-layout',
    storage: workspaceLayoutStorage,
  });

  const mapResizeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** Coalesce resize dispatches during a drag and keep the trailing timer cancellable. */
  const scheduleMapResize = useCallback(() => {
    if (mapResizeTimerRef.current !== null) clearTimeout(mapResizeTimerRef.current);
    mapResizeTimerRef.current = triggerMapResize();
  }, []);

  useEffect(() => () => {
    if (mapResizeTimerRef.current !== null) clearTimeout(mapResizeTimerRef.current);
    mapResizeTimerRef.current = null;
  }, []);

  const handleLeftResize = useCallback((size: PanelSize) => {
    setLeftCollapsed(size.asPercentage <= 0.01);
    scheduleMapResize();
  }, [scheduleMapResize]);

  const handleSidebarResize = useCallback((size: PanelSize) => {
    setSidebarCollapsed(size.asPercentage <= 0.01);
    scheduleMapResize();
  }, [scheduleMapResize]);

  const handleLayerResize = useCallback((size: PanelSize) => {
    setLayerCollapsed(size.asPercentage <= 0.01);
    scheduleMapResize();
  }, [scheduleMapResize]);

  const handleDetailResize = useCallback(
    (size: PanelSize) => {
      updateDetailCollapsed(size.asPercentage <= 0.01);
      scheduleMapResize();
    },
    [updateDetailCollapsed, scheduleMapResize]
  );

  useEffect(() => {
    setIsMounted(true);
    const mediaQuery = window.matchMedia('(min-width: 1024px)');
    setIsDesktop(mediaQuery.matches);

    const handleMediaChange = (e: MediaQueryListEvent) => {
      setIsDesktop(e.matches);
    };

    mediaQuery.addEventListener('change', handleMediaChange);
    return () => mediaQuery.removeEventListener('change', handleMediaChange);
  }, []);

  // Trigger map resize when dragging ends
  useEffect(() => {
    if (!isDraggingHandle) {
      triggerMapResize();
    }
  }, [isDraggingHandle]);

  // Mobile/tablet (<1024px) discovery sheet keyboard contract:
  //   - Escape closes the sheet
  //   - focus moves into the sheet on open and returns to the opener on close
  //   - Tab is contained while the sheet is modal (snap beyond 'peek' has a backdrop)
  // The 'peek' snap deliberately leaves the map interactive, so containment only
  // applies from 'mid' upward — matching the backdrop's own visibility rule.
  const isLeftSheetOpen = !isDesktop && !!leftPanelContent && !!effectiveLeftOpen;
  const isLeftSheetModal = isLeftSheetOpen && leftSnap !== 'peek';

  /**
   * Closes the mobile/tablet discovery sheet and returns focus to its trigger.
   * The reopen affordance unmounts with the sheet and remounts as a fresh DOM
   * node, so the stored node is detached by the time React runs the close
   * effect — poll for the live trigger across a few frames instead.
   */
  const closeLeftSheetAndRestoreFocus = useCallback(() => {
    effectiveToggleLeft?.();
    const restore = (attempt: number): void => {
      const live = document.querySelector<HTMLElement>('button[aria-label="Open discovery panel"]');
      const stored = mobileSheetReturnFocusRef.current;
      const target =
        live ?? (stored && document.contains(stored) ? stored : null);
      if (target) {
        target.focus();
        return;
      }
      if (attempt < 6) requestAnimationFrame(() => restore(attempt + 1));
    };
    requestAnimationFrame(() => restore(0));
  }, [effectiveToggleLeft]);

  useEffect(() => {
    if (!isLeftSheetOpen) {
      mobileSheetReturnFocusRef.current = null;
      return;
    }
    const previouslyFocused = document.activeElement as HTMLElement | null;
    if (previouslyFocused && !mobileSheetRef.current?.contains(previouslyFocused)) {
      mobileSheetReturnFocusRef.current = previouslyFocused;
    }
    const sheet = mobileSheetRef.current;
    if (sheet) {
      const firstFocusable = sheet.querySelector<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
      );
      firstFocusable?.focus();
    }
  }, [isLeftSheetOpen]);

  useEffect(() => {
    if (!isLeftSheetOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        closeLeftSheetAndRestoreFocus();
        return;
      }
      if (event.key !== 'Tab' || !isLeftSheetModal) return;
      const sheet = mobileSheetRef.current;
      if (!sheet) return;
      const focusables = Array.from(
        sheet.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((el) => el.offsetParent !== null);
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (!sheet.contains(active)) {
        event.preventDefault();
        first.focus();
        return;
      }
      if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isLeftSheetOpen, isLeftSheetModal, closeLeftSheetAndRestoreFocus]);

  // RESP-001/002 cross-breakpoint alignment: a sheet left at 'full' on mobile/tablet
  // grows its desktop counterpart, and 'peek' collapses it. The persisted snap is the
  // shared intent across breakpoints; the parent's controlled open/closed props still
  // decide whether the panel exists at all.
  useIsomorphicLayoutEffect(() => {
    if (!isMounted || !isDesktop) return;

    if (effectiveLeftOpen) {
      const handle = activeLeftPanelRef.current;
      const desired = leftSnap === 'full' ? '28%' : leftSnap === 'mid' ? '22%' : null;
      if (handle && desired && !handle.isCollapsed() && handle.getSize().asPercentage < 20) {
        expandPanel(handle, desired);
        triggerMapResize();
      }
    }

    if (isDetailOpen) {
      const handle = activeDetailDrawerRef.current;
      const desired = mobileSnap === 'full' ? '30%' : mobileSnap === 'mid' ? '22%' : null;
      if (handle && desired && !handle.isCollapsed() && handle.getSize().asPercentage < 20) {
        expandPanel(handle, desired);
        triggerMapResize();
      }
    }
  }, [
    isMounted,
    isDesktop,
    effectiveLeftOpen,
    isDetailOpen,
    leftSnap,
    mobileSnap,
    activeLeftPanelRef,
    activeDetailDrawerRef,
    expandPanel,
    triggerMapResize,
  ]);

  // Synchronize controlled `isDetailOpen` prop with imperative panel handle synchronously before paint
  useIsomorphicLayoutEffect(() => {
    if (!isMounted || !isDesktop) return;
    const handle = activeDetailDrawerRef.current;
    if (!handle) return;

    if (isDetailOpen) {
      if (handle.isCollapsed()) {
        expandPanel(handle, '28%');
      }
      updateDetailCollapsed(false);
      triggerMapResize();
    } else {
      if (!handle.isCollapsed() || handle.getSize().asPercentage > 0) {
        handle.collapse();
      }
      updateDetailCollapsed(true);
      triggerMapResize();
      const timer = setTimeout(() => {
        if (handle && !handle.isCollapsed() && !isDetailOpen) {
          handle.collapse();
          updateDetailCollapsed(true);
          triggerMapResize();
        }
      }, 50);
      return () => clearTimeout(timer);
    }
  }, [isDetailOpen, isMounted, isDesktop, activeDetailDrawerRef, expandPanel, updateDetailCollapsed]);

  // Synchronize controlled `isSidebarOpen` prop with imperative panel handle synchronously before paint
  useIsomorphicLayoutEffect(() => {
    if (!isMounted || !isDesktop) return;
    const handle = activeSidebarRef.current;
    if (!handle) return;

    if (isSidebarOpen) {
      if (handle.isCollapsed()) {
        expandPanel(handle, '20%');
      }
      setSidebarCollapsed(false);
      triggerMapResize();
    } else {
      if (!handle.isCollapsed() || handle.getSize().asPercentage > 0) {
        handle.collapse();
      }
      setSidebarCollapsed(true);
      triggerMapResize();
    }
  }, [isSidebarOpen, isMounted, isDesktop, activeSidebarRef, expandPanel]);

  // Synchronize controlled `isLayerOpen` prop with imperative panel handle synchronously before paint
  useIsomorphicLayoutEffect(() => {
    if (!isMounted || !isDesktop) return;
    const handle = activeLayerPanelRef.current;
    if (!handle) return;

    if (isLayerOpen) {
      if (handle.isCollapsed()) {
        expandPanel(handle, '18%');
      }
      setLayerCollapsed(false);
      triggerMapResize();
    } else {
      if (!handle.isCollapsed() || handle.getSize().asPercentage > 0) {
        handle.collapse();
      }
      setLayerCollapsed(true);
      triggerMapResize();
    }
  }, [isLayerOpen, isMounted, isDesktop, activeLayerPanelRef, expandPanel]);

  // Synchronize controlled `effectiveLeftOpen` prop with imperative panel handle synchronously before paint
  useIsomorphicLayoutEffect(() => {
    if (!isMounted || !isDesktop) return;
    const handle = activeLeftPanelRef.current;
    if (!handle) return;

    if (effectiveLeftOpen) {
      if (handle.isCollapsed()) {
        expandPanel(handle, '22%');
      }
      setLeftCollapsed(false);
      triggerMapResize();
    } else {
      if (!handle.isCollapsed() || handle.getSize().asPercentage > 0) {
        handle.collapse();
      }
      setLeftCollapsed(true);
      triggerMapResize();
    }
  }, [effectiveLeftOpen, isMounted, isDesktop, activeLeftPanelRef, expandPanel]);

  // SSR / Pre-mount fallback skeleton to eliminate layout shift and hydration mismatches
  if (!isMounted) {
    return (
      <div className={cn('flex h-full w-full overflow-hidden bg-surface-50 select-none', className)}>
        {leftPanelContent ? (
          <div className="hidden lg:flex w-80 h-full bg-surface-50 border-r border-surface-200 shrink-0" />
        ) : (
          <>
            <div className="hidden lg:flex w-64 h-full bg-surface-900 border-r border-surface-900 shrink-0" />
            <div className="hidden lg:flex w-72 h-full bg-surface-50 border-r border-surface-200 shrink-0" />
          </>
        )}
        <div className="flex-1 h-full bg-surface-100 dark:bg-surface-900" />
      </div>
    );
  }

  // MOBILE & TABLET LAYOUT (< 1024px)
  // Avoids horizontal resizers; renders fixed slide-over sheets with backdrop overlays
  if (!isDesktop) {
    return (
      <div className={cn('relative flex flex-col h-full w-full overflow-hidden bg-surface-50', className)}>
        {/* Primary Map Viewport Canvas */}
        <div data-panel-id="map-viewport" className="flex-1 relative h-full w-full overflow-hidden">
          {mapViewportContent}
        </div>

        {/* Left Discovery Rail Bottom Sheet (RESP-001: side sheet occluded the map) */}
        {leftPanelContent && (
          <Drawer
            open={effectiveLeftOpen}
            onOpenChange={(next) => {
              if (!next && effectiveLeftOpen) {
                closeLeftSheetAndRestoreFocus();
              }
            }}
            modal={leftSnap !== 'peek'}
          >
            <DrawerContent
              ref={mobileSheetRef}
              rawChildren
              hideCloseButton
              hideHandle
              showOverlay={leftSnap !== 'peek'}
              overlayClassName="z-[var(--z-drawer,50)] bg-surface-900/40 backdrop-blur-xs"
              data-panel-id="left-discovery"
              data-snap={leftSnap}
              onInteractOutside={(e) => {
                if (leftSnap === 'peek') e.preventDefault();
              }}
              onPointerDownOutside={(e) => {
                if (leftSnap === 'peek') e.preventDefault();
              }}
              className={cn(
                "z-[var(--z-drawer,50)] w-full max-w-lg mx-auto bg-surface-50 dark:bg-surface-900 shadow-2xl rounded-t-2xl border-t border-surface-200 dark:border-surface-800 transition-all duration-300 flex flex-col overflow-hidden",
                SNAP_HEIGHTS[leftSnap]
              )}
            >
              {/* Drag Handle & Multi-Snap Cycle Affordance (RESP-002: drag-to-expand) */}
              <div
                role="slider"
                aria-label="Resize discovery sheet (peek / mid / full)"
                aria-valuemin={0}
                aria-valuemax={2}
                aria-valuenow={SNAP_ORDER.indexOf(leftSnap)}
                aria-valuetext={leftSnap}
                tabIndex={0}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                    event.preventDefault();
                    const delta = event.key === 'ArrowUp' ? 1 : -1;
                    const next = Math.min(2, Math.max(0, SNAP_ORDER.indexOf(leftSnap) + delta));
                    setLeftSnap(SNAP_ORDER[next]);
                  }
                }}
                onClick={() => {
                  setLeftSnap(nextSnap(leftSnap));
                }}
                className="w-full flex items-center justify-center pt-2.5 pb-1 cursor-grab active:cursor-grabbing shrink-0 touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                title="Tap or use arrow keys to resize sheet (peek / mid / full)"
              >
                <div className="w-12 h-1.5 rounded-full bg-surface-300 dark:bg-surface-600 hover:bg-surface-400 transition-colors" />
              </div>
              <div className="flex items-center justify-between px-3 pb-2 border-b border-surface-200 dark:border-surface-800 shrink-0">
                <DrawerTitle className="text-xs font-bold text-surface-900 dark:text-surface-100 uppercase tracking-wider font-display">
                  Discovery & Intelligence
                </DrawerTitle>
                <DrawerDescription className="sr-only">
                  Discovery and intelligence tools for the map workspace.
                </DrawerDescription>
                <button
                  type="button"
                  onClick={closeLeftSheetAndRestoreFocus}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center p-2 rounded-lg text-surface-500 hover:text-surface-900 dark:hover:text-white hover:bg-surface-100 dark:hover:bg-surface-900 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  aria-label="Close discovery panel"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto overscroll-contain">
                {leftPanelContent}
              </div>
            </DrawerContent>
          </Drawer>
        )}

        {/* Layer Panel Bottom Sheet (fallback when leftPanelContent not supplied) */}
        {!leftPanelContent && (
          <Drawer
            open={isLayerOpen}
            onOpenChange={(next) => {
              if (!next && isLayerOpen) {
                onToggleLayer?.();
              }
            }}
            modal={layerSnap !== 'peek'}
          >
            <DrawerContent
              rawChildren
              hideCloseButton
              hideHandle
              showOverlay={layerSnap !== 'peek'}
              overlayClassName="z-[var(--z-drawer,50)] bg-surface-900/40 backdrop-blur-xs"
              data-panel-id="layer-panel"
              data-snap={layerSnap}
              onInteractOutside={(e) => {
                if (layerSnap === 'peek') e.preventDefault();
              }}
              onPointerDownOutside={(e) => {
                if (layerSnap === 'peek') e.preventDefault();
              }}
              className={cn(
                "z-[var(--z-drawer,50)] w-full max-w-lg mx-auto bg-surface-50 dark:bg-surface-900 shadow-2xl rounded-t-2xl border-t border-surface-200 dark:border-surface-800 transition-all duration-300 flex flex-col overflow-hidden",
                SNAP_HEIGHTS[layerSnap]
              )}
            >
              <div
                role="slider"
                aria-label="Resize layers sheet (peek / mid / full)"
                aria-valuemin={0}
                aria-valuemax={2}
                aria-valuenow={SNAP_ORDER.indexOf(layerSnap)}
                aria-valuetext={layerSnap}
                tabIndex={0}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                    event.preventDefault();
                    const delta = event.key === 'ArrowUp' ? 1 : -1;
                    const next = Math.min(2, Math.max(0, SNAP_ORDER.indexOf(layerSnap) + delta));
                    setLayerSnap(SNAP_ORDER[next]);
                  }
                }}
                onClick={() => {
                  setLayerSnap(nextSnap(layerSnap));
                }}
                className="w-full flex items-center justify-center pt-2.5 pb-1 cursor-grab active:cursor-grabbing shrink-0 touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                title="Tap or use arrow keys to resize sheet (peek / mid / full)"
              >
                <div className="w-12 h-1.5 rounded-full bg-surface-300 dark:bg-surface-600 hover:bg-surface-400 transition-colors" />
              </div>
              <div className="flex items-center justify-between px-3 pb-2 border-b border-surface-200 dark:border-surface-800 shrink-0">
                <DrawerTitle className="text-xs font-bold text-surface-900 dark:text-surface-100 uppercase tracking-wider font-display">
                  Property Intelligence
                </DrawerTitle>
                <DrawerDescription className="sr-only">
                  Map layers and property intelligence controls.
                </DrawerDescription>
                <button
                  type="button"
                  onClick={onToggleLayer}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center p-2 rounded-lg text-surface-500 hover:text-surface-900 dark:hover:text-white hover:bg-surface-100 dark:hover:bg-surface-900 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  aria-label="Close layers"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto overscroll-contain">
                {layerPanelContent}
              </div>
            </DrawerContent>
          </Drawer>
        )}

        {/* Mobile Multi-Snap Bottom Sheet for RightDetailDrawer (DEC-UX-03) */}
        <Drawer
          open={isDetailOpen}
          onOpenChange={(next) => {
            if (!next && isDetailOpen) {
              onToggleDetail?.(false);
            }
          }}
          modal={mobileSnap !== 'peek'}
        >
          <DrawerContent
            rawChildren
            hideCloseButton
            hideHandle
            showOverlay={mobileSnap !== 'peek'}
            overlayClassName="z-[var(--z-drawer,50)] bg-surface-900/40 backdrop-blur-xs"
            data-panel-id="detail-drawer"
            data-snap={mobileSnap}
            onInteractOutside={(e) => {
              if (mobileSnap === 'peek') e.preventDefault();
            }}
            onPointerDownOutside={(e) => {
              if (mobileSnap === 'peek') e.preventDefault();
            }}
            className={cn(
              "z-[var(--z-drawer,50)] w-full max-w-lg mx-auto bg-surface-50 dark:bg-surface-900 shadow-2xl rounded-t-2xl border-t border-surface-200 dark:border-surface-800 transition-all duration-300 flex flex-col overflow-hidden",
              SNAP_HEIGHTS[mobileSnap]
            )}
          >
            <DrawerTitle className="sr-only">Property Detail Drawer</DrawerTitle>
            <DrawerDescription className="sr-only">
              Selected parcel details, zoning, valuation, and planning information.
            </DrawerDescription>
            {/* Drag Handle & Multi-Snap Cycle Affordance */}
            <div
              role="slider"
              aria-label="Resize detail sheet (peek / mid / full)"
              aria-valuemin={0}
              aria-valuemax={2}
              aria-valuenow={SNAP_ORDER.indexOf(mobileSnap)}
              aria-valuetext={mobileSnap}
              tabIndex={0}
              onKeyDown={(event) => {
                if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                  event.preventDefault();
                  const delta = event.key === 'ArrowUp' ? 1 : -1;
                  const next = Math.min(2, Math.max(0, SNAP_ORDER.indexOf(mobileSnap) + delta));
                  setSheetSnap('detail', SNAP_ORDER[next]);
                }
              }}
              onClick={() => {
                setSheetSnap('detail', nextSnap(mobileSnap));
              }}
              className="w-full flex items-center justify-center pt-2.5 pb-1 cursor-grab active:cursor-grabbing shrink-0 touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              title="Tap, drag, or use arrow keys to resize sheet (peek / mid / full)"
            >
              <div className="w-12 h-1.5 rounded-full bg-surface-300 dark:bg-surface-600 hover:bg-surface-400 transition-colors" />
            </div>
            <div className="flex-1 overflow-hidden">
              {detailDrawerContent}
            </div>
          </DrawerContent>
        </Drawer>

        {/* Mobile reopen affordance: both sheets collapsed leaves the map alone with no way back.
            A single docked button per sheet restores the previous breakpoint's arrangement. */}
        {!isDetailOpen && !isMapFullscreen && !isMobileSheetOpen && (
          <div
            data-overlay-id="mobile-reopen-dock"
            className={cn(
              'fixed left-1/2 -translate-x-1/2 z-[var(--z-dock,40)] flex items-center gap-2 transition-[bottom] duration-200',
              isGuestMapTipVisible
                ? 'bottom-[var(--hud-mobile-reopen-bottom-with-tip)]'
                : 'bottom-[calc(env(safe-area-inset-bottom,0px)+5.75rem)]'
            )}
          >
            {leftPanelContent && !effectiveLeftOpen && (
              <button
                type="button"
                onClick={() => {
                  setLeftSnap(leftSnap === 'peek' ? 'mid' : leftSnap);
                  effectiveToggleLeft?.();
                }}
                className="pointer-events-auto flex items-center gap-1.5 min-h-[44px] px-3 rounded-full bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 shadow-lg text-xs font-semibold text-surface-700 dark:text-surface-300 hover:text-surface-900 dark:hover:text-surface-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                aria-label="Open discovery panel"
              >
                <ChevronRight className="w-4 h-4" />
                Discovery
              </button>
            )}
            {!leftPanelContent && !isLayerOpen && onToggleLayer && (
              <button
                type="button"
                onClick={onToggleLayer}
                className="pointer-events-auto flex items-center gap-1.5 min-h-[44px] px-3 rounded-full bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 shadow-lg text-xs font-semibold text-surface-700 dark:text-surface-300 hover:text-surface-900 dark:hover:text-surface-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                aria-label="Open layer panel"
              >
                <ChevronRight className="w-4 h-4" />
                Layer
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  // DESKTOP RESIZABLE PANEL LAYOUT (>= 1024px)
  return (
    <div
      className={cn(
        'relative flex h-full w-full overflow-hidden bg-surface-50',
        isDraggingHandle && 'select-none',
        className
      )}
    >
      {leftPanelContent ? (
        /* TRI-PANEL SPATIAL WORKBENCH (Phase 4 Evolution) */
        <Group
          id="map-workbench-3panel-v1"
          orientation="horizontal"
          defaultLayout={triPanelLayout.defaultLayout}
          onLayoutChanged={(layout, meta) => {
            triPanelLayout.onLayoutChanged(layout, meta);
            triggerMapResize();
          }}
          className="h-full w-full"
        >
          {/* PANEL 1: Left Discovery Rail */}
          <Panel
            id="left-discovery"
            minSize="16%"
            maxSize="35%"
            defaultSize="22%"
            collapsible={true}
            collapsedSize="0%"
            panelRef={activeLeftPanelRef}
            onResize={handleLeftResize}
            className={cn(
              'h-full flex flex-col overflow-hidden bg-surface-50 dark:bg-surface-900 border-surface-200 dark:border-surface-800 transition-colors',
              leftCollapsed ? 'border-r-0' : 'border-r',
              isDraggingHandle && 'pointer-events-none'
            )}
          >
            <div 
              data-panel-id="left-discovery"
              className="h-full w-full flex flex-col overflow-hidden"
              aria-hidden={leftCollapsed || undefined}
              inert={leftCollapsed || undefined}
            >
              {leftPanelContent}
            </div>
          </Panel>

          {/* RESIZE HANDLE 1: Left Discovery <-> Map Viewport */}
          <WorkspaceResizeHandle
            id="handle-left-discovery"
            label="Resize left discovery rail"
            disabled={leftCollapsed}
            onDragging={setIsDraggingHandle}
          />

          {/* PANEL 2: Map Area (Primary Interactive GIS Canvas) */}
          <Panel
            id="map-viewport"
            minSize="30%"
            className="relative h-full flex-1 flex flex-col overflow-hidden bg-surface-100 dark:bg-surface-900"
          >
            <div data-panel-id="map-viewport" className="relative h-full w-full overflow-hidden">
              {mapViewportContent}

              {/* Map Interaction Shield during live resize dragging */}
              {isDraggingHandle && (
                <div
                  className="absolute inset-0 z-[var(--z-dock,40)] bg-transparent cursor-col-resize pointer-events-auto"
                  aria-hidden="true"
                />
              )}

              {/* Single-pointer width preset controls for open adjacent panels (outside role="separator") */}
              {!leftCollapsed && (
                <div className="absolute left-2 top-1/2 -translate-y-1/2 z-[var(--z-tool-strip,30)]">
                  <ResizePresetMenu
                    label="Left discovery rail width presets"
                    menuHeading="Discovery rail width"
                    density="default"
                    variant="surface"
                    align="start"
                    presets={[
                      {
                        label: 'Narrow (16%)',
                        value: 16,
                        onSelect: () => applyPanelPreset(activeLeftPanelRef.current, '16%'),
                      },
                      {
                        label: 'Default (22%)',
                        value: 22,
                        onSelect: () => applyPanelPreset(activeLeftPanelRef.current, '22%'),
                      },
                      {
                        label: 'Wide (32%)',
                        value: 32,
                        onSelect: () => applyPanelPreset(activeLeftPanelRef.current, '32%'),
                      },
                      {
                        label: 'Collapse panel',
                        value: 0,
                        onSelect: () =>
                          collapsePanelWithResize(activeLeftPanelRef.current, () => {
                            setLeftCollapsed(true);
                            if (effectiveLeftOpen) effectiveToggleLeft?.();
                          }),
                      },
                    ]}
                    className="shadow-md backdrop-blur-sm bg-surface-50/90 dark:bg-surface-900/90"
                  />
                </div>
              )}

              {!detailCollapsed && (
                <div className="absolute right-2 top-1/2 -translate-y-1/2 z-[var(--z-tool-strip,30)]">
                  <ResizePresetMenu
                    label="Context intelligence drawer width presets"
                    menuHeading="Detail drawer width"
                    density="default"
                    variant="surface"
                    align="end"
                    presets={[
                      {
                        label: 'Narrow (25%)',
                        value: 25,
                        onSelect: () => applyPanelPreset(activeDetailDrawerRef.current, '25%'),
                      },
                      {
                        label: 'Default (30%)',
                        value: 30,
                        onSelect: () => applyPanelPreset(activeDetailDrawerRef.current, '30%'),
                      },
                      {
                        label: 'Wide (40%)',
                        value: 40,
                        onSelect: () => applyPanelPreset(activeDetailDrawerRef.current, '40%'),
                      },
                      {
                        label: 'Collapse drawer',
                        value: 0,
                        onSelect: () =>
                          collapsePanelWithResize(activeDetailDrawerRef.current, () => {
                            updateDetailCollapsed(true);
                          }),
                      },
                    ]}
                    className="shadow-md backdrop-blur-sm bg-surface-50/90 dark:bg-surface-900/90"
                  />
                </div>
              )}

              {/* Edge Affordance when Left Discovery is collapsed */}
              {leftCollapsed && (
                <button
                  type="button"
                  data-overlay-id="expand-discovery-rail"
                  onClick={() => {
                    expandPanel(activeLeftPanelRef.current, '22%');
                    setLeftCollapsed(false);
                    if (!effectiveLeftOpen) effectiveToggleLeft?.();
                    triggerMapResize();
                  }}
                  className="absolute left-2 top-3 z-[var(--z-tool-strip,30)] flex min-h-[44px] min-w-[44px] items-center justify-center p-2 rounded-xl bg-surface-50/90 dark:bg-surface-900/90 text-surface-700 dark:text-surface-200 hover:text-primary-600 border border-surface-200 dark:border-surface-700 shadow-lg backdrop-blur-sm transition-all hover:scale-105 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  title="Expand Discovery Rail"
                  aria-label="Expand Discovery Rail"
                >
                  <ChevronRight className="w-4 h-4 text-primary-600 dark:text-primary-400" />
                </button>
              )}
            </div>
          </Panel>

          {/* RESIZE HANDLE 2: Map Viewport <-> RightDetailDrawer */}
          <WorkspaceResizeHandle
            id="handle-detail-drawer"
            label="Resize context intelligence drawer"
            disabled={detailCollapsed}
            onDragging={setIsDraggingHandle}
          />

          {/* PANEL 3: Right Context Intelligence Drawer */}
          <Panel
            id="detail-drawer"
            minSize="25%"
            maxSize="40%"
            defaultSize={isDetailOpen ? '30%' : '0%'}
            collapsible={true}
            collapsedSize="0%"
            panelRef={activeDetailDrawerRef}
            onResize={handleDetailResize}
            className={cn(
              'h-full flex flex-col overflow-hidden bg-surface-50 dark:bg-surface-900 shadow-xl transition-colors min-w-[320px] md:min-w-[360px] lg:min-w-[400px]',
              detailCollapsed ? 'border-l-0 shadow-none' : 'border-l border-surface-200 dark:border-surface-800',
              isDraggingHandle && 'pointer-events-none'
            )}
          >
            <div 
              data-panel-id="detail-drawer"
              className="h-full w-full flex flex-col overflow-hidden"
              aria-hidden={detailCollapsed || undefined}
              inert={detailCollapsed || undefined}
            >
              {detailDrawerContent}
            </div>
          </Panel>
        </Group>
      ) : (
        /* LEGACY 4-PANEL LAYOUT (Fallback) */
        <Group
          id="map-workspace-layout"
          orientation="horizontal"
          defaultLayout={legacyPanelLayout.defaultLayout}
          onLayoutChanged={(layout, meta) => {
            legacyPanelLayout.onLayoutChanged(layout, meta);
            triggerMapResize();
          }}
          className="h-full w-full"
        >
          {/* PANEL 1: CollapsibleSidebar */}
          <Panel
            id="sidebar"
            minSize="15%"
            maxSize="30%"
            defaultSize="20%"
            collapsible={true}
            collapsedSize="0%"
            panelRef={activeSidebarRef}
            onResize={handleSidebarResize}
            className={cn(
              'h-full flex flex-col overflow-hidden bg-surface-900 transition-colors',
              sidebarCollapsed ? 'border-r-0' : 'border-r border-surface-900',
              isDraggingHandle && 'pointer-events-none'
            )}
          >
            <div 
              className="h-full w-full flex flex-col overflow-hidden"
              aria-hidden={sidebarCollapsed || undefined}
              inert={sidebarCollapsed || undefined}
            >
              {sidebarContent}
            </div>
          </Panel>

          {/* RESIZE HANDLE 1: Sidebar <-> LayerPanel */}
          <WorkspaceResizeHandle
            id="handle-sidebar"
            label="Resize navigation sidebar"
            disabled={sidebarCollapsed}
            onDragging={setIsDraggingHandle}
          />

          {/* PANEL 2: LayerPanel (Property Intelligence) */}
          <Panel
            id="layer-panel"
            minSize="15%"
            maxSize="25%"
            defaultSize="18%"
            collapsible={true}
            collapsedSize="0%"
            panelRef={activeLayerPanelRef}
            onResize={handleLayerResize}
            className={cn(
              'h-full flex flex-col overflow-hidden bg-surface-50 dark:bg-surface-900 transition-colors',
              layerCollapsed ? 'border-r-0' : 'border-r border-surface-200 dark:border-surface-800',
              isDraggingHandle && 'pointer-events-none'
            )}
          >
            <div 
              className="h-full w-full flex flex-col overflow-hidden"
              aria-hidden={layerCollapsed || undefined}
              inert={layerCollapsed || undefined}
            >
              {layerPanelContent}
            </div>
          </Panel>

          {/* RESIZE HANDLE 2: LayerPanel <-> Map Viewport */}
          <WorkspaceResizeHandle
            id="handle-layer-panel"
            label="Resize property intelligence panel"
            disabled={layerCollapsed}
            onDragging={setIsDraggingHandle}
          />

          {/* PANEL 3: Map Area (Primary Interactive GIS Canvas) */}
          <Panel
            id="map-viewport"
            minSize="30%"
            className="relative h-full flex-1 flex flex-col overflow-hidden bg-surface-100 dark:bg-surface-900"
          >
            <div className="relative h-full w-full overflow-hidden">
              {mapViewportContent}

              {isDraggingHandle && (
                <div
                  className="absolute inset-0 z-[var(--z-dock,40)] bg-transparent cursor-col-resize pointer-events-auto"
                  aria-hidden="true"
                />
              )}

              {(!sidebarCollapsed || !layerCollapsed) && (
                <div className="absolute left-2 top-1/2 -translate-y-1/2 z-[var(--z-tool-strip,30)] flex flex-col gap-1">
                  {!sidebarCollapsed && (
                    <ResizePresetMenu
                      label="Navigation sidebar width presets"
                      menuHeading="Sidebar width"
                      density="default"
                      variant="surface"
                      align="start"
                      presets={[
                        {
                          label: 'Narrow (15%)',
                          value: 15,
                          onSelect: () => applyPanelPreset(activeSidebarRef.current, '15%'),
                        },
                        {
                          label: 'Default (20%)',
                          value: 20,
                          onSelect: () => applyPanelPreset(activeSidebarRef.current, '20%'),
                        },
                        {
                          label: 'Wide (28%)',
                          value: 28,
                          onSelect: () => applyPanelPreset(activeSidebarRef.current, '28%'),
                        },
                        {
                          label: 'Collapse sidebar',
                          value: 0,
                          onSelect: () =>
                            collapsePanelWithResize(activeSidebarRef.current, () => {
                              setSidebarCollapsed(true);
                              if (isSidebarOpen) onToggleSidebar?.();
                            }),
                        },
                      ]}
                      className="shadow-md backdrop-blur-sm bg-surface-50/90 dark:bg-surface-900/90"
                    />
                  )}
                  {!layerCollapsed && (
                    <ResizePresetMenu
                      label="Property intelligence panel width presets"
                      menuHeading="Layer panel width"
                      density="default"
                      variant="surface"
                      align="start"
                      presets={[
                        {
                          label: 'Narrow (15%)',
                          value: 15,
                          onSelect: () => applyPanelPreset(activeLayerPanelRef.current, '15%'),
                        },
                        {
                          label: 'Default (18%)',
                          value: 18,
                          onSelect: () => applyPanelPreset(activeLayerPanelRef.current, '18%'),
                        },
                        {
                          label: 'Wide (25%)',
                          value: 25,
                          onSelect: () => applyPanelPreset(activeLayerPanelRef.current, '25%'),
                        },
                        {
                          label: 'Collapse panel',
                          value: 0,
                          onSelect: () =>
                            collapsePanelWithResize(activeLayerPanelRef.current, () => {
                              setLayerCollapsed(true);
                              if (isLayerOpen) onToggleLayer?.();
                            }),
                        },
                      ]}
                      className="shadow-md backdrop-blur-sm bg-surface-50/90 dark:bg-surface-900/90"
                    />
                  )}
                </div>
              )}

              {!detailCollapsed && (
                <div className="absolute right-2 top-1/2 -translate-y-1/2 z-[var(--z-tool-strip,30)]">
                  <ResizePresetMenu
                    label="Property details drawer width presets"
                    menuHeading="Detail drawer width"
                    density="default"
                    variant="surface"
                    align="end"
                    presets={[
                      {
                        label: 'Narrow (25%)',
                        value: 25,
                        onSelect: () => applyPanelPreset(activeDetailDrawerRef.current, '25%'),
                      },
                      {
                        label: 'Default (30%)',
                        value: 30,
                        onSelect: () => applyPanelPreset(activeDetailDrawerRef.current, '30%'),
                      },
                      {
                        label: 'Wide (40%)',
                        value: 40,
                        onSelect: () => applyPanelPreset(activeDetailDrawerRef.current, '40%'),
                      },
                      {
                        label: 'Collapse drawer',
                        value: 0,
                        onSelect: () =>
                          collapsePanelWithResize(activeDetailDrawerRef.current, () => {
                            updateDetailCollapsed(true);
                          }),
                      },
                    ]}
                    className="shadow-md backdrop-blur-sm bg-surface-50/90 dark:bg-surface-900/90"
                  />
                </div>
              )}

              {sidebarCollapsed && (
                <button
                  type="button"
                  onClick={() => {
                    expandPanel(activeSidebarRef.current, '20%');
                    setSidebarCollapsed(false);
                    if (!isSidebarOpen) onToggleSidebar?.();
                    triggerMapResize();
                  }}
                  className="absolute left-2 top-3 z-[var(--z-tool-strip,30)] flex min-h-[44px] min-w-[44px] items-center justify-center p-2 rounded-xl bg-surface-900/90 text-surface-200 hover:text-white border border-surface-800 shadow-lg backdrop-blur-sm transition-all hover:scale-105 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  title="Expand Navigation Sidebar"
                  aria-label="Expand Navigation Sidebar"
                >
                  <ChevronRight className="w-4 h-4 text-primary-400" />
                </button>
              )}

              {layerCollapsed && (
                <button
                  type="button"
                  onClick={() => {
                    expandPanel(activeLayerPanelRef.current, '18%');
                    setLayerCollapsed(false);
                    if (!isLayerOpen) onToggleLayer?.();
                    triggerMapResize();
                  }}
                  className={cn(
                    "absolute top-3 z-[var(--z-tool-strip,30)] flex min-h-[44px] min-w-[44px] items-center justify-center p-2 rounded-xl bg-surface-50/90 dark:bg-surface-900/90 text-surface-700 dark:text-surface-200 hover:text-primary-600 border border-surface-200 dark:border-surface-700 shadow-lg backdrop-blur-sm transition-all hover:scale-105 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                    sidebarCollapsed ? "left-12" : "left-2"
                  )}
                  title="Expand Property Intelligence Panel"
                  aria-label="Expand Property Intelligence Panel"
                >
                  <Layers className="w-4 h-4 text-primary-600 dark:text-primary-400" />
                </button>
              )}
            </div>
          </Panel>

          {/* RESIZE HANDLE 3: Map Viewport <-> RightDetailDrawer */}
          <WorkspaceResizeHandle
            id="handle-detail-drawer"
            label="Resize property details drawer"
            disabled={detailCollapsed}
            onDragging={setIsDraggingHandle}
          />

          {/* PANEL 4: RightDetailDrawer */}
          <Panel
            id="detail-drawer"
            minSize="25%"
            maxSize="40%"
            defaultSize="30%"
            collapsible={true}
            collapsedSize="0%"
            panelRef={activeDetailDrawerRef}
            onResize={handleDetailResize}
            className={cn(
              'h-full flex flex-col overflow-hidden bg-surface-50 dark:bg-surface-900 shadow-xl transition-colors min-w-[320px] md:min-w-[360px] lg:min-w-[400px]',
              detailCollapsed ? 'border-l-0 shadow-none' : 'border-l border-surface-200 dark:border-surface-800',
              isDraggingHandle && 'pointer-events-none'
            )}
          >
            <div 
              className="h-full w-full flex flex-col overflow-hidden"
              aria-hidden={detailCollapsed || undefined}
              inert={detailCollapsed || undefined}
            >
              {detailDrawerContent}
            </div>
          </Panel>
        </Group>
      )}
    </div>
  );
};
