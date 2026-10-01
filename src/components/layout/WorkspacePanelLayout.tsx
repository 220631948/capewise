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
 *   - Mount root horizontal Group with persisted id="map-workspace-layout" (or 3-panel workbench)
 *   - Enforce declarative percentage constraints across all panels:
 *       * Left Discovery / Sidebar: minSize 15-16%, maxSize 30-35%, collapsible to 0%
 *       * LayerPanel: minSize 15%, maxSize 25%, collapsible to 0%
 *       * Map Viewport: minSize 30% (fluidly expands to 100% of remaining width)
 *       * RightDetailDrawer: minSize 20%, maxSize 45%, collapsible to 0%
 *   - Provide hybrid cookie/localStorage storage adapter with isMounted hydration guard
 *   - Render ergonomic, accessible Separator with pill affordance and focus rings
 *   - Shield MapLibre WebGL canvas from pointer capture during active dragging
 *   - Trigger map.resize() on all expand, collapse, drag, and layout update events
 *   - Adapt responsively: >=1024px desktop horizontal dragging; <1024px mobile/tablet
 *     slide-over sheets with backdrop overlays isolated from Group layout persistence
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
 *   - react, react-resizable-panels (Group, Panel, Separator)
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
 *   - 2026-09-29 (Decisions D10, D18): Integrated Vaul Modal Bottom Sheet on mobile viewports (<768px)
 *     with snap points [0.4, 0.75, 0.95], strict handle-only drag zone, and overscroll-contain.
 *   - 2026-09-13: Initial implementation of react-resizable-panels layout system
 *     per specification with the persisted "map-workspace-layout" Group, hybrid storage
 *     adapter, MapLibre pointer shield, and WCAG AA accessible resize handles.
 *   - 2026-09-14: Ensured 44x44px touch targets on mobile slide-over close button;
 *     gated collapsed sidebar and layer panel DOM with hidden and display:none
 *     to prevent Lighthouse 0x0 touch-target failures.
 *   - 2026-09-15: Upgraded to support Phase 2/4 Tri-Panel Spatial Workbench
 *     architecture (Left Discovery Rail, Center Canvas, Right Context Intelligence)
 *     with the persisted "map-workbench-3panel-v1" Group and camera padding synchronization.
 *   - 2026-09-16 a11y (touch-target audit round 2): the three collapsed-panel
 *     edge affordances (Discovery Rail, Navigation Sidebar, Property
 *     Intelligence) raised from p-2 (~32px) to explicit min-h/min-w 44px.
 *   - 2026-09-20 Task 1 (Canvas Flex-Collapse Repair): Removed `hidden` (display: none)
 *     from Panel wrappers that broke flex calculations in react-resizable-panels,
 *     ensured imperative collapseSize(0) redistributes 100% of reclaimed width to map-viewport,
 *     switched to useIsomorphicLayoutEffect for synchronous pre-paint synchronization,
 *     applied accessible inert attribute to collapsed content, and sanitized
 *     workspaceLayoutStorage deserialization to direct unallocated delta to map-viewport.
 *
 *   - 2026-10-01 (merge into origin/main): migrated the layout system to the
 *     react-resizable-panels v4 API already pinned in package.json. PanelGroup ->
 *     Group (direction -> orientation, autoSaveId/storage -> useDefaultLayout +
 *     defaultLayout, onLayout -> onLayoutChange), PanelResizeHandle -> Separator
 *     (no onDragging callback: drag state is derived from pointer events and
 *     cleared on window pointerup), and Panel `order` props were dropped. Collapse
 *     state that previously relied on onCollapse/onExpand is now derived inside
 *     onResize from PanelImperativeHandle.isCollapsed().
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
} from 'react-resizable-panels';
import { Drawer as VaulDrawer } from 'vaul';
import { cn } from '@/lib/utils';
import { ChevronRight, Layers, X } from 'lucide-react';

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
 * Storage adapter implementing LayoutStorage.
 * Reads synchronously from document.cookie first (for zero-CLS pre-rendering readiness),
 * falling back to localStorage. Validates and sanitizes stored layouts so that total flex percentages
 * sum to 100% and collapsed panels do not lock the map viewport into a squeezed flex width.
 * Writes mirror to both storage targets with a 1-year max-age.
 */
export const workspaceLayoutStorage: LayoutStorage = {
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
 * Resets persisted workspace panel layout from storage and imperatively
 * resets panels to their default dimensions (Decision F, 2026-09-28).
 */
export function resetWorkspaceLayout(
  sidebarRef?: RefObject<PanelImperativeHandle | null>,
  layerPanelRef?: RefObject<PanelImperativeHandle | null>,
  detailDrawerRef?: RefObject<PanelImperativeHandle | null>
): void {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem('map-workspace-layout');
      document.cookie = 'map-workspace-layout=; path=/; max-age=0; SameSite=Lax';
    } catch {
      // Storage unavailable fallback
    }
  }
  sidebarRef?.current?.resize(20);
  layerPanelRef?.current?.resize(18);
  detailDrawerRef?.current?.collapse();
}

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
  // v4 Separator exposes no onDragging callback: derive the drag state from
  // pointer events and clear it on any release, including outside the handle.
  React.useEffect(() => {
    if (disabled) return;
    const endDrag = () => onDragging?.(false);
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
    return () => {
      window.removeEventListener('pointerup', endDrag);
      window.removeEventListener('pointercancel', endDrag);
    };
  }, [disabled, onDragging]);

  return (
    <Separator
      id={id}
      disabled={disabled}
      onPointerDown={() => onDragging?.(true)}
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

  // Responsive breakpoint tracking (desktop: >=1024px; tablet: 768px-1023px; mobile: <768px)
  const [isDesktop, setIsDesktop] = useState(true);
  const [isNarrowMobile, setIsNarrowMobile] = useState(false);

  // Active dragging state across any resize handle (used to shield map canvas)
  const [isDraggingHandle, setIsDraggingHandle] = useState(false);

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

  useEffect(() => {
    setIsMounted(true);
    const desktopMq = window.matchMedia('(min-width: 1024px)');
    const mobileMq = window.matchMedia('(max-width: 767px)');
    setIsDesktop(desktopMq.matches);
    setIsNarrowMobile(mobileMq.matches);

    const handleDesktopChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    const handleMobileChange = (e: MediaQueryListEvent) => setIsNarrowMobile(e.matches);

    desktopMq.addEventListener('change', handleDesktopChange);
    mobileMq.addEventListener('change', handleMobileChange);
    return () => {
      desktopMq.removeEventListener('change', handleDesktopChange);
      mobileMq.removeEventListener('change', handleMobileChange);
    };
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
        handle.expand();
      }
      setDetailCollapsed(false);
      // Decision E (2026-09-28): On constrained viewports (<1280px),
      // opening detail drawer auto-collapses layer panel
      if (typeof window !== 'undefined' && window.innerWidth < 1280) {
        if (!layerCollapsed) {
          activeLayerPanelRef.current?.collapse();
          setLayerCollapsed(true);
          onToggleLayer?.();
        }
      }
      triggerMapResize();
    } else {
      if (!handle.isCollapsed() || handle.getSize().inPixels > 0) {
        handle.collapse();
      }
      setDetailCollapsed(true);
      triggerMapResize();
    }
  }, [isDetailOpen, isMounted, isDesktop, activeDetailDrawerRef, layerCollapsed, activeLayerPanelRef, onToggleLayer]);

  // Synchronize controlled `isSidebarOpen` prop with imperative panel handle synchronously before paint
  useIsomorphicLayoutEffect(() => {
    if (!isMounted || !isDesktop) return;
    const handle = activeSidebarRef.current;
    if (!handle) return;

    if (isSidebarOpen) {
      if (handle.isCollapsed()) {
        handle.expand();
      }
      setSidebarCollapsed(false);
      triggerMapResize();
    } else {
      if (!handle.isCollapsed() || handle.getSize().inPixels > 0) {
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
        handle.expand();
      }
      setLayerCollapsed(false);
      // Decision E (2026-09-28): On constrained viewports (<1280px),
      // opening layer panel auto-collapses detail drawer
      if (typeof window !== 'undefined' && window.innerWidth < 1280) {
        if (!detailCollapsed) {
          activeDetailDrawerRef.current?.collapse();
          setDetailCollapsed(true);
          onToggleDetail?.(false);
        }
      }
      triggerMapResize();
    } else {
      if (!handle.isCollapsed() || handle.getSize().inPixels > 0) {
        handle.collapse();
      }
      setLayerCollapsed(true);
      triggerMapResize();
    }
  }, [isLayerOpen, isMounted, isDesktop, activeLayerPanelRef, detailCollapsed, activeDetailDrawerRef, onToggleDetail]);

  // Synchronize controlled `effectiveLeftOpen` prop with imperative panel handle synchronously before paint
  useIsomorphicLayoutEffect(() => {
    if (!isMounted || !isDesktop) return;
    const handle = activeLeftPanelRef.current;
    if (!handle) return;

    if (effectiveLeftOpen) {
      if (handle.isCollapsed()) {
        handle.expand();
      }
      setLeftCollapsed(false);
      triggerMapResize();
    } else {
      if (!handle.isCollapsed() || handle.getSize().inPixels > 0) {
        handle.collapse();
      }
      setLeftCollapsed(true);
      triggerMapResize();
    }
  }, [effectiveLeftOpen, isMounted, isDesktop, activeLeftPanelRef]);

  const handleLayoutChange = useCallback(() => {
    triggerMapResize();
  }, []);

  // react-resizable-panels v4 persistence (replaces the v2 autoSaveId prop). The
  // hybrid cookie/localStorage adapter above still validates and sanitizes the
  // stored layout, so a corrupt entry resolves to `undefined` and falls back to
  // the declared defaultSize values.
  const leftGroupLayout = useDefaultLayout({
    storage: workspaceLayoutStorage,
    groupId: 'map-workbench-3panel-v1',
    panelIds: ['left-discovery', 'map-viewport', 'detail-drawer'],
  });
  const legacyGroupLayout = useDefaultLayout({
    storage: workspaceLayoutStorage,
    groupId: 'map-workspace-layout',
    panelIds: ['sidebar', 'layer-panel', 'map-viewport', 'detail-drawer'],
  });

  // SSR / Pre-mount fallback skeleton to eliminate layout shift and hydration mismatches
  if (!isMounted) {
    return (
      <div className={cn('flex h-full w-full min-h-0 min-w-0 overflow-hidden bg-surface-50 select-none', className)}>
        {leftPanelContent ? (
          <div className="hidden lg:flex w-80 h-full bg-surface-50 border-r border-surface-200 shrink-0" />
        ) : (
          <>
            <div className="hidden lg:flex w-64 h-full bg-surface-950 border-r border-surface-900 shrink-0" />
            <div className="hidden lg:flex w-72 h-full bg-surface-50 border-r border-surface-200 shrink-0" />
          </>
        )}
        <div className="flex-1 h-full min-h-0 min-w-0 bg-surface-100 dark:bg-surface-900" />
      </div>
    );
  }

  // MOBILE & TABLET LAYOUT (< 1024px)
  // Avoids horizontal resizers; renders fixed slide-over sheets with backdrop overlays
  if (!isDesktop) {
    return (
      <div className={cn('relative flex flex-col h-full w-full min-h-0 min-w-0 overflow-hidden bg-surface-50', className)}>
        {/* Primary Map Viewport Canvas */}
        <div className="flex-1 relative h-full w-full min-h-0 min-w-0 overflow-hidden">
          {mapViewportContent}
        </div>

        {/* Left Discovery Rail Slide-over Sheet */}
        {leftPanelContent && effectiveLeftOpen && (
          <div className="fixed inset-0 z-40 flex">
            <div
              className="fixed inset-0 bg-surface-950/60 backdrop-blur-xs transition-opacity"
              onClick={effectiveToggleLeft}
              aria-hidden="true"
            />
            <div className="relative flex flex-col h-full w-full max-w-sm bg-surface-50 dark:bg-surface-950 shadow-2xl z-50 border-r border-surface-200 dark:border-surface-800 animate-in slide-in-from-left duration-200">
              <div className="flex items-center justify-between p-3 border-b border-surface-200 dark:border-surface-800 shrink-0">
                <span className="text-xs font-bold text-surface-900 dark:text-surface-100 uppercase tracking-wider font-display">
                  Discovery & Intelligence
                </span>
                <button
                  type="button"
                  onClick={effectiveToggleLeft}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center p-2 rounded-lg text-surface-500 hover:text-surface-900 dark:hover:text-white hover:bg-surface-100 dark:hover:bg-surface-900 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                  aria-label="Close discovery panel"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto overscroll-contain">
                {leftPanelContent}
              </div>
            </div>
          </div>
        )}

        {/* Layer Panel Slide-over Sheet (Fallback when leftPanelContent not used) */}
        {!leftPanelContent && isLayerOpen && (
          <div className="fixed inset-0 z-40 flex">
            <div
              className="fixed inset-0 bg-surface-950/60 backdrop-blur-xs transition-opacity"
              onClick={onToggleLayer}
              aria-hidden="true"
            />
            <div className="relative ml-auto flex flex-col h-full w-full max-w-sm bg-surface-50 dark:bg-surface-950 shadow-2xl z-50 border-l border-surface-200 dark:border-surface-800 animate-in slide-in-from-right duration-200">
              <div className="flex items-center justify-between p-3 border-b border-surface-200 dark:border-surface-800 shrink-0">
                <span className="text-xs font-bold text-surface-900 dark:text-surface-100 uppercase tracking-wider">
                  Property Intelligence
                </span>
                <button
                  type="button"
                  onClick={onToggleLayer}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center p-2 rounded-lg text-surface-500 hover:text-surface-900 dark:hover:text-white hover:bg-surface-100 dark:hover:bg-surface-900 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                  aria-label="Close layers"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto overscroll-contain">
                {layerPanelContent}
              </div>
            </div>
          </div>
        )}

        {/* Right Detail Drawer Sheet (Decisions D10, D18) */}
        {isDetailOpen && (
          isNarrowMobile ? (
            <VaulDrawer.Root
              open={isDetailOpen}
              onOpenChange={(open) => onToggleDetail?.(open)}
              snapPoints={[0.4, 0.75, 0.95]}
              handleOnly={true}
            >
              <VaulDrawer.Portal>
                <VaulDrawer.Overlay
                  className="fixed inset-0 bg-surface-950/60 backdrop-blur-xs z-50 transition-opacity"
                  onClick={() => onToggleDetail?.(false)}
                />
                <VaulDrawer.Content
                  className="fixed bottom-0 left-0 right-0 z-50 flex flex-col bg-surface-50 dark:bg-surface-950 rounded-t-[20px] max-h-[96vh] border-t border-surface-200 dark:border-surface-800 shadow-2xl focus:outline-none"
                  aria-describedby={undefined}
                >
                  <VaulDrawer.Title className="sr-only">Property Intelligence Details</VaulDrawer.Title>
                  {/* Handle-only drag zone (Decision D10, D18) */}
                  <div
                    className="w-full flex items-center justify-center pt-3 pb-2 cursor-grab active:cursor-grabbing shrink-0"
                    data-vaul-handle
                  >
                    <div className="w-12 h-1.5 bg-surface-300 dark:bg-surface-700 rounded-full" />
                  </div>
                  <div className="flex-1 overflow-y-auto overscroll-contain">
                    {detailDrawerContent}
                  </div>
                </VaulDrawer.Content>
              </VaulDrawer.Portal>
            </VaulDrawer.Root>
          ) : (
            <div className="fixed inset-0 z-50 flex">
              <div
                className="fixed inset-0 bg-surface-950/60 backdrop-blur-xs transition-opacity"
                onClick={() => onToggleDetail?.(false)}
                aria-hidden="true"
              />
              <div className="relative ml-auto flex flex-col h-full w-full sm:max-w-md bg-surface-50 dark:bg-surface-950 shadow-2xl z-50 border-l border-surface-200 dark:border-surface-800 animate-in slide-in-from-right duration-200">
                <div className="flex-1 overflow-y-auto overscroll-contain">
                  {detailDrawerContent}
                </div>
              </div>
            </div>
          )
        )}
      </div>
    );
  }

  // DESKTOP RESIZABLE PANEL LAYOUT (>= 1024px)
  return (
    <div
      className={cn(
        'relative flex h-full w-full min-h-0 min-w-0 overflow-hidden bg-surface-50',
        isDraggingHandle && 'select-none',
        className
      )}
    >
      {leftPanelContent ? (
        /* TRI-PANEL SPATIAL WORKBENCH (Phase 4 Evolution) */
        <Group
          id="map-workbench-3panel-v1"
          orientation="horizontal"
          defaultLayout={leftGroupLayout.defaultLayout}
          onLayoutChange={(layout) => {
            leftGroupLayout.onLayoutChange(layout);
            handleLayoutChange();
          }}
          className="h-full w-full"
        >
          {/* PANEL 1: Left Discovery Rail */}
          <Panel
            id="left-discovery"
            minSize={16}
            maxSize={35}
            defaultSize={22}
            collapsible={true}
            collapsedSize={0}
            panelRef={activeLeftPanelRef as RefObject<PanelImperativeHandle | null>}
            onResize={() => {
              if (activeLeftPanelRef.current?.isCollapsed()) setLeftCollapsed(true);
              else setLeftCollapsed(false);
              triggerMapResize();
            }}
            className={cn(
              'h-full flex flex-col overflow-hidden bg-surface-50 dark:bg-surface-950 border-surface-200 dark:border-surface-800 transition-colors',
              leftCollapsed ? 'border-r-0' : 'border-r',
              isDraggingHandle && 'pointer-events-none'
            )}
          >
            <div 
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
            minSize={30}
            className="relative h-full flex-1 flex flex-col overflow-hidden bg-surface-100 dark:bg-surface-900"
          >
            <div className="relative h-full w-full overflow-hidden">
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
                  onClick={() => {
                    activeLeftPanelRef.current?.expand();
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
            minSize={20}
            maxSize={45}
            defaultSize={28}
            collapsible={true}
            collapsedSize={0}
            panelRef={activeDetailDrawerRef as RefObject<PanelImperativeHandle | null>}
            onResize={() => {
              // v4 has no onCollapse/onExpand: derive the state from the handle.
              const collapsed = activeDetailDrawerRef.current?.isCollapsed() ?? false;
              if (collapsed !== detailCollapsed) {
                setDetailCollapsed(collapsed);
                onToggleDetail?.(!collapsed);
              }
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
        </Group>
      ) : (
        /* LEGACY 4-PANEL LAYOUT (Fallback) */
        <Group
          id="map-workspace-layout"
          orientation="horizontal"
          defaultLayout={legacyGroupLayout.defaultLayout}
          onLayoutChange={(layout) => {
            legacyGroupLayout.onLayoutChange(layout);
            handleLayoutChange();
          }}
          className="h-full w-full"
        >
          {/* PANEL 1: CollapsibleSidebar */}
          <Panel
            id="sidebar"
            minSize={15}
            maxSize={30}
            defaultSize={20}
            collapsible={true}
            collapsedSize={0}
            panelRef={activeSidebarRef as RefObject<PanelImperativeHandle | null>}
            onResize={() => {
              if (activeSidebarRef.current?.isCollapsed()) setSidebarCollapsed(true);
              else setSidebarCollapsed(false);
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
            minSize={15}
            maxSize={25}
            defaultSize={18}
            collapsible={true}
            collapsedSize={0}
            panelRef={activeLayerPanelRef as RefObject<PanelImperativeHandle | null>}
            onResize={() => {
              if (activeLayerPanelRef.current?.isCollapsed()) setLayerCollapsed(true);
              else setLayerCollapsed(false);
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
                    activeSidebarRef.current?.expand();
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
                    activeLayerPanelRef.current?.expand();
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
            minSize={20}
            maxSize={45}
            defaultSize={30}
            collapsible={true}
            collapsedSize={0}
            panelRef={activeDetailDrawerRef as RefObject<PanelImperativeHandle | null>}
            onResize={() => {
              // v4 has no onCollapse/onExpand: derive the state from the handle.
              const collapsed = activeDetailDrawerRef.current?.isCollapsed() ?? false;
              if (collapsed !== detailCollapsed) {
                setDetailCollapsed(collapsed);
                onToggleDetail?.(!collapsed);
              }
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
        </Group>
      )}
    </div>
  );
};
