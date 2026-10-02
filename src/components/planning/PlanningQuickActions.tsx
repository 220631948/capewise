/**
 * ============================================================
 * FILE: src/components/planning/PlanningQuickActions.tsx
 * PURPOSE:
 *   Compact command palette for planning intelligence actions.
 *
 * RESPONSIBILITIES:
 *   - Render a grid of quick-action buttons
 *   - Dispatch domain events for spatial map interactions
 *
 * ARCHITECTURE ROLE:
 *   Action palette component embedded in ParcelPlanningTab and planning pages.
 *
 * KEY ELEMENTS:
 *   - PlanningQuickActions (exported React.FC)
 *   - Staggered motion entrance animations
 *
 * DEPENDENCIES:
 *   - lucide-react, @/components/ui/Button, motion/react
 *
 * DATA FLOW:
 *   Input: props (erfNumber, suburb, zoning, coordinates)
 *   Output: dispatches CustomEvents
 *
 * CHANGE NOTES:
 *   - Created 2026-10-01 for CapeWise Urban Intelligence Expansion.
 *
 * AI AGENT NOTES:
 *   - Ensure touch targets are at least 44px
 *   - Use surface-* and primary-* color tokens
 * ============================================================
 */

import React from 'react';
import { motion } from 'motion/react';
import {
  FileText,
  ThermometerSun,
  Footprints,
  Scale
} from 'lucide-react';
import { Button } from '@/components/ui/Button';

export interface PlanningQuickActionsProps {
  erfNumber?: string;
  parcelId?: string;
  suburb?: string;
  zoning?: string;
  coordinates?: [number, number];
}

export const PlanningQuickActions: React.FC<PlanningQuickActionsProps> = ({
  erfNumber,
  parcelId,
  suburb,
  zoning,
  coordinates
}) => {
  const actions = [
    {
      id: 'pre-screen',
      label: 'Pre-Screen Development',
      description: 'Run statutory rules',
      icon: FileText,
      onClick: () => {
        window.dispatchEvent(new CustomEvent('capewise:run-prescreen', {
          detail: { erfNumber, parcelId }
        }));
      }
    },
    {
      id: 'climate-audit',
      label: 'Climate Risk Audit',
      description: 'Check environmental hazards',
      icon: ThermometerSun,
      onClick: () => {
        window.dispatchEvent(new CustomEvent('capewise:run-climate-audit', {
          detail: { erfNumber, coordinates }
        }));
      }
    },
    {
      id: 'walkability',
      label: 'Walkability Assessment',
      description: '15-min city isochrones',
      icon: Footprints,
      onClick: () => {
        if (coordinates) {
          window.dispatchEvent(new CustomEvent('capewise:show-isochrone', {
            detail: { coordinates }
          }));
        } else {
          console.warn('Coordinates required for walkability assessment');
        }
      }
    },
    {
      id: 'section-42',
      label: 'Section 42 Departure',
      description: 'Draft statutory application',
      icon: Scale,
      onClick: () => {
        window.dispatchEvent(new CustomEvent('capewise:open-departure-copilot', {
          detail: { erfNumber, zoning, suburb }
        }));
      }
    }
  ];

  const containerVariants = {
    hidden: { opacity: 0 },
    visible: {
      opacity: 1,
      transition: {
        staggerChildren: 0.1
      }
    }
  };

  const itemVariants = {
    hidden: { opacity: 0, y: 10 },
    visible: { opacity: 1, y: 0 }
  };

  return (
    <motion.div 
      className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-6"
      variants={containerVariants}
      initial="hidden"
      animate="visible"
    >
      {actions.map((action) => (
        <motion.div key={action.id} variants={itemVariants}>
          <Button
            variant="outline"
            className="w-full min-h-[64px] h-auto flex flex-col items-start justify-center p-3 border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 hover:bg-surface-100 dark:hover:bg-surface-800 border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
            onClick={action.onClick}
          >
            <div className="flex items-center gap-2 mb-1 w-full">
              <action.icon className="w-4 h-4 text-primary-600 dark:text-primary-400" />
              <span className="text-xs font-bold truncate text-surface-900 dark:text-surface-100">{action.label}</span>
            </div>
            <span className="text-[10px] text-surface-600 dark:text-surface-400 truncate w-full text-left font-normal">{action.description}</span>
          </Button>
        </motion.div>
      ))}
    </motion.div>
  );
};
