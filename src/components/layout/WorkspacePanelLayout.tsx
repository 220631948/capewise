/**
 * ============================================================
 * FILE: src/components/layout/WorkspacePanelLayout.tsx
 * PURPOSE:
 *   Production-grade workspace panel orchestration system for CapeWise GIS.
 *   Wraps CollapsibleSidebar, LayerPanel (Property Intelligence), Map Viewport,
 *   and RightDetailDrawer in a root horizontal PanelGroup powered by
 *   react-resizable-panels with local persistence, SSR/Next.js hydration
 *   safeguards, accessible Tailwind resize handles, pointer-event shielding,
 *   and responsive mobile/tablet slide-over adaptation.
 *
 * RESPONSIBILITIES:
 *   - Mount root horizontal PanelGroup with autoSaveId="map-workspace-layout" (or 3-panel workbench)
 *   - Enforce declarative percentage constraints across all panels:
 *       * Left Discovery / Sidebar: minSize 15-16%, maxSize 30-35%, collapsible to 0%
 *       * LayerPanel: minSize 15%, maxSize 25%, collapsible to 0%
 *       * Map Viewport: minSize 30% (fluidly expands to 100% of remaining width)
 *       * RightDetailDrawer: minSize 20%, maxSize 45%, collapsible to 0%
 *   - Provide hybrid cookie/localStorage storage adapter with isMounted hydration guard
 *   - Render ergonomic, accessible PanelResizeHandle with pill affordance and focus rings
 *   - Shield MapLibre WebGL canvas from pointer capture during active dragging
 *   - Trigger map.resize() on all expand, collapse, drag, and layout update events
 *   - Adapt responsively: >=1024px desktop horizontal dragging; <1024px mobile/tablet
 *     slide-over sheets with backdrop overlays isolated from autoSaveId persistence
 *
 * ARCHITECTURE ROLE:
 *   Primary layout scaffold for /app/map workspace, coordinating between
 *   AppLayout, MapPage, CollapsibleSidebar, LayerPanel, and RightDetailDrawer.
 *
 * KEY ELEMENTS:
 *   - WorkspacePanelLayout (main exported component)
 *   - WorkspaceResizeHandle (custom styled resize handle)
 *   - workspaceLayoutStorage (hybrid cookie + localStorage adapter with sanitization)
 *   - ImperativePanelHandle refs for programmatic toggle preservation
 *
 * DEPENDENCIES:
 *   - react, react-resizable-panels (PanelGroup, Panel, PanelResizeHandle)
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
 *   - 2026-10-21: Mobile task bar restores discovery access; one Radix modal sheet
 *     coordinates discovery, filters and details without clearing controlled task state.
 *     Visited task subtrees remain mounted while switching within an open sheet.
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
 *
 * AI AGENT NOTES:
 *   - Supports both 3-panel workbench (when leftPanelContent is passed) and legacy 4-panel
 *   - Design system tokens only: primary-*, surface-*, state-*, fynbos-*, focus-ring.
 *   - Never apply display: none or hidden to <Panel> components directly.
 * ============================================================
 */

import React, { useState, useEffect, useLayoutEffect, useCallback, useRef, type ReactNode, type RefObject } from 'react';
import {
  PanelGroup,
  Panel,
  PanelResizeHandle,
  type ImperativePanelHandle,
  type PanelGroupStorage,
} from 'react-resizable-panels';
import { cn } from '@/lib/utils';
import { ChevronRight, Layers } from 'lucide-react';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/Sheet';

/**
 * Client-safe layout effect that runs synchronously before browser paint on client,
 * falling back to useEffect during SSR to prevent hydration warnings.
 */
const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

/**
 * Trigger MapLibre GL WebGL canvas resize via custom event and window resize dispatch.
 * Flushes on next animation frame and after CSS transitions complete.
 */
const triggerMapResize = (): void => {
  if (typeof window === 'undefined') return;
  requestAnimationFrame(() => {
    window.dispatchEvent(new CustomEvent('capewise:map:resize'));
    window.dispatchEvent(new Event('resize'));
  });
  setTimeout(() => {
    window.dispatchEvent(new CustomEvent('capewise:map:resize'));
  }, 120);
};

/**
 * Storage adapter implementing PanelGroupStorage.
 * Reads synchronously from document.cookie first (for zero-CLS pre-rendering readiness),
 * falling back to localStorage. Validates and sanitizes stored layouts so that total flex percentages
 * sum to 100% and collapsed panels do not lock the map viewport into a squeezed flex width.
 * Writes mirror to both storage targets with a 1-year max-age.
 */
export const workspaceLayoutStorage: PanelGroupStorage = {
  getItem: (name: string): string | null => {
    if (typeof window === 'undefined') return null;
    try {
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
      if (!raw) return null;

      // Validate & sanitize stored layout
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') {
        return null;
      }

      // Format: Record<panelKey, { layout: number[], expandToSizes?: Record<string, number> }>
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
  return (
    <PanelResizeHandle
      id={id}
      disabled={disabled}
      onDragging={onDragging}
      className={cn(
        'relative flex items-center justify-center w-2.5 -mx-1 select-none z-30 group cursor-col-resize outline-none',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1',
        disabled && 'pointer-events-none opacity-0 !w-0 !-mx-0 !border-0 overflow-hidden',
        className
      )}
      aria-label={label}
    >
      {/* Visible centered divider track */}
      <div
        className={cn(
          'w-px h-full bg-surface-200 dark:bg-surface-800 transition-colors duration-150 group-hover:bg-primary-500/50 data-[resize-handle-active]:bg-primary-500 data-[resize-handle-active]:w-1',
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
        <div className="h-8 w-1 rounded-full bg-surface-400/40 group-hover:bg-primary-500/70 data-[resize-handle-active]:bg-primary-500 transition-colors duration-150 shadow-2xs" />
      </div>
    </PanelResizeHandle>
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
  /** Existing floating filters, coordinated with other tasks on mobile. */
  filterPanelContent?: ReactNode;
  isFilterOpen?: boolean;
  /** Explicit detail requests can repeat while desktop visibility is retained. */
  detailRequestKey?: string;
  /** Non-overlapping mobile status text in the task bar, outside the canvas. */
  mobileMapStatus?: ReactNode;
  /** Actual mobile sheet visibility, independent of retained desktop intents. */
  onMobileTaskChange?: (open: boolean) => void;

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
  leftPanelRef?: RefObject<ImperativePanelHandle | null>;
  sidebarRef?: RefObject<ImperativePanelHandle | null>;
  layerPanelRef?: RefObject<ImperativePanelHandle | null>;
  detailDrawerRef?: RefObject<ImperativePanelHandle | null>;

  className?: string;
}

export const WorkspacePanelLayout: React.FC<WorkspacePanelLayoutProps> = ({
  leftPanelContent,
  sidebarContent,
  layerPanelContent,
  mapViewportContent,
  detailDrawerContent,
  filterPanelContent,
  isFilterOpen = false,
  detailRequestKey,
  mobileMapStatus,
  onMobileTaskChange,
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

  // Responsive breakpoint tracking (desktop: >=1024px; mobile/tablet: <1024px)
  const [isDesktop, setIsDesktop] = useState(true);

  // Active dragging state across any resize handle (used to shield map canvas)
  const [isDraggingHandle, setIsDraggingHandle] = useState(false);

  // Local imperative refs if external ones are not supplied
  const internalLeftPanelRef = useRef<ImperativePanelHandle>(null);
  const internalSidebarRef = useRef<ImperativePanelHandle>(null);
  const internalLayerPanelRef = useRef<ImperativePanelHandle>(null);
  const internalDetailDrawerRef = useRef<ImperativePanelHandle>(null);

  const activeLeftPanelRef = externalLeftPanelRef || internalLeftPanelRef;
  const activeSidebarRef = externalSidebarRef || internalSidebarRef;
  const activeLayerPanelRef = externalLayerPanelRef || internalLayerPanelRef;
  const activeDetailDrawerRef = externalDetailDrawerRef || internalDetailDrawerRef;

  const effectiveLeftOpen = isLeftOpen ?? (isLayerOpen || isSidebarOpen);
  const effectiveToggleLeft = onToggleLeft ?? onToggleLayer ?? onToggleSidebar;

  // Keep desktop intents intact when switching mobile tasks. A selected parcel
  // remains selected when the user returns to layers or closes the sheet.
  type MobileTask = 'discovery' | 'detail' | 'filters';
  const [mobileTask, setMobileTask] = useState<MobileTask | null>(null);
  const [visitedTasks, setVisitedTasks] = useState<Partial<Record<MobileTask, boolean>>>({});
  const previousIntents = useRef({ left: false, detail: false, filters: false, detailRequestKey });
  const mobileTriggerRef = useRef<HTMLButtonElement | null>(null);
  const mobileTaskBarRef = useRef<HTMLDivElement>(null);
  const mobileTitleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const previous = previousIntents.current;
    previousIntents.current = { left: effectiveLeftOpen, detail: isDetailOpen, filters: isFilterOpen, detailRequestKey };
    if (isDesktop) {
      setMobileTask(null);
      return;
    }
    setMobileTask(current => {
      // When multiple intents arrive together, the explicit filter request wins,
      // followed by selected-property details, then the discovery request.
      if (isFilterOpen && !previous.filters) return 'filters';
      if (isDetailOpen && (!previous.detail || detailRequestKey !== previous.detailRequestKey)) return 'detail';
      if (effectiveLeftOpen && !previous.left) return 'discovery';
      if ((current === 'detail' && !isDetailOpen)
        || (current === 'filters' && !isFilterOpen)
        || (current === 'discovery' && !effectiveLeftOpen)) return null;
      return current;
    });
  }, [isDesktop, effectiveLeftOpen, isDetailOpen, isFilterOpen, detailRequestKey]);

  useEffect(() => {
    if (!mobileTask) return;
    setVisitedTasks(previous => previous[mobileTask] ? previous : { ...previous, [mobileTask]: true });
    const frame = requestAnimationFrame(() => mobileTitleRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [mobileTask]);


  useEffect(() => {
    onMobileTaskChange?.(!isDesktop && mobileTask !== null);
  }, [isDesktop, mobileTask, onMobileTaskChange]);
  useEffect(() => () => onMobileTaskChange?.(false), [onMobileTaskChange]);

  // Track collapsed state of panels to show edge affordances
  const [leftCollapsed, setLeftCollapsed] = useState(!effectiveLeftOpen);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(!isSidebarOpen);
  const [layerCollapsed, setLayerCollapsed] = useState(!isLayerOpen);
  const [detailCollapsed, setDetailCollapsed] = useState(!isDetailOpen);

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

  // Synchronize controlled `isDetailOpen` prop with imperative panel handle synchronously before paint
  useIsomorphicLayoutEffect(() => {
    if (!isMounted || !isDesktop) return;
    const handle = activeDetailDrawerRef.current;
    if (!handle) return;

    if (isDetailOpen) {
      if (handle.isCollapsed()) {
        handle.expand(28);
      }
      setDetailCollapsed(false);
      triggerMapResize();
    } else {
      if (!handle.isCollapsed() || handle.getSize() > 0) {
        handle.collapse();
      }
      setDetailCollapsed(true);
      triggerMapResize();
      const timer = setTimeout(() => {
        if (handle && !handle.isCollapsed() && !isDetailOpen) {
          handle.collapse();
          setDetailCollapsed(true);
          triggerMapResize();
        }
      }, 50);
      return () => clearTimeout(timer);
    }
  }, [isDetailOpen, isMounted, isDesktop, activeDetailDrawerRef]);

  // Synchronize controlled `isSidebarOpen` prop with imperative panel handle synchronously before paint
  useIsomorphicLayoutEffect(() => {
    if (!isMounted || !isDesktop) return;
    const handle = activeSidebarRef.current;
    if (!handle) return;

    if (isSidebarOpen) {
      if (handle.isCollapsed()) {
        handle.expand(20);
      }
      setSidebarCollapsed(false);
      triggerMapResize();
    } else {
      if (!handle.isCollapsed() || handle.getSize() > 0) {
        handle.collapse();
      }
      setSidebarCollapsed(true);
      triggerMapResize();
    }
  }, [isSidebarOpen, isMounted, isDesktop, activeSidebarRef]);

  // Synchronize controlled `isLayerOpen` prop with imperative panel handle synchronously before paint
  useIsomorphicLayoutEffect(() => {
    if (!isMounted || !isDesktop) return;
    const handle = activeLayerPanelRef.current;
    if (!handle) return;

    if (isLayerOpen) {
      if (handle.isCollapsed()) {
        handle.expand(18);
      }
      setLayerCollapsed(false);
      triggerMapResize();
    } else {
      if (!handle.isCollapsed() || handle.getSize() > 0) {
        handle.collapse();
      }
      setLayerCollapsed(true);
      triggerMapResize();
    }
  }, [isLayerOpen, isMounted, isDesktop, activeLayerPanelRef]);

  // Synchronize controlled `effectiveLeftOpen` prop with imperative panel handle synchronously before paint
  useIsomorphicLayoutEffect(() => {
    if (!isMounted || !isDesktop) return;
    const handle = activeLeftPanelRef.current;
    if (!handle) return;

    if (effectiveLeftOpen) {
      if (handle.isCollapsed()) {
        handle.expand(22);
      }
      setLeftCollapsed(false);
      triggerMapResize();
    } else {
      if (!handle.isCollapsed() || handle.getSize() > 0) {
        handle.collapse();
      }
      setLeftCollapsed(true);
      triggerMapResize();
    }
  }, [effectiveLeftOpen, isMounted, isDesktop, activeLeftPanelRef]);

  const handleLayoutChange = useCallback(() => {
    triggerMapResize();
  }, []);

  // SSR / Pre-mount fallback skeleton to eliminate layout shift and hydration mismatches
  if (!isMounted) {
    return (
      <div className={cn('flex h-full w-full overflow-hidden bg-surface-50 select-none', className)}>
        {leftPanelContent ? (
          <div className="hidden lg:flex w-80 h-full bg-surface-50 border-r border-surface-200 shrink-0" />
        ) : (
          <>
            <div className="hidden lg:flex w-64 h-full bg-surface-950 border-r border-surface-900 shrink-0" />
            <div className="hidden lg:flex w-72 h-full bg-surface-50 border-r border-surface-200 shrink-0" />
          </>
        )}
        <div className="flex-1 h-full bg-surface-100 dark:bg-surface-900" />
      </div>
    );
  }

  // MOBILE & TABLET LAYOUT (< 1024px). Reserve a row rather than overlaying
  // another control on the canvas. Radix owns modal focus, Escape and scroll lock.
  if (!isDesktop) {
    const taskTitle = mobileTask === 'detail' ? 'Property details'
      : mobileTask === 'filters' ? 'Filters' : 'Discovery & layers';
    const openTask = (task: MobileTask, trigger?: HTMLButtonElement) => {
      if (trigger) mobileTriggerRef.current = trigger;
      if (task === 'discovery' && !effectiveLeftOpen) effectiveToggleLeft?.();
      setMobileTask(task);
    };
    const taskButtons = (insideSheet = false) => (
      <>
        <button type="button"
          onClick={event => openTask('discovery', insideSheet ? undefined : event.currentTarget)}
          aria-haspopup="dialog" aria-expanded={mobileTask === 'discovery'}
          className="min-h-[44px] flex-1 rounded-lg px-3 text-xs font-semibold text-surface-700 hover:bg-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
          {insideSheet ? 'Show layers' : 'Discovery & layers'}
        </button>
        {isDetailOpen && <button type="button"
          onClick={event => openTask('detail', insideSheet ? undefined : event.currentTarget)}
          aria-haspopup="dialog" aria-expanded={mobileTask === 'detail'}
          className="min-h-[44px] flex-1 rounded-lg px-3 text-xs font-semibold text-surface-700 hover:bg-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
          {insideSheet ? 'Show property' : 'Property details'}
        </button>}
        {isFilterOpen && filterPanelContent && <button type="button"
          onClick={event => openTask('filters', insideSheet ? undefined : event.currentTarget)}
          aria-haspopup="dialog" aria-expanded={mobileTask === 'filters'}
          className="min-h-[44px] flex-1 rounded-lg px-3 text-xs font-semibold text-surface-700 hover:bg-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
          {insideSheet ? 'Show filters' : 'Filters'}
        </button>}
      </>
    );
    return (
      <div className={cn('relative flex min-h-0 h-full w-full flex-col overflow-hidden bg-surface-50', className)}>
        <div ref={mobileTaskBarRef} role="group" aria-label="Map tasks"
          className="flex shrink-0 gap-1 border-b border-surface-200 bg-surface-50 px-2 py-1">
          {taskButtons()}
        </div>
        {mobileMapStatus && <div data-overlay-id="map-empty-state" role="status"
          className="shrink-0 border-b border-surface-200 bg-surface-50 px-3 py-1.5 text-xs text-surface-700">
          {mobileMapStatus}
        </div>}
        <div data-panel-id="map-viewport" className="min-h-0 flex-1 relative w-full overflow-hidden">
          {mapViewportContent}
        </div>
        <Sheet open={mobileTask !== null} onOpenChange={open => { if (!open) setMobileTask(null); }}>
          <SheetContent side="bottom"
            aria-modal="true"
            aria-describedby={undefined}
            onOpenAutoFocus={event => { event.preventDefault(); mobileTitleRef.current?.focus(); }}
            onCloseAutoFocus={event => {
              event.preventDefault();
              const trigger = mobileTriggerRef.current;
              if (trigger?.isConnected && trigger.getClientRects().length > 0) trigger.focus();
              else mobileTaskBarRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
            }}
            className="flex h-[72vh] max-h-[85vh] min-h-0 w-full flex-col gap-0 overflow-hidden p-0 rounded-t-2xl border-t border-surface-200 dark:border-surface-800 bg-surface-50 shadow-2xl">
            <SheetTitle ref={mobileTitleRef} tabIndex={-1}
              className="shrink-0 border-b border-surface-200 p-4 pr-16 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
              {taskTitle}
            </SheetTitle>
            <div role="group" aria-label="Switch map task" className="flex shrink-0 gap-1 border-b border-surface-200 p-1">
              {taskButtons(true)}
            </div>
            <div data-panel-id="left-discovery" hidden={mobileTask !== 'discovery'}
              inert={mobileTask !== 'discovery' || undefined}
              className={cn('min-h-0 flex-1 overflow-y-auto overscroll-contain', mobileTask !== 'discovery' && 'hidden')}>
              {(mobileTask === 'discovery' || visitedTasks.discovery) && (leftPanelContent ?? layerPanelContent ?? sidebarContent)}
            </div>
            <div data-panel-id="detail-drawer" hidden={mobileTask !== 'detail'}
              inert={mobileTask !== 'detail' || undefined}
              className={cn('min-h-0 flex-1 overflow-y-auto overscroll-contain', mobileTask !== 'detail' && 'hidden')}>
              {(mobileTask === 'detail' || visitedTasks.detail) && detailDrawerContent}
            </div>
            <div data-panel-id="map-filters" hidden={mobileTask !== 'filters'}
              inert={mobileTask !== 'filters' || undefined}
              className={cn('min-h-0 flex-1 overflow-y-auto overscroll-contain', mobileTask !== 'filters' && 'hidden')}>
              {(mobileTask === 'filters' || visitedTasks.filters) && filterPanelContent}
            </div>
          </SheetContent>
        </Sheet>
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
        <PanelGroup
          autoSaveId="map-workbench-3panel-v1"
          direction="horizontal"
          storage={workspaceLayoutStorage}
          onLayout={handleLayoutChange}
          className="h-full w-full"
        >
          {/* PANEL 1: Left Discovery Rail */}
          <Panel
            id="left-discovery"
            order={1}
            minSize={16}
            maxSize={35}
            defaultSize={22}
            collapsible={true}
            collapsedSize={0}
            ref={activeLeftPanelRef as RefObject<ImperativePanelHandle>}
            onCollapse={() => {
              setLeftCollapsed(true);
              triggerMapResize();
            }}
            onExpand={() => {
              setLeftCollapsed(false);
              triggerMapResize();
            }}
            onResize={() => {
              triggerMapResize();
            }}
            className={cn(
              'h-full flex flex-col overflow-hidden bg-surface-50 dark:bg-surface-950 border-surface-200 dark:border-surface-800 transition-colors',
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
            order={2}
            minSize={30}
            className="relative h-full flex-1 flex flex-col overflow-hidden bg-surface-100 dark:bg-surface-900"
          >
            <div data-panel-id="map-viewport" className="relative h-full w-full overflow-hidden">
              {mapViewportContent}

              {/* Map Interaction Shield during live resize dragging */}
              {isDraggingHandle && (
                <div
                  className="absolute inset-0 z-40 bg-transparent cursor-col-resize pointer-events-auto"
                  aria-hidden="true"
                />
              )}

              {/* Edge Affordance when Left Discovery is collapsed */}
              {leftCollapsed && (
                <button
                  type="button"
                  data-overlay-id="expand-discovery-rail"
                  onClick={() => {
                    activeLeftPanelRef.current?.expand(22);
                    setLeftCollapsed(false);
                    effectiveToggleLeft?.();
                    triggerMapResize();
                  }}
                  className="absolute left-2 top-3 z-30 flex min-h-[44px] min-w-[44px] items-center justify-center p-2 rounded-xl bg-surface-50/90 dark:bg-surface-900/90 text-surface-700 dark:text-surface-200 hover:text-primary-600 border border-surface-200 dark:border-surface-700 shadow-lg backdrop-blur-sm transition-all hover:scale-105 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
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
            order={3}
            minSize={20}
            maxSize={45}
            defaultSize={isDetailOpen ? 28 : 0}
            collapsible={true}
            collapsedSize={0}
            ref={activeDetailDrawerRef as RefObject<ImperativePanelHandle>}
            onCollapse={() => {
              setDetailCollapsed(true);
              onToggleDetail?.(false);
              triggerMapResize();
            }}
            onExpand={() => {
              setDetailCollapsed(false);
              onToggleDetail?.(true);
              triggerMapResize();
            }}
            onResize={() => {
              triggerMapResize();
            }}
            className={cn(
              'h-full flex flex-col overflow-hidden bg-surface-50 dark:bg-surface-950 shadow-xl transition-colors',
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
        </PanelGroup>
      ) : (
        /* LEGACY 4-PANEL LAYOUT (Fallback) */
        <PanelGroup
          autoSaveId="map-workspace-layout"
          direction="horizontal"
          storage={workspaceLayoutStorage}
          onLayout={handleLayoutChange}
          className="h-full w-full"
        >
          {/* PANEL 1: CollapsibleSidebar */}
          <Panel
            id="sidebar"
            order={1}
            minSize={15}
            maxSize={30}
            defaultSize={20}
            collapsible={true}
            collapsedSize={0}
            ref={activeSidebarRef as RefObject<ImperativePanelHandle>}
            onCollapse={() => {
              setSidebarCollapsed(true);
              triggerMapResize();
            }}
            onExpand={() => {
              setSidebarCollapsed(false);
              triggerMapResize();
            }}
            onResize={() => {
              triggerMapResize();
            }}
            className={cn(
              'h-full flex flex-col overflow-hidden bg-surface-950 transition-colors',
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
            order={2}
            minSize={15}
            maxSize={25}
            defaultSize={18}
            collapsible={true}
            collapsedSize={0}
            ref={activeLayerPanelRef as RefObject<ImperativePanelHandle>}
            onCollapse={() => {
              setLayerCollapsed(true);
              triggerMapResize();
            }}
            onExpand={() => {
              setLayerCollapsed(false);
              triggerMapResize();
            }}
            onResize={() => {
              triggerMapResize();
            }}
            className={cn(
              'h-full flex flex-col overflow-hidden bg-surface-50 dark:bg-surface-950 transition-colors',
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
            order={3}
            minSize={30}
            className="relative h-full flex-1 flex flex-col overflow-hidden bg-surface-100 dark:bg-surface-900"
          >
            <div className="relative h-full w-full overflow-hidden">
              {mapViewportContent}

              {isDraggingHandle && (
                <div
                  className="absolute inset-0 z-40 bg-transparent cursor-col-resize pointer-events-auto"
                  aria-hidden="true"
                />
              )}

              {sidebarCollapsed && (
                <button
                  type="button"
                  onClick={() => {
                    activeSidebarRef.current?.expand(20);
                    setSidebarCollapsed(false);
                    onToggleSidebar?.();
                    triggerMapResize();
                  }}
                  className="absolute left-2 top-3 z-30 flex min-h-[44px] min-w-[44px] items-center justify-center p-2 rounded-xl bg-surface-950/90 text-surface-200 hover:text-white border border-surface-800 shadow-lg backdrop-blur-sm transition-all hover:scale-105 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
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
                    activeLayerPanelRef.current?.expand(18);
                    setLayerCollapsed(false);
                    onToggleLayer?.();
                    triggerMapResize();
                  }}
                  className={cn(
                    "absolute top-3 z-30 flex min-h-[44px] min-w-[44px] items-center justify-center p-2 rounded-xl bg-surface-50/90 dark:bg-surface-900/90 text-surface-700 dark:text-surface-200 hover:text-primary-600 border border-surface-200 dark:border-surface-700 shadow-lg backdrop-blur-sm transition-all hover:scale-105 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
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
            order={4}
            minSize={20}
            maxSize={45}
            defaultSize={30}
            collapsible={true}
            collapsedSize={0}
            ref={activeDetailDrawerRef as RefObject<ImperativePanelHandle>}
            onCollapse={() => {
              setDetailCollapsed(true);
              onToggleDetail?.(false);
              triggerMapResize();
            }}
            onExpand={() => {
              setDetailCollapsed(false);
              onToggleDetail?.(true);
              triggerMapResize();
            }}
            onResize={() => {
              triggerMapResize();
            }}
            className={cn(
              'h-full flex flex-col overflow-hidden bg-surface-50 dark:bg-surface-950 shadow-xl transition-colors',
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
        </PanelGroup>
      )}
    </div>
  );
};
