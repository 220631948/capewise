'use client';
/**
 * ============================================================
 * FILE: src/components/layout/WorkspaceLayout.tsx
 * PURPOSE:
 *   Root authenticated workspace shell. Composes the collapsible sidebar
 *   (desktop + mobile drawer), a header with global search and status
 *   controls, the main viewport children, floating draw tools, and the
 *   layer registry panel.
 *
 * RESPONSIBILITIES:
 *   - Compose CollapsibleSidebar, header, and main content into the app shell.
 *   - Handle sidebar collapse and mobile drawer state.
 *   - Provide draw-tool toggles (pan/polygon/polyline) and measure mode.
 *   - Show layer registry panel with onToggleLayer/onOpacityChange passthrough.
 *   - Surface offline banner, notifications bell, and ImpersonationBanner.
 *
 * ARCHITECTURE ROLE:
 *   Top-level layout wrapper for authenticated map/analytics routes.
 *
 * KEY ELEMENTS:
 *   - WorkspaceLayout (exported React.FC) with children, onLayerToggle, onOpacityChange props.
 *   - Embedded AlgoliaSearch, CollapsibleSidebar, FloatingLayerRegistry, ImpersonationBanner.
 *   - Draw tool / measure / layer-panel UI state.
 *
 * DEPENDENCIES:
 *   - @/contexts/AuthContext; @/hooks/useNetworkStatus; @/hooks/useNotifications.
 *   - @/components/SearchBox (AlgoliaSearch); @/components/admin/ImpersonationBanner.
 *   - react-router (useNavigate, useLocation); motion/react; lucide-react; @/lib/utils (cn).
 *
 * DATA FLOW:
 *   Input:
 *     Route children and layer callback props.
 *   Output:
 *     Navigates on search hit selection; forwards layer toggle/opacity events.
 *
 * CHANGE NOTES:
 *   - Begins with a 'use client'; directive (must stay line 1).
 *   - Default viewport hard-coded to Cape Town (EPSG:4326).
 *   - Escape key closes the draw tools panel.
 *
 * AI AGENT NOTES:
 *   - viewportDetails is static placeholder state; map actually renders in children.
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  Menu, 
  Layers, 
  Bell, 
  WifiOff, 
  Pencil, 
  X, 
  Maximize2, 
  Trash2
} from 'lucide-react';
import { useNavigate, useLocation } from 'react-router';
import { cn } from '@/lib/utils';
import { useAuth } from '@/contexts/AuthContext';
import { useNetworkStatus } from '@/hooks/useNetworkStatus';
import { useNotifications } from '@/hooks/useNotifications';
import { CollapsibleSidebar } from './CollapsibleSidebar';
import { FloatingLayerRegistry } from './FloatingLayerRegistry';
import AlgoliaSearch from '@/components/SearchBox';
import { ImpersonationBanner } from '@/components/admin/ImpersonationBanner';

interface WorkspaceLayoutProps {
  children: React.ReactNode;
  onLayerToggle?: (layerId: string) => void;
  onOpacityChange?: (layerId: string, opacity: number) => void;
}

export const WorkspaceLayout: React.FC<WorkspaceLayoutProps> = ({
  children,
  onLayerToggle,
  onOpacityChange
}) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const isOnline = useNetworkStatus();
  const { unreadCount } = useNotifications();

  // Collapsed Sidebar state
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  
  // Mobile menu control
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Map settings and overlay visibility state
  const [layerPanelOpen, setLayerPanelOpen] = useState(true);
  const [drawToolsOpen, setDrawToolsOpen] = useState(false);
  const [isMeasuring, setIsMeasuring] = useState(false);

  // Active drawing tools selector
  const [activeDrawTool, setActiveDrawTool] = useState<'pan' | 'polygon' | 'polyline' | 'marker'>('pan');

  // Track map coordinates and feedback stats
  const [viewportDetails] = useState({
    zoom: 13,
    center: { lat: -33.9249, lng: 18.4241 }, // Default Cape Town
    crs: 'WGS_84 / EPSG:4326'
  });

  // Handle key listeners for escape toggles/progressive disclosure
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDrawToolsOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-surface-950 text-surface-100 font-sans">
      {/* 1. Collapsible Sidebar (Left Hand Navigation Panel - Jakob's Law) */}
      <CollapsibleSidebar 
        isCollapsed={sidebarCollapsed}
        onToggle={() => setSidebarCollapsed(!sidebarCollapsed)}
        className="hidden md:flex" 
      />

      {/* Mobile Drawer Navigation Fallback */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <>
            {/* Backdrop */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 0.5 }}
              exit={{ opacity: 0 }}
              onClick={() => setMobileMenuOpen(false)}
              className="md:hidden fixed inset-0 bg-black/70 z-40 backdrop-blur-sm"
            />

            {/* Sidebar drawer animation */}
            <motion.div
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ type: 'spring', damping: 25, stiffness: 200 }}
              className="md:hidden fixed inset-y-0 left-0 w-64 z-50 bg-surface-950 flex flex-col h-full border-r border-surface-800"
            >
              <div className="flex items-center justify-between h-16 px-4 border-b border-surface-800">
                <span className="font-display font-black text-sm tracking-tight text-white">CAPETOWN GIS</span>
                <button 
                  onClick={() => setMobileMenuOpen(false)}
                  className="p-1 px-2 text-surface-500 hover:text-white rounded border border-surface-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto">
                <CollapsibleSidebar 
                  isCollapsed={false}
                  onToggle={() => {}}
                  className="border-none w-full"
                />
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* 2. Main Workspace Layout Area (Middle & Overlays) */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden relative">
        {/* Offline warning notification panel */}
        {!isOnline && (
          <div className="bg-red-500 text-white px-4 py-1 text-[10px] font-mono uppercase tracking-wider flex items-center justify-center shrink-0 w-full z-40 animate-pulse">
            <WifiOff className="w-3.5 h-3.5 mr-2" />
            Workspace offline. Visual layers rendering from direct client-side session cache.
          </div>
        )}

        <ImpersonationBanner />

        {/* Global analytical Search (Header - Jakob's Law top header style) */}
        <header className="flex-shrink-0 h-16 border-b border-surface-900 bg-surface-950/90 backdrop-blur-md flex items-center justify-between px-4 sm:px-6 z-20 relative">
          <div className="flex-1 flex items-center max-w-xl gap-3">
            {/* Mobile Nav Drawer Button */}
            <button 
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden p-2 -ml-2 text-surface-400 hover:bg-surface-900 rounded border border-surface-800 outline-none transition-colors"
              aria-label="Open portal navigation option drawer"
            >
              <Menu className="h-4.5 w-4.5" />
            </button>

            {/* Smart search input */}
            <div className="relative w-full max-w-sm hidden sm:block relative z-50">
              <AlgoliaSearch onSelect={(hit) => {
                const lng = hit.lng || hit._geoloc?.lng || hit.location?.lng || hit.center?.lng;
                const lat = hit.lat || hit._geoloc?.lat || hit.location?.lat || hit.center?.lat;
                if (lng && lat) {
                  navigate('/app/map', { state: { focusErf: { ...hit, id: hit.objectID || hit.id, center: { lng, lat } } } });
                }
              }} />
            </div>

            {/* Mobile Title Placeholder */}
            <span className="sm:hidden font-display tracking-tight text-white font-semibold text-sm">
              CT GIS WORKSPACE
            </span>
          </div>

          {/* Top-Right Metrics Status */}
          <div className="flex items-center gap-3">
            <div className="hidden lg:flex flex-col text-right font-mono text-[9px] text-surface-500 mr-2">
              <span className="text-surface-400">Scale Grid: Active</span>
              <span>{viewportDetails.crs}</span>
            </div>

            {/* Feature Verify Alert Watchlist Trigger */}
            <button 
              onClick={() => navigate('/app/watchlists')}
              className="text-surface-400 hover:text-surface-100 p-2 rounded-lg border border-surface-900 bg-surface-900/40 relative hover:bg-surface-900 transition-colors cursor-pointer"
            >
              <Bell className="h-4 w-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 h-3 w-3 bg-emerald-500 rounded-full ring-2 ring-surface-950" />
              )}
            </button>

            {/* Overlay indicators toggle box */}
            <button 
              onClick={() => setLayerPanelOpen(!layerPanelOpen)}
              className={cn(
                "p-2 rounded-lg border text-surface-400 hover:text-surface-100 transition-all cursor-pointer relative",
                layerPanelOpen ? "bg-emerald-950/20 border-emerald-900 text-emerald-400" : "border-surface-900 bg-surface-900/40 hover:bg-surface-900"
              )}
              title="Layers Panel"
            >
              <Layers className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Viewport Core Layer Wrapper */}
        <main className="flex-1 relative overflow-auto flex bg-surface-900">
          
          {/* Embedded Map canvas or analytical routes */}
          <div className="flex-1 w-full h-full relative z-0">
            {children}
          </div>

          {/* Interactive contextual drawing overlays (Jakob's Law floating menu layout) */}
          <div className="absolute left-4 top-4 z-10 flex flex-col gap-2">
            
            {/* Draw Mode Trigger */}
            <div className="flex items-center bg-surface-950/90 border border-surface-800 rounded-lg p-1 shadow-lg gap-1">
              <button
                onClick={() => setDrawToolsOpen(!drawToolsOpen)}
                className={cn(
                  "p-2 rounded cursor-pointer transition-colors",
                  drawToolsOpen ? "bg-emerald-900/40 text-emerald-400 border border-emerald-800/40" : "text-surface-400 hover:text-surface-200 hover:bg-surface-900"
                )}
                title="Measurement Drawing Tools"
              >
                <Pencil className="w-4 h-4" />
              </button>

              <button
                onClick={() => setIsMeasuring(!isMeasuring)}
                className={cn(
                  "p-2 rounded cursor-pointer transition-colors text-surface-400 hover:text-surface-200 hover:bg-surface-900",
                  isMeasuring ? "bg-cyan-950/40 text-cyan-400 border border-cyan-800/40" : ""
                )}
                title="Map Precision Ruler"
              >
                <Maximize2 className="w-4 h-4 rotate-45" />
              </button>
            </div>

            {/* Drawing expanded toolkit with progressive disclosure */}
            <AnimatePresence>
              {drawToolsOpen && (
                <motion.div
                  initial={{ opacity: 0, scale: 0.95, y: -5 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.95, y: -5 }}
                  style={{ originY: 0 }}
                  className="flex flex-col bg-surface-950/95 border border-surface-800 rounded-lg p-1.5 shadow-xl gap-1.5 w-11 items-center"
                >
                  <button
                    onClick={() => setActiveDrawTool('pan')}
                    className={cn(
                      "p-1.5 rounded cursor-pointer transition-colors text-[10px] font-mono hover:bg-surface-800",
                      activeDrawTool === 'pan' ? "bg-surface-800 text-white" : "text-surface-500"
                    )}
                    title="Pan map"
                  >
                    Pan
                  </button>
                  <button
                    onClick={() => setActiveDrawTool('polygon')}
                    className={cn(
                      "p-1.5 rounded cursor-pointer transition-colors text-[10px] font-mono hover:bg-surface-800",
                      activeDrawTool === 'polygon' ? "bg-surface-800 text-white" : "text-surface-500"
                    )}
                    title="Draw custom polygon area selection"
                  >
                    Poly
                  </button>
                  <button
                    onClick={() => setActiveDrawTool('polyline')}
                    className={cn(
                      "p-1.5 rounded cursor-pointer transition-colors text-[10px] font-mono hover:bg-surface-800",
                      activeDrawTool === 'polyline' ? "bg-surface-800 text-white" : "text-surface-500"
                    )}
                    title="Draw simple distance routing path"
                  >
                    Line
                  </button>
                  <div className="h-px bg-surface-800 w-full" />
                  <button
                    onClick={() => {
                      setActiveDrawTool('pan');
                      setDrawToolsOpen(false);
                    }}
                    className="p-1.5 rounded text-red-500 hover:bg-red-950/25 w-full flex justify-center cursor-pointer"
                    title="Clear draw elements"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Dynamic Layer Registry Floating Panel overlay (Jakob's Law floating on the right) */}
          <div className="absolute right-4 top-4 z-10 flex flex-col gap-3 items-end">
            <AnimatePresence>
              {layerPanelOpen && (
                <motion.div
                  initial={{ opacity: 0, x: 20, scale: 0.95 }}
                  animate={{ opacity: 1, x: 0, scale: 1 }}
                  exit={{ opacity: 0, x: 20, scale: 0.95 }}
                  className="z-10 shadow-2xl"
                >
                  <FloatingLayerRegistry 
                    onToggleLayer={onLayerToggle}
                    onOpacityChange={onOpacityChange}
                  />
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </main>
      </div>
    </div>
  );
};
