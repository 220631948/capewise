import React, { useState, useEffect, useRef } from 'react';

interface ObservedChartContainerProps {
  children: (width: number, height: number) => React.ReactNode;
  defaultHeight?: number;
  className?: string;
}

export const ObservedChartContainer: React.FC<ObservedChartContainerProps> = ({
  children,
  defaultHeight = 250,
  className = ""
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [dimensions, setDimensions] = useState<{ width: number; height: number } | null>(null);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;

    const resizeObserver = new ResizeObserver((entries) => {
      if (!entries || entries.length === 0) return;
      const entry = entries[0];
      const { width, height } = entry.contentRect;
      
      // Fallback if contentRect is zero but element has layout bounds
      const observedWidth = width > 0 ? width : (element.getBoundingClientRect().width || element.clientWidth);
      const observedHeight = height > 0 ? height : (element.getBoundingClientRect().height || element.clientHeight || defaultHeight);
      
      if (observedWidth > 0 && observedHeight > 0) {
        setDimensions({ width: Math.floor(observedWidth), height: Math.floor(observedHeight) });
      }
    });

    resizeObserver.observe(element);

    // Measure bounding client rect immediately as fallback
    const rect = element.getBoundingClientRect();
    const initWidth = rect.width || element.clientWidth;
    const initHeight = rect.height || element.clientHeight || defaultHeight;
    if (initWidth > 0 && initHeight > 0) {
      setDimensions({ width: Math.floor(initWidth), height: Math.floor(initHeight) });
    }

    return () => {
      resizeObserver.unobserve(element);
      resizeObserver.disconnect();
    };
  }, [defaultHeight]);

  return (
    <div ref={containerRef} className={`w-full h-full relative ${className}`}>
      {dimensions && dimensions.width > 0 && dimensions.height > 0 ? (
        children(dimensions.width, dimensions.height)
      ) : (
        <div className="flex items-center justify-center w-full h-full text-xs text-surface-400 font-mono animate-pulse">
          Recalculating canvas geometry...
        </div>
      )}
    </div>
  );
};
