/**
 * ============================================================
 * FILE: src/components/planning/permitwise/StatutoryBlockerAlertCard.tsx
 * PURPOSE:
 *   Shared UI presentation card for PermitWise statutory fatal blocker gates
 *   and conditional regulatory clearances (PBI-029 / FEAT-PERM-002). Displays
 *   deterministic score capping alerts, active blocker findings, and advisory notices.
 *
 * RESPONSIBILITIES:
 *   - Render color-coded statutory alert banner based on AssessmentVerdict
 *   - Display active fatal blockers and conditional gates with legal statutes
 *   - Display deterministic score capping notices (<= 25/100) when fatal blockers trigger
 *   - Display fail-closed warning on unverified core GIS layers
 *   - Enforce PRAR-X Pattern 2: Never issue a "CLEAR" badge; label clean sites advisory-only
 *   - Present NHRA §34 province-wide structure age advisories
 *
 * ARCHITECTURE ROLE:
 *   Sub-view component consumed by OpportunityScoreCard.tsx,
 *   DepartureDeltaSimulator.tsx, and FeasibilityDossierExportModal.tsx.
 *
 * KEY ELEMENTS:
 *   - StatutoryBlockerAlertCard (exported React.FC)
 *   - StatutoryBlockerAlertCardProps (exported interface)
 *
 * DEPENDENCIES:
 *   - react (useState)
 *   - lucide-react (ShieldAlert, AlertTriangle, Info, HelpCircle, Scale, ChevronDown, ChevronUp)
 *   - @/services/permitwise/StatutoryHardBlockerService (types & disclaimer constant)
 *
 * DATA FLOW:
 *   Input:
 *     StatutoryBlockerAssessment or component props containing findings and verdict
 *   Output:
 *     WCAG AA accessible alert card with badge, score cap notice, and blocker breakdown
 *
 * CHANGE NOTES:
 *   - 2026-10-31: Created for PBI-029 (FEAT-PERM-002). Replaces raw ad-hoc blocker banners
 *     with unified, evidence-graded statutory presentation card.
 *   - Adheres strictly to surface-50..900 tokens; no surface-950 in authenticated views.
 *
 * AI AGENT NOTES:
 *   - Never render a green "CLEAR" badge or proclaim regulatory immunity.
 *   - Always preserve statutory disclaimer and CoCT MPT legal boundary notes.
 * ============================================================
 */

import React, { useState } from 'react';
import {
  ShieldAlert,
  AlertTriangle,
  Info,
  HelpCircle,
  Scale,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import {
  StatutoryBlockerAssessment,
  StatutoryHardBlockerFinding,
  AssessmentVerdict,
  BlockerEvidenceStatus,
} from '@/services/permitwise/StatutoryHardBlockerService';
import { DisclosureButton } from '@/components/ui/DisclosureButton';

export const STATUTORY_BLOCKER_ADVISORY_DISCLAIMER =
  'Statutory blocker and gate findings are advisory and derived from available City of Cape Town and provincial spatial GIS records. Final statutory approval remains subject to the City of Cape Town Municipal Planning Tribunal (MPT) and competent authorities.';

export type BlockerCardVerdict =
  | AssessmentVerdict
  | 'NO_IDENTIFIED_BLOCKERS_ADVISORY'
  | 'INSUFFICIENT_EVIDENCE';

export interface StatutoryBlockerAlertCardProps {
  assessment?: StatutoryBlockerAssessment | null;
  findings?: StatutoryHardBlockerFinding[];
  hasFatalBlocker?: boolean;
  scoreCap?: number;
  verdict?: BlockerCardVerdict;
  evidenceStatus?: BlockerEvidenceStatus;
  advisoryDisclaimer?: string;
  hasUnverifiedCoreLayers?: boolean;
  statutoryNotices?: string[];
  className?: string;
  compact?: boolean;
}

export const StatutoryBlockerAlertCard: React.FC<StatutoryBlockerAlertCardProps> = ({
  assessment,
  findings: propFindings,
  hasFatalBlocker: propHasFatal,
  scoreCap: propScoreCap,
  verdict: propVerdict,
  evidenceStatus: propEvidenceStatus,
  advisoryDisclaimer: propDisclaimer,
  hasUnverifiedCoreLayers: propUnverifiedLayers,
  statutoryNotices: propNotices,
  className = '',
  compact = false,
}) => {
  const [expanded, setExpanded] = useState<boolean>(!compact);

  // Unpack from assessment object if provided, else fallback to explicit props
  const findings = assessment?.findings ?? propFindings ?? [];
  const activeFindings = findings.filter((f) => f.active);
  const hasFatalBlocker = assessment?.hasFatalBlocker ?? propHasFatal ?? false;
  const scoreCap = assessment?.scoreCap ?? propScoreCap;
  const verdict: BlockerCardVerdict =
    (assessment?.verdict as BlockerCardVerdict | undefined) ??
    propVerdict ??
    (hasFatalBlocker ? 'AUTHORITATIVE_FATAL_BLOCKER' : 'NO_IDENTIFIED_BLOCKERS_ADVISORY');
  const evidenceStatus = assessment?.evidenceStatus ?? propEvidenceStatus ?? 'USER_SUPPLIED_UNVERIFIED';
  const assessmentRecord = assessment as unknown as Record<string, unknown> | null | undefined;
  const advisoryDisclaimer =
    (assessmentRecord?.advisoryDisclaimer as string | undefined) ??
    propDisclaimer ??
    STATUTORY_BLOCKER_ADVISORY_DISCLAIMER;
  const hasUnverifiedCoreLayers = Boolean(
    assessmentRecord?.hasUnverifiedCoreLayers ?? propUnverifiedLayers
  );
  const statutoryNotices = assessment?.statutoryNotices ?? propNotices ?? [];

  // Verdict visual configurations (WCAG AA compliant, surface-50..900)
  const getVerdictStyle = () => {
    switch (verdict) {
      case 'AUTHORITATIVE_FATAL_BLOCKER':
        return {
          container: 'border-state-error/50 bg-state-error/10 dark:bg-state-error-bg text-state-error',
          badgeBg: 'bg-state-error-solid text-white dark:bg-state-error-solid',
          badgeText: 'Authoritative Fatal Statutory Blocker',
          icon: <ShieldAlert className="w-4 h-4 text-state-error shrink-0" />,
          summaryText: `Fatal statutory blocker identified from authoritative municipal records. Development is prohibited; score deterministically capped at ${scoreCap ?? 25}/100.`,
        };
      case 'PROVISIONAL_SCENARIO_CAP':
        return {
          container: 'border-state-warning/50 bg-state-warning/10 dark:bg-state-warning-bg text-state-warning',
          badgeBg: 'bg-state-warning-solid text-white dark:bg-state-warning-solid',
          badgeText: 'Provisional Scenario Constraint',
          icon: <AlertTriangle className="w-4 h-4 text-state-warning shrink-0" />,
          summaryText: `Possible fatal constraint indicated by scenario or unverified fixture. Score provisionally capped at ${scoreCap ?? 25}/100 pending cadastral verification.`,
        };
      case 'CONDITIONAL_CLEARANCE_REQUIRED':
        return {
          container: 'border-primary-500/50 bg-primary-500/10 dark:bg-primary-950/30 text-primary-900 dark:text-primary-100',
          badgeBg: 'bg-primary-600 text-white dark:bg-primary-700',
          badgeText: 'Conditional Statutory Clearance Required',
          icon: <Info className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0" />,
          summaryText: 'Development triggers statutory procedural gates (e.g. NHRA §34 heritage permit, coastal buffer, or steep slope review) prior to municipal plan submission.',
        };
      case 'INSUFFICIENT_EVIDENCE':
        return {
          container: 'border-surface-400 bg-surface-100 dark:bg-surface-800 text-surface-900 dark:text-surface-100',
          badgeBg: 'bg-surface-600 text-white dark:bg-surface-700',
          badgeText: 'Insufficient Evidence (Fail-Closed)',
          icon: <HelpCircle className="w-4 h-4 text-surface-600 dark:text-surface-300 shrink-0" />,
          summaryText: 'Core statutory layers (Heritage, Flood Hazard, Coastal Zone) were unverified or unmapped. No conclusive clearance can be certified without complete GIS coverage.',
        };
      case 'NO_IDENTIFIED_BLOCKERS_ADVISORY':
      default:
        return {
          container: 'border-surface-300 dark:border-surface-700 bg-surface-50 dark:bg-surface-800/60 text-surface-800 dark:text-surface-200',
          badgeBg: 'bg-surface-500 text-white dark:bg-surface-600',
          badgeText: 'No Identified Statutory Blockers (Advisory)',
          icon: <Scale className="w-4 h-4 text-surface-600 dark:text-surface-400 shrink-0" />,
          summaryText: 'No fatal statutory impediments detected across evaluated municipal GIS layers. Statutory departure approval remains discretionary with the Municipal Planning Tribunal (MPT).',
        };
    }
  };

  const style = getVerdictStyle();

  return (
    <div
      className={`rounded-xl border p-3.5 space-y-3 transition-colors ${style.container} ${className}`}
      data-testid="statutory-blocker-alert-card"
    >
      {/* Header Bar */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          {style.icon}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${style.badgeBg}`}>
              {style.badgeText}
            </span>
            {evidenceStatus === 'DEMO_FIXTURE_SPATIAL' && (
              <span className="text-[10px] font-semibold bg-surface-200 dark:bg-surface-700 text-surface-700 dark:text-surface-300 px-1.5 py-0.5 rounded">
                Simulated Fixture
              </span>
            )}
            {evidenceStatus === 'SERVER_VERIFIED_SPATIAL' && (
              <span className="text-[10px] font-semibold bg-primary-500/10 text-primary-700 dark:text-primary-300 border border-primary-500/20 px-1.5 py-0.5 rounded">
                Authoritative GIS
              </span>
            )}
          </div>
        </div>

        {/* Expand/Collapse Toggle */}
        {(activeFindings.length > 0 || statutoryNotices.length > 0) && (
          <DisclosureButton
            expanded={expanded}
            controlsId="statutory-blocker-findings"
            onClick={() => setExpanded(!expanded)}
            className="p-1 rounded text-surface-600 dark:text-surface-400 hover:bg-surface-200/50 dark:hover:bg-surface-700/50 transition-colors"
            aria-label={expanded ? 'Collapse findings' : 'Expand findings'}
          >
            {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </DisclosureButton>
        )}
      </div>

      {/* Summary Narrative */}
      <p className="text-xs leading-relaxed opacity-90">
        {style.summaryText}
      </p>

      {/* Warning on Missing Core GIS Evidence */}
      {hasUnverifiedCoreLayers && verdict !== 'INSUFFICIENT_EVIDENCE' && (
        <div className="p-2 rounded-lg bg-state-warning/10 border border-state-warning/30 text-[11px] text-state-warning flex items-start gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5 text-state-warning shrink-0 mt-0.5" />
          <span>
            <strong>Data Gap Warning:</strong> One or more core GIS screening layers were unverified. Findings reflect partial screening only.
          </span>
        </div>
      )}

      {/* Detailed Findings & Notices (Collapsible) */}
      {expanded && (
        <div id="statutory-blocker-findings" className="space-y-3 pt-2 border-t border-current/15">
          {/* Active Findings List */}
          {activeFindings.length > 0 && (
            <div className="space-y-2">
              <span className="text-[10px] font-bold uppercase tracking-wider opacity-80 block">
                Active Statutory Constraints ({activeFindings.length})
              </span>
              <div className="space-y-1.5">
                {activeFindings.map((finding) => (
                  <div
                    key={finding.key}
                    className="p-2.5 rounded-lg bg-surface-50/80 dark:bg-surface-900/40 border border-current/10 space-y-1 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold flex items-center gap-1.5 text-surface-900 dark:text-surface-100">
                        {finding.severity === 'FATAL_BLOCKER' ? (
                          <span className="w-1.5 h-1.5 rounded-full bg-state-error inline-block" />
                        ) : (
                          <span className="w-1.5 h-1.5 rounded-full bg-primary-500 inline-block" />
                        )}
                        {finding.name}
                      </span>
                      <span
                        className={`text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded ${
                          finding.severity === 'FATAL_BLOCKER'
                            ? 'bg-state-error/20 text-state-error'
                            : 'bg-primary-500/20 text-primary-700 dark:text-primary-300'
                        }`}
                      >
                        {finding.severity === 'FATAL_BLOCKER' ? 'Fatal Blocker' : 'Conditional Gate'}
                      </span>
                    </div>

                    <p className="text-[11px] opacity-80 leading-snug">
                      {finding.reason}
                    </p>

                    <div className="text-[10px] font-medium opacity-70 italic flex items-center gap-1 pt-0.5">
                      <Scale className="w-3 h-3 shrink-0" />
                      <span>{finding.statute}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Statutory Notices (e.g. NHRA §34 Province-Wide Advisory) */}
          {statutoryNotices.length > 0 && (
            <div className="space-y-1.5 pt-1">
              <span className="text-[10px] font-bold uppercase tracking-wider opacity-80 block">
                Statutory Regulatory Notices
              </span>
              {statutoryNotices.map((notice, idx) => (
                <div
                  key={idx}
                  className="p-2 rounded-lg bg-surface-100 dark:bg-surface-800/80 border border-current/10 text-[11px] opacity-85 leading-relaxed flex items-start gap-1.5"
                >
                  <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 opacity-70" />
                  <span>{notice}</span>
                </div>
              ))}
            </div>
          )}

          {/* Legal Boundary Advisory Disclaimer (PRAR-X Pattern 2 Mandatory) */}
          <div className="pt-1 text-[10px] opacity-70 leading-relaxed italic border-t border-current/10">
            {advisoryDisclaimer}
          </div>
        </div>
      )}
    </div>
  );
};
