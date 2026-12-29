/**
 * ============================================================
 * FILE: src/components/property/AIZoningPanel.tsx
 * PURPOSE:
 *   AI-powered zoning analysis card for Cape Town properties. Routes
 *   DMS-grounded parcel prompts through geminiService.generateText inside
 *   useParcelAsyncFetch with AbortSignal cancellation and sequence guards,
 *   rendering verified DMS 2015 fallback rules or a fail-closed notice for
 *   unmapped zones.
 *
 * RESPONSIBILITIES:
 *   - Fetch Gemini zoning insights via geminiService.generateText with
 *     AbortSignal cancellation and monotonic sequence guards on parcel change
 *   - Inject resolved DMS 2015 bulk parameters (getDmsZoningParams and
 *     DevelopmentRightsService.evaluateDevelopmentRights) and OPW_DESC
 *     overlay badges into the prompt within the 8000-char proxy limit
 *   - Preserve HTTP 401 / unauthenticated sign-in error UI without fallback
 *   - Render deterministic DMS 2015 rules for mapped zones and fail closed
 *     with a Section 13 verification notice for unmapped codes on fallback
 *   - Provide copy-to-clipboard and re-analyse actions
 *
 * ARCHITECTURE ROLE:
 *   Client consumer of geminiService and statutory DMS 2015 services;
 *   converts statutory zoning attributes and overlays into a grounded
 *   planning synthesis.
 *
 * KEY ELEMENTS:
 *   - AIZoningPanel component (props: zoningCode, zoningCategory, municipality, parcelData)
 *   - parseOverlayZones: parses semicolon-delimited OPW_DESC overlay strings
 *   - buildZoningSynthesisPrompt: builds <= 8000-char DMS + overlay prompt
 *   - buildDeterministicDmsFallback: mapped DMS formatter + fail-closed notice
 *
 * DEPENDENCIES:
 *   - react-markdown for rendering insight text
 *   - @/hooks/useParcelAsyncFetch (abortable parcel-scoped fetch lifecycle)
 *   - @/services/geminiService (generateText proxy call)
 *   - @/services/ZoningEnvelopeMassingService (findExactDmsZoningParams, getDmsZoningParams)
 *   - @/services/planning/DevelopmentRightsService (evaluateDevelopmentRights)
 *   - Card, Button UI components
 *   - lucide-react icons
 *
 * DATA FLOW:
 *   Input:
 *     zoningCode, zoningCategory, municipality, parcelData
 *   Output:
 *     Grounded Markdown synthesis rendered via ReactMarkdown
 *
 * CHANGE NOTES:
 *   - 2026-09-14: forwards Firebase ID token on insights proxy path; HTTP 401
 *     surfaces the sign-in error UI (no fallback write)
 *   - 2026-12-29: migrated to geminiService.generateText + useParcelAsyncFetch
 *     with AbortSignal/sequence guards, DMS 2015 & OPW_DESC prompt grounding,
 *     and exact-match deterministic fallback with fail-closed unmapped notice
 * ============================================================
 */
import React, { useState, useRef } from 'react';
import { Sparkles, MessageSquare, AlertCircle, Copy, Check } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { useParcelAsyncFetch } from '@/hooks/useParcelAsyncFetch';
import { geminiService, type GenerateTextFailureReason } from '@/services/geminiService';
import {
  DMS_STATUTORY_DISCLAIMER,
  findExactDmsZoningParams,
  getDmsZoningParams,
} from '@/services/ZoningEnvelopeMassingService';
import { DevelopmentRightsService } from '@/services/planning/DevelopmentRightsService';

export const MAX_ZONING_PROMPT_CHARS = 7800;

const ZONING_SYSTEM_INSTRUCTION =
  'You are an urban planner, land use attorney, and zoning policy analyst specializing in the City of Cape Town Development Management Scheme (DMS 2015). Provide an authoritative, precise, and practical zoning synthesis strictly grounded in the supplied DMS parameters and overlay zones. Do not invent facts or default unmapped zones to residential rules.';

interface AIZoningPanelProps {
  zoningCode: string;
  zoningCategory: string;
  municipality: string;
  parcelData: any;
}

export interface ZoningPromptContext {
  zoningCode: string;
  zoningCategory: string;
  municipality: string;
  erfNumber: string;
  erfAreaSqm: number;
  overlays: string[];
}

export function parseOverlayZones(parcelData: any): string[] {
  const raw = parcelData?.zoningFeature?.properties?.OPW_DESC;
  if (typeof raw !== 'string' || !raw.trim()) {
    return [];
  }
  const seen = new Set<string>();
  const overlays: string[] = [];
  for (const part of raw.split(';')) {
    const trimmed = part.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      overlays.push(trimmed);
    }
  }
  return overlays;
}

export function extractParcelAreaSqm(parcelData: any): number {
  const candidates = [
    parcelData?.properties?.SHAPE_Area,
    parcelData?.extentM2,
    parcelData?.areaSqm,
    parcelData?.extent,
  ];
  for (const value of candidates) {
    const num = Number(value);
    if (Number.isFinite(num) && num > 0) {
      return num;
    }
  }
  return 0;
}

export function buildZoningSynthesisPrompt(ctx: ZoningPromptContext): string {
  const exactDms = findExactDmsZoningParams(ctx.zoningCode);
  const resolvedDms = exactDms ? getDmsZoningParams(exactDms.code) : null;
  const devRights = exactDms
    ? DevelopmentRightsService.evaluateDevelopmentRights({
        zoningCode: exactDms.code,
        erfAreaSqm: ctx.erfAreaSqm,
      })
    : null;

  const extentText = ctx.erfAreaSqm > 0 ? `${Math.round(ctx.erfAreaSqm)} sqm` : 'Unknown';
  const overlaySection =
    ctx.overlays.length > 0
      ? ctx.overlays.map((overlay) => `  - ${overlay}`).join('\n')
      : '  - None recorded on parcel zoning feature';

  const dmsSection =
    resolvedDms && devRights
      ? [
          `- **Resolved DMS 2015 Base Zone**: ${resolvedDms.code} — ${resolvedDms.name} (${resolvedDms.schemeName})`,
          `- **Floor Factor**: ${resolvedDms.floorFactor}${resolvedDms.maxFloorSpaceCapM2 ? ` (statutory cap: ${resolvedDms.maxFloorSpaceCapM2} m²)` : ''}${devRights.maxGfaSqm > 0 ? ` • Max Permissible GFA: ${devRights.maxGfaSqm} m²` : ''}`,
          `- **Max Height**: ${resolvedDms.maxPermissibleHeightMeters.toFixed(1)} m wall-plate / ${resolvedDms.maxPermissibleHeightRoofMeters.toFixed(1)} m roof (~${resolvedDms.estimatedStoreys} storeys)`,
          `- **Coverage Limit**: ${devRights.coveragePct}% (base scheme ${resolvedDms.maxCoveragePercent}%)${devRights.maxCoverageSqm > 0 ? ` • Max Coverage Footprint: ${devRights.maxCoverageSqm} m²` : ''}`,
          `- **Setbacks (DMS Base / Evaluated)**: Street ${resolvedDms.setbacks.street} (eval ${devRights.setbacks.streetSetbackM} m); Common ${resolvedDms.setbacks.commonBoundary} (eval ${devRights.setbacks.commonSetbackM} m); Rear ${resolvedDms.setbacks.rear} (eval ${devRights.setbacks.rearSetbackM} m)`,
          `- **Primary Permitted Uses**: ${resolvedDms.primaryUses.join(', ')}`,
          `- **Consent Uses**: ${resolvedDms.consentUses.join(', ')}`,
          devRights.secondaryDwelling
            ? `- **Secondary Dwelling (${devRights.secondaryDwelling.policyReference})**: ${devRights.secondaryDwelling.status}, max footprint ${devRights.secondaryDwelling.maxFootprintSqm} m², roof max ${devRights.secondaryDwelling.maxHeightRoofM} m, parking ${devRights.secondaryDwelling.parkingBaysRequired} bay(s) (${devRights.parkingStandard.zone})`
            : null,
          devRights.commercialBulk
            ? `- **Commercial Bulk Rights**: Floor factor ${devRights.commercialBulk.floorFactor}, max height ${devRights.commercialBulk.maxHeightM} m, max GFA ${devRights.commercialBulk.maxPermissibleGfaSqm} m²`
            : null,
          `- **Parking Standard (${devRights.parkingStandard.zone})**: ${devRights.parkingStandard.totalBaysRequired} total bay(s) evaluated`,
        ]
          .filter(Boolean)
          .join('\n')
      : `- **Resolved DMS 2015 Base Zone**: Unmapped in local DMS_ZONING_DATABASE for designation "${ctx.zoningCode || 'Unknown'}". Do NOT assume SR1 or residential parameters; explicitly advise verifying formal rights via a City of Cape Town Section 13 zoning certificate.`;

  const prompt = `Explain Cape Town zoning regulations and development rights for:
- **Zoning Designation**: ${ctx.zoningCode || 'Unknown'}
- **Category**: ${ctx.zoningCategory || 'Unknown'}
- **Allotment Area / Suburb**: ${ctx.municipality || 'Cape Town'}
- **Erf Number**: ${ctx.erfNumber || 'N/A'}
- **Extent**: ${extentText}

### Resolved Statutory DMS 2015 Context
${dmsSection}

### Active Overlay Zones / Policy Context (OPW_DESC)
${overlaySection}

Please compile a detailed and practical urban planning overview strictly grounded in the supplied City of Cape Town Development Management Scheme (DMS 2015) parameters and overlay zones above:
1. **Primary Permitted Uses**: What is allowed by right under this base zone?
2. **Consent Uses**: What requires municipal consent approval?
3. **Core Development Parameters**: Floor factor, max height limits, coverage, street/common/rear setbacks, and parking rules.
4. **Overlay Zones, Development Potential & Risks**: Explain how any recorded OPW_DESC overlay zones restrict or modify base rights, and note departures or Section 13 verification requirements.

Use professional South African planning terminology (such as 'erection', 'departures', 'floor space', 'setbacks'). Format using clean Markdown headings and bullet points.`;

  if (prompt.length <= MAX_ZONING_PROMPT_CHARS) {
    return prompt;
  }
  return `${prompt.slice(0, MAX_ZONING_PROMPT_CHARS - 32)}\n\n[Truncated to fit proxy limit]`;
}

export function buildDeterministicDmsFallback(ctx: ZoningPromptContext): string {
  const exactDms = findExactDmsZoningParams(ctx.zoningCode);
  const extentLabel = ctx.erfAreaSqm > 0 ? `${Math.round(ctx.erfAreaSqm)} m²` : 'Not specified';
  const overlayBlock =
    ctx.overlays.length > 0
      ? ctx.overlays.map((overlay) => `- **${overlay}**: Overlay provisions may supersede or restrict base zone rights.`).join('\n')
      : '- No overlay zones (`OPW_DESC`) recorded on this parcel zoning feature.';

  if (!exactDms) {
    return `### Unmapped Zoning Designation — Statutory Verification Required

**Designation**: ${ctx.zoningCode || 'Unknown'}  
**Category**: ${ctx.zoningCategory || 'Unspecified'}  
**Jurisdiction**: City of Cape Town Metro (${ctx.municipality || 'Cape Town'})  
**Erf / Cadastre**: ${ctx.erfNumber || 'N/A'} • **Extent**: ${extentLabel}

---

#### Statutory Verification Notice
- **Unmapped DMS Base Zone**: \`${ctx.zoningCode || 'Unknown'}\` is not mapped in the local Cape Town DMS 2015 base-zone parameter schedule.
- To avoid inaccurate development assumptions, CapeWise does not display guessed floor factors, height limits, setbacks, or residential parking rules for unmapped designations.
- Confirm formal primary uses, consent uses, bulk controls, and applicable conditions via an official **City of Cape Town Section 13 zoning certificate** or the current Development Management Scheme schedule.

#### Recorded Overlay Zones (OPW_DESC)
${overlayBlock}

*${DMS_STATUTORY_DISCLAIMER}*`;
  }

  const resolvedDms = getDmsZoningParams(exactDms.code);
  const devRights = DevelopmentRightsService.evaluateDevelopmentRights({
    zoningCode: resolvedDms.code,
    erfAreaSqm: ctx.erfAreaSqm,
  });

  const primaryUsesList = resolvedDms.primaryUses.map((use) => `- ${use}`).join('\n');
  const consentUsesList = resolvedDms.consentUses.map((use) => `- ${use}`).join('\n');

  const secondaryDwellingLine = devRights.secondaryDwelling?.permitted
    ? `\n- **Secondary Dwelling (${devRights.secondaryDwelling.policyReference})**: Permitted as a primary right (up to ${devRights.secondaryDwelling.maxFootprintSqm} m² footprint, ${devRights.secondaryDwelling.maxHeightRoofM.toFixed(1)} m roof height).`
    : '';

  const gfaSuffix = devRights.maxGfaSqm > 0 ? ` • Max Permissible GFA: ${devRights.maxGfaSqm} m²` : '';
  const coverageSuffix = devRights.maxCoverageSqm > 0 ? ` (${devRights.maxCoverageSqm} m² max footprint)` : '';
  const floorCapSuffix = resolvedDms.maxFloorSpaceCapM2
    ? ` (statutory cap: ${resolvedDms.maxFloorSpaceCapM2} m²)`
    : '';

  return `### Cape Town Development Management Scheme (DMS 2015) Statutory Summary

**Designation**: ${resolvedDms.code} — ${resolvedDms.name}  
**Jurisdiction**: City of Cape Town Metro (${ctx.municipality || 'Cape Town'})  
**Erf / Cadastre**: ${ctx.erfNumber || 'N/A'} • **Extent**: ${extentLabel}

---

#### 1. Primary Permitted Uses
${primaryUsesList}

#### 2. Consent Uses (Requires Council Approval)
${consentUsesList}

#### 3. Core Development Parameters (DMS 2015)
- **Floor Factor (Bulk)**: ${resolvedDms.floorFactor}${floorCapSuffix}${gfaSuffix}
- **Maximum Height Limit**: ${resolvedDms.maxPermissibleHeightMeters.toFixed(1)} m wall-plate / ${resolvedDms.maxPermissibleHeightRoofMeters.toFixed(1)} m roof (~${resolvedDms.estimatedStoreys} storeys)
- **Maximum Coverage**: ${resolvedDms.maxCoveragePercent}%${coverageSuffix}
- **Street Setback**: ${resolvedDms.setbacks.street}
- **Common Boundary Setback**: ${resolvedDms.setbacks.commonBoundary}
- **Rear Setback**: ${resolvedDms.setbacks.rear}${secondaryDwellingLine}

#### 4. Overlay Zones & Statutory Verification
${overlayBlock}

*${DMS_STATUTORY_DISCLAIMER}*`;
}

export const AIZoningPanel: React.FC<AIZoningPanelProps> = ({
  zoningCode,
  zoningCategory,
  municipality,
  parcelData,
}) => {
  const [copied, setCopied] = useState<boolean>(false);
  const activeRequestIdRef = useRef<number>(0);

  const overlays = parseOverlayZones(parcelData);
  const overlaysSignature = overlays.join(';');
  const erfAreaSqm = extractParcelAreaSqm(parcelData);
  const erfNumber = parcelData?.erfNumber ? String(parcelData.erfNumber) : 'N/A';

  const parcelKey = String(
    parcelData?.id ?? parcelData?.erfNumber ?? parcelData?.sgKey ?? zoningCode ?? ''
  );

  const { data: insight, isLoading, error, refetch } = useParcelAsyncFetch<string>({
    parcelKey,
    enabled: Boolean(zoningCode && zoningCode.trim()),
    deps: [zoningCode, zoningCategory, municipality, erfNumber, erfAreaSqm, overlaysSignature],
    onStart: (requestId) => {
      activeRequestIdRef.current = requestId;
      setCopied(false);
    },
    fetcher: async (signal) => {
      const ctx: ZoningPromptContext = {
        zoningCode,
        zoningCategory,
        municipality,
        erfNumber,
        erfAreaSqm,
        overlays,
      };
      const prompt = buildZoningSynthesisPrompt(ctx);
      let failureReason: GenerateTextFailureReason | null = null;

      const text = await geminiService.generateText(
        prompt,
        ZONING_SYSTEM_INSTRUCTION,
        signal,
        {
          onErrorStatus: (reason) => {
            failureReason = reason;
          },
        }
      );

      if (signal.aborted) {
        return null;
      }

      if (failureReason === 'unauthorized') {
        throw new Error('Authentication required. Please sign in to use AI zoning analysis.');
      }

      if (text && failureReason !== 'quota') {
        return text;
      }

      return buildDeterministicDmsFallback(ctx);
    },
    onSettled: ({ requestId, signal }) => {
      if (signal.aborted || requestId !== activeRequestIdRef.current) {
        return;
      }
    },
  });

  const handleCopy = () => {
    if (!insight) return;
    navigator.clipboard?.writeText(insight);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <Card className="shadow-none border border-state-success/20 bg-state-success/10 overflow-hidden relative">
      <div className="absolute top-0 right-0 p-4">
        <div className="w-16 h-16 bg-state-success/5 rounded-full blur-2xl pointer-events-none" />
      </div>

      <div className="p-4 border-b border-state-success/20 bg-state-success/5 flex items-center justify-between">
        <div className="flex items-center gap-2 text-sm font-semibold text-state-success">
          <Sparkles className="h-4.5 w-4.5 shrink-0 text-state-success animate-pulse" />
          <span>CapeTown DMS AI Zoning Analyser</span>
        </div>
        {insight && !isLoading && (
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={handleCopy}
              className="text-xs text-state-success hover:text-state-success flex items-center gap-1.5 h-8 px-2.5"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-state-success" />
                  <span>Copied!</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy analysis</span>
                </>
              )}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={refetch}
              className="text-xs border-state-success/20 text-state-success hover:bg-state-success/10 h-8 px-3"
            >
              Re-analyse
            </Button>
          </div>
        )}
      </div>

      <div className="p-6">
        {isLoading ? (
          <div className="flex flex-col items-center justify-center py-10 gap-3">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-state-success border-t-transparent" />
            <div className="flex flex-col items-center gap-1">
              <span className="text-xs font-semibold text-state-success font-mono animate-pulse">Running CCT-DMS Policy Query...</span>
              <span className="text-[10px] text-state-success/70">Consulting statutory land use registers and overlay guidelines</span>
            </div>
          </div>
        ) : error ? (
          <div className="bg-state-error-bg border border-state-error-border text-state-error rounded-lg p-4 flex gap-3 text-xs items-start">
            <AlertCircle className="h-4.5 w-4.5 text-state-error shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="font-bold">Analysis Suspended</p>
              <p className="opacity-90 mt-1">{error.message}</p>
              <Button
                variant="outline"
                size="sm"
                onClick={refetch}
                className="mt-3 border-state-error-border text-state-error hover:bg-state-error-bg h-7 text-[10px] uppercase font-bold"
              >
                Retry Request
              </Button>
            </div>
          </div>
        ) : insight ? (
          <div className="prose prose-sm max-w-none text-surface-700 prose-headings:text-state-success prose-a:text-state-success font-sans leading-relaxed">
            <ReactMarkdown>{insight}</ReactMarkdown>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center text-center py-6">
            <MessageSquare className="h-8 w-8 text-state-success mb-2" />
            <p className="text-xs text-state-success/70 font-medium">Ready to explain the statutory DMS development rights.</p>
            <Button
              onClick={refetch}
              className="mt-3 bg-state-success-solid hover:bg-state-success-solid/90 text-state-success-on-solid font-bold h-8 text-xs"
            >
              Generate AI Zoning Synthesis
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
};
