/**
 * ============================================================
 * FILE: src/components/landing/InteractiveGlobe.tsx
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
 * FILE: src/components/landing/InteractiveGlobe.tsx
 * PURPOSE:
 *   Interactive 3D globe (powered by cobe) centered on Cape Town that
 *   auto-rotates and can be dragged via pointer/touch events to change
 *   viewing angles.
 *
 * RESPONSIBILITIES:
 *   - Initialize and destroy the cobe globe instance.
 *   - Center the globe on Cape Town coordinates (-33.9249, 18.4241) with a marker.
 *   - Handle pointer/touch drag with spring-smoothed rotation and theta clamping.
 *
 * ARCHITECTURE ROLE:
 *   Landing-page visual element embedded by GlobeSection.
 *
 * KEY ELEMENTS:
 *   - InteractiveGlobe (exported React.FC).
 *   - cobe onRender callback with auto-rotation and interaction logic.
 *   - @react-spring/web rotation spring (r).
 *
 * DEPENDENCIES:
 *   - cobe (createGlobe); @react-spring/web (useSpring).
 *
 * DATA FLOW:
 *   Input:
 *     Pointer/touch events.
 *   Output:
 *     Canvas-rendered rotating globe.
 *
 * CHANGE NOTES:
 *   - Uses @ts-expect-error for cobe onRender typing.
 *   - Theta clamped to [-PI/2, PI/2] to prevent flipping.
 *   - Switched to @react-spring/web for targeted web-only bundle.
 *
 * AI AGENT NOTES:
 *   - Auto-rotation pauses while the pointer is interacting.
 * ============================================================
 */
import { useEffect, useRef } from 'react';
import createGlobe from 'cobe';
import { useSpring } from '@react-spring/web';

export const InteractiveGlobe = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pointerInteracting = useRef<{ x: number, y: number } | null>(null);
  const pointerInteractionMovement = useRef({ x: 0, y: 0 });
  const [{ r }, api] = useSpring(() => ({
    r: [0, 0],
    config: {
      mass: 1,
      tension: 280,
      friction: 40,
      precision: 0.001,
    },
  }));

  useEffect(() => {
    // Correct angle calculation for cobe to center on Cape Town
    const lat = -33.9249;
    const lon = 18.4241;
    const centerPhi = Math.PI - ((lon * Math.PI) / 180 - Math.PI / 2);
    const centerTheta = (lat * Math.PI) / 180;
    
    let width = 0;
    let currentPhi = centerPhi;
    const currentTheta = centerTheta;

    const onResize = () => {
      if (canvasRef.current) {
        width = canvasRef.current.offsetWidth;
      }
    };
    window.addEventListener('resize', onResize);
    onResize();

    if (!canvasRef.current) return;

    const globe = createGlobe(canvasRef.current, {
      devicePixelRatio: 2,
      width: width * 2,
      height: width * 2,
      phi: currentPhi,
      theta: currentTheta, 
      dark: 1,
      diffuse: 1.2,
      mapSamples: 24000,
      mapBrightness: 4,
      baseColor: [0.1, 0.1, 0.2], 
      markerColor: [0.1, 0.8, 0.5], 
      glowColor: [0.2, 0.2, 0.4],
      markers: [
        { location: [-33.9249, 18.4241], size: 0.15 } // Cape Town
      ],
      // @ts-expect-error - Handling cobe typing where onRender might be missing in some TS versions
      onRender: (state: any) => {
        if (!pointerInteracting.current) {
          // Subtle auto-rotation
          currentPhi -= 0.003;
        }
        const [rx, ry] = r.get();
        state.phi = currentPhi + rx;
        
        // Clamp Theta to prevent flipping over
        const nextTheta = currentTheta + ry;
        state.theta = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, nextTheta));
        
        state.width = width * 2;
        state.height = width * 2;
      },
    });

    return () => {
      globe.destroy();
      window.removeEventListener('resize', onResize);
    };
  }, []);

  return (
    <div className="w-full flex justify-center items-center overflow-visible">
      <div className="w-full max-w-[600px] aspect-square relative cursor-grab active:cursor-grabbing scale-125 sm:scale-150 origin-center transition-transform duration-1000">
        <canvas
          ref={canvasRef}
          className="w-full h-full rounded-full"
          onPointerDown={(e) => {
            pointerInteracting.current = {
              x: e.clientX - pointerInteractionMovement.current.x,
              y: e.clientY - pointerInteractionMovement.current.y
            };
            canvasRef.current!.style.cursor = 'grabbing';
          }}
          onPointerUp={() => {
            pointerInteracting.current = null;
            canvasRef.current!.style.cursor = 'grab';
          }}
          onPointerOut={() => {
            pointerInteracting.current = null;
            canvasRef.current!.style.cursor = 'grab';
          }}
          onMouseMove={(e) => {
            if (pointerInteracting.current) {
              const deltaX = e.clientX - pointerInteracting.current.x;
              const deltaY = e.clientY - pointerInteracting.current.y;
              pointerInteractionMovement.current = { x: deltaX, y: deltaY };
              api.start({
                r: [deltaX / 100, deltaY / 100],
              });
            }
          }}
          onTouchMove={(e) => {
            if (pointerInteracting.current && e.touches[0]) {
              const deltaX = e.touches[0].clientX - pointerInteracting.current.x;
              const deltaY = e.touches[0].clientY - pointerInteracting.current.y;
              pointerInteractionMovement.current = { x: deltaX, y: deltaY };
              api.start({
                r: [deltaX / 100, deltaY / 100],
              });
            }
          }}
        />
        <div className="absolute inset-0 pointer-events-none rounded-full shadow-[inset_0_0_100px_rgba(0,0,0,0.8)]" />
      </div>
    </div>
  );
};
