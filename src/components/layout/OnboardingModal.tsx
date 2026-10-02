/**
 * ============================================================
 * FILE: src/components/layout/OnboardingModal.tsx
 * PURPOSE:
 *   Full-screen onboarding wizard shown on first login (primarily Google
 *   SSO users). Presents three product-intro screens and persists
 *   completion to both localStorage and the Firestore user profile.
 *
 * RESPONSIBILITIES:
 *   - Decide whether to show onboarding based on provider, localStorage flag, and profile.hasCompletedOnboarding.
 *   - Drive a 3-step slider with back/continue and skip controls.
 *   - Persist completion via localStorage and updateProfile({ hasCompletedOnboarding: true }).
 *   - Own the 'onboarding-modal' MODAL band while open and answer Escape.
 *
 * ARCHITECTURE ROLE:
 *   First-run experience layer mounted in the authenticated layout (AppLayout).
 *   It is a true blocking dialog, so it participates in the workspace overlay
 *   registry rather than sitting outside the composition system.
 *
 * KEY ELEMENTS:
 *   - OnboardingModal (exported React.FC).
 *   - FLO_SCREENS static array (title, subtitle, description, image, icon, accent).
 *   - handleDismiss/nextStep/prevStep navigation and persistence logic.
 *
 * DEPENDENCIES:
 *   - @/contexts/AuthContext (useAuth), @/contexts/useProfile (useProfile).
 *   - motion/react; @/components/ui/Button; lucide-react.
 *   - useOverlayRegistry from @/store/overlayRegistryStore.
 *   - ESCAPE_PRIORITY / useEscapeLayer from the workspace Escape dispatcher.
 *
 * DATA FLOW:
 *   Input:
 *     user and profile from context.
 *   Output:
 *     Writes capewise_onboarded_{uid} localStorage key and Firestore profile field;
 *     writes 'onboarding-modal' open/closed into the overlay registry.
 *
 * CHANGE NOTES:
 *   - Returns null when not open.
 *   - Local flag keyed per user uid.
 *   - 2026-10-02: z-emergency → z-modal, role="dialog" + aria-modal, Escape
 *     dismissal via the shared dispatcher, MODAL-band registration. The escape
 *     hook is declared after handleDismiss so the ref never sees a TDZ read.
 *
 * AI AGENT NOTES:
 *   - updateProfile call uses a cast (as any) for hasCompletedOnboarding.
 *   - Its id must stay in MODAL_SURFACE_IDS (workspaceGeometry) for the 'modal'
 *     yield alias to suppress transient surfaces while it is up.
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { useAuth } from '@/contexts/AuthContext';
import { useProfile } from '@/contexts/useProfile';
import { X, ChevronRight, ChevronLeft, Map, FolderKanban, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useOverlayRegistry } from '@/store/overlayRegistryStore';
import { ESCAPE_PRIORITY, useEscapeLayer } from '@/components/map/workspace/useWorkspaceEscapeDispatcher';

// High-fidelity Cape Town & Spatial visual assets represent actual GIS use cases
const FLO_SCREENS = [
  {
    title: "Welcome to CapeWise",
    subtitle: "Urban Property Intelligence",
    description: "Welcome to the elite GIS analysis platform for the City of Cape Town. Analyze municipal property dynamics, statutory valuations, and real-time spatial indicators with extreme mathematical precision.",
    image: "https://images.unsplash.com/photo-1451187580459-43490279c0fa?auto=format&fit=crop&w=1200&h=675&q=80", // HD satellite remote telemetry overlay
    icon: Sparkles,
    accent: "from-emerald-500 to-cyan-500"
  },
  {
    title: "Interactive Map Suite",
    subtitle: "Precise Geographic Exploration",
    description: "Freely query statutory municipal valuations, overlay complex environmental buffers, toggle historical comparable sales databases, and leverage custom-drawn parcels projected securely on the fly in EPSG:4326.",
    image: "https://images.unsplash.com/photo-1569336415962-a4bd9f69cd83?auto=format&fit=crop&w=1200&h=675&q=80", // City GIS vector map layer overlay
    icon: Map,
    accent: "from-cyan-500 to-blue-500"
  },
  {
    title: "Workspace Collaboration",
    subtitle: "Advanced Portfolios & Portals",
    description: "Group drawings, comparable sales analysis, and annotated findings into active joint projects. Securely collaborate inside multi-tenant environments with strict role security safeguards.",
    image: "https://images.unsplash.com/photo-1508739773434-c26b3d09e071?auto=format&fit=crop&w=1200&h=675&q=80", // Topographic cadastral contour mesh analysis
    icon: FolderKanban,
    accent: "from-purple-500 to-rose-500"
  }
];

export const OnboardingModal = () => {
  const { user } = useAuth();
  const { profile, updateProfile } = useProfile();
  const [isOpen, setIsOpen] = useState(false);
  const [currentStep, setCurrentStep] = useState(0);
  const setSurfaceOpen = useOverlayRegistry((s) => s.setSurfaceOpen);

  useEffect(() => {
    if (!user) return;
    
    // Check if user authenticated via Google SSO provider
    const isGoogleUser = user.providerData?.some(p => p.providerId === 'google.com') ?? false;

    // Check local storage and Firestore to see if user has already completed onboarding
    const localDone = localStorage.getItem(`capewise_onboarded_${user.uid}`);
    if (localDone === 'true') {
      setIsOpen(false);
      return;
    }

    if (profile) {
      const fbDone = (profile as any).hasCompletedOnboarding;
      if (fbDone === true) {
        setIsOpen(false);
      } else {
        // Automatically present on first Google login, or for missing local onboarding flags
        if (isGoogleUser || !localDone) {
          setIsOpen(true);
        }
      }
    } else {
      // Robust fallback if user has logged in via Google SSO and local flag isn't set yet
      if (isGoogleUser && !localDone) {
        setIsOpen(true);
      }
    }
  }, [user, profile]);

  const handleDismiss = async () => {
    setIsOpen(false);
    if (!user) return;

    // Persist in local storage
    localStorage.setItem(`capewise_onboarded_${user.uid}`, 'true');

    // Attempt to persist in Firestore user profile
    try {
      await updateProfile({
        hasCompletedOnboarding: true
      } as any);
    } catch (err) {
      console.warn("Unable to save onboarding state in Firestore profile:", err);
    }
  };

  const nextStep = () => {
    if (currentStep < FLO_SCREENS.length - 1) {
      setCurrentStep(prev => prev + 1);
    } else {
      handleDismiss();
    }
  };

  const prevStep = () => {
    if (currentStep > 0) {
      setCurrentStep(prev => prev - 1);
    }
  };

  // Owns the MODAL band while open so transient map surfaces yield (INV-04).
  useEffect(() => {
    if (!isOpen) return;
    setSurfaceOpen('onboarding-modal', true);
    return () => setSurfaceOpen('onboarding-modal', false);
  }, [isOpen, setSurfaceOpen]);

  useEscapeLayer('onboarding-modal', ESCAPE_PRIORITY.modal, () => void handleDismiss(), isOpen);

  if (!isOpen) return null;

  const activeScr = FLO_SCREENS[currentStep];
  const IconComponent = activeScr.icon;

  return (
    <AnimatePresence>
      <div
        className="fixed inset-0 z-modal flex items-center justify-center p-4"
        data-overlay-modal-lock="true"
      >
        {/* Backdrop overlay */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={handleDismiss}
          className="absolute inset-0 bg-surface-950/80 backdrop-blur-md"
        />

        {/* Modal body */}
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 15 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 15 }}
          transition={{ type: "spring", damping: 30, stiffness: 350 }}
          role="dialog"
          aria-modal="true"
          aria-label={activeScr.title}
          className="relative w-full max-w-4xl bg-surface-950 border border-surface-900 rounded-[2rem] overflow-hidden shadow-[0_0_50px_rgba(16,185,129,0.15)] flex flex-col md:flex-row h-[90vh] md:h-auto max-h-[640px] z-50 text-surface-100"
        >
          {/* Left Hero Graphic Section */}
          <div className="relative w-full md:w-1/2 aspect-[16/9] md:aspect-auto md:h-full overflow-hidden bg-surface-900 border-b md:border-b-0 md:border-r border-surface-900">
            <AnimatePresence mode="wait">
              <motion.img
                key={currentStep}
                src={activeScr.image}
                alt={activeScr.title}
                initial={{ opacity: 0, scale: 1.05 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.98 }}
                transition={{ duration: 0.4 }}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </AnimatePresence>
            
            {/* Ambient gradients */}
            <div className={`absolute inset-0 bg-gradient-to-t md:bg-gradient-to-r from-surface-950/90 via-surface-950/30 to-transparent pointer-events-none`} />
            
            {/* Step badges overlay */}
            <div className="absolute top-4 left-4 flex gap-1.5 items-center bg-surface-950/60 backdrop-blur-md px-3 py-1.5 rounded-full border border-white/5">
              {FLO_SCREENS.map((_, idx) => (
                <div
                  key={idx}
                  className={`h-2 rounded-full transition-all duration-300 ${idx === currentStep ? 'w-5 bg-emerald-500' : 'w-2 bg-surface-700'}`}
                />
              ))}
            </div>
          </div>

          {/* Right Text/Action Section */}
          <div className="flex-1 flex flex-col justify-between p-6 md:p-10 h-full overflow-y-auto">
            {/* Top Close */}
            <div className="flex justify-between items-center mb-6">
              <div className="flex items-center gap-2">
                <span className="font-mono text-[9px] uppercase tracking-[0.2em] text-emerald-400 font-black">Agent Handbook Code</span>
                <span className="text-[10px] text-surface-600 font-mono">v2.1</span>
              </div>
              <button
                onClick={handleDismiss}
                className="p-1 px-2.5 rounded-md border border-surface-800 bg-surface-900/40 hover:bg-surface-900 text-surface-500 hover:text-white transition-all text-xs flex items-center gap-1.5 cursor-pointer"
                aria-label="Skip onboarding"
              >
                <span>Skip</span>
                <X className="w-3 h-3" />
              </button>
            </div>

            {/* Middle Slider Information */}
            <div className="my-auto space-y-5">
              <div className="flex items-center gap-3">
                <div className={`p-2.5 rounded-xl bg-gradient-to-br ${activeScr.accent} text-white shadow-lg`}>
                  <IconComponent className="w-5 h-5" />
                </div>
                <div className="flex flex-col">
                  <span className="font-mono text-[10px] uppercase tracking-widest text-surface-500">{activeScr.subtitle}</span>
                  <h2 className="text-xl md:text-2xl font-black font-display text-white tracking-tight leading-none mt-0.5">{activeScr.title}</h2>
                </div>
              </div>

              <motion.p
                key={currentStep}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.1, duration: 0.3 }}
                className="text-sm text-surface-400 leading-relaxed font-sans max-w-md"
              >
                {activeScr.description}
              </motion.p>
            </div>

            {/* Bottom Navigation Buttons */}
            <div className="flex items-center justify-between mt-8 border-t border-surface-900/80 pt-6">
              <div className="flex gap-2">
                {currentStep > 0 && (
                  <Button
                    onClick={prevStep}
                    variant="outline"
                    className="border-surface-800 hover:bg-surface-900 hover:text-white text-surface-400 flex items-center gap-1"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span>Back</span>
                  </Button>
                )}
              </div>
              
              <Button
                onClick={nextStep}
                className="bg-emerald-600 hover:bg-emerald-500 text-white flex items-center gap-1 shadow-[0_0_20px_rgba(16,185,129,0.2)] hover:shadow-[0_0_30px_rgba(16,185,129,0.4)]"
              >
                <span>{currentStep === FLO_SCREENS.length - 1 ? "Initialize Portal" : "Continue"}</span>
                <ChevronRight className="w-4 h-4" />
              </Button>
            </div>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
