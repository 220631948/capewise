/**
 * ============================================================
 * FILE: src/components/map/UnifiedMapContainer.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's components layer, contributing to overall system architecture.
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
 * FILE: src/components/map/UnifiedMapContainer.tsx
 * PURPOSE:
 *   High-performance layout wrapper providing a stable, resizable host
 *   container for MapLibre and Google Maps viewports without unnecessary
 *   child component re-creation or render churn.
 *
 * RESPONSIBILITIES:
 *   - Host children in a relative full-size, overflow-hidden div
 *   - Observe size changes with ResizeObserver and trigger onResize
 *   - Maintain zero render overhead on child WebGL / MapLibre canvas elements
 *
 * ARCHITECTURE ROLE:
 *   Mounted at the top of the map viewport tree in MapPage. Presentational host.
 *
 * KEY ELEMENTS:
 *   - UnifiedMapContainer (React.FC<UnifiedMapContainerProps>)
 *   - UnifiedMapContainerProps { children, className?, id?, onResize? }
 *
 * DEPENDENCIES:
 *   - react (React, FC, ReactNode, useEffect, useRef)
 *   - ResizeObserver (Browser API)
 *
 * DATA FLOW:
 *   Input:
 *     children + optional id / className / onResize callback.
 *   Output:
 *     Stable container layout DOM; onResize(dimensions) when bounding box changes.
 *
 * CHANGE NOTES:
 *   - Removed unneeded child cloning which previously caused MapLibre instance churn on every resize.
 *   - Min-height 300px prevents collapsed initial layout.
 *
 * AI AGENT NOTES:
 *   - Keep this container light and avoid injecting state that forces child canvas redraws.
 * ============================================================
 */
import React, { FC, ReactNode, useEffect, useRef } from 'react';

interface UnifiedMapContainerProps {
  children: ReactNode;
  className?: string;
  id?: string;
  onResize?: (dimensions: { width: number; height: number }) => void;
}

export const UnifiedMapContainer: FC<UnifiedMapContainerProps> = ({
  children,
  className = '',
  id,
  onResize,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!containerRef.current || !onResize) return;

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (!entry.contentRect) continue;
        const { width, height } = entry.contentRect;
        onResize({ width, height });
      }
    });

    resizeObserver.observe(containerRef.current);

    return () => {
      resizeObserver.disconnect();
    };
  }, [onResize]);

  return (
    <div 
      ref={containerRef} 
      id={id}
      className={`relative w-full h-full select-none overflow-hidden ${className}`}
      style={{ minHeight: '300px' }}
    >
      {children}
    </div>
  );
};
