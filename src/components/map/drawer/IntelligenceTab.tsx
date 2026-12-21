/**
 * ============================================================
 * FILE: src/components/map/drawer/IntelligenceTab.tsx
 * PURPOSE:
 *   AI-driven urban property intelligence, automated report generation,
 *   multimodal insights, and CapeWise AI chat bridge tab for RightDetailDrawer.
 *
 * RESPONSIBILITIES:
 *   - Host ReportGeneratorPanel (PDF executive summaries and dossier compilation)
 *   - Host InsightPanel (statutory risk and value-add recommendations)
 *   - Host PropertyContextSummary (walkability, accessibility, valuation matrix)
 *   - Host EmbeddedAiIntelligenceView (interactive spatial reasoning bridge)
 *
 * ARCHITECTURE ROLE:
 *   AI & Decision Intelligence tab inside RightDetailDrawer. Extracted in Phase 3.
 *
 * KEY ELEMENTS:
 *   - IntelligenceTab (exported React.FC component)
 *   - ReportGeneratorPanel integration
 *   - InsightPanel integration
 *   - PropertyContextSummary integration
 *   - EmbeddedAiIntelligenceView integration
 *
 * DEPENDENCIES:
 *   - react, lucide-react (Bot)
 *   - @/components/ui/Button
 *   - @/components/map/ReportGeneratorPanel
 *   - @/components/ai/InsightPanel
 *   - @/components/map/PropertyContextSummary
 *   - @/components/map/ai/EmbeddedAiIntelligenceView
 *   - @/lib/utils (cn)
 *   - ./types (DrawerTabComponentProps)
 *
 * DATA FLOW:
 *   Input: DrawerTabComponentProps (feature, valuationResult, propertyRisk)
 *   Output: AI prompt dispatch events, report generation triggers
 *
 * CHANGE NOTES:
 *   - 2026-09-16: Extracted from RightDetailDrawer.tsx (Phase 3 decomposition).
 *   - 2026-11-07: Refined Spatial Studio aesthetic: purged purple utilities,
 *     ensured min-44px touch targets with focus-ring, and aligned surface styling.
 *   - 2026-11-08: PropertyContextSummary is now passed `countsUnavailable` with 0
 *     values. The hardcoded `amenitiesCount={12}` / `accessibilityScore={85}` had
 *     no data source behind them, so the panel showed a fabricated accessibility
 *     score; it now states plainly that no sourced count exists yet.
 *   - 2026-11-29 (unslop pass 8): M15 replaced the decorative Sparkles glyph on the
 *     Autonomous Spatial Agent header with Bot (the icon names the agent).
 *
 * AI AGENT NOTES:
 *   - Follow GEMINI.md directives for AI disclosures and POPIA scrubbing
 *   - Design tokens: surface-* and primary-* scales only
 * ============================================================
 */

import React from 'react';
import { Bot } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ReportGeneratorPanel } from '@/components/map/ReportGeneratorPanel';
import { InsightPanel } from '@/components/ai/InsightPanel';
import { PropertyContextSummary } from '@/components/map/PropertyContextSummary';
import { EmbeddedAiIntelligenceView } from '@/components/map/ai/EmbeddedAiIntelligenceView';
import { cn } from '@/lib/utils';
import type { DrawerTabComponentProps } from './types';

export const IntelligenceTab: React.FC<DrawerTabComponentProps> = ({
  feature,
  valuationResult,
  propertyRisk,
  className,
}) => {
  return (
    <div className={cn('space-y-4 animate-in fade-in', className)}>
      {/* 1-Click CapeWise AI Assistant Prompt Bridge */}
      <div className="bg-primary-500/5 p-4 rounded-xl border border-primary-500/20 space-y-2 shadow-xs">
        <div className="flex items-center gap-2">
          <Bot className="h-4 w-4 text-primary-600 dark:text-primary-400" />
          <h4 className="text-xs font-bold uppercase tracking-wider text-surface-900 dark:text-surface-100">
            Autonomous Spatial Agent
          </h4>
        </div>
        <p className="text-xs text-surface-600 dark:text-surface-400 leading-relaxed">
          Ask CapeWise AI to cross-reference zoning DMS parameters, statutory GV2025 valuation
          records, and adjacent development precedents for ERF {feature.erfNumber || feature.id}.
        </p>
        <Button
          type="button"
          size="sm"
          onClick={() => {
            window.dispatchEvent(new CustomEvent('capewise:open-gis-agent'));
            window.dispatchEvent(
              new CustomEvent('capewise:gis-agent:query', {
                detail: {
                  query: `Perform an urban feasibility review for ERF ${feature.erfNumber || feature.id} in ${feature.allotmentArea || (feature as any).suburb || 'Cape Town'}: evaluate permissible bulk, FAR, height, and coctFY2025 rates.`,
                },
              })
            );
          }}
          className="w-full min-h-[44px] text-xs font-semibold bg-primary-600 hover:bg-primary-700 text-surface-50 flex items-center justify-center gap-2 cursor-pointer shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <Bot className="h-4 w-4" />
          <span>Launch AI Feasibility Review</span>
        </Button>
      </div>

      {/* Advanced AI Report Dossier Generator */}
      <ReportGeneratorPanel feature={feature} className="shadow-xs" />

      {/* Multimodal AI Insight Panel */}
      <InsightPanel
        feature={feature}
        valuationResult={valuationResult}
        riskAssessment={propertyRisk}
      />

      {/* Property Context & Accessibility Snapshot */}
      <PropertyContextSummary
        valuation={valuationResult}
        risk={propertyRisk}
        amenitiesCount={0}
        accessibilityScore={0}
        countsUnavailable
      />

      {/* Embedded Interactive AI Intelligence View */}
      <EmbeddedAiIntelligenceView feature={feature} />
    </div>
  );
};
