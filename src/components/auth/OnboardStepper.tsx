/**
 * ============================================================
 * FILE: src/components/auth/OnboardStepper.tsx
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
 * FILE: src/components/auth/OnboardStepper.tsx
 * PURPOSE:
 *   Renders the visual 3-step onboarding progress indicator
 *   (Authentication, Workspace Selection, Profile Finalization) that
 *   communicates the current onboarding phase to the user.
 *
 * RESPONSIBILITIES:
 *   - Display completed, active, and upcoming step states with animated indicators.
 *   - Connect step items with gradient connector lines on desktop layouts.
 *
 * ARCHITECTURE ROLE:
 *   Presentational header component inside the onboarding flow; purely
 *   driven by the currentStep prop from the parent wizard.
 *
 * KEY ELEMENTS:
 *   - OnboardStepper (exported React.FC) accepting currentStep: 1 | 2 | 3.
 *   - Static steps array with id, name, icon, and description.
 *
 * DEPENDENCIES:
 *   - motion/react (motion), lucide-react icons.
 *
 * DATA FLOW:
 *   Input:
 *     currentStep number prop.
 *   Output:
 *     Rendered stepper UI (no external side effects).
 *
 * CHANGE NOTES:
 *   - State is derived from currentStep; no internal mutable state.
 *
 * AI AGENT NOTES:
 *   - Step completion is inferred as currentStep > step.id; active as equality.
 * ============================================================
 */
import React from 'react';
import { motion } from 'motion/react';
import { KeyRound, Building2, UserCog, Check } from 'lucide-react';

interface OnboardStepperProps {
  currentStep: 1 | 2 | 3;
}

export const OnboardStepper: React.FC<OnboardStepperProps> = ({ currentStep }) => {
  const steps = [
    {
      id: 1,
      name: 'Authentication',
      icon: KeyRound,
      description: 'Account session verified',
    },
    {
      id: 2,
      name: 'Workspace Selection',
      icon: Building2,
      description: 'Bind municipal workspace',
    },
    {
      id: 3,
      name: 'Profile Finalization',
      icon: UserCog,
      description: 'Synchronize analyst preferences',
    },
  ];

  return (
    <div className="w-full bg-surface-950/40 border-b border-white/5 py-4.5 px-6 flex flex-col md:flex-row md:items-center justify-between gap-4 text-xs select-none" id="onboard-stepper-container">
      {steps.map((step, idx) => {
        const StepIcon = step.icon;
        const isCompleted = currentStep > step.id;
        const isActive = currentStep === step.id;
        const isUpcoming = currentStep < step.id;

        return (
          <React.Fragment key={step.id}>
            {/* Step Item */}
            <div className="flex items-center gap-3 flex-1">
              <div className="relative">
                {/* Visual Circle Indicator */}
                <motion.div
                  initial={false}
                  animate={{
                    backgroundColor: isCompleted 
                      ? 'rgba(16, 185, 129, 0.1)' 
                      : isActive 
                      ? 'rgba(16, 185, 129, 0.2)' 
                      : 'rgba(255, 255, 255, 0.03)',
                    borderColor: isCompleted 
                      ? '#10b981' 
                      : isActive 
                      ? '#10b981' 
                      : 'rgba(255, 255, 255, 0.08)',
                  }}
                  className={`w-9 h-9 rounded-xl border flex items-center justify-center transition-all ${
                    isActive ? 'shadow-[0_0_15px_rgba(16,185,129,0.25)]' : ''
                  }`}
                >
                  {isCompleted ? (
                    <motion.div
                      initial={{ scale: 0.5, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      transition={{ type: 'spring', stiffness: 200, damping: 15 }}
                    >
                      <Check className="w-4 h-4 text-emerald-400 font-bold" />
                    </motion.div>
                  ) : (
                    <StepIcon className={`w-4 h-4 ${
                      isActive ? 'text-emerald-400' : 'text-surface-500'
                    }`} />
                  )}
                </motion.div>

                {/* Pulsing indicator for active step */}
                {isActive && (
                  <span className="absolute -inset-0.5 rounded-xl bg-emerald-500/10 animate-ping -z-10" />
                )}
              </div>

              {/* Step Labels */}
              <div className="space-y-0.5">
                <span className={`text-[9.5px] uppercase font-black tracking-widest block ${
                  isActive ? 'text-emerald-400' : isCompleted ? 'text-surface-300' : 'text-surface-500'
                }`}>
                  {step.id}. {step.name}
                </span>
                <span className={`text-[8px] font-medium block leading-none ${
                  isActive ? 'text-surface-300' : 'text-surface-500'
                }`}>
                  {step.description}
                </span>
              </div>
            </div>

            {/* Step Connector Line */}
            {idx < steps.length - 1 && (
              <div className="hidden md:block h-[1px] w-8 xl:w-12 bg-gradient-to-r from-white/5 via-surface-800 to-white/5 shrink-0" />
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
};
