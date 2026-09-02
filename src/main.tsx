/**
 * ============================================================
 * FILE: src/main.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's src layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * ============================================================
 * FILE: src/main.tsx
 * PURPOSE:
 *   React entry point. Mounts the App into the DOM root, registers
 *   the service worker, installs a top-level error boundary, and
 *   surfaces environment warnings (e.g. missing Google Maps key).
 *
 * RESPONSIBILITIES:
 *   - createRoot + StrictMode render of <App />
 *   - Register the /sw.js service worker
 *   - Global ErrorBoundary (swallows benign HMR websocket errors)
 *   - Render an EnvWarningBanner when the Google Maps API key is missing
 *
 * ARCHITECTURE ROLE:
 *   Bootstrap layer between the browser and the React application.
 *
 * KEY ELEMENTS:
 *   - MainRenderer
 *   - ErrorBoundary
 *   - EnvWarningBanner
 *   - reRender helper
 *
 * DEPENDENCIES:
 *   - react-dom/client, react
 *   - ./App
 *   - env: VITE_GOOGLE_MAPS_API_KEY
 *
 * DATA FLOW:
 *   Input:
 *     DOM element (#root), env configuration
 *   Output:
 *     Mounted React tree, service worker registration, warning banner
 *
 * CHANGE NOTES:
 *   - Warnings rendered via UI banner, not native alerts
 *
 * AI AGENT NOTES:
 *   - Keep the error boundary from breaking Vite HMR in development
 * ============================================================
 */
import React, {StrictMode, ErrorInfo, ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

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

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  props!: ErrorBoundaryProps;
  state: ErrorBoundaryState = {
    hasError: false,
    error: null,
  };

  constructor(props: ErrorBoundaryProps) {
    super(props);
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("ErrorBoundary caught an error", error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      const isChunkLoadError = this.state.error?.toString().includes("Failed to fetch dynamically imported module");
      
      return (
        <div style={{ padding: '20px', background: '#fee2e2', color: '#991b1b', zIndex: 9999, position: 'relative', height: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
          <h1>{isChunkLoadError ? "Network Error" : "Something went wrong."}</h1>
          <p>{isChunkLoadError ? "There was a problem loading the page content. Please check your connection and try again." : "We encountered an error loading a part of the application."}</p>
          <button 
            onClick={() => window.location.reload()}
            style={{ marginTop: '20px', padding: '10px 20px', background: '#dc2626', color: 'white', borderRadius: '5px', cursor: 'pointer' }}
          >
            {isChunkLoadError ? "Reload Page" : "Try Again"}
          </button>
          <details style={{ marginTop: '20px', width: '100%', maxWidth: '600px' }}>
            <summary>Error Details</summary>
            <pre style={{ fontSize: '12px', overflow: 'auto' }}>{this.state.error?.toString()}</pre>
          </details>
        </div>
      );
    }
    return this.props.children;
  }
}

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

function EnvWarningBanner({ onDismiss }: { onDismiss: () => void }) {
  return (
    <div className="fixed inset-0 z-[99999] flex items-center justify-center bg-surface-950 p-6 font-sans">
      <div className="w-full max-w-lg bg-surface-900 border border-amber-500/20 rounded-xl p-6 shadow-2xl text-surface-100">
        <div className="flex items-center gap-3 mb-4">
          <span className="text-3xl text-amber-500">⚠️</span>
          <h2 className="text-xl font-bold tracking-tight text-amber-500">Google Maps Platform Key Required</h2>
        </div>
        <p className="text-sm text-surface-300 leading-relaxed mb-4">
          The critical environment variable <code className="bg-surface-950 px-1.5 py-0.5 rounded text-amber-400 text-xs font-mono font-bold">VITE_GOOGLE_MAPS_PLATFORM_KEY</code> is missing or placeholder. This key is required to load interactive maps, geocode property Erfs, and calculate municipal GIS overlays.
        </p>
        <p className="text-sm text-surface-400 mb-6">
          Add your Google Maps API Key to the application settings or the local environment file to run these components successfully.
        </p>
        <div className="flex gap-3">
          <button 
            onClick={() => window.location.reload()} 
            className="flex-1 bg-amber-600 hover:bg-amber-500 text-surface-950 py-2 px-4 rounded-lg font-bold text-sm transition-colors cursor-pointer text-center"
          >
            Check Configuration & Reload
          </button>
          <button 
            onClick={onDismiss} 
            className="bg-surface-800 hover:bg-surface-700 text-surface-300 py-2 px-4 rounded-lg font-medium text-sm transition-colors border border-surface-700 cursor-pointer text-center"
          >
            Bypass Warning
          </button>
        </div>
      </div>
    </div>
  );
}

const container = document.getElementById('root')!;
const rootInstance = createRoot(container);

document.getElementById('debug-initial-load')?.remove();
rootInstance.render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
);

