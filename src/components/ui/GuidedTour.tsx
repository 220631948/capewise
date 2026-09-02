/**
 * ============================================================
 * FILE: src/components/ui/GuidedTour.tsx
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
 *
 * AI AGENT NOTES:
 *   - Edit TOUR_STEPS to change tour content, not component logic
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import { X, ChevronLeft, Map, Search, Layers, Bot, Video } from 'lucide-react';
import { Button } from './Button';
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
    <div className="fixed inset-0 z-[200] bg-surface-950/70 backdrop-blur-md flex items-center justify-center p-4 animate-in fade-in duration-500">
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
          <button 
            onClick={handleClose}
            className="text-surface-400 hover:bg-surface-200 p-1 rounded-lg transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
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
            >
              <ChevronLeft className="w-5 h-5" />
            </Button>
            
            <Button 
              onClick={handleNext}
              className="bg-emerald-600 hover:bg-emerald-700 text-white min-w-[120px] font-bold"
            >
              {currentStep === TOUR_STEPS.length - 1 ? 'Get Started' : 'Next'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};
