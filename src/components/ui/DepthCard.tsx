/**
 * ============================================================
 * FILE: src/components/ui/DepthCard.tsx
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
 * FILE: src/components/ui/DepthCard.tsx
 * PURPOSE:
 *   Mouse-reactive 3D card that tilts toward the cursor to create a
 *   depth/perspective effect while respecting reduced-motion and
 *   small-screen preferences.
 *
 * RESPONSIBILITIES:
 *   - Track cursor position and convert to tilt rotation via motion values
 *   - Apply spring smoothing and 3D perspective transform
 *   - Disable tilt for reduced-motion users and screens under 768px
 *
 * ARCHITECTURE ROLE:
 *   Decorative presentational component for hero/marketing surfaces.
 *
 * KEY ELEMENTS:
 *   - DepthCard component
 *   - DepthCardProps interface (children, className)
 *
 * DEPENDENCIES:
 *   - motion/react (motion, useMotionValue, useSpring, useTransform)
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     children + className
 *   Output:
 *     motion.div with rotateX/rotateY driven by mouse position
 *
 * CHANGE NOTES:
 *   - Uses prefers-reduced-motion and matchMedia width guard
 *
 * AI AGENT NOTES:
 *   - Tilt ranges are ±7.5deg; keep consistent with TiltCard
 * ============================================================
 */
import React from 'react';
import { motion, useMotionValue, useSpring, useTransform } from 'motion/react';
import { cn } from '@/lib/utils';

interface DepthCardProps {
  children: React.ReactNode;
  className?: string;
}

export const DepthCard: React.FC<DepthCardProps> = ({ children, className }) => {
  const x = useMotionValue(0);
  const y = useMotionValue(0);

  const mouseXSpring = useSpring(x, { stiffness: 300, damping: 30 });
  const mouseYSpring = useSpring(y, { stiffness: 300, damping: 30 });

  const rotateX = useTransform(mouseYSpring, [-0.5, 0.5], ['7.5deg', '-7.5deg']);
  const rotateY = useTransform(mouseXSpring, [-0.5, 0.5], ['-7.5deg', '7.5deg']);

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const width = rect.width;
    const height = rect.height;
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;
    
    const xPct = mouseX / width - 0.5;
    const yPct = mouseY / height - 0.5;
    
    // Check if it's not reduced motion or mobile
    if (window.matchMedia('(prefers-reduced-motion: no-preference)').matches && window.innerWidth >= 768) {
      x.set(xPct);
      y.set(yPct);
    }
  };

  const handleMouseLeave = () => {
    x.set(0);
    y.set(0);
  };

  return (
    <motion.div
      style={{
        perspective: 1000,
        rotateX,
        rotateY,
        transformStyle: 'preserve-3d',
      }}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      className={cn(
        "relative rounded-xl border border-surface-200/50 bg-surface-50/80 backdrop-blur-md shadow-xl overflow-hidden",
        className
      )}
    >
      <div 
        style={{ transform: 'translateZ(30px)' }}
        className="w-full h-full"
      >
        {children}
      </div>
    </motion.div>
  );
};
