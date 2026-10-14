/**
 * ============================================================
 * FILE: src/components/ui/GuidedTour.tsx
 * PURPOSE:
 *   First-visit guided tour overlay that walks new users through
 *   CapeWise's core features in a multi-step modal.
 *
 * RESPONSIBILITIES:
 *   - Show a step-by-step welcome tour on first visit
 *   - Persist completion via localStorage (capewise_tour_completed)
 *   - Provide next/prev/skip navigation with progress indicators
 *
 * ARCHITECTURE ROLE:
 *   Onboarding UX overlay mounted at the app shell level.
 *
 * KEY ELEMENTS:
 *   - GuidedTour component
 *   - TourStep interface + TOUR_STEPS constant
 *
 * DEPENDENCIES:
 *   - lucide-react (X, ChevronLeft, Map, Search, Layers, Bot, Video)
 *   - ./Button
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     localStorage flag (capewise_tour_completed)
 *   Output:
 *     Rendered tour modal; writes completion flag to localStorage
 *
 * CHANGE NOTES:
 *   - Auto-opens after 1500ms delay when the flag is absent
 *   - 2026-09-04: Added aria-label="Close guided tour" to the X close button,
 *     aria-label="Previous step" to the previous button, and aria-hidden="true"
 *     to icons to ensure 100% compliance with Lighthouse button-name audit.
 *   - 2026-10-07 (map QA mini-batch): Next button bg-emerald-600 ->
 *     bg-emerald-700 for WCAG 4.5:1 contrast (axe mobile hit).
 *   - 2026-10-13 (S3): close X is now the shared IconButton. The bare <X> inside a
 *     p-1 button measured ~28px (passed WCAG 2.5.8's 24px floor, missed 2.5.5's 44px).
 *
 * AI AGENT NOTES:
 *   - Edit TOUR_STEPS to change tour content, not component logic
 *   - All icon-only buttons MUST carry an aria-label for accessibility compliance
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import { X, ChevronLeft, Map, Search, Layers, Bot, Video } from 'lucide-react';
import { Button } from './Button';
import { IconButton } from '@/components/ui/IconButton';
import { cn } from '@/lib/utils';

interface TourStep {
  title: string;
  description: string;
  icon: React.ReactNode;
}

const TOUR_STEPS: TourStep[] = [
  {
    title: 'Welcome to CapeWise',
    description: 'The premier urban property intelligence and GIS analysis platform. Let\'s explore the powerful tools at your disposal.',
    icon: <Map className="w-10 h-10 text-emerald-500" />
  },
  {
    title: 'Spatial Search & Buffers',
    description: 'Use the floating search bar or Radius tool to quickly identify properties within specific geographic areas and distances from key points.',
    icon: <Search className="w-10 h-10 text-primary-500" />
  },
  {
    title: 'Statutory Layer Overlays',
    description: 'Toggle zoning models, land use vectors, and utility infrastructures dynamically. Layer transparency and data querying happen right on the map.',
    icon: <Layers className="w-10 h-10 text-blue-500" />
  },
  {
    title: 'AI Spatial Agent',
    description: 'Activate the embedded Gemini AI agent to analyze demographics, structural features, and comparative metrics of evaluated properties in natural language.',
    icon: <Bot className="w-10 h-10 text-purple-500" />
  },
  {
    title: 'Virtual Inspections',
    description: 'Instantly launch secure Google Meet rooms to conduct collaborative reviews or virtual site assessments directly within a parcel workspace.',
    icon: <Video className="w-10 h-10 text-rose-500" />
  }
];

export const GuidedTour: React.FC = () => {
  const [isOpen, setIsOpen] = useState(false);
  const [currentStep, setCurrentStep] = useState(0);

  useEffect(() => {
    // Check if the user has already seen the tour
    const hasSeenTour = localStorage.getItem('capewise_tour_completed');
    if (!hasSeenTour) {
      // Delay slightly for dramatic effect
      const timer = setTimeout(() => setIsOpen(true), 1500);
      return () => clearTimeout(timer);
    }
  }, []);

  const handleClose = () => {
    setIsOpen(false);
    localStorage.setItem('capewise_tour_completed', 'true');
  };

  const handleNext = () => {
    if (currentStep < TOUR_STEPS.length - 1) {
      setCurrentStep(prev => prev + 1);
    } else {
      handleClose();
    }
  };

  const handlePrev = () => {
    if (currentStep > 0) {
      setCurrentStep(prev => prev - 1);
    }
  };

  if (!isOpen) return null;

  const step = TOUR_STEPS[currentStep];

  return (
    <div className="fixed inset-0 z-toast bg-surface-950/70 backdrop-blur-md flex items-center justify-center p-4 animate-in fade-in duration-500">
      <div className="bg-surface-50 rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden animate-in zoom-in-95 duration-500 border border-surface-200">
        
        <div className="flex justify-between items-center p-5 border-b border-surface-100 bg-surface-50">
          <div className="flex gap-1.5 items-center">
            {TOUR_STEPS.map((_, idx) => (
              <div 
                key={idx}
                className={cn(
                  "h-1.5 rounded-full transition-all duration-300",
                  idx === currentStep ? "w-6 bg-emerald-500" : "w-1.5 bg-surface-300"
                )}
              />
            ))}
          </div>
          <IconButton
            icon={X}
            label="Close guided tour"
            onClick={handleClose}
            className="text-surface-400 hover:bg-surface-200"
          />
        </div>

        <div className="p-8 text-center flex flex-col items-center">
          <div className="w-20 h-20 bg-surface-50 border border-surface-100 rounded-2xl flex items-center justify-center shadow-inner mb-6">
            {step.icon}
          </div>
          
          <h2 className="text-2xl font-bold text-surface-900 mb-3 tracking-tight">
            {step.title}
          </h2>
          
          <p className="text-surface-500 leading-relaxed max-w-sm">
            {step.description}
          </p>
        </div>

        <div className="p-5 border-t border-surface-100 bg-surface-50 flex items-center justify-between">
          <Button 
            variant="ghost" 
            onClick={handleClose}
            className="text-surface-500"
          >
            Skip Tour
          </Button>
          
          <div className="flex gap-2">
            <Button 
              variant="outline" 
              onClick={handlePrev}
              disabled={currentStep === 0}
              className="w-10 h-10 p-0"
              aria-label="Previous step"
            >
              <ChevronLeft className="w-5 h-5" aria-hidden="true" />
            </Button>
            
            <Button 
              onClick={handleNext}
              className="bg-emerald-700 hover:bg-emerald-800 text-white min-w-[120px] font-bold"
            >
              {currentStep === TOUR_STEPS.length - 1 ? 'Get Started' : 'Next'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};
