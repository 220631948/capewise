'use client';

import React, { useState, Suspense } from 'react';
import { Outlet, useNavigate, useLocation } from 'react-router';
import { 
  Menu, 
  X, 
  Bell, 
  Wifi,
  WifiOff
} from 'lucide-react';
import { CompareTray } from '@/components/compare/CompareTray';
import { cn } from '@/lib/utils';
import { useAuth } from '@/contexts/AuthContext';
import { useImpersonation } from '@/contexts/ImpersonationContext';
import { useNetworkStatus } from '@/hooks/useNetworkStatus';
import { useNotifications } from '@/hooks/useNotifications';
import AlgoliaSearch from '@/components/SearchBox';
import { CollapsibleSidebar } from '@/components/layout/CollapsibleSidebar';
import { OnboardingModal } from '@/components/layout/OnboardingModal';
import { useProfile } from '@/contexts/useProfile';
import { ImpersonationBanner } from '@/components/admin/ImpersonationBanner';
import { SignOutButton } from '@/components/auth/SignOutButton';
import { motion, AnimatePresence } from 'motion/react';

import { useTheme } from '@/contexts/ThemeContext';
import { useConnectionHealth } from '@/contexts/ConnectionHealthContext';

export const AppLayout = () => {
  const { user, isAuthReady } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const { isImpersonating, stopImpersonation } = useImpersonation();
  const isOnline = useNetworkStatus();
  const { unreadCount } = useNotifications();
  const { isMapFullscreen } = useTheme();
  const { services, checkAllServices } = useConnectionHealth();
  const { error: profileError } = useProfile();

  const isAnyOffline = services.some(s => s.status === 'offline');
  const isAnyDegraded = services.some(s => s.status === 'degraded');
  const isAnyChecking = services.some(s => s.status === 'checking');

  if (!isAuthReady) {
    return (
      <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-surface-50 text-surface-900 font-sans">
        <div className="flex flex-col items-center gap-4 max-w-sm text-center px-6">
          <div className="h-10 w-10 animate-spin rounded-full border-3 border-emerald-500 border-t-transparent" />
          <h2 className="font-display font-semibold text-sm tracking-widest text-emerald-600 uppercase">CAPEWISE</h2>
          <p className="text-xs text-surface-500 font-mono tracking-wide leading-relaxed">
            Synchronizing secure tenant credentials & spatial gates...
          </p>
        </div>
      </div>
    );
  }

  let connectionStatusLabel = 'Systems Normal';
  let statusColorDot = 'bg-emerald-500';
  if (isAnyOffline) {
    connectionStatusLabel = 'Gateway Disrupted';
    statusColorDot = 'bg-rose-500 animate-pulse';
  } else if (isAnyDegraded) {
    connectionStatusLabel = 'Degraded Performance';
    statusColorDot = 'bg-amber-500 animate-pulse';
  } else if (isAnyChecking) {
    connectionStatusLabel = 'Syncing Gateways...';
    statusColorDot = 'bg-sky-400 animate-pulse';
  }

  // Collapsed Sidebar state (Jakob's Law)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  
  const isMapRoute = location.pathname.includes('/map') || location.pathname.includes('/map3d');
  const showFullscreenElements = isMapFullscreen && isMapRoute;

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-surface-50 text-surface-900 font-sans selection:bg-emerald-500/20 selection:text-emerald-300 transition-colors duration-200">
      
      {/* 0. Onboarding Flow */}
      <OnboardingModal />
      
      {/* 1. Large Screen Collapsible Sidebar Navigator */}
      {!showFullscreenElements && (
        <CollapsibleSidebar 
          isCollapsed={sidebarCollapsed}
          onToggle={() => setSidebarCollapsed(!sidebarCollapsed)}
          className="hidden md:flex" 
        />
      )}

      {/* Mobile Drawer (Progressive Disclosure) */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <>
            {/* Dark opaque backdrop overlay */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 0.5 }}
              exit={{ opacity: 0 }}
              onClick={() => setMobileMenuOpen(false)}
              className="md:hidden fixed inset-0 bg-black/80 z-40 backdrop-blur-sm"
            />

            {/* Slide-out navigation drawer panel */}
            <motion.div
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ type: 'spring', damping: 25, stiffness: 210 }}
              className="md:hidden fixed inset-y-0 left-0 w-64 z-50 bg-zinc-950 flex flex-col h-full border-r border-zinc-900"
            >
              <div className="flex items-center justify-between h-16 px-4 border-b border-zinc-900 shrink-0">
                <span className="font-display font-black text-xs tracking-widest text-emerald-400">CAPEWISE PORTAL</span>
                <button 
                  onClick={() => setMobileMenuOpen(false)}
                  className="p-1 px-2 text-zinc-500 hover:text-white rounded border border-zinc-800 bg-zinc-900/40"
                  aria-label="Close mobile sidebar"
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

      {/* 2. Primary Portal Frame Body */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden relative">
        
        {/* Connection status strip bar */}
        {!isOnline && (
          <div className="bg-red-500 text-white px-4 py-1.5 text-[10px] font-mono uppercase tracking-[0.12em] flex items-center justify-center shrink-0 w-full z-40 animate-pulse border-b border-red-650">
            <WifiOff className="w-3.5 h-3.5 mr-2" />
            Working Offline. Map layers and data tables are retrieved from local session cache.
          </div>
        )}

        <ImpersonationBanner />

        {/* Workspace Restructure/Restriction Recovery Banner */}
        {profileError && (
          <div className="bg-amber-950/40 backdrop-blur border-b border-amber-500/20 px-6 py-2.5 flex items-center justify-between z-50 animate-fade-in text-xs font-medium text-amber-300">
            <span className="flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse" />
              Oops! Restricted workspace partition access detected: {profileError.replace(/"/g, '')}. We are safely retrying to synchronize.
            </span>
            <button 
              onClick={() => window.location.reload()} 
              className="text-[10px] bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/20 rounded py-1 px-2.5 uppercase tracking-wider font-bold text-amber-200 transition-all cursor-pointer"
            >
              Re-sync Session
            </button>
          </div>
        )}

        {/* Top Global Command Navigation Header (Jakob's Law) */}
        <header className={cn(
          "flex-shrink-0 border-b border-surface-200 bg-surface-50/90 backdrop-blur-md text-surface-900 items-center justify-between px-4 sm:px-6 z-20 transition-all",
          showFullscreenElements 
            ? "hidden" 
            : location.pathname.includes('/map') 
            ? "hidden md:flex h-16" 
            : "flex h-14 sm:h-16"
        )}>
          
          {/* Smart Analytical Search Box Container */}
          <div className="flex-1 flex items-center justify-between sm:justify-start max-w-xl gap-3">
            <button 
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden p-1.5 text-surface-500 hover:text-surface-900 hover:bg-surface-100 rounded-lg border border-surface-200 outline-none transition-colors"
              aria-label="Open portal navigation"
            >
              <Menu className="h-4.5 w-4.5" />
            </button>

            {/* Search inputs powered by Algolia index */}
            <div className="relative flex-1 max-w-xs sm:max-w-md z-50">
               <AlgoliaSearch onSelect={(hit) => {
                 const lng = hit.lng || hit._geoloc?.lng || hit.location?.lng || hit.center?.lng;
                 const lat = hit.lat || hit._geoloc?.lat || hit.location?.lat || hit.center?.lat;
                 if (lng && lat) {
                   navigate('/app/map', { state: { focusErf: { ...hit, id: hit.objectID || hit.id, center: { lng, lat } } } });
                 }
               }} />
            </div>
            
            <span className="sm:hidden font-display tracking-widest text-white text-xs font-black uppercase text-emerald-400">
              CAPEWISE GIS
            </span>
          </div>

          {/* Top-Right action items list */}
          <div className="flex items-center gap-3">
            {/* Current CRS projections details */}
            <div 
              onClick={checkAllServices}
              className="hidden lg:flex items-center gap-2 cursor-pointer bg-surface-100 hover:bg-surface-200 border border-surface-200 rounded-full py-1 px-3 text-[10px] font-mono text-surface-600 transition-colors"
              title="Click to re-ping gateways"
            >
              <span className={cn("h-1.5 w-1.5 rounded-full", statusColorDot)} />
              <span>{connectionStatusLabel}</span>
              <span className="text-surface-400">|</span>
              <span>EPSG:4326</span>
            </div>

            {/* Connectivity Health Indicator Badge */}
            <div className={cn(
              "flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-semibold border transition-all cursor-pointer select-none",
              (isAnyOffline || !isOnline) 
                ? "bg-rose-50 text-rose-700 border-rose-200 animate-pulse shadow-[0_0_12px_rgba(239,68,68,0.15)] hover:bg-rose-100"
                : "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100"
            )}
              onClick={checkAllServices}
              title="Connection status with geospatial providers"
            >
              { (isAnyOffline || !isOnline) ? (
                <>
                  <WifiOff className="h-3 w-3 text-rose-500 animate-bounce" />
                  <span>Cached Geospatial Mode (Offline)</span>
                </>
              ) : (
                <>
                  <Wifi className="h-3 w-3 text-emerald-500" />
                  <span>Direct Geo-Sync Live</span>
                </>
              )}
            </div>

            {/* Notification alert bells */}
            <button 
              onClick={() => navigate('/app/watchlists')}
              className="text-surface-500 hover:text-surface-900 p-2 rounded-lg border border-surface-200 bg-surface-50 hover:bg-surface-100 relative transition-colors cursor-pointer"
              title="Watchlist alerts"
            >
              <Bell className="h-4 w-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 h-2.5 w-2.5 bg-emerald-500 rounded-full border border-zinc-950 animate-pulse" />
              )}
            </button>

            {/* Profiling thumbnail avatar status */}
            <div onClick={() => navigate('/app/profile')} className="cursor-pointer">
              {user?.photoURL ? (
                <img 
                  src={user.photoURL} 
                  alt={user.displayName || 'User profile'} 
                  className="h-8 w-8 rounded-full border border-zinc-800 object-cover shadow-sm hover:border-zinc-700 transition-colors" 
                />
              ) : (
                <div className="h-8 w-8 rounded-full bg-zinc-900 border border-zinc-100 text-emerald-400 font-mono flex items-center justify-center text-xs font-semibold shadow-sm hover:border-zinc-700 transition-colors uppercase">
                  {user?.displayName?.charAt(0) || user?.email?.charAt(0) || 'U'}
                </div>
              )}
            </div>

            {/* Core Header Sign-out button */}
            <SignOutButton className="hidden sm:flex" />
          </div>
        </header>

        {/* Dynamic Outlet Route Layout rendering */}
        <main className="flex-1 relative overflow-hidden flex bg-surface-100 text-surface-900 transition-colors duration-200">
          <div className="flex-1 relative overflow-auto select-none">
            <Suspense fallback={
              <div className="absolute inset-0 flex items-center justify-center bg-surface-50">
                <div className="flex flex-col items-center gap-3">
                  <div className="h-8 w-8 animate-spin rounded-full border-2 border-emerald-500 border-t-transparent" />
                  <span className="text-xs font-mono text-surface-500">Retrieving spatial workspace...</span>
                </div>
              </div>
            }>
              <Outlet />
            </Suspense>
          </div>
          
          {/* Spatial compare drawer list slider */}
          <CompareTray />
        </main>
      </div>

    </div>
  );
};
