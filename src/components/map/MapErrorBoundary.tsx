/**
 * FILE: src/components/map/MapErrorBoundary.tsx
 * PURPOSE: Error boundary for MapPage and related map components to prevent full app crash on rendering errors.
 * RESPONSIBILITIES:
 *   - Catch React errors in map subtree
 *   - Show fallback UI with retry
 *   - Log error for diagnostics
 */
import React from 'react';

interface Props {
  children: React.ReactNode;
  fallback?: React.ReactNode;
  fallbackTitle?: string;
}

interface State {
  hasError: boolean;
  error?: Error | null;
}

export class MapErrorBoundary extends React.Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    // Log to console for now; integrate Sentry later
    console.error('[MapErrorBoundary] Map render error:', error, info.componentStack);
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null });
  };

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }
      return (
        <div className="flex h-full min-h-[400px] items-center justify-center bg-surface-50 dark:bg-surface-900 p-6">
          <div className="max-w-md text-center">
            <h2 className="text-lg font-semibold text-surface-900 dark:text-surface-100 mb-2">
              {this.props.fallbackTitle || 'Map failed to load'}
            </h2>
            <p className="text-sm text-surface-600 dark:text-surface-400 mb-4">
              {this.state.error?.message || 'An unexpected error occurred in the map.'}
            </p>
            <button
              onClick={this.handleReset}
              className="px-4 py-2 rounded-md bg-primary-600 text-white hover:bg-primary-700 focus-ring"
            >
              Retry
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default MapErrorBoundary;
