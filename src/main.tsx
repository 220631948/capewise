/**
 * ============================================================
 * FILE: src/main.tsx
 * PURPOSE:
 *   React entry point. Mounts the App into the DOM root, retires any legacy
 *   service worker registrations/caches, and installs a top-level error boundary.
 *
 * RESPONSIBILITIES:
 *   - createRoot + StrictMode render of <App />
 *   - Unregister legacy /sw.js service workers and clear legacy CacheStorage buckets
 *   - Global ErrorBoundary (swallows benign HMR websocket errors)
 *
 * ARCHITECTURE ROLE:
 *   Bootstrap layer between the browser and the React application.
 *
 * KEY ELEMENTS:
 *   - MainRenderer
   - ErrorBoundary
 *   - reRender helper
 *
 * DEPENDENCIES:
 *   - react-dom/client, react
 *   - ./App
 *
 * DATA FLOW:
 *   Input:
 *     DOM element (#root)
 *   Output:
 *     Mounted React tree, service worker registration
 *
 * CHANGE NOTES:
 *   - Installed cross-origin API fetch interceptor from @/utils/apiConfig
 *   - Warnings rendered via UI banner, not native alerts
 *   - 2026-09-14 landing perf: removed eager MapLibre config import so
 *     maplibre-gl + pmtiles stay out of the entry bundle; every lazy
 *     map-creating module now imports @/utils/maplibreConfig itself
 *     (idempotent), which runs before any Map instance mounts.
 *   - 2026-09-20 bootstrap: initAnalytics() runs right after the API fetch
 *     interceptor; no-op unless VITE_GA4_MEASUREMENT_ID is configured, and
 *     defaults to denied consent until a user opts in via Tenant Settings.
 *   - Removed VITE_GOOGLE_MAPS_PLATFORM_KEY from client bundle; all map
 *     routes now proxy through server-side Express endpoints.
 *
 * AI AGENT NOTES:
 *   - Keep the error boundary from breaking Vite HMR in development
 * ============================================================
 */
import React, { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { installApiFetchInterceptor } from './utils/apiConfig';
import { retireLegacyServiceWorkers } from './utils/retireServiceWorker';
import { initAnalytics } from './services/analytics/ga4AnalyticsHelper';
import { initSentry, reactErrorHandler } from './lib/sentry';
import { installChunkErrorRecovery } from './lib/chunkErrorRecovery';
import { RootErrorBoundary } from './components/layout/RootErrorBoundary';

// Initialize Sentry error tracking and telemetry early
initSentry();

// Install cross-origin API fetch interceptor for production Azure backend
installApiFetchInterceptor();

// Initialize GA4 analytics early (no-op unless a measurement ID is configured; consent denied by default)
initAnalytics();

// Recover from stale lazy-route chunks after a deploy (blank-screen guard)
installChunkErrorRecovery();

// Intercept and handle Vite HMR websocket failed connections gracefully to avoid console crash logs
window.addEventListener('unhandledrejection', (event) => {
  const reasonStr = event.reason ? String(event.reason) : '';
  const messageStr = event.reason?.message ? String(event.reason.message) : '';
  if (reasonStr.toLowerCase().includes('websocket') || messageStr.toLowerCase().includes('websocket')) {
    event.preventDefault();
    console.debug('Swallowed benign development websocket disconnection error.');
  }
});

window.addEventListener('error', (event) => {
  const messageStr = event.message ? String(event.message) : '';
  const errorStr = event.error ? String(event.error) : '';
  if (messageStr.toLowerCase().includes('websocket') || errorStr.toLowerCase().includes('websocket')) {
    event.preventDefault();
    console.debug('Swallowed benign development websocket error.');
  }
});

if (typeof window !== 'undefined' && ('serviceWorker' in navigator || 'caches' in window)) {
  window.addEventListener(
    'load',
    () => {
      void retireLegacyServiceWorkers();
    },
    { once: true },
  );
}

const container = document.getElementById('root')!;
const rootInstance = createRoot(container, {
  onUncaughtError: reactErrorHandler(),
  onRecoverableError: reactErrorHandler(),
});

document.getElementById('debug-initial-load')?.remove();
rootInstance.render(
  <StrictMode>
    <RootErrorBoundary>
      <App />
    </RootErrorBoundary>
  </StrictMode>
);