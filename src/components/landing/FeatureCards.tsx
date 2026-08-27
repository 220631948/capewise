/**
 * ============================================================
 * FILE: src/components/landing/FeatureCards.tsx
 * PURPOSE:
 *   Landing-page feature grid that showcases six core CapeWise product
 *   capabilities (WebGL maps, AI verification, tenant workspaces,
 *   predictive analytics, encryption, state management).
 *
 * RESPONSIBILITIES:
 *   - Render the animated feature card grid from a static FEATURES array.
 *   - Provide scroll-triggered entrance and hover animations.
 *
 * ARCHITECTURE ROLE:
 *   Marketing landing-page section.
 *
 * KEY ELEMENTS:
 *   - FeatureCards (exported React.FC).
 *   - FEATURES static array (icon, title, desc per item).
 *
 * DEPENDENCIES:
 *   - motion/react (motion); lucide-react icons.
 *
 * DATA FLOW:
 *   Input:
 *     None (static content).
 *   Output:
 *     Rendered landing section.
 *
 * CHANGE NOTES:
 *   - Fully static; copy and icons are hard-coded.
 *
 * AI AGENT NOTES:
 *   - Presentational; no state or data fetching.
 * ============================================================
 */
import React from 'react';
import { motion } from 'motion/react';
import { 
  Map, 
  Search, 
  ShieldAlert, 
  TrendingUp, 
  Save, 
  LayoutDashboard 
} from 'lucide-react';

const FEATURES = [
  {
    icon: Map,
    title: "Interactive WebGL Maps",
    desc: "Navigate Cape Town's spatial layers smoothly with 3D terrain and dynamic vector tile rendering",
  },
  {
    icon: Search,
    title: "AI OSINT Verification",
    desc: "Automated verification of locations and metadata utilizing AI-driven spatial validation",
  },
  {
    icon: LayoutDashboard,
    title: "Tenant Workspaces",
    desc: "Secure, isolated environments for organisations with fine-grained RBAC and custom data",
  },
  {
    icon: TrendingUp,
    title: "Predictive Analytics",
    desc: "Understand spatial patterns and trends with charting and temporal analysis tools",
  },
  {
    icon: ShieldAlert,
    title: "Bit-Level Encryption",
    desc: "Impersonation controls, custom tokens, and Zero-Trust architecture integrated throughout",
  },
  {
    icon: Save,
    title: "State Management",
    desc: "Seamlessly save drawing layers, custom geometries, annotations, and layer preferences",
  }
];

export const FeatureCards = () => {
  return (
    <section className="py-24 sm:py-32 px-4 sm:px-6 relative z-10">
      <div className="max-w-7xl mx-auto">
        <div className="mb-16 sm:mb-20 text-center max-w-2xl mx-auto">
          <h2 className="text-3xl sm:text-4xl md:text-5xl font-bold tracking-tight text-white mb-4 font-display">
            The power of <span className="text-surface-500">Cape Town's data.</span>
          </h2>
          <p className="text-base sm:text-lg text-surface-400 font-light leading-relaxed">
            A comprehensive suite of spatial tools designed for speed, accuracy, and professional spatial intelligence.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 sm:gap-8">
          {FEATURES.map((feature, i) => (
            <motion.div
              key={feature.title}
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: "-50px" }}
              transition={{ delay: i * 0.1, duration: 0.5 }}
              whileHover={{ y: -6 }}
              className="group bg-white/5 border border-white/10 p-8 sm:p-10 rounded-2xl backdrop-blur-sm transition-all duration-300 hover:bg-white/10 hover:shadow-2xl shadow-xl focus-within:ring-2 focus-within:ring-primary-400"
              tabIndex={0}
            >
              <div className="text-primary-400 mb-5 sm:mb-6 group-hover:text-primary-300 transition-colors">
                <feature.icon className="w-8 h-8 sm:w-8 sm:h-8" strokeWidth={1.5} />
              </div>
              <h3 className="text-lg sm:text-xl font-bold text-white mb-2 tracking-tight">
                {feature.title}
              </h3>
              <p className="text-white/70 leading-relaxed font-light text-sm sm:text-base">
                {feature.desc}
              </p>
            </motion.div>
          ))}
        </div>
      </div>
    </section>
  );
};
