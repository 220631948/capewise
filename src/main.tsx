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
  hasTelemetryConsent,
  subscribeTelemetryConsent,
} from './services/analytics/telemetryConsent';
import { disableClientSentry, initSentry, reactErrorHandler } from './lib/sentry';
import { installChunkErrorRecovery } from './lib/chunkErrorRecovery';
import { RootErrorBoundary } from './components/layout/RootErrorBoundary';

// Gate browser Sentry behind explicit diagnostics consent (POPIA denied-by-default)
if (hasTelemetryConsent()) {
  initSentry();
}
subscribeTelemetryConsent((state) => {
  if (state === 'granted') {
    initSentry();
  } else {
    disableClientSentry();
  }
});

// Install cross-origin API fetch interceptor for production Azure backend
installApiFetchInterceptor();

// Prepare GA4 analytics (deferred: zero gtag/js injection or config until consent is granted)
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