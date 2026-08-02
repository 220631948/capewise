import {StrictMode, Component, ErrorInfo, ReactNode} from 'react';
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

class ErrorBoundary extends Component<{children: ReactNode}, {hasError: boolean, error: Error | null}> {
  constructor(props: {children: ReactNode}) {
    super(props);
    this.state = { hasError: false, error: null };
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
    <div className="fixed inset-0 z-[99999] flex items-center justify-center bg-slate-950 p-6 font-sans">
      <div className="w-full max-w-lg bg-slate-900 border border-amber-500/20 rounded-xl p-6 shadow-2xl text-slate-100">
        <div className="flex items-center gap-3 mb-4">
          <span className="text-3xl text-amber-500">⚠️</span>
          <h2 className="text-xl font-bold tracking-tight text-amber-500">Google Maps Platform Key Required</h2>
        </div>
        <p className="text-sm text-slate-300 leading-relaxed mb-4">
          The critical environment variable <code className="bg-slate-950 px-1.5 py-0.5 rounded text-amber-400 text-xs font-mono font-bold">VITE_GOOGLE_MAPS_PLATFORM_KEY</code> is missing or placeholder. This key is required to load interactive maps, geocode property Erfs, and calculate municipal GIS overlays.
        </p>
        <p className="text-sm text-slate-400 mb-6">
          Add your Google Maps API Key to the application settings or the local environment file to run these components successfully.
        </p>
        <div className="flex gap-3">
          <button 
            onClick={() => window.location.reload()} 
            className="flex-1 bg-amber-600 hover:bg-amber-500 text-slate-950 py-2 px-4 rounded-lg font-bold text-sm transition-colors cursor-pointer text-center"
          >
            Check Configuration & Reload
          </button>
          <button 
            onClick={onDismiss} 
            className="bg-slate-800 hover:bg-slate-700 text-slate-300 py-2 px-4 rounded-lg font-medium text-sm transition-colors border border-slate-700 cursor-pointer text-center"
          >
            Bypass Warning
          </button>
        </div>
      </div>
    </div>
  );
}

function MainRenderer() {
  const googleMapsKey = import.meta.env.VITE_GOOGLE_MAPS_PLATFORM_KEY || '';
  const isKeyMissing = !googleMapsKey || googleMapsKey.trim() === '' || googleMapsKey.includes('YOUR_') || googleMapsKey.includes('MY_');
  const [showWarning, setShowWarning] = createLocalState(isKeyMissing);

  if (showWarning) {
    return <EnvWarningBanner onDismiss={() => setShowWarning(false)} />;
  }

  return <App />;
}

// Simple state provider for functional hook simulation inside top-level component
function createLocalState(initialVal: boolean): [boolean, (val: boolean) => void] {
  let val = initialVal;
  const listeners: (() => void)[] = [];
  return [
    val,
    (newVal: boolean) => {
      val = newVal;
      // Re-trigger rendering
      reRender();
    }
  ];
}

let reRender = () => {};

const container = document.getElementById('root')!;
const rootInstance = createRoot(container);

reRender = () => {
  rootInstance.render(
    <StrictMode>
      <ErrorBoundary>
        <MainRenderer />
      </ErrorBoundary>
    </StrictMode>
  );
};

reRender();

