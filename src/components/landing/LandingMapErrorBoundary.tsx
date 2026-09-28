/**
 * ============================================================
 * FILE: src/components/landing/LandingMapErrorBoundary.tsx
 * PURPOSE:
 *   Localized React Error Boundary for landing-page map widgets
 *   (TerrainHeroMap, LandingMiniMap, SpatialStoryMap). Ensures that
 *   devices with disabled hardware acceleration, WebGL context failures,
 *   or memory pressure fallback gracefully to static vector/SVG scenes
 *   without crashing navigation, hero copy, or value propositions.
 * ============================================================
 */

import { Component, ErrorInfo, ReactNode } from "react";

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
  name?: string;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class LandingMapErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.warn(
      `[LandingMapErrorBoundary${this.props.name ? `:${this.props.name}` : ""}] Map widget caught error, switching to fallback:`,
      error,
      errorInfo
    );
  }

  public render() {
    if (this.state.hasError) {
      return this.props.fallback ?? null;
    }
    return this.props.children;
  }
}

export default LandingMapErrorBoundary;
