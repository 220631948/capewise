/**
 * ============================================================
 * FILE: src/components/landing/SpatialMetricsStrip.tsx
 * PURPOSE:
 *   Animated spatial intelligence metrics strip replacing pricing.
 *
 * RESPONSIBILITIES:
 *   - Render 4 animated stat counters counting up on scroll
 *   - Render a horizontal animated ticker/marquee of spatial tech badges
 *   - Respect prefers-reduced-motion for animations
 *
 * ARCHITECTURE ROLE:
 *   Landing page section component.
 *
 * KEY ELEMENTS:
 *   - SpatialMetricsStrip (exported functional component)
 *
 * DEPENDENCIES:
 *   - react
 *   - motion/react (motion, useReducedMotion, useInView)
 *   - lucide-react (Layers, Database, Zap, Map)
 *   - @/components/landing/spatial/SpatialPrimitives (SpatialSectionHeader)
 *
 * CHANGE NOTES:
 *   - 2026-10-01: Created component to display animated spatial intelligence telemetry.
 * ============================================================
 */

import React, { useRef, useEffect, useState } from "react";
import { motion, useReducedMotion, useInView } from "motion/react";
import { Database, Layers, Zap, Map } from "lucide-react";
import { SpatialSectionHeader } from "@/components/landing/spatial/SpatialPrimitives";

interface StatProp {
  to: number;
  label: string;
  prefix?: string;
  suffix?: string;
  icon: React.ElementType;
  delay: number;
}

const CountUp = ({ to, label, prefix = "", suffix = "", icon: Icon, delay }: StatProp) => {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { once: true, amount: 0.5 });
  const reduceMotion = useReducedMotion();
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (!inView) return;
    if (reduceMotion) {
      setCount(to);
      return;
    }
    
    let animationFrameId: number;
    const duration = 2000;
    const startTime = performance.now();
    
    const step = (currentTime: number) => {
      const elapsed = currentTime - startTime;
      const progress = Math.min(elapsed / duration, 1);
      // easeOutExpo
      const ease = progress === 1 ? 1 : 1 - Math.pow(2, -10 * progress);
      setCount(Math.floor(ease * to));
      
      if (progress < 1) {
        animationFrameId = requestAnimationFrame(step);
      }
    };
    
    const timer = setTimeout(() => {
      animationFrameId = requestAnimationFrame(step);
    }, delay * 1000);
    
    return () => {
      clearTimeout(timer);
      if (animationFrameId) cancelAnimationFrame(animationFrameId);
    };
  }, [inView, to, reduceMotion, delay]);

  return (
    <motion.div
      ref={ref}
      initial={reduceMotion ? false : { opacity: 0, y: 24 }}
      animate={inView ? { opacity: 1, y: 0 } : { opacity: 0, y: 24 }}
      transition={{ delay, duration: 0.5 }}
      className="flex flex-col items-center justify-center p-8 bg-surface-950/80 backdrop-blur-xl border border-surface-800/50 rounded-3xl"
    >
      <div className="p-4 rounded-full bg-surface-900 border border-surface-800 mb-6">
        <Icon className="w-6 h-6 text-primary-400" aria-hidden="true" />
      </div>
      <div className="text-4xl sm:text-5xl font-display font-extrabold text-white mb-3">
        {prefix}{count}{suffix}
      </div>
      <div className="text-sm font-medium text-surface-400 text-center tracking-wide uppercase">
        {label}
      </div>
    </motion.div>
  );
};

export const SpatialMetricsStrip = () => {
  const reduceMotion = useReducedMotion();
  
  const stats = [
    { to: 340, suffix: "K+", label: "Properties Indexed", icon: Database },
    { to: 22, label: "GIS Data Layers", icon: Layers },
    { to: 2, prefix: "<", suffix: "s", label: "Spatial Query Response", icon: Zap },
    { to: 6, label: "Municipal Districts", icon: Map },
  ];

  const badges = [
    "MapLibre GL", "Turf.js", "EPSG:4326", "GeoJSON", 
    "PMTiles", "ArcGIS REST", "CoCT Open Data", "Sentinel-2 NDVI"
  ];

  return (
    <section className="relative z-10 w-full max-w-7xl mx-auto px-4 sm:px-6 py-24">
      <SpatialSectionHeader 
        eyebrow="Spatial Intelligence at Scale"
        id="spatial-metrics"
        title={
          <>
            Real-time urban intelligence across <span className="text-transparent bg-clip-text bg-gradient-to-r from-primary-400 to-primary-200">every Cape Town parcel.</span>
          </>
        }
      />
      
      <div className="mt-16 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
        {stats.map((stat, i) => (
          <CountUp
            key={i}
            {...stat}
            delay={i * 0.1}
          />
        ))}
      </div>

      <div className="mt-20 overflow-hidden relative py-6 bg-surface-950/80 backdrop-blur-xl border border-surface-800/50 rounded-2xl pointer-events-none">
        <div className={`flex gap-8 items-center px-4 ${reduceMotion ? 'flex-wrap justify-center' : 'animate-marquee w-fit'} whitespace-nowrap`}>
          {reduceMotion ? (
            badges.map((badge, i) => (
              <span key={i} className="inline-flex items-center px-4 py-2 rounded-full bg-surface-900 border border-surface-700 text-sm font-medium text-surface-300">
                {badge}
              </span>
            ))
          ) : (
            [...badges, ...badges].map((badge, i) => (
              <span key={i} className="inline-flex items-center px-4 py-2 rounded-full bg-surface-900 border border-surface-700 text-sm font-medium text-surface-300">
                {badge}
              </span>
            ))
          )}
        </div>
        
        <style dangerouslySetInnerHTML={{__html: `
          @keyframes marquee {
            0% { transform: translateX(0); }
            100% { transform: translateX(-50%); }
          }
          .animate-marquee {
            animation: marquee 30s linear infinite;
          }
        `}} />
      </div>
    </section>
  );
};
