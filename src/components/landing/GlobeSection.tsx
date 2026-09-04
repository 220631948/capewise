/**
 * ============================================================
 * FILE: src/components/landing/GlobeSection.tsx
 * PURPOSE:
 *   Landing-page section pairing an interactive globe visualization with
 *   marketing copy about global coverage and the Cape Town primary node.
 *
 * RESPONSIBILITIES:
 *   - Embed the InteractiveGlobe component.
 *   - Render headline, description, and primary-node badge with animations.
 *
 * ARCHITECTURE ROLE:
 *   Marketing landing-page section.
 *
 * KEY ELEMENTS:
 *   - GlobeSection (exported React.FC).
 *
 * DEPENDENCIES:
 *   - ./InteractiveGlobe; motion/react (motion); lucide-react (Compass).
 *
 * DATA FLOW:
 *   Input:
 *     None (static content).
 *   Output:
 *     Rendered landing section embedding the interactive globe.
 *
 * CHANGE NOTES:
 *   - Presentational only; globe data is self-contained in InteractiveGlobe.
 *   - P1 token migration: emerald-500/400->state-success, white/5->surface-50/10, text-white->surface-50.
 *
 * AI AGENT NOTES:
 *   - No "use client" directive here; InteractiveGlobe handles client logic.
 *   - InteractiveGlobe auto-rotation pauses during pointer interaction; pause (do not remount) before any remount.
 *   - Use surface-*, primary-*, state-* tokens only; valid shades 50-950.
 * ============================================================
 */
import { InteractiveGlobe } from "./InteractiveGlobe";
import { motion } from "motion/react";
import { Compass } from "lucide-react";

export const GlobeSection = () => {
  return (
    <section className="py-32 px-6 relative z-10 pointer-events-none">
      <div className="max-w-7xl mx-auto flex flex-col lg:flex-row items-center gap-16 pointer-events-auto">
        <div className="flex-1 w-full max-w-xl mx-auto">
          <InteractiveGlobe />
        </div>
        
        <div className="flex-1 text-center lg:text-left">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.8 }}
          >
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-state-success/10 border border-state-success/20 text-state-success text-[10px] font-bold uppercase tracking-[0.3em] font-mono mb-6">
              <Compass className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Global Context</span>
            </div>
            
            <h2 className="text-4xl md:text-5xl font-bold tracking-tight text-surface-50 mb-6 font-display">
              Navigate the <span className="text-surface-500">World.</span>
            </h2>
            
            <p className="text-xl text-surface-400 mb-8 leading-relaxed font-light">
              Explore our comprehensive coverage map, centered around our operational hub in the Western Cape. Interact with the globe to view real-time data nodes.
            </p>
            
            <div className="flex flex-col sm:flex-row items-center lg:items-start gap-4">
               <div className="flex items-center gap-3 bg-surface-900/50 border border-surface-50/10 rounded-2xl px-6 py-4">
                 <div className="w-2 h-2 rounded-full bg-state-success animate-pulse" aria-hidden="true" />
                 <div className="text-left">
                   <div className="text-[10px] uppercase font-bold tracking-widest text-surface-500 font-mono">Primary Node</div>
                   <div className="text-sm font-bold text-surface-50">Cape Town HQ</div>
                 </div>
               </div>
            </div>
          </motion.div>
        </div>
      </div>
    </section>
  );
};
