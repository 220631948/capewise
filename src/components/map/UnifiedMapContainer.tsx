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
