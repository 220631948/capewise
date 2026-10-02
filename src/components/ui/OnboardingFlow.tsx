/**
 * ============================================================
 * FILE: src/components/ui/OnboardingFlow.tsx
 * PURPOSE:
 *   Multi-step onboarding modal that introduces new users to the
 *   CapeWise GIS platform, its core capabilities, and access modes
 *   (guest exploration vs. sign-in).
 *
 * RESPONSIBILITIES:
 *   - Present a 3-step welcome/features/access onboarding sequence
 *   - Support step navigation with progress indicators and animated transitions
 *   - Offer guest exploration and sign-in entry points
 *   - Register as the 'onboarding-flow' MODAL band member and answer Escape
 *
 * ARCHITECTURE ROLE:
 *   Onboarding UX overlay; a richer alternative to the GuidedTour. Controlled
 *   externally (isOpen/onClose) but self-reports occupancy to the overlay
 *   registry so transient map surfaces yield while it is up.
 *
 * KEY ELEMENTS:
 *   - OnboardingFlow component
 *   - OnboardingFlowProps interface (isOpen, onClose, onStartExploration)
 *   - Internal STEPS array with per-step content/features
 *
 * DEPENDENCIES:
 *   - motion/react (motion, AnimatePresence)
 *   - lucide-react (Map, ShieldCheck, Building, BarChart3, Layers, etc.)
 *   - @/components/ui/Button
 *   - react-router (Link)
 *   - useOverlayRegistry from @/store/overlayRegistryStore
 *   - ESCAPE_PRIORITY / useEscapeLayer from the workspace Escape dispatcher
 *
 * DATA FLOW:
 *   Input:
 *     isOpen/onClose/onStartExploration props
 *   Output:
 *     Animated onboarding dialog; may navigate to /auth/signin; writes
 *     'onboarding-flow' open/closed into the overlay registry
 *
 * CHANGE NOTES:
 *   - Returns null when closed; modal is controlled externally
 *   - 2026-09-04: Added aria-label="Close onboarding" to the X close button
 *     and aria-hidden="true" to the icon to fix Lighthouse button-name audit.
 *   - 2026-10-02: Adopted into the MODAL exclusive band — z-50 → z-modal,
 *     role="dialog" + aria-modal + aria-labelledby on the step title, Escape
 *     dismissal via the shared dispatcher, registry reporting.
 *
 * AI AGENT NOTES:
 *   - Edit the STEPS array to change onboarding content
 *   - All icon-only buttons MUST carry an aria-label for accessibility
 *   - Its id must stay in MODAL_SURFACE_IDS (workspaceGeometry) for the
 *     'modal' yield alias to fire; hooks must run before the `!isOpen` return
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Map,
  ShieldCheck,
  Building,
  BarChart3,
  Layers,
  ArrowRight,
  CheckCircle2,
  Sparkles,
  X,
  Compass,
  FileSpreadsheet,
  Lock,
  Search
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Link } from 'react-router';
import { useOverlayRegistry } from '@/store/overlayRegistryStore';
import { ESCAPE_PRIORITY, useEscapeLayer } from '@/components/map/workspace/useWorkspaceEscapeDispatcher';

interface OnboardingFlowProps {
  isOpen: boolean;
  onClose: () => void;
  onStartExploration?: () => void;
}

export const OnboardingFlow: React.FC<OnboardingFlowProps> = ({
  isOpen,
  onClose,
  onStartExploration
}) => {
  const [currentStep, setCurrentStep] = useState(0);
  const setSurfaceOpen = useOverlayRegistry((s) => s.setSurfaceOpen);

  useEffect(() => {
    if (!isOpen) return;
    setSurfaceOpen('onboarding-flow', true);
    return () => setSurfaceOpen('onboarding-flow', false);
  }, [isOpen, setSurfaceOpen]);

  useEscapeLayer('onboarding-flow', ESCAPE_PRIORITY.modal, onClose, isOpen);

  const STEPS = [
    {
      id: 'welcome',
      title: 'Welcome to CapeWise GIS',
      subtitle: 'Cape Town Urban Property Intelligence Platform',
      description: 'Enterprise spatial analytics, statutory valuation rolls, zoning scheme inspection, and real-time GIS buffer tools designed for the City of Cape Town and Western Cape property ecosystem.',
      badge: 'Version 3.4 • CoCT Open Data Connected',
      icon: Map,
      accentColor: 'from-sky-500 to-cyan-500'
    },
    {
      id: 'features',
      title: 'Core Capabilities & Intelligence Services',
      subtitle: 'What you can achieve with CapeWise',
      features: [
        {
          icon: Building,
          title: 'Cadastral & Erf Lookup',
          desc: 'Instant Erf boundary search, postal area code navigation, and official CoCT property ID mapping.'
        },
        {
          icon: FileSpreadsheet,
          title: 'Statutory Valuation & Rates',
          desc: 'CoCT General Valuation (GV) tariffs, sliding-scale municipal rates, water/refuse utility estimates.'
        },
        {
          icon: Layers,
          title: 'Spatial Buffer & Zoning',
          desc: 'Compute radius buffers around parcels, audit land use schemes (MU, GR, SR1), and check flood risks.'
        },
        {
          icon: BarChart3,
          title: 'Comparable Sales Models (CMA)',
          desc: 'Historical transaction records, automated valuation model (AVM) estimates, and market trend visualizers.'
        }
      ],
      icon: Sparkles,
      accentColor: 'from-cyan-500 to-teal-500'
    },
    {
      id: 'access',
      title: 'Choose Your Exploration Mode',
      subtitle: 'Public Guest Exploration or Verified Analyst Sign In',
      description: 'You can explore public cadastral layers, municipal area codes, and spatial tools immediately, or sign in to unlock custom layer imports, saved drawing workspaces, and export tools.',
      badge: 'Multi-Tenant Security Architecture',
      icon: ShieldCheck,
      accentColor: 'from-emerald-500 to-cyan-500'
    }
  ];

  if (!isOpen) return null;

  const step = STEPS[currentStep];

  return (
    <AnimatePresence>
      <div
        className="fixed inset-0 z-modal flex items-center justify-center p-4 bg-surface-950/80 backdrop-blur-md"
        data-overlay-modal-lock="true"
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 20 }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="onboarding-flow-title"
          className="relative w-full max-w-2xl rounded-3xl bg-surface-900 border border-surface-700/80 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        >
          {/* Header Ambient Glow Banner */}
          <div className={`h-28 bg-gradient-to-r ${step.accentColor} p-6 flex items-end justify-between relative overflow-hidden`}>
            {/* Background grid lines effect */}
            <div className="absolute inset-0 opacity-20 bg-[radial-gradient(#fff_1px,transparent_1px)] [background-size:16px_16px]" />
            <div className="relative z-10 flex items-center gap-3">
              <div className="p-2.5 rounded-2xl bg-surface-950/40 backdrop-blur-md text-white border border-white/20">
                <step.icon className="w-6 h-6" />
              </div>
              <div>
                <span className="text-[10px] uppercase tracking-widest font-semibold text-white/80 bg-surface-950/30 px-2.5 py-0.5 rounded-full border border-white/10">
                  {step.badge || `Step ${currentStep + 1} of ${STEPS.length}`}
                </span>
                <h3 id="onboarding-flow-title" className="text-xl font-bold text-white mt-0.5">{step.title}</h3>
              </div>
            </div>

            <button
              onClick={onClose}
              aria-label="Close onboarding"
              className="relative z-10 p-2 rounded-full bg-surface-950/30 hover:bg-surface-950/60 text-white/80 hover:text-white transition-colors"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>

          {/* Body Content */}
          <div className="p-6 md:p-8 flex-1 overflow-y-auto space-y-6 text-surface-200">
            {step.id === 'welcome' && (
              <div className="space-y-4">
                <div className="text-sm font-medium text-cyan-400">{step.subtitle}</div>
                <p className="text-base text-surface-300 leading-relaxed font-light">
                  {step.description}
                </p>

                {/* Aesthetic Hero Preview Card */}
                <div className="p-5 rounded-2xl bg-surface-950/60 border border-surface-800 space-y-3">
                  <div className="flex items-center justify-between text-xs text-surface-400">
                    <span className="flex items-center gap-1.5"><Compass className="w-4 h-4 text-cyan-400" /> EPSG:4326 / EPSG:3857 Standardized</span>
                    <span className="text-emerald-400 font-mono text-[11px]">CoCT GIS Active</span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="p-2.5 rounded-xl bg-surface-900 border border-surface-800">
                      <div className="text-lg font-bold text-white">850K+</div>
                      <div className="text-[10px] text-surface-400">CoCT Parcels</div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-surface-900 border border-surface-800">
                      <div className="text-lg font-bold text-cyan-400">2023 GV</div>
                      <div className="text-[10px] text-surface-400">Valuation Roll</div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-surface-900 border border-surface-800">
                      <div className="text-lg font-bold text-rose-400">100%</div>
                      <div className="text-[10px] text-surface-400">Spatial Accuracy</div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {step.id === 'features' && (
              <div className="space-y-4">
                <div className="text-sm font-medium text-cyan-400">{step.subtitle}</div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {step.features?.map((feat, i) => (
                    <div key={i} className="p-4 rounded-2xl bg-surface-950/50 border border-surface-800 hover:border-surface-700 transition-all flex items-start gap-3">
                      <div className="p-2 rounded-xl bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 shrink-0 mt-0.5">
                        <feat.icon className="w-4 h-4" />
                      </div>
                      <div>
                        <h4 className="text-sm font-semibold text-white mb-0.5">{feat.title}</h4>
                        <p className="text-xs text-surface-400 leading-normal">{feat.desc}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {step.id === 'access' && (
              <div className="space-y-5">
                <div className="text-sm font-medium text-cyan-400">{step.subtitle}</div>
                <p className="text-sm text-surface-300 leading-relaxed font-light">
                  {step.description}
                </p>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                  <div className="p-5 rounded-2xl bg-surface-950/80 border border-cyan-500/30 flex flex-col justify-between space-y-4">
                    <div>
                      <div className="flex items-center gap-2 text-cyan-400 text-xs font-semibold uppercase tracking-wider mb-1">
                        <Search className="w-4 h-4" /> Guest Exploration
                      </div>
                      <h4 className="text-base font-bold text-white">Public Map Access</h4>
                      <p className="text-xs text-surface-400 mt-1">
                        Explore Cape Town cadastral boundaries, Erf search, valuation heatmaps, and measuring tools right away.
                      </p>
                    </div>
                    <Button
                      onClick={() => {
                        onClose();
                        onStartExploration?.();
                      }}
                      className="w-full bg-cyan-500 hover:bg-cyan-400 text-surface-950 font-semibold rounded-xl"
                    >
                      Explore Public Features
                    </Button>
                  </div>

                  <div className="p-5 rounded-2xl bg-surface-950/80 border border-emerald-500/30 flex flex-col justify-between space-y-4">
                    <div>
                      <div className="flex items-center gap-2 text-emerald-400 text-xs font-semibold uppercase tracking-wider mb-1">
                        <Lock className="w-4 h-4" /> Full Analyst Account
                      </div>
                      <h4 className="text-base font-bold text-white">Sign In / Register</h4>
                      <p className="text-xs text-surface-400 mt-1">
                        Save custom project workspaces, export GeoJSON reports, and access tenant team collaboration tools.
                      </p>
                    </div>
                    <Button
                      asChild
                      variant="outline"
                      className="w-full border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10 font-semibold rounded-xl"
                    >
                      <Link to="/auth/signin">Sign In to Account</Link>
                    </Button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Footer Controls */}
          <div className="p-5 bg-surface-950 border-t border-surface-800 flex items-center justify-between">
            {/* Step Indicators */}
            <div className="flex items-center gap-1.5">
              {STEPS.map((_, idx) => (
                <button
                  key={idx}
                  onClick={() => setCurrentStep(idx)}
                  className={`h-2 rounded-full transition-all ${
                    idx === currentStep ? 'w-6 bg-cyan-400' : 'w-2 bg-surface-700 hover:bg-surface-600'
                  }`}
                  aria-label={`Go to step ${idx + 1}`}
                />
              ))}
            </div>

            {/* Navigation Buttons */}
            <div className="flex items-center gap-3">
              {currentStep > 0 && (
                <Button
                  variant="ghost"
                  onClick={() => setCurrentStep(currentStep - 1)}
                  className="text-surface-400 hover:text-white"
                >
                  Back
                </Button>
              )}

              {currentStep < STEPS.length - 1 ? (
                <Button
                  onClick={() => setCurrentStep(currentStep + 1)}
                  className="bg-cyan-500 hover:bg-cyan-400 text-surface-950 font-semibold rounded-xl flex items-center gap-2"
                >
                  Next <ArrowRight className="w-4 h-4" />
                </Button>
              ) : (
                <Button
                  onClick={() => {
                    onClose();
                    onStartExploration?.();
                  }}
                  className="bg-emerald-500 hover:bg-emerald-400 text-surface-950 font-semibold rounded-xl flex items-center gap-2"
                >
                  Start Map Exploration <CheckCircle2 className="w-4 h-4" />
                </Button>
              )}
            </div>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
