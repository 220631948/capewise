/**
 * ============================================================
 * FILE: src/components/landing/WorkflowSection.tsx
 * PURPOSE:
 *   Landing-page "How it works" section presenting a 5-step onboarding
 *   workflow (Provision Tenant, Assign Roles, Secure Impersonation,
 *   Automated OSINT, Collaborate) as a numbered timeline.
 *
 * RESPONSIBILITIES:
 *   - Render the workflow headline and step timeline.
 *   - Animate step cards into view on scroll.
 *
 * ARCHITECTURE ROLE:
 *   Marketing landing-page section.
 *
 * KEY ELEMENTS:
 *   - WorkflowSection (exported React.FC).
 *   - STEPS static array (icon, title, desc per step).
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
 *   - Presentational; step copy is hard-coded.
 *
 * AI AGENT NOTES:
 *   - No state or data logic.
 * ============================================================
 */
import React from 'react';
import { motion } from 'motion/react';
import { ShieldCheck, Database, Key, CheckCircle, Share } from 'lucide-react';

const STEPS = [
  { icon: Database, title: "Provision Tenant", desc: "Create an isolated workspace for your organisation's spatial data." },
  { icon: Key, title: "Assign Roles", desc: "Define access control limits using robust bit-level encryption schemas." },
  { icon: ShieldCheck, title: "Secure Impersonation", desc: "Administrators log in as users without sharing credentials, strictly audited by cloud functions." },
  { icon: CheckCircle, title: "Automated OSINT", desc: "Upload raw points, allowing our AI agent to parse and cross-reference them securely." },
  { icon: Share, title: "Collaborate", desc: "Share vector maps inside your tenant with enforced data sovereignty." },
];

export const WorkflowSection = () => {
  return (
    <section className="py-24 sm:py-32 px-4 sm:px-6 relative z-10">
      <div className="max-w-7xl mx-auto">
        <div className="mb-12 sm:mb-16 text-center">
           <h2 className="text-2xl sm:text-3xl md:text-4xl lg:text-5xl font-bold tracking-tight text-white mb-4">
             How it works
           </h2>
        </div>

        <div className="flex flex-col gap-4 sm:gap-6 max-w-4xl mx-auto relative before:absolute before:inset-y-0 before:left-[39px] before:w-px before:bg-white/10 md:before:hidden">
           {STEPS.map((step, i) => (
             <motion.div
               key={step.title}
               initial={{ opacity: 0, x: -20 }}
               whileInView={{ opacity: 1, x: 0 }}
               viewport={{ once: true, margin: "-50px" }}
               transition={{ delay: i * 0.15, duration: 0.5 }}
               className="relative grid grid-cols-[80px_1fr] md:grid-cols-1 md:flex md:flex-col items-start md:items-center gap-4 sm:gap-6 bg-white/5 border border-white/10 p-4 sm:p-6 rounded-2xl backdrop-blur-sm"
             >
               <div className="w-16 h-16 shrink-0 md:mb-4 rounded-full bg-surface-900 border border-white/10 flex items-center justify-center shadow-xl relative z-10">
                  <span className="absolute -top-2 -left-2 w-6 h-6 bg-primary-500 rounded-full flex items-center justify-center text-xs font-bold text-white">
                    {i + 1}
                  </span>
                  <step.icon className="w-7 h-7 text-primary-400 md:w-5 md:h-5" strokeWidth={1.5} />
               </div>
               <div className="md:text-center pt-2 md:pt-0">
                 <h4 className="text-base sm:text-lg font-bold text-white mb-1.5">
                   {step.title}
                 </h4>
                 <p className="text-xs sm:text-sm text-white/60 leading-relaxed">
                   {step.desc}
                 </p>
               </div>
             </motion.div>
           ))}
        </div>
      </div>
    </section>
  );
};

