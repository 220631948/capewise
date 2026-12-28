/**
 * ============================================================
 * FILE: src/main.tsx
 * PURPOSE:
 *   React entry point. Mounts the App into the DOM root, registers
 *   the service worker, installs a top-level error boundary.
 *
 * RESPONSIBILITIES:
 *   - createRoot + StrictMode render of <App />
 *   - Register the /sw.js service worker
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
 *   - 2026-12-27 landing perf: deferred Sentry SDK bootstrap until post-hydration
 *     window.load + idle callback via src/lib/sentry.ts, replacing eager initSentry()
 *     with bounded pre-hydration error buffering and deferred React 19 error hooks.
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
import { initAnalytics } from './services/analytics/ga4AnalyticsHelper';
import {
  createDeferredReactErrorHandler,
  installEarlyErrorBuffer,
  scheduleSentryInit,
  shouldEnableClientSentry,
} from './lib/sentry';
import { installChunkErrorRecovery } from './lib/chunkErrorRecovery';
import { RootErrorBoundary } from './components/layout/RootErrorBoundary';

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

// Buffer pre-hydration window errors (ignoring benign HMR websocket errors) until
// Sentry initializes at idle time and GlobalHandlers takes over cleanly.
installEarlyErrorBuffer();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').then(
      (registration) => {
        console.log('ServiceWorker registration successful with scope: ', registration.scope);
      },
      (err) => {
        console.log('ServiceWorker registration failed: ', err);
      }
    );
  });
}

const container = document.getElementById('root')!;
const rootInstance = createRoot(container, {
  onUncaughtError: createDeferredReactErrorHandler('onUncaughtError'),
  onRecoverableError: createDeferredReactErrorHandler('onRecoverableError'),
});

document.getElementById('debug-initial-load')?.remove();
rootInstance.render(
  <StrictMode>
    <RootErrorBoundary>
      <App />
    </RootErrorBoundary>
  </StrictMode>
);

// Defer Sentry SDK download and initialization until after window.load + idle
if (shouldEnableClientSentry()) {
  void scheduleSentryInit();
}