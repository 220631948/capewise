/**
 * ============================================================
 * FILE: src/components/map/UnifiedMapContainer.tsx
 * PURPOSE:
 *   Layout wrapper that gives map children a stable, resizable host
 *   element. It watches the container's size with a ResizeObserver,
 *   reports new dimensions through onResize, and injects a
 *   containerDimensions prop into composite children so overlays/views
 *   can react to canvas size changes without their own observers.
 *
 * RESPONSIBILITIES:
 *   - Host children in a relative full-size, overflow-hidden div
 *   - Observe size changes and call onResize + local state
 *   - Inject containerDimensions into React elements (not string hosts)
 *   - Assign stable fallback keys to children to avoid update collisions
 *
 * ARCHITECTURE ROLE:
 *   Mounted at the top of the map viewport tree (CoreMapViewer / map page
 *   layout). Any child that needs the current canvas size reads the
 *   injected containerDimensions prop. Purely presentational host.
 *
 * KEY ELEMENTS:
 *   - UnifiedMapContainer (exported React.FC<UnifiedMapContainerProps>)
 *   - UnifiedMapContainerProps { children, className?, id?, onResize? }
 *
 * DEPENDENCIES:
 *   - react (React, FC, ReactNode, useEffect, useRef, useState)
 *   - ResizeObserver (browser API)
 *
 * DATA FLOW:
 *   Input:
 *     children + optional id / className / onResize.
 *   Output:
 *     children cloned with a stable key + containerDimensions; onResize
 *     (dimensions) when the box changes.
 *
 * CHANGE NOTES:
 *   - containerDimensions is only injected for composite types (typeof
 *     child.type !== 'string'); DOM elements pass through untouched.
 *   - Min-height 300px guards against a zero-height mount.
 *   - Re-observes when the onResize identity changes.
 *
 * AI AGENT NOTES:
 *   - Cloning children re-creates them; keep child types stable.
 *   - Do not add layout logic here beyond the host container.
 * ============================================================
 */
import React, { FC, ReactNode, useEffect, useRef, useState } from 'react';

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
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });

  useEffect(() => {
    if (!containerRef.current) return;

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (!entry.contentRect) continue;
        const { width, height } = entry.contentRect;
        const newDimensions = { width, height };
        setDimensions(newDimensions);
        if (onResize) {
          onResize(newDimensions);
        }
      }
    });

    resizeObserver.observe(containerRef.current);

    return () => {
      resizeObserver.disconnect();
    };
  }, [onResize]);

  // Ensures we have unique keys or stable render keys for children to eliminate update collisions
  const renderChildren = () => {
    return React.Children.map(children, (child, index) => {
      if (React.isValidElement(child)) {
        const childKey = child.key || `unified-map-element-${index}`;
        return React.cloneElement(child, {
          key: childKey,
          ...(typeof child.type !== 'string' ? { containerDimensions: dimensions } : {})
        } as any);
      }
      return child;
    });
  };

  return (
    <div 
      ref={containerRef} 
      id={id}
      className={`relative w-full h-full select-none overflow-hidden ${className}`}
      style={{ minHeight: '300px' }}
    >
      {renderChildren()}
    </div>
  );
};
