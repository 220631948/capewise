/**
 * ============================================================
 * FILE: src/components/ui/MapErrorBoundary.tsx | PURPOSE: React error boundary for WebGL/map canvas components — catches render/lifecycle errors (incl. WebGL2 context acquisition failures) and renders a static fallback so a map engine problem never unmounts the whole page | LAST-VERIFIED: 2026-11-08 | CHANGE NOTES: Created for P0 DEF-01 (CinematicMapCanvas unguarded WebGL2 mount).
 * ============================================================
 */
import React, { Component, ErrorInfo, ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/Button';

interface Props {
  children: ReactNode;
  fallbackTitle?: string;
  fallbackMessage?: string;
}

interface State {
  hasError: boolean;
}

/**
 * MapErrorBoundary isolates WebGL/map rendering failures to a single
 * region. When a child (e.g. CinematicMapCanvas) throws during mount
 * or update — for example because WebGL2 is unavailable — the boundary
 * renders a static fallback instead of letting the error bubble to the
 * root and unmounting the entire page.
 */
export class MapErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: unknown, errorInfo: ErrorInfo): void {
    console.warn('[MapErrorBoundary] caught map render error:', error, errorInfo.componentStack);
  }

  handleRetry = (): void => {
    this.setState({ hasError: false });
  };

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div
          role="region"
          aria-label="Map unavailable"
          className="relative w-full min-h-[300px] flex flex-col items-center justify-center rounded-xl border border-surface-700/60 bg-surface-900/80 p-6 text-center"
        >
          <RefreshCw className="w-10 h-10 text-surface-400 mb-3" />
          <h3 className="text-lg font-semibold text-white mb-1">
            {this.props.fallbackTitle ?? 'Map engine unavailable'}
          </h3>
          <p className="text-sm text-surface-300 max-w-md mb-4">
            {this.props.fallbackMessage ??
              'Hardware-accelerated WebGL rendering is not available in this browser. The rest of the page remains fully usable.'}
          </p>
          <Button
            onClick={this.handleRetry}
            className="min-h-[44px] rounded-lg border border-primary-500/40 px-4 py-2 text-xs font-semibold uppercase tracking-wider text-primary-300 transition-colors hover:bg-primary-500/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            <RefreshCw className="w-3.5 h-3.5 mr-2" />
            Retry map
          </Button>
        </div>
      );
    }
    return this.props.children;
  }
}
