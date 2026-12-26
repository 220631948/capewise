/**
 * ============================================================
 * FILE: src/components/planning/permitwise/PermitRightsMatrixView.tsx
 * PURPOSE:
 *   Frontend component for PermitWise Land Use Permitting Rights Matrix (FEAT-PERM-001 / PBI-026).
 *   Displays CoCT DMS 2015 statutory rights schedules (Primary Permitted Rights, Additional
 *   Use Rights with statutory conditions, and Consent Uses), natural language intent search,
 *   filter chips, and a frosted glass paywall for unauthenticated guests.
 *
 * RESPONSIBILITIES:
 *   - Render base zoning classification banner and statutory parameters
 *   - Provide instant search input mapping user intent keywords to statutory uses
 *   - Provide filter chips (All, Primary Rights, Additional Uses, Consent Uses)
 *   - Render categorized rights cards with statutory by-law section references
 *   - Enforce guest paywall: display top 3 primary rights openly; blur additional/consent uses
 *   - Display mandatory legal advisory disclaimer (RES-022)
 *
 * ARCHITECTURE ROLE:
 *   Sub-view component mounted inside ParcelPlanningTab.tsx in RightDetailDrawer.
 *
 * KEY ELEMENTS:
 *   - PermitRightsMatrixView (exported React.FC)
 *   - Intent search result card with status badge (PRIMARY, ADDITIONAL, CONSENT, REZONING)
 *   - Frosted glass paywall overlay for unauthenticated guests
 *   - Statutory disclaimer box
 *
 * DEPENDENCIES:
 *   - @/types/spatial (ErfRecord)
 *   - @/services/permitwise/dms2015RulesMatrix (getDmsZoningRules, matchLandUseIntent)
 *   - @/contexts/AuthContext (useAuth)
 *   - @/components/ui/Button (Button)
 *   - lucide-react (Search, ShieldAlert, CheckCircle2, AlertTriangle, Lock, FileText, Sparkles)
 *
 * DATA FLOW:
 *   Input: ErfRecord (selected property)
 *   Output: Interactive statutory land-use rights exploration and signup triggers
 *
 * CHANGE NOTES:
 *   - 2026-10-14: Created for PBI-026 / FEAT-PERM-001 PermitWise Permitting Rights Matrix.
 *
 * AI AGENT NOTES:
 *   - Strict adherence to surface-* (50-900) tokens and WCAG 2.2 AA contrast standards.
 *   - Keep disclaimers prominent to maintain trust and legal compliance.
 * ============================================================
 */

import React, { useState, useMemo, useEffect } from 'react';
import { useNavigate } from 'react-router';
import { ErfRecord } from '@/types/spatial';
import { useAuth } from '@/contexts/AuthContext';
import {
  getDmsZoningRules,
  matchLandUseIntent,
  type DmsUseEntry,
} from '@/services/permitwise/dms2015RulesMatrix';
import {
  type ConsentPrerequisiteResult,
  extractScaleFromQuery,
} from '@/services/permitwise/ConsentPrerequisiteService';
import { Button } from '@/components/ui/Button';
import { DisclosureButton } from '@/components/ui/DisclosureButton';
import { ToggleButton } from '@/components/ui/ToggleButton';
import {
  Search,
  CheckCircle2,
  AlertTriangle,
  Lock,
  Sparkles,
  Info,
  Scale,
  FileCheck,
  ChevronDown,
  ChevronUp,
  Loader2,
  RotateCcw,
  WifiOff,
} from 'lucide-react';

export interface PermitRightsMatrixViewProps {
  feature: ErfRecord;
}

type FilterCategory = 'ALL' | 'PRIMARY' | 'ADDITIONAL' | 'CONSENT';

export const PermitRightsMatrixView: React.FC<PermitRightsMatrixViewProps> = ({ feature }) => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const isAuthenticated = !!user;

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedFilter, setSelectedFilter] = useState<FilterCategory>('ALL');

  // PBI-038 Server-side prerequisite evaluation state
  const [evalResult, setEvalResult] = useState<ConsentPrerequisiteResult | null>(null);
  const [isEvaluating, setIsEvaluating] = useState(false);
  const [isSlowHint, setIsSlowHint] = useState(false);
  const [evalError, setEvalError] = useState<{
    code?: string;
    message: string;
    isOffline?: boolean;
    isUnauthorized?: boolean;
    isForbidden?: boolean;
  } | null>(null);
  const [retryTrigger, setRetryTrigger] = useState(0);
  const [showChecklist, setShowChecklist] = useState(false);

  // Resolve base zoning rules
  const rawZoning =
    feature.zoning ||
    (feature.properties as any)?.zoning ||
    (feature.properties as any)?.ZONING ||
    'SR1';

  const zoneRules = useMemo(() => {
    return getDmsZoningRules(rawZoning);
  }, [rawZoning]);

  const sg26 =
    feature.id ||
    (feature.properties as any)?.sg26Code ||
    (feature.properties as any)?.sg26 ||
    '';

  // Debounced server-side prerequisite evaluation for authenticated users
  useEffect(() => {
    if (!isAuthenticated || !searchQuery.trim() || !sg26) {
      setEvalResult(null);
      setEvalError(null);
      setIsEvaluating(false);
      setIsSlowHint(false);
      return;
    }

    let isSubscribed = true;
    let slowTimer: NodeJS.Timeout | null = null;

    const timer = setTimeout(async () => {
      setIsEvaluating(true);
      setEvalError(null);
      setIsSlowHint(false);

      slowTimer = setTimeout(() => {
        if (isSubscribed) {
          setIsSlowHint(true);
        }
      }, 3000);

      try {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          if (isSubscribed) {
            setEvalError({
              code: 'OFFLINE',
              message: 'Offline mode: displaying local statutory rights matrix',
              isOffline: true,
            });
            setEvalResult(null);
          }
          return;
        }

        const token = user?.getIdToken ? await user.getIdToken() : '';
        const parsedScale = extractScaleFromQuery(searchQuery);

        const res = await fetch(
          `/api/permitwise/parcels/${encodeURIComponent(sg26)}/prerequisite-eval`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
            body: JSON.stringify({
              intentQuery: searchQuery.trim(),
              zoning: zoneRules.code,
              scale: parsedScale,
            }),
          }
        );

        if (!isSubscribed) return;

        if (res.ok) {
          const data: ConsentPrerequisiteResult = await res.json();
          setEvalResult(data);
          setEvalError(null);
        } else if (res.status === 401) {
          setEvalError({
            code: 'UNAUTHENTICATED',
            message: 'Authentication required: Sign in to unlock full statutory prerequisite evaluation',
            isUnauthorized: true,
          });
          setEvalResult(null);
        } else if (res.status === 403) {
          setEvalError({
            code: 'FORBIDDEN',
            message: 'Access forbidden: insufficient role permissions to evaluate prerequisite pathways',
            isForbidden: true,
          });
          setEvalResult(null);
        } else if (res.status === 503) {
          setEvalError({
            code: 'FEATURE_DISABLED',
            message: 'Prerequisite engine is currently disabled in this environment',
          });
          setEvalResult(null);
        } else {
          setEvalError({
            code: 'SERVER_ERROR',
            message: 'Prerequisite evaluation service temporarily unavailable',
          });
          setEvalResult(null);
        }
      } catch (_err) {
        if (isSubscribed) {
          if (typeof navigator !== 'undefined' && !navigator.onLine) {
            setEvalError({
              code: 'OFFLINE',
              message: 'Offline mode: displaying local statutory rights matrix',
              isOffline: true,
            });
          } else {
            setEvalError({
              code: 'NETWORK_ERROR',
              message: 'Unable to connect to prerequisite service. Displaying local advisory rights.',
            });
          }
          setEvalResult(null);
        }
      } finally {
        if (isSubscribed) {
          setIsEvaluating(false);
          if (slowTimer) clearTimeout(slowTimer);
        }
      }
    }, 350);

    return () => {
      isSubscribed = false;
      clearTimeout(timer);
      if (slowTimer) clearTimeout(slowTimer);
    };
  }, [searchQuery, isAuthenticated, sg26, zoneRules.code, user, retryTrigger]);

  // Intent match for the current search query (offline / guest fallback)
  const intentMatch = useMemo(() => {
    if (!searchQuery.trim()) return null;
    return matchLandUseIntent(searchQuery, zoneRules.code);
  }, [searchQuery, zoneRules.code]);

  // Filtered uses
  const filteredPrimary = useMemo(() => {
    if (selectedFilter !== 'ALL' && selectedFilter !== 'PRIMARY') return [];
    if (!searchQuery.trim()) return zoneRules.primaryUses;
    const q = searchQuery.toLowerCase();
    return zoneRules.primaryUses.filter(
      (u) =>
        u.useName.toLowerCase().includes(q) ||
        (u.description && u.description.toLowerCase().includes(q))
    );
  }, [zoneRules.primaryUses, selectedFilter, searchQuery]);

  const filteredAdditional = useMemo(() => {
    if (selectedFilter !== 'ALL' && selectedFilter !== 'ADDITIONAL') return [];
    if (!searchQuery.trim()) return zoneRules.additionalUses;
    const q = searchQuery.toLowerCase();
    return zoneRules.additionalUses.filter(
      (u) =>
        u.useName.toLowerCase().includes(q) ||
        (u.description && u.description.toLowerCase().includes(q))
    );
  }, [zoneRules.additionalUses, selectedFilter, searchQuery]);

  const filteredConsent = useMemo(() => {
    if (selectedFilter !== 'ALL' && selectedFilter !== 'CONSENT') return [];
    if (!searchQuery.trim()) return zoneRules.consentUses;
    const q = searchQuery.toLowerCase();
    return zoneRules.consentUses.filter(
      (u) =>
        u.useName.toLowerCase().includes(q) ||
        (u.description && u.description.toLowerCase().includes(q))
    );
  }, [zoneRules.consentUses, selectedFilter, searchQuery]);

  // For unauthenticated guests, only expose top 3 primary uses openly
  const visiblePrimary = isAuthenticated
    ? filteredPrimary
    : filteredPrimary.slice(0, 3);

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'PRIMARY_RIGHT':
        return (
          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded bg-state-success/10 text-state-success border border-state-success/25">
            <CheckCircle2 className="w-3 h-3" /> PRIMARY RIGHT
          </span>
        );
      case 'ADDITIONAL_USE':
        return (
          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded bg-state-info/10 text-state-info border border-state-info/25">
            <Sparkles className="w-3 h-3" /> ADDITIONAL USE (CONDITIONAL)
          </span>
        );
      case 'CONSENT_REQUIRED':
        return (
          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded bg-state-warning/10 text-state-warning border border-state-warning/25">
            <AlertTriangle className="w-3 h-3" /> CONSENT USE REQUIRED
          </span>
        );
      case 'REZONING_REQUIRED':
        return (
          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded bg-state-error/10 text-state-error border border-state-error/25">
            <AlertTriangle className="w-3 h-3" /> REZONING REQUIRED
          </span>
        );
      case 'DEPARTURE_REQUIRED':
        return (
          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded bg-state-warning/10 text-state-warning border border-state-warning/25">
            <AlertTriangle className="w-3 h-3" /> DEPARTURE REQUIRED
          </span>
        );
      case 'INSUFFICIENT_EVIDENCE':
        return (
          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded bg-surface-500/10 text-surface-600 dark:text-surface-400 border border-surface-500/20">
            <AlertTriangle className="w-3 h-3" /> INSUFFICIENT EVIDENCE
          </span>
        );
      case 'AMBIGUOUS':
        return (
          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded bg-state-warning/10 text-state-warning border border-state-warning/25">
            <AlertTriangle className="w-3 h-3" /> SCALE AMBIGUOUS
          </span>
        );
      default:
        return null;
    }
  };

  return (
    <div className="space-y-4 text-surface-900 dark:text-surface-100">
      {/* 1. Base Zoning Scheme Header Banner */}
      <div className="bg-surface-50 dark:bg-surface-900 rounded-xl border border-surface-200 dark:border-surface-800 p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-mono font-bold px-2 py-0.5 rounded bg-primary-500/10 text-primary-600 dark:text-primary-400 border border-primary-500/20">
                {zoneRules.code}
              </span>
              <span className="text-[10px] uppercase font-bold tracking-wider text-surface-500">
                {zoneRules.category}
              </span>
            </div>
            <h3 className="text-sm font-bold text-surface-900 dark:text-surface-100 mt-1">
              {zoneRules.name}
            </h3>
          </div>
          <Scale className="w-5 h-5 text-primary-500 shrink-0 mt-0.5" />
        </div>

        {/* Zoning Statutory Envelope Chips */}
        <div className="grid grid-cols-3 gap-2 mt-3 pt-3 border-t border-surface-200 dark:border-surface-800 text-[11px]">
          <div>
            <span className="block text-surface-500 text-[10px]">Max Floor Factor</span>
            <span className="font-semibold font-mono text-surface-800 dark:text-surface-200">
              {zoneRules.maxFloorFactor ?? 1.0}
            </span>
          </div>
          <div>
            <span className="block text-surface-500 text-[10px]">Max Coverage</span>
            <span className="font-semibold font-mono text-surface-800 dark:text-surface-200">
              {zoneRules.maxCoveragePct ? `${zoneRules.maxCoveragePct}%` : '50%'}
            </span>
          </div>
          <div>
            <span className="block text-surface-500 text-[10px]">Max Height</span>
            <span className="font-semibold font-mono text-surface-800 dark:text-surface-200">
              {zoneRules.maxHeightM ? `${zoneRules.maxHeightM}m` : '10.0m'}
            </span>
          </div>
        </div>
      </div>

      {/* 2. Land Use Intent Search & Filter Bar */}
      <div className="space-y-2">
        <div className="relative">
          <Search className="w-4 h-4 text-surface-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder='Search proposed use (e.g. "daycare", "guest house 6 rooms", "restaurant")...'
            className="w-full pl-9 pr-9 py-2 min-h-[44px] text-xs rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 text-surface-900 dark:text-surface-100 placeholder:text-surface-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          />
          {isEvaluating && (
            <Loader2 className="w-4 h-4 text-primary-500 animate-spin absolute right-3 top-1/2 -translate-y-1/2" />
          )}
        </div>

        {/* Filter Chips */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          {(['ALL', 'PRIMARY', 'ADDITIONAL', 'CONSENT'] as FilterCategory[]).map((cat) => (
            <ToggleButton
              key={cat}
              variant="unstyled"
              pressed={selectedFilter === cat}
              onClick={() => setSelectedFilter(cat)}
              className={`px-2.5 py-1 min-h-[32px] text-[11px] font-semibold rounded-full transition-colors cursor-pointer border ${
                selectedFilter === cat
                  ? 'bg-primary-500 text-white border-primary-500'
                  : 'bg-surface-100 dark:bg-surface-800 text-surface-600 dark:text-surface-300 border-surface-200 dark:border-surface-700 hover:border-surface-300 dark:hover:border-surface-600'
              }`}
            >
              {cat === 'ALL'
                ? 'All Rights'
                : cat === 'PRIMARY'
                ? `Primary (${zoneRules.primaryUses.length})`
                : cat === 'ADDITIONAL'
                ? `Additional (${zoneRules.additionalUses.length})`
                : `Consent (${zoneRules.consentUses.length})`}
            </ToggleButton>
          ))}
        </div>
      </div>

      {/* 3. Server-Side Prerequisite Evaluation (10 UI State Transitions) & Local Fallback */}
      {isEvaluating && (
        <div className="p-3 rounded-xl border border-primary-500/20 bg-primary-500/5 dark:bg-primary-500/10 flex items-center justify-between gap-3 text-xs text-primary-600 dark:text-primary-400">
          <div className="flex items-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            <span className="font-medium">
              {isSlowHint
                ? 'Still analyzing statutory pathways... verifying Scheme clauses'
                : 'Analyzing municipal planning regulations...'}
            </span>
          </div>
          {isSlowHint && (
            <span className="text-[10px] font-mono text-surface-500 shrink-0">Slow response hint</span>
          )}
        </div>
      )}

      {evalError && (
        <div className="p-3 rounded-xl border border-state-warning/30 bg-state-warning/10 text-xs text-state-warning space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 font-medium">
              {evalError.isOffline ? (
                <WifiOff className="w-4 h-4 text-state-warning shrink-0" />
              ) : evalError.isUnauthorized ? (
                <Lock className="w-4 h-4 text-state-warning shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-state-warning shrink-0" />
              )}
              <span>{evalError.message}</span>
            </div>
            {evalError.isUnauthorized ? (
              <Button
                size="sm"
                variant="default"
                onClick={() => navigate('/signin')}
                className="text-[11px] h-7 px-3 bg-primary-500 hover:bg-primary-600 text-white shrink-0 cursor-pointer"
              >
                Sign In
              </Button>
            ) : (
              <button
                type="button"
                onClick={() => setRetryTrigger((prev) => prev + 1)}
                className="flex items-center gap-1 text-[11px] font-bold text-primary-600 dark:text-primary-400 hover:underline shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" /> Retry
              </button>
            )}
          </div>
          {isSlowHint && (
            <span className="text-[10px] font-mono text-surface-500 shrink-0">Slow response hint</span>
          )}
        </div>
      )}

      {evalError && (
        <div className="p-3 rounded-xl border border-state-warning/30 bg-state-warning/10 text-xs text-state-warning space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 font-medium">
              {evalError.isOffline ? (
                <WifiOff className="w-4 h-4 text-state-warning shrink-0" />
              ) : evalError.isUnauthorized ? (
                <Lock className="w-4 h-4 text-state-warning shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-state-warning shrink-0" />
              )}
              <span>{evalError.message}</span>
            </div>
            {evalError.isUnauthorized ? (
              <Button
                size="sm"
                variant="default"
                onClick={() => navigate('/signin')}
                className="text-[11px] h-7 px-3 bg-primary-500 hover:bg-primary-600 text-white shrink-0 cursor-pointer"
              >
                Sign In
              </Button>
            ) : (
              <button
                type="button"
                onClick={() => setRetryTrigger((prev) => prev + 1)}
                className="flex items-center gap-1 text-[11px] font-bold text-primary-600 dark:text-primary-400 hover:underline shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" /> Retry
              </button>
            )}
          </div>
        </div>
      )}

      {evalResult ? (
        evalResult.status === 'INSUFFICIENT_EVIDENCE' || (!evalResult.pathways || evalResult.pathways.length === 0) ? (
          /* Empty / Unassessed State */
          <div className="p-3.5 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 text-xs space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-bold text-surface-800 dark:text-surface-200">
                <Info className="w-4 h-4 text-surface-400" />
                <span>Statutory Pre-Screen: &quot;{evalResult.concept.inputQuery || searchQuery}&quot;</span>
              </div>
              {getStatusBadge(evalResult.primaryVerdict)}
            </div>
            <p className="text-[11px] text-surface-500">
              {evalResult.ambiguity?.details ||
                'No statutory pathways identified. Proposed use or zoning is unassessed under the verified scheme.'}
            </p>
          </div>
        ) : (
          /* Success State with Pathways */
          <div className="p-3.5 rounded-xl border border-primary-500/30 bg-primary-500/5 dark:bg-primary-500/10 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-primary-500 shrink-0" />
                <span className="text-xs font-bold text-surface-900 dark:text-surface-100">
                  Statutory Match: &quot;{evalResult.concept.resolvedStatutoryUse || evalResult.concept.inputQuery}&quot;
                </span>
              </div>
              {getStatusBadge(evalResult.primaryVerdict)}
            </div>

            {/* Ambiguity or Scale Details */}
            {evalResult.status === 'AMBIGUOUS' && evalResult.ambiguity && (
              <div className="p-2.5 rounded-lg bg-state-warning/10 border border-state-warning/25 text-[11px] text-state-warning space-y-1.5">
                <p className="font-medium">{evalResult.ambiguity.details}</p>
                {evalResult.ambiguity.conditionalBreakdown && evalResult.ambiguity.conditionalBreakdown.length > 0 && (
                  <div className="space-y-1 pt-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500">
                      Scale Condition Breakdown
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {evalResult.ambiguity.conditionalBreakdown.map((item, idx) => (
                        <div
                          key={idx}
                          className="p-1.5 rounded bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 text-[10px]"
                        >
                          <span className="font-bold text-surface-900 dark:text-surface-100 block">{item.condition}</span>
                          <span className="text-state-warning font-semibold">{item.verdict.replace(/_/g, ' ')}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Dual-Citation Pathways */}
            {evalResult.pathways && evalResult.pathways.length > 0 && (
              <div className="space-y-1.5 pt-1">
                {evalResult.pathways.map((pathway, pIdx) => (
                  <div
                    key={pIdx}
                    className="p-2.5 rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 text-xs space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-surface-800 dark:text-surface-200">
                        {pathway.basis === 'USE_SCALE_CEILING' ? 'Scale Ceiling Departure' : 'Statutory Entitlement Pathway'}
                      </span>
                      {getStatusBadge(pathway.verdict)}
                    </div>
                    {pathway.notes && (
                      <p className="text-[11px] text-surface-600 dark:text-surface-300">{pathway.notes}</p>
                    )}

                    {/* Dual Citations Display */}
                    <div className="pt-1.5 border-t border-surface-200 dark:border-surface-800 space-y-1 text-[11px]">
                      {pathway.applicationType && (
                        <div className="flex items-start gap-1.5">
                          <span className="text-[10px] font-mono font-bold text-primary-600 dark:text-primary-400 bg-primary-500/10 px-1.5 py-0.5 rounded shrink-0">
                            MPBL Application
                          </span>
                          <span className="text-surface-700 dark:text-surface-300 font-medium">
                            {pathway.applicationType.citation}
                          </span>
                        </div>
                      )}
                      <div className="flex items-start gap-1.5">
                        <span className="text-[10px] font-mono font-bold text-state-info bg-state-info/10 px-1.5 py-0.5 rounded shrink-0">
                          Scheme Right
                        </span>
                        <span className="text-surface-700 dark:text-surface-300 font-medium">
                          {pathway.schemeReference.citation}
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Partial Failure Notice: when a formal application verdict lacks checklist */}
            {['CONSENT_REQUIRED', 'REZONING_REQUIRED', 'DEPARTURE_REQUIRED'].includes(evalResult.primaryVerdict) &&
              (!evalResult.checklist || evalResult.checklist.length === 0) && (
                <div className="p-2 rounded bg-state-warning/10 border border-state-warning/25 text-[10px] text-state-warning font-medium">
                  Advisory note: Submission checklist currently unavailable for this category; feasibility classification is retained.
                </div>
              )}

            {/* Curated Submission Checklist Accordion */}
            {evalResult.checklist && evalResult.checklist.length > 0 && (
              <div className="pt-2 border-t border-surface-200 dark:border-surface-800">
                <DisclosureButton
                  expanded={showChecklist}
                  controlsId="permit-submission-checklist-1"
                  onClick={() => setShowChecklist(!showChecklist)}
                  className="flex items-center justify-between w-full text-xs font-semibold text-primary-600 dark:text-primary-400 hover:underline cursor-pointer py-1"
                >
                  <span className="flex items-center gap-1.5">
                    <FileCheck className="w-3.5 h-3.5" />
                    Submission Checklist ({evalResult.checklist.length} items)
                  </span>
                  {showChecklist ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </DisclosureButton>
                {showChecklist && (
                  <div id="permit-submission-checklist-1" className="mt-2 space-y-1.5 pl-2 border-l-2 border-primary-500/30">
                    {evalResult.checklist.map((item) => (
                      <div
                        key={item.id}
                        className="text-[11px] py-1 border-b border-surface-100 dark:border-surface-800 last:border-b-0 space-y-0.5"
                      >
                        <div className="font-semibold text-surface-800 dark:text-surface-200 flex items-center justify-between gap-2">
                          <span>{item.label}</span>
                          {item.required && (
                            <span className="text-[9px] font-mono text-state-error uppercase font-bold">Required</span>
                          )}
                        </div>
                        <p className="text-[10px] text-surface-500">{item.description}</p>
                        {item.citation && (
                          <span className="text-[9px] font-mono text-surface-400 block">
                            Citation: {item.citation.citation}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )
      ) : (
        intentMatch && !isEvaluating && (
          <div className="p-3.5 rounded-xl border border-primary-500/30 bg-primary-500/5 dark:bg-primary-500/10 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-primary-500" />
                <span className="text-xs font-bold text-surface-900 dark:text-surface-100">
                  Statutory Match: &quot;{intentMatch.statutoryUseName}&quot;
                </span>
              </div>
              {getStatusBadge(intentMatch.regulatoryStatus)}
            </div>
            <p className="text-[11px] text-surface-600 dark:text-surface-300">
              {intentMatch.explanation}
            </p>
            <div className="text-[10px] font-mono text-surface-400 flex items-center gap-2">
              <span>By-law: {intentMatch.policyReference}</span>
              {intentMatch.applicationType && (
                <span>• Application: {intentMatch.applicationType}</span>
              )}
            </div>
          </div>
        )
      )}

      {evalResult ? (
        evalResult.status === 'INSUFFICIENT_EVIDENCE' || (!evalResult.pathways || evalResult.pathways.length === 0) ? (
          /* Empty / Unassessed State */
          <div className="p-3.5 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 text-xs space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-bold text-surface-800 dark:text-surface-200">
                <Info className="w-4 h-4 text-surface-400" />
                <span>Statutory Pre-Screen: &quot;{evalResult.concept.inputQuery || searchQuery}&quot;</span>
              </div>
              {getStatusBadge(evalResult.primaryVerdict)}
            </div>
            <p className="text-[11px] text-surface-500">
              {evalResult.ambiguity?.details ||
                'No statutory pathways identified. Proposed use or zoning is unassessed under the verified scheme.'}
            </p>
          </div>
        ) : (
          /* Success State with Pathways */
          <div className="p-3.5 rounded-xl border border-primary-500/30 bg-primary-500/5 dark:bg-primary-500/10 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-primary-500 shrink-0" />
                <span className="text-xs font-bold text-surface-900 dark:text-surface-100">
                  Statutory Match: &quot;{evalResult.concept.resolvedStatutoryUse || evalResult.concept.inputQuery}&quot;
                </span>
              </div>
              {getStatusBadge(evalResult.primaryVerdict)}
            </div>

            {/* Ambiguity or Scale Details */}
            {evalResult.status === 'AMBIGUOUS' && evalResult.ambiguity && (
              <div className="p-2.5 rounded-lg bg-state-warning/10 border border-state-warning/25 text-[11px] text-state-warning space-y-1.5">
                <p className="font-medium">{evalResult.ambiguity.details}</p>
                {evalResult.ambiguity.conditionalBreakdown && evalResult.ambiguity.conditionalBreakdown.length > 0 && (
                  <div className="space-y-1 pt-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500">
                      Scale Condition Breakdown
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {evalResult.ambiguity.conditionalBreakdown.map((item, idx) => (
                        <div
                          key={idx}
                          className="p-1.5 rounded bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 text-[10px]"
                        >
                          <span className="font-bold text-surface-900 dark:text-surface-100 block">{item.condition}</span>
                          <span className="text-state-warning font-semibold">{item.verdict.replace(/_/g, ' ')}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Dual-Citation Pathways */}
            {evalResult.pathways && evalResult.pathways.length > 0 && (
              <div className="space-y-1.5 pt-1">
                {evalResult.pathways.map((pathway, pIdx) => (
                  <div
                    key={pIdx}
                    className="p-2.5 rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 text-xs space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-surface-800 dark:text-surface-200">
                        {pathway.basis === 'USE_SCALE_CEILING' ? 'Scale Ceiling Departure' : 'Statutory Entitlement Pathway'}
                      </span>
                      {getStatusBadge(pathway.verdict)}
                    </div>
                    {pathway.notes && (
                      <p className="text-[11px] text-surface-600 dark:text-surface-300">{pathway.notes}</p>
                    )}

                    {/* Dual Citations Display */}
                    <div className="pt-1.5 border-t border-surface-200 dark:border-surface-800 space-y-1 text-[11px]">
                      {pathway.applicationType && (
                        <div className="flex items-start gap-1.5">
                          <span className="text-[10px] font-mono font-bold text-primary-600 dark:text-primary-400 bg-primary-500/10 px-1.5 py-0.5 rounded shrink-0">
                            MPBL Application
                          </span>
                          <span className="text-surface-700 dark:text-surface-300 font-medium">
                            {pathway.applicationType.citation}
                          </span>
                        </div>
                      )}
                      <div className="flex items-start gap-1.5">
                        <span className="text-[10px] font-mono font-bold text-state-info bg-state-info/10 px-1.5 py-0.5 rounded shrink-0">
                          Scheme Right
                        </span>
                        <span className="text-surface-700 dark:text-surface-300 font-medium">
                          {pathway.schemeReference.citation}
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Partial Failure Notice: when a formal application verdict lacks checklist */}
            {['CONSENT_REQUIRED', 'REZONING_REQUIRED', 'DEPARTURE_REQUIRED'].includes(evalResult.primaryVerdict) &&
              (!evalResult.checklist || evalResult.checklist.length === 0) && (
                <div className="p-2 rounded bg-state-warning/10 border border-state-warning/25 text-[10px] text-state-warning font-medium">
                  Advisory note: Submission checklist currently unavailable for this category; feasibility classification is retained.
                </div>
              )}

            {/* Curated Submission Checklist Accordion */}
            {evalResult.checklist && evalResult.checklist.length > 0 && (
              <div className="pt-2 border-t border-surface-200 dark:border-surface-800">
                <DisclosureButton
                  expanded={showChecklist}
                  controlsId="permit-submission-checklist-2"
                  onClick={() => setShowChecklist(!showChecklist)}
                  className="flex items-center justify-between w-full text-xs font-semibold text-primary-600 dark:text-primary-400 hover:underline cursor-pointer py-1"
                >
                  <span className="flex items-center gap-1.5">
                    <FileCheck className="w-3.5 h-3.5" />
                    Submission Checklist ({evalResult.checklist.length} items)
                  </span>
                  {showChecklist ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </DisclosureButton>
                {showChecklist && (
                  <div id="permit-submission-checklist-2" className="mt-2 space-y-1.5 pl-2 border-l-2 border-primary-500/30">
                    {evalResult.checklist.map((item) => (
                      <div
                        key={item.id}
                        className="text-[11px] py-1 border-b border-surface-100 dark:border-surface-800 last:border-b-0 space-y-0.5"
                      >
                        <div className="font-semibold text-surface-800 dark:text-surface-200 flex items-center justify-between gap-2">
                          <span>{item.label}</span>
                          {item.required && (
                            <span className="text-[9px] font-mono text-state-error uppercase font-bold">Required</span>
                          )}
                        </div>
                        <p className="text-[10px] text-surface-500">{item.description}</p>
                        {item.citation && (
                          <span className="text-[9px] font-mono text-surface-400 block">
                            Citation: {item.citation.citation}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )
      ) : (
        intentMatch && !isEvaluating && (
          <div className="p-3.5 rounded-xl border border-primary-500/30 bg-primary-500/5 dark:bg-primary-500/10 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-primary-500" />
                <span className="text-xs font-bold text-surface-900 dark:text-surface-100">
                  Statutory Match: &quot;{intentMatch.statutoryUseName}&quot;
                </span>
              </div>
              {getStatusBadge(intentMatch.regulatoryStatus)}
            </div>
            <p className="text-[11px] text-surface-600 dark:text-surface-300">
              {intentMatch.explanation}
            </p>
            <div className="text-[10px] font-mono text-surface-400 flex items-center gap-2">
              <span>By-law: {intentMatch.policyReference}</span>
              {intentMatch.applicationType && (
                <span>• Application: {intentMatch.applicationType}</span>
              )}
            </div>
          </div>
        )
      )}

      {evalResult ? (
        evalResult.status === 'INSUFFICIENT_EVIDENCE' || (!evalResult.pathways || evalResult.pathways.length === 0) ? (
          /* Empty / Unassessed State */
          <div className="p-3.5 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 text-xs space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-bold text-surface-800 dark:text-surface-200">
                <Info className="w-4 h-4 text-surface-400" />
                <span>Statutory Pre-Screen: &quot;{evalResult.concept.inputQuery || searchQuery}&quot;</span>
              </div>
              {getStatusBadge(evalResult.primaryVerdict)}
            </div>
            <p className="text-[11px] text-surface-500">
              {evalResult.ambiguity?.details ||
                'No statutory pathways identified. Proposed use or zoning is unassessed under the verified scheme.'}
            </p>
          </div>
        ) : (
          /* Success State with Pathways */
          <div className="p-3.5 rounded-xl border border-primary-500/30 bg-primary-500/5 dark:bg-primary-500/10 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-primary-500 shrink-0" />
                <span className="text-xs font-bold text-surface-900 dark:text-surface-100">
                  Statutory Match: &quot;{evalResult.concept.resolvedStatutoryUse || evalResult.concept.inputQuery}&quot;
                </span>
              </div>
              {getStatusBadge(evalResult.primaryVerdict)}
            </div>

            {/* Ambiguity or Scale Details */}
            {evalResult.status === 'AMBIGUOUS' && evalResult.ambiguity && (
              <div className="p-2.5 rounded-lg bg-state-warning/10 border border-state-warning/25 text-[11px] text-state-warning space-y-1.5">
                <p className="font-medium">{evalResult.ambiguity.details}</p>
                {evalResult.ambiguity.conditionalBreakdown && evalResult.ambiguity.conditionalBreakdown.length > 0 && (
                  <div className="space-y-1 pt-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500">
                      Scale Condition Breakdown
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {evalResult.ambiguity.conditionalBreakdown.map((item, idx) => (
                        <div
                          key={idx}
                          className="p-1.5 rounded bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 text-[10px]"
                        >
                          <span className="font-bold text-surface-900 dark:text-surface-100 block">{item.condition}</span>
                          <span className="text-state-warning font-semibold">{item.verdict.replace(/_/g, ' ')}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Dual-Citation Pathways */}
            {evalResult.pathways && evalResult.pathways.length > 0 && (
              <div className="space-y-1.5 pt-1">
                {evalResult.pathways.map((pathway, pIdx) => (
                  <div
                    key={pIdx}
                    className="p-2.5 rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 text-xs space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-surface-800 dark:text-surface-200">
                        {pathway.basis === 'USE_SCALE_CEILING' ? 'Scale Ceiling Departure' : 'Statutory Entitlement Pathway'}
                      </span>
                      {getStatusBadge(pathway.verdict)}
                    </div>
                    {pathway.notes && (
                      <p className="text-[11px] text-surface-600 dark:text-surface-300">{pathway.notes}</p>
                    )}

                    {/* Dual Citations Display */}
                    <div className="pt-1.5 border-t border-surface-200 dark:border-surface-800 space-y-1 text-[11px]">
                      {pathway.applicationType && (
                        <div className="flex items-start gap-1.5">
                          <span className="text-[10px] font-mono font-bold text-primary-600 dark:text-primary-400 bg-primary-500/10 px-1.5 py-0.5 rounded shrink-0">
                            MPBL Application
                          </span>
                          <span className="text-surface-700 dark:text-surface-300 font-medium">
                            {pathway.applicationType.citation}
                          </span>
                        </div>
                      )}
                      <div className="flex items-start gap-1.5">
                        <span className="text-[10px] font-mono font-bold text-state-info bg-state-info/10 px-1.5 py-0.5 rounded shrink-0">
                          Scheme Right
                        </span>
                        <span className="text-surface-700 dark:text-surface-300 font-medium">
                          {pathway.schemeReference.citation}
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Partial Failure Notice: when a formal application verdict lacks checklist */}
            {['CONSENT_REQUIRED', 'REZONING_REQUIRED', 'DEPARTURE_REQUIRED'].includes(evalResult.primaryVerdict) &&
              (!evalResult.checklist || evalResult.checklist.length === 0) && (
                <div className="p-2 rounded bg-state-warning/10 border border-state-warning/25 text-[10px] text-state-warning font-medium">
                  Advisory note: Submission checklist currently unavailable for this category; feasibility classification is retained.
                </div>
              )}

            {/* Curated Submission Checklist Accordion */}
            {evalResult.checklist && evalResult.checklist.length > 0 && (
              <div className="pt-2 border-t border-surface-200 dark:border-surface-800">
                <DisclosureButton
                  expanded={showChecklist}
                  controlsId="permit-submission-checklist-3"
                  onClick={() => setShowChecklist(!showChecklist)}
                  className="flex items-center justify-between w-full text-xs font-semibold text-primary-600 dark:text-primary-400 hover:underline cursor-pointer py-1"
                >
                  <span className="flex items-center gap-1.5">
                    <FileCheck className="w-3.5 h-3.5" />
                    Submission Checklist ({evalResult.checklist.length} items)
                  </span>
                  {showChecklist ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </DisclosureButton>
                {showChecklist && (
                  <div id="permit-submission-checklist-3" className="mt-2 space-y-1.5 pl-2 border-l-2 border-primary-500/30">
                    {evalResult.checklist.map((item) => (
                      <div
                        key={item.id}
                        className="text-[11px] py-1 border-b border-surface-100 dark:border-surface-800 last:border-b-0 space-y-0.5"
                      >
                        <div className="font-semibold text-surface-800 dark:text-surface-200 flex items-center justify-between gap-2">
                          <span>{item.label}</span>
                          {item.required && (
                            <span className="text-[9px] font-mono text-state-error uppercase font-bold">Required</span>
                          )}
                        </div>
                        <p className="text-[10px] text-surface-500">{item.description}</p>
                        {item.citation && (
                          <span className="text-[9px] font-mono text-surface-400 block">
                            Citation: {item.citation.citation}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )
      ) : (
        intentMatch && !isEvaluating && (
          <div className="p-3.5 rounded-xl border border-primary-500/30 bg-primary-500/5 dark:bg-primary-500/10 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-primary-500" />
                <span className="text-xs font-bold text-surface-900 dark:text-surface-100">
                  Statutory Match: &quot;{intentMatch.statutoryUseName}&quot;
                </span>
              </div>
              {getStatusBadge(intentMatch.regulatoryStatus)}
            </div>
            <p className="text-[11px] text-surface-600 dark:text-surface-300">
              {intentMatch.explanation}
            </p>
            <div className="text-[10px] font-mono text-surface-400 flex items-center gap-2">
              <span>By-law: {intentMatch.policyReference}</span>
              {intentMatch.applicationType && (
                <span>• Application: {intentMatch.applicationType}</span>
              )}
            </div>
          </div>
        )
      )}

      {/* 4. Primary Permitted Uses Schedule */}
      {(selectedFilter === 'ALL' || selectedFilter === 'PRIMARY') && visiblePrimary.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-bold uppercase tracking-wider text-surface-500">
              Primary Permitted Rights
            </h4>
            <span className="text-[10px] font-mono text-state-success">
              As of Right
            </span>
          </div>
          <div className="space-y-1.5">
            {visiblePrimary.map((use: DmsUseEntry, i: number) => (
              <div
                key={i}
                className="p-2.5 rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 hover:border-surface-300 dark:hover:border-surface-700 transition-colors"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-surface-900 dark:text-surface-100">
                    {use.useName}
                  </span>
                  {use.sectionReference && (
                    <span className="text-[10px] font-mono text-surface-400">
                      {use.sectionReference}
                    </span>
                  )}
                </div>
                {use.description && (
                  <p className="text-[11px] text-surface-500 mt-1">{use.description}</p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 5. Additional & Consent Uses (Authenticated View vs Guest Paywall Blur) */}
      {isAuthenticated ? (
        <>
          {/* Additional Uses */}
          {(selectedFilter === 'ALL' || selectedFilter === 'ADDITIONAL') &&
            filteredAdditional.length > 0 && (
              <div className="space-y-2 pt-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-surface-500">
                    Additional Use Rights
                  </h4>
                  <span className="text-[10px] font-mono text-state-info">
                    Statutory Conditions Apply
                  </span>
                </div>
                <div className="space-y-1.5">
                  {filteredAdditional.map((use: DmsUseEntry, i: number) => (
                    <div
                      key={i}
                      className="p-2.5 rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-surface-900 dark:text-surface-100">
                          {use.useName}
                        </span>
                        {use.sectionReference && (
                          <span className="text-[10px] font-mono text-surface-400">
                            {use.sectionReference}
                          </span>
                        )}
                      </div>
                      {use.conditions && use.conditions.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {use.conditions.map((cond: string, ci: number) => (
                            <span
                              key={ci}
                              className="text-[10px] px-1.5 py-0.5 rounded bg-surface-200 dark:bg-surface-800 text-surface-600 dark:text-surface-300 font-mono"
                            >
                              {cond}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

          {/* Consent Uses */}
          {(selectedFilter === 'ALL' || selectedFilter === 'CONSENT') &&
            filteredConsent.length > 0 && (
              <div className="space-y-2 pt-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-surface-500">
                    Consent Uses (Section 42(i))
                  </h4>
                  <span className="text-[10px] font-mono text-state-warning">
                    Municipal Approval Required
                  </span>
                </div>
                <div className="space-y-1.5">
                  {filteredConsent.map((use: DmsUseEntry, i: number) => (
                    <div
                      key={i}
                      className="p-2.5 rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-surface-900 dark:text-surface-100">
                          {use.useName}
                        </span>
                        <span className="text-[10px] font-mono text-surface-400">
                          {use.applicationType || 'Section 42(i)'}
                        </span>
                      </div>
                      {use.description && (
                        <p className="text-[11px] text-surface-500 mt-1">{use.description}</p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
        </>
      ) : (
        /* Guest Frosted Glass Paywall Overlay (DEC-PERM026-05) */
        <div className="relative mt-4 rounded-xl overflow-hidden border border-primary-500/30">
          {/* Blurred Background Mock Schedule */}
          <div className="filter blur-sm select-none opacity-40 p-4 space-y-3 pointer-events-none bg-surface-100 dark:bg-surface-900">
            <div className="h-4 bg-surface-300 dark:bg-surface-700 rounded w-1/3" />
            <div className="h-10 bg-surface-200 dark:bg-surface-800 rounded" />
            <div className="h-10 bg-surface-200 dark:bg-surface-800 rounded" />
            <div className="h-4 bg-surface-300 dark:bg-surface-700 rounded w-1/4 mt-3" />
            <div className="h-10 bg-surface-200 dark:bg-surface-800 rounded" />
          </div>

          {/* Frosted Glass Foreground CTA Card */}
          <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-surface-900/60 backdrop-blur-md">
            <div className="w-9 h-9 rounded-full bg-primary-500/20 border border-primary-500/30 flex items-center justify-center mb-2">
              <Lock className="w-4 h-4 text-primary-400" />
            </div>
            <h4 className="text-xs font-bold text-white mb-1">
              Unlock Full Land Use & Consent Matrix
            </h4>
            <p className="text-[11px] text-surface-300 max-w-xs mb-3">
              Sign in to unlock full statutory additional and consent use matrix with departure delta evaluation.
            </p>
            <Button
              size="sm"
              variant="default"
              onClick={() => navigate('/signin')}
              className="text-xs font-semibold min-h-[44px] px-5 bg-primary-500 hover:bg-primary-600 text-white cursor-pointer"
            >
              Sign in to unlock full matrix
            </Button>
          </div>
        </div>
      )}

      {/* 6. Statutory Disclaimer Box (RES-022 / DEC-PERM026-06) */}
      <div className="p-3 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-100/50 dark:bg-surface-900/50 text-[10px] text-surface-500 space-y-1">
        <div className="flex items-center gap-1.5 font-semibold text-surface-700 dark:text-surface-300">
          <Info className="w-3.5 h-3.5 text-primary-500 shrink-0" />
          <span>Statutory Intelligence Disclaimer</span>
        </div>
        <p>
          CapeWise Feasibility Dossiers provide indicative statutory intelligence based on CoCT DMS 2015 and do not constitute formal municipal zoning certificates or town planning consulting advice.
        </p>
      </div>
    </div>
  );
};
