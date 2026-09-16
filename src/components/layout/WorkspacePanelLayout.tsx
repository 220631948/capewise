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
 *   - Mount root horizontal PanelGroup with autoSaveId="map-workspace-layout"
 *   - Enforce declarative percentage constraints across all 4 panels:
 *       * CollapsibleSidebar (id="sidebar"): minSize 15%, maxSize 30%, default 20%, collapsible
 *       * LayerPanel (id="layer-panel"): minSize 15%, maxSize 25%, default 18%, collapsible
 *       * Map Area (id="map-viewport"): minSize 30% (canvas interactive guard)
 *       * RightDetailDrawer (id="detail-drawer"): minSize 20%, maxSize 45%, default 30%, collapsible
 *   - Provide hybrid cookie/localStorage storage adapter with isMounted hydration guard
 *   - Render ergonomic, accessible PanelResizeHandle with pill affordance and focus rings
 *   - Shield MapLibre WebGL canvas from pointer capture during active dragging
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
 *   - workspaceLayoutStorage (hybrid cookie + localStorage adapter)
 *   - ImperativePanelHandle refs for programmatic toggle preservation
 *
 * DEPENDENCIES:
 *   - react, react-resizable-panels (PanelGroup, Panel, PanelResizeHandle)
 *   - @/lib/utils (cn)
 *   - lucide-react (GripVertical, ChevronRight, X)
 *
 * DATA FLOW:
 *   Input:
 *     sidebarContent, layerPanelContent, mapViewportContent, detailDrawerContent,
 *     isDetailOpen, isLayerOpen, isSidebarOpen, imperative handle refs, callbacks
 *   Output:
 *     Fluidly resizable, persistent 4-panel layout on desktop; gesture-safe
 *     slide-over sheets on mobile/tablet.
 *
 * CHANGE NOTES:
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
 *
 * AI AGENT NOTES:
 *   - Supports both 3-panel workbench (when leftPanelContent is passed) and legacy 4-panel
 *   - Design system tokens only: primary-*, surface-*, state-*, fynbos-*, focus-ring.
 * ============================================================
 */

import React, { useState, useEffect, useRef, type ReactNode, type RefObject } from 'react';
import {
  PanelGroup,
  Panel,
  PanelResizeHandle,
  type ImperativePanelHandle,
  type PanelGroupStorage,
} from 'react-resizable-panels';
import { cn } from '@/lib/utils';
import { ChevronRight, Layers, X } from 'lucide-react';

/**
 * Storage adapter implementing PanelGroupStorage.
 * Reads synchronously from document.cookie first (for zero-CLS pre-rendering readiness),
 * falling back to localStorage. Writes mirror to both storage targets with a 1-year max-age.
 */
export const workspaceLayoutStorage: PanelGroupStorage = {
  getItem: (name: string): string | null => {
    if (typeof window === 'undefined') return null;
    try {
      const match = document.cookie.match(new RegExp('(^|;\\s*)' + name + '=([^;]+)'));
      if (match && match[2]) {
        return decodeURIComponent(match[2]);
      }
      return window.localStorage.getItem(name);
    } catch {
      return null;
    }
  },
  setItem: (name: string, value: string): void => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(name, value);
      document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=31536000; SameSite=Lax`;
    } catch {
      // Storage quota or sandboxed iframe restriction fallback
    }
  },
};

/**
 * Custom accessible resize handle component styled with Tailwind CSS tokens.
 * Features an enlarged hit-area (w-2.5) with centered visual divider and pill affordance.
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
        disabled && 'pointer-events-none opacity-0',
        className
      )}
      aria-label={label}
    >
      {/* Visible centered divider track */}
      <div className="w-px h-full bg-surface-200 dark:bg-surface-800 transition-colors duration-150 group-hover:bg-primary-500/50 data-[resize-handle-active]:bg-primary-500 data-[resize-handle-active]:w-1" />

      {/* Pill affordance indicator */}
      <div className="absolute top-1/2 -translate-y-1/2 flex items-center justify-center pointer-events-none">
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

  // Synchronize controlled `isDetailOpen` prop with imperative panel handle
  useEffect(() => {
    if (!isMounted || !isDesktop) return;
    const handle = activeDetailDrawerRef.current;
    if (!handle) return;

    if (isDetailOpen && handle.isCollapsed()) {
      handle.expand();
      setDetailCollapsed(false);
    } else if (!isDetailOpen && !handle.isCollapsed()) {
      handle.collapse();
      setDetailCollapsed(true);
    }
  }, [isDetailOpen, isMounted, isDesktop, activeDetailDrawerRef]);

  // Synchronize controlled `isSidebarOpen` prop with imperative panel handle
  useEffect(() => {
    if (!isMounted || !isDesktop) return;
    const handle = activeSidebarRef.current;
    if (!handle) return;

    if (isSidebarOpen && handle.isCollapsed()) {
      handle.expand();
      setSidebarCollapsed(false);
    } else if (!isSidebarOpen && !handle.isCollapsed()) {
      handle.collapse();
      setSidebarCollapsed(true);
    }
  }, [isSidebarOpen, isMounted, isDesktop, activeSidebarRef]);

  // Synchronize controlled `isLayerOpen` prop with imperative panel handle
  useEffect(() => {
    if (!isMounted || !isDesktop) return;
    const handle = activeLayerPanelRef.current;
    if (!handle) return;

    if (isLayerOpen && handle.isCollapsed()) {
      handle.expand();
      setLayerCollapsed(false);
    } else if (!isLayerOpen && !handle.isCollapsed()) {
      handle.collapse();
      setLayerCollapsed(true);
    }
  }, [isLayerOpen, isMounted, isDesktop, activeLayerPanelRef]);

  // Synchronize controlled `effectiveLeftOpen` prop with imperative panel handle
  useEffect(() => {
    if (!isMounted || !isDesktop) return;
    const handle = activeLeftPanelRef.current;
    if (!handle) return;

    if (effectiveLeftOpen && handle.isCollapsed()) {
      handle.expand();
      setLeftCollapsed(false);
    } else if (!effectiveLeftOpen && !handle.isCollapsed()) {
      handle.collapse();
      setLeftCollapsed(true);
    }
  }, [effectiveLeftOpen, isMounted, isDesktop, activeLeftPanelRef]);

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

  // MOBILE & TABLET LAYOUT (< 1024px)
  // Avoids horizontal resizers; renders fixed slide-over sheets with backdrop overlays
  if (!isDesktop) {
    return (
      <div className={cn('relative flex flex-col h-full w-full overflow-hidden bg-surface-50', className)}>
        {/* Primary Map Viewport Canvas */}
        <div className="flex-1 relative h-full w-full overflow-hidden">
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

        {/* Right Detail Drawer Slide-over Sheet */}
        {isDetailOpen && (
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
        <PanelGroup
          autoSaveId="map-workbench-3panel-v1"
          direction="horizontal"
          storage={workspaceLayoutStorage}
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
            ref={activeLeftPanelRef as RefObject<ImperativePanelHandle>}
            onCollapse={() => setLeftCollapsed(true)}
            onExpand={() => setLeftCollapsed(false)}
            className={cn(
              'h-full flex flex-col overflow-hidden bg-surface-50 dark:bg-surface-950 border-r border-surface-200 dark:border-surface-800',
              leftCollapsed && 'hidden',
              isDraggingHandle && 'pointer-events-none'
            )}
          >
            <div 
              className="h-full w-full flex flex-col overflow-hidden"
              aria-hidden={leftCollapsed || undefined}
              style={{ display: leftCollapsed ? 'none' : 'flex' }}
            >
              {leftPanelContent}
            </div>
          </Panel>

          {/* RESIZE HANDLE 1: Left Discovery <-> Map Viewport */}
          <WorkspaceResizeHandle
            id="handle-left-discovery"
            label="Resize left discovery rail"
            onDragging={setIsDraggingHandle}
          />

          {/* PANEL 2: Map Area (Primary Interactive GIS Canvas) */}
          <Panel
            id="map-viewport"
            order={2}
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
          {!detailCollapsed && (
            <WorkspaceResizeHandle
              id="handle-detail-drawer"
              label="Resize context intelligence drawer"
              onDragging={setIsDraggingHandle}
            />
          )}

          {/* PANEL 3: Right Context Intelligence Drawer */}
          <Panel
            id="detail-drawer"
            order={3}
            minSize={20}
            maxSize={45}
            defaultSize={28}
            collapsible={true}
            ref={activeDetailDrawerRef as RefObject<ImperativePanelHandle>}
            onCollapse={() => {
              setDetailCollapsed(true);
              onToggleDetail?.(false);
            }}
            onExpand={() => {
              setDetailCollapsed(false);
              onToggleDetail?.(true);
            }}
            className={cn(
              'h-full flex flex-col overflow-hidden bg-surface-50 dark:bg-surface-950 border-l border-surface-200 dark:border-surface-800 shadow-xl',
              detailCollapsed && 'hidden',
              isDraggingHandle && 'pointer-events-none'
            )}
          >
            <div 
              className="h-full w-full flex flex-col overflow-hidden"
              aria-hidden={detailCollapsed || undefined}
              style={{ display: detailCollapsed ? 'none' : 'flex' }}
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
            ref={activeSidebarRef as RefObject<ImperativePanelHandle>}
            onCollapse={() => setSidebarCollapsed(true)}
            onExpand={() => setSidebarCollapsed(false)}
            className={cn(
              'h-full flex flex-col overflow-hidden bg-surface-950 border-r border-surface-900',
              sidebarCollapsed && 'hidden',
              isDraggingHandle && 'pointer-events-none'
            )}
          >
            <div 
              className="h-full w-full flex flex-col overflow-hidden"
              aria-hidden={sidebarCollapsed || undefined}
              style={{ display: sidebarCollapsed ? 'none' : 'flex' }}
            >
              {sidebarContent}
            </div>
          </Panel>

          {/* RESIZE HANDLE 1: Sidebar <-> LayerPanel */}
          <WorkspaceResizeHandle
            id="handle-sidebar"
            label="Resize navigation sidebar"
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
            ref={activeLayerPanelRef as RefObject<ImperativePanelHandle>}
            onCollapse={() => setLayerCollapsed(true)}
            onExpand={() => setLayerCollapsed(false)}
            className={cn(
              'h-full flex flex-col overflow-hidden bg-surface-50 dark:bg-surface-950 border-r border-surface-200 dark:border-surface-800',
              layerCollapsed && 'hidden',
              isDraggingHandle && 'pointer-events-none'
            )}
          >
            <div 
              className="h-full w-full flex flex-col overflow-hidden"
              aria-hidden={layerCollapsed || undefined}
              style={{ display: layerCollapsed ? 'none' : 'flex' }}
            >
              {layerPanelContent}
            </div>
          </Panel>

          {/* RESIZE HANDLE 2: LayerPanel <-> Map Viewport */}
          <WorkspaceResizeHandle
            id="handle-layer-panel"
            label="Resize property intelligence panel"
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
                    activeSidebarRef.current?.expand();
                    setSidebarCollapsed(false);
                    onToggleSidebar?.();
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
          {!detailCollapsed && (
            <WorkspaceResizeHandle
              id="handle-detail-drawer"
              label="Resize property details drawer"
              onDragging={setIsDraggingHandle}
            />
          )}

          {/* PANEL 4: RightDetailDrawer */}
          <Panel
            id="detail-drawer"
            order={4}
            minSize={20}
            maxSize={45}
            defaultSize={30}
            collapsible={true}
            ref={activeDetailDrawerRef as RefObject<ImperativePanelHandle>}
            onCollapse={() => {
              setDetailCollapsed(true);
              onToggleDetail?.(false);
            }}
            onExpand={() => {
              setDetailCollapsed(false);
              onToggleDetail?.(true);
            }}
            className={cn(
              'h-full flex flex-col overflow-hidden bg-surface-50 dark:bg-surface-950 border-l border-surface-200 dark:border-surface-800 shadow-xl',
              detailCollapsed && 'hidden',
              isDraggingHandle && 'pointer-events-none'
            )}
          >
            <div className="h-full w-full flex flex-col overflow-hidden">
              {detailDrawerContent}
            </div>
          </Panel>
        </PanelGroup>
      )}
    </div>
  );
};
