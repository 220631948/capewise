/**
 * ============================================================
 * FILE: src/components/property/AIZoningPanel.tsx
 * PURPOSE:
 *   AI-powered zoning analysis card for Cape Town properties. Injects
 *   deterministic City of Cape Town DMS 2015 base-zone rules,
 *   DevelopmentRightsService evaluations, and OPW_DESC overlay zones
 *   into geminiService.generateText inside useParcelAsyncFetch so every
 *   parcel switch cancels in-flight requests and clears stale output.
 *
 * RESPONSIBILITIES:
 *   - Fetch Gemini zoning insights via useParcelAsyncFetch + geminiService.generateText
 *   - Inject resolved DMS 2015 bulk parameters and OPW_DESC overlay zones into prompts
 *   - Preserve HTTP 401 sign-in error handling without serving fallback text to guests
 *   - Render deterministic DMS 2015 fallback for mapped zones and fail closed for unmapped zones
 *   - Provide copy-to-clipboard and re-analyse / retry actions
 *
 * ARCHITECTURE ROLE:
 *   Client consumer of geminiService, ZoningEnvelopeMassingService, and
 *   DevelopmentRightsService; converts statutory zoning attributes into
 *   a grounded planning synthesis.
 *
 * KEY ELEMENTS:
 *   - AIZoningPanel component (props: zoningCode, zoningCategory, municipality, parcelData)
 *   - parseOverlayZones: parses OPW_DESC semicolon-delimited overlay badges
 *   - buildAIZoningPrompt: constructs DMS + overlay grounded prompt (< 8000 chars)
 *   - buildDeterministicDmsFallback: exact DMS_ZONING_DATABASE formatter with fail-closed unmapped notice
 *
 * DEPENDENCIES:
 *   - react-markdown for rendering insight text
 *   - @/hooks/useParcelAsyncFetch (abortable parcel-scoped fetch lifecycle)
 *   - @/services/geminiService (generateText, scrubParcelData)
 *   - @/services/ZoningEnvelopeMassingService (resolveExactDmsZoningParams, getDmsZoningParams, DMS_STATUTORY_DISCLAIMER)
 *   - @/services/planning/DevelopmentRightsService (evaluateDevelopmentRights)
 *   - Card, Button UI components
 *   - lucide-react icons
 *
 * DATA FLOW:
 *   Input:
 *     zoningCode, zoningCategory, municipality, parcelData
 *   Output:
 *     insight string state rendered as Markdown (via geminiService.generateText or deterministic DMS fallback)
 *
 * CHANGE NOTES:
 *   - 2026-09-14 (TD-1): forwards Firebase ID token on insights proxy path;
 *     HTTP 401 surfaces the error UI (no fallback write)
 *   - 2026-12-29: Adopted useParcelAsyncFetch + geminiService.generateText with
 *     AbortSignal/sequence guards, DMS 2015 + OPW_DESC prompt injection (< 8000 chars),
 *     and exact DMS_ZONING_DATABASE fail-closed fallback replacing substring heuristics.
 * ============================================================
 */
import React, { useState, useMemo, useRef } from 'react';
import { Sparkles, MessageSquare, AlertCircle, Copy, Check } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { useParcelAsyncFetch } from '@/hooks/useParcelAsyncFetch';
import { geminiService, type GroundingCitation } from '@/services/geminiService';
import { GroundingCitationsBar } from '@/components/ai/GroundingCitationsBar';
import {
  DMS_STATUTORY_DISCLAIMER,
  getDmsZoningParams,
  resolveExactDmsZoningParams,
} from '@/services/ZoningEnvelopeMassingService';
import { DevelopmentRightsService } from '@/services/planning/DevelopmentRightsService';
import {
  DMS_SECONDARY_DWELLING_CITATION,
  OFFICIAL_ZONING_CERTIFICATE_LABEL,
  OFFICIAL_ZONING_CERTIFICATE_LOWER,
} from '@/services/statutoryCitationConstants';

export const AI_ZONING_MAX_PROMPT_CHARS = 7800;

export const AI_ZONING_SYSTEM_INSTRUCTION =
  'You are an urban planner and zoning policy analyst specializing in the City of Cape Town Development Management Scheme (DMS 2015). Ground your synthesis strictly in the provided statutory DMS parameters, development rights evaluation, and overlay zones. Do not invent parameters or uses for unmapped zoning codes.';

export const AI_ZONING_AUTH_ERROR =
  'Authentication required. Please sign in to use AI zoning analysis.';

export interface AIZoningParcelData {
  id?: string;
  erfNumber?: string;
  extentSqm?: number;
  areaSqm?: number;
  area?: number;
  properties?: {
    SHAPE_Area?: number;
    [key: string]: unknown;
  };
  zoningFeature?: {
    properties?: {
      OPW_DESC?: string;
      CODE_DESC?: string;
      ZON_SCHM?: string;
      [key: string]: unknown;
    };
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface AIZoningPanelProps {
  zoningCode: string;
  zoningCategory: string;
  municipality: string;
  parcelData: AIZoningParcelData | null | undefined;
}

/**
 * Extracts and deduplicates overlay zone names from `parcelData.zoningFeature.properties.OPW_DESC`.
 */
export function parseOverlayZones(parcelData: AIZoningParcelData | null | undefined): string[] {
  const raw = parcelData?.zoningFeature?.properties?.OPW_DESC;
  if (typeof raw !== 'string' || !raw.trim()) {
    return [];
  }
  const seen = new Set<string>();
  const overlays: string[] = [];
  for (const part of raw.split(';')) {
    const trimmed = part.trim();
    if (trimmed && !seen.has(trimmed.toLowerCase())) {
      seen.add(trimmed.toLowerCase());
      overlays.push(trimmed);
    }
  }
  return overlays;
}

function extractErfAreaSqm(parcelData: AIZoningParcelData | null | undefined): number {
  const candidate =
    parcelData?.properties?.SHAPE_Area ??
    parcelData?.extentSqm ??
    parcelData?.areaSqm ??
    parcelData?.area ??
    0;
  const numeric = Number(candidate);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : 0;
}

/**
 * Builds a DMS 2015 + overlay-grounded prompt strictly capped under the 8000-character
 * server validation limit in `createGeminiHandler`.
 */
export function buildAIZoningPrompt(params: {
  zoningCode: string;
  zoningCategory: string;
  municipality: string;
  parcelData: AIZoningParcelData | null | undefined;
}): string {
  const { zoningCode, zoningCategory, municipality, parcelData } = params;
  const scrubbed = parcelData ? geminiService.scrubParcelData(parcelData) : null;
  const erfNumber = scrubbed?.erfNumber ?? parcelData?.erfNumber ?? 'N/A';
  const erfAreaSqm = extractErfAreaSqm(parcelData);
  const overlays = parseOverlayZones(parcelData);
  const exactDms = resolveExactDmsZoningParams(zoningCode);

  const lines: string[] = [
    'Explain City of Cape Town zoning regulations and development rights for:',
    `- **Zoning Designation**: ${zoningCode || 'Unknown'}`,
    `- **Category**: ${zoningCategory || 'Unknown'}`,
    `- **Allotment Area / Suburb**: ${municipality || 'Cape Town'}`,
    `- **Erf Number**: ${erfNumber}`,
    `- **Extent**: ${erfAreaSqm > 0 ? `${Math.round(erfAreaSqm)} sqm` : 'Unknown'}`,
    `- **Overlay Zones (OPW_DESC)**: ${overlays.length > 0 ? overlays.join('; ') : 'None reported on parcel'}`,
  ];

  if (exactDms) {
    const resolvedDms = getDmsZoningParams(exactDms.code);
    const rights = DevelopmentRightsService.evaluateDevelopmentRights({
      zoningCode: exactDms.code,
      erfAreaSqm,
    });

    lines.push(
      '',
      'Statutory City of Cape Town DMS 2015 Reference Parameters:',
      `- **Codified Base Zone**: ${resolvedDms.name} (${resolvedDms.code})`,
      `- **Floor Factor**: ${resolvedDms.floorFactor}${resolvedDms.maxFloorSpaceCapM2 ? ` (statutory cap ${resolvedDms.maxFloorSpaceCapM2} sqm)` : ''}`,
      `- **Maximum Height**: ${resolvedDms.maxPermissibleHeightMeters} m wall plate / ${resolvedDms.maxPermissibleHeightRoofMeters} m roof (~${resolvedDms.estimatedStoreys} storeys)`,
      `- **Maximum Coverage**: ${
        erfAreaSqm > 0
          ? rights.coveragePct !== null && rights.maxCoverageSqm !== null
            ? `${rights.coveragePct}% (${Math.round(rights.maxCoverageSqm)} sqm)`
            : 'N/a (no statutory cap under DMS Item 22)'
          : resolvedDms.maxCoveragePercent !== null
            ? `${resolvedDms.maxCoveragePercent}%`
            : 'N/a (no statutory cap under DMS Item 22)'
      }`,
      ...(erfAreaSqm > 0
        ? [`- **Maximum Permissible GFA**: ${Math.round(rights.maxGfaSqm)} sqm`]
        : []),
      `- **Setbacks**: Street ${resolvedDms.setbacks.street}; Common ${resolvedDms.setbacks.commonBoundary}; Rear ${resolvedDms.setbacks.rear}`,
      `- **Primary Uses**: ${resolvedDms.primaryUses.join(', ')}`,
      `- **Consent Uses**: ${resolvedDms.consentUses.join(', ')}`,
    );

    if (rights.secondaryDwelling?.permitted) {
      lines.push(
        `- **Secondary Dwelling (${DMS_SECONDARY_DWELLING_CITATION})**: Primary right up to ${rights.secondaryDwelling.maxFootprintSqm} sqm (max roof ${rights.secondaryDwelling.maxHeightRoofM} m, ${rights.secondaryDwelling.parkingBaysRequired} parking bay(s)).`,
      );
    }
    if (rights.zoningCategory === 'Residential') {
      lines.push(
        `- **Parking Standard (${rights.parkingStandard.zone})**: ${rights.parkingStandard.mainDwellingBays} main bay(s), ${rights.parkingStandard.totalBaysRequired} total required.`,
      );
    }
  } else {
    lines.push(
      '',
      'Statutory DMS 2015 Lookup Status:',
      `- Zoning designation "${zoningCode || 'Unknown'}" is not codified in the deterministic DMS base-zone table. Do not substitute SR1 or commercial bulk limits; advise formal ${OFFICIAL_ZONING_CERTIFICATE_LOWER} verification.`,
    );
  }

  lines.push(
    '',
    'Compile a concise, practical urban planning overview grounded in the City of Cape Town Development Management Scheme (DMS 2015):',
    '1. **Primary Permitted Uses**: What is allowed as of right?',
    '2. **Consent Uses**: What requires municipal consent?',
    '3. **Core Development Parameters**: Floor factor, height limits, coverage, setbacks, and applicable parking rules.',
    '4. **Overlay Zones & Development Risks**: Explain how any listed OPW_DESC overlay zones, coverage limits, or departures constrain redevelopment.',
    '',
    'Use accurate South African planning terminology and clean Markdown headings and bullet points.',
  );

  const rawPrompt = lines.join('\n');
  if (rawPrompt.length <= AI_ZONING_MAX_PROMPT_CHARS) {
    return rawPrompt;
  }
  return `${rawPrompt.slice(0, AI_ZONING_MAX_PROMPT_CHARS - 24)}\n[Context truncated]`;
}

/**
 * Deterministic DMS 2015 fallback formatter used when live AI synthesis is
 * unavailable (non-401 error or quota exhaustion). Fails closed for unmapped
 * zoning codes (e.g. CO1, OS1, AG, TR1) rather than printing fabricated rules.
 */
export function buildDeterministicDmsFallback(params: {
  zoningCode: string;
  zoningCategory: string;
  municipality: string;
  parcelData: AIZoningParcelData | null | undefined;
}): string {
  const { zoningCode, zoningCategory, municipality, parcelData } = params;
  const exactDms = resolveExactDmsZoningParams(zoningCode);
  const erfAreaSqm = extractErfAreaSqm(parcelData);
  const erfNumber = parcelData?.erfNumber || 'Parcel Verified';
  const extentLabel = erfAreaSqm > 0 ? `${Math.round(erfAreaSqm)} m²` : 'Extent not reported';
  const overlays = parseOverlayZones(parcelData);

  if (!exactDms) {
    const overlaySection =
      overlays.length > 0
        ? `\n#### Overlay Zones Reported on Parcel (OPW_DESC)\n${overlays.map((o) => `- ${o}`).join('\n')}\n`
        : '';

    return `### Statutory Verification Required — Unmapped Zoning Code

**Designation**: ${zoningCode || 'Unspecified'}  
**Category**: ${zoningCategory || 'Not classified'}  
**Jurisdiction**: City of Cape Town Metro (${municipality || 'Cape Town'})  
**Erf / Cadastre**: ${erfNumber} • **Extent**: ${extentLabel}

---

#### Unmapped DMS 2015 Base Zone
- **Deterministic parameters unavailable**: Zoning code \`${zoningCode || 'Unspecified'}\` is not codified in CapeWise's deterministic DMS 2015 base-zone schedule.
- **Fail-closed safeguard**: Floor factor, maximum height, coverage limits, setbacks, and permitted/consent uses are intentionally withheld to avoid substituting unrelated residential or commercial parameters.
- **Recommended action**: Obtain a formal **${OFFICIAL_ZONING_CERTIFICATE_LABEL}** from the City of Cape Town Land Use Management office and consult the applicable chapter of the City of Cape Town Municipal Planning By-Law (DMS 2015) before making development decisions.
${overlaySection}
*${DMS_STATUTORY_DISCLAIMER}*`;
  }

  const rights = DevelopmentRightsService.evaluateDevelopmentRights({
    zoningCode: exactDms.code,
    erfAreaSqm,
  });

  const primaryUseBullets = exactDms.primaryUses.map((use) => `- **${use}**`).join('\n');
  const consentUseBullets = exactDms.consentUses.map((use) => `- **${use}**`).join('\n');

  const floorFactorDetail = exactDms.maxFloorSpaceCapM2
    ? `${exactDms.floorFactor} (statutory cap ${exactDms.maxFloorSpaceCapM2.toLocaleString('en-ZA')} m²)`
    : `${exactDms.floorFactor}`;

  const computedBulkLine =
    erfAreaSqm > 0
      ? `\n- **Calculated Max GFA (for ${Math.round(erfAreaSqm)} m² erf)**: ${Math.round(rights.maxGfaSqm).toLocaleString('en-ZA')} m²`
      : '';

  const coverageValue =
    erfAreaSqm > 0
      ? rights.coveragePct !== null && rights.maxCoverageSqm !== null
        ? `${rights.coveragePct}% (${Math.round(rights.maxCoverageSqm).toLocaleString('en-ZA')} m²)`
        : 'N/a (no statutory cap under DMS Item 22)'
      : exactDms.maxCoveragePercent !== null
        ? `${exactDms.maxCoveragePercent}%`
        : 'N/a (no statutory cap under DMS Item 22)';

  const parkingLine =
    rights.zoningCategory === 'Residential'
      ? `- **On-Site Parking (${rights.parkingStandard.zone})**: ${rights.parkingStandard.mainDwellingBays} bay(s) for primary dwelling (${rights.parkingStandard.totalBaysRequired} total with secondary dwelling where applicable).`
      : `- **On-Site Parking**: Governed by City of Cape Town DMS Chapter 15 non-residential parking ratios for ${exactDms.category} (${exactDms.code}) and applicable PT1/PT2 zone concessions.`;

  const secondaryDwellingBlock = rights.secondaryDwelling?.permitted
    ? `\n- **Secondary Dwelling Right (${DMS_SECONDARY_DWELLING_CITATION})**: Permitted as a primary right up to ${rights.secondaryDwelling.maxFootprintSqm} m² (max wall plate ${rights.secondaryDwelling.maxHeightWallPlateM} m, roof ${rights.secondaryDwelling.maxHeightRoofM} m).`
    : '';

  const overlayBlock =
    overlays.length > 0
      ? `\n#### 4. Parcel Overlay Zones (OPW_DESC)\n${overlays.map((o) => `- **${o}**: Overlay provisions may supersede or restrict base-zone DMS parameters.`).join('\n')}\n`
      : `\n#### 4. Overlay Zones & Statutory Notes\n- No OPW_DESC overlay zones were reported on this parcel record. Confirm heritage, coastal, or scenic-drive overlays with the City of Cape Town before submission.\n`;

  return `### Cape Town DMS 2015 Statutory Zoning Summary (Deterministic Fallback)

**Designation**: ${exactDms.name} (${exactDms.code})  
**Base Zone**: ${exactDms.baseZone}  
**Jurisdiction**: City of Cape Town Metro (${municipality || 'Cape Town'})  
**Erf / Cadastre**: ${erfNumber} • **Extent**: ${extentLabel}

---

#### 1. Primary Permitted Uses
${primaryUseBullets}

#### 2. Consent Uses (Requires Council Approval)
${consentUseBullets}

#### 3. Core Statutory Development Parameters (DMS 2015)
- **Floor Factor (Bulk)**: ${floorFactorDetail}${computedBulkLine}
- **Maximum Height Limit**: ${exactDms.maxPermissibleHeightMeters.toFixed(1)} m wall plate / ${exactDms.maxPermissibleHeightRoofMeters.toFixed(1)} m to top of roof (~${exactDms.estimatedStoreys} storeys)
- **Maximum Coverage**: ${coverageValue}
- **Street Setback**: ${exactDms.setbacks.street}
- **Common Boundary Setback**: ${exactDms.setbacks.commonBoundary}
- **Rear Setback**: ${exactDms.setbacks.rear}
${parkingLine}${secondaryDwellingBlock}
${overlayBlock}
*${DMS_STATUTORY_DISCLAIMER}*`;
}

interface AIZoningResult {
  text: string;
  groundingCitations: GroundingCitation[];
  isFallback: boolean;
}

export const AIZoningPanel: React.FC<AIZoningPanelProps> = ({
  zoningCode,
  zoningCategory,
  municipality,
  parcelData,
}) => {
  const [copied, setCopied] = useState<boolean>(false);
  const activeRequestIdRef = useRef<number>(0);

  const erfAreaSqm = extractErfAreaSqm(parcelData);
  const overlays = useMemo(() => parseOverlayZones(parcelData), [parcelData]);
  const overlaySignature = overlays.join('|');
  const parcelKey = String(parcelData?.id ?? parcelData?.erfNumber ?? zoningCode ?? '').trim();
  const hasZoningCode = Boolean(zoningCode && zoningCode.trim());

  const {
    data: result,
    isLoading,
    error: fetchError,
    refetch,
  } = useParcelAsyncFetch<AIZoningResult>({
    parcelKey,
    enabled: hasZoningCode,
    deps: [zoningCode, zoningCategory, municipality, erfAreaSqm, overlaySignature],
    onStart: (requestId) => {
      activeRequestIdRef.current = requestId;
      setCopied(false);
    },
    fetcher: async (signal) => {
      const prompt = buildAIZoningPrompt({
        zoningCode,
        zoningCategory,
        municipality,
        parcelData,
      });

      let httpStatus: number | null = null;
      let isQuotaExceeded = false;
      let capturedCitations: GroundingCitation[] = [];

      const resolvedDms = resolveExactDmsZoningParams(zoningCode);
      const normalizedCode = resolvedDms?.code ?? zoningCode.trim().toUpperCase();
      const erfNumber = String(parcelData?.erfNumber ?? parcelData?.id ?? '').trim() || undefined;
      const suburb = String(parcelData?.suburb ?? municipality ?? '').trim() || undefined;

      const liveText = await geminiService.generateText(
        prompt,
        AI_ZONING_SYSTEM_INSTRUCTION,
        signal,
        {
          ragContext: {
            enabled: true,
            erfNumber,
            suburb,
            currentZoning: normalizedCode,
            zoningCodes: normalizedCode ? [normalizedCode] : undefined,
            query: `DMS 2015 zoning ${normalizedCode} ${zoningCategory || ''} development rules height coverage floor factor setbacks parking ${overlays.join(' ')}`.trim(),
            includeBylaws: true,
            includeWorkspaceNotes: true,
            limit: 6,
          },
          onGroundingCitations: (citations) => {
            capturedCitations = citations;
          },
          onHttpStatus: (status, data) => {
            httpStatus = status;
            if (status === 429 || data?.isQuotaExceeded) {
              isQuotaExceeded = true;
            }
          },
          onErrorStatus: (reason, status) => {
            if (reason === 'unauthorized' || status === 401) {
              httpStatus = 401;
            } else if (reason === 'quota' || status === 429) {
              httpStatus = 429;
              isQuotaExceeded = true;
            }
          },
        },
      );

      if (signal.aborted) {
        return null;
      }

      // Preserve HTTP 401 sign-in error path so guests never receive fallback text
      // masquerading as live AI output.
      if (httpStatus === 401) {
        throw new Error(AI_ZONING_AUTH_ERROR);
      }

      if (liveText && !isQuotaExceeded && httpStatus !== 429) {
        return {
          text: liveText,
          groundingCitations: capturedCitations,
          isFallback: false,
        };
      }

      return {
        text: buildDeterministicDmsFallback({
          zoningCode,
          zoningCategory,
          municipality,
          parcelData,
        }),
        groundingCitations: [],
        isFallback: true,
      };
    },
    onSettled: ({ requestId, signal }) => {
      if (signal.aborted || requestId !== activeRequestIdRef.current) {
        return;
      }
    },
  });

  const insight = result?.text ?? null;
  const groundingCitations = result?.groundingCitations ?? [];
  const isFallback = result?.isFallback ?? false;
  const error = fetchError?.message ?? null;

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
              <span className="text-[10px] text-state-success">Consulting statutory land use registers and overlay guidelines</span>
            </div>
          </div>
        ) : error ? (
          <div className="bg-state-error-bg border border-state-error-border text-state-error rounded-lg p-4 flex gap-3 text-xs items-start" role="alert">
            <AlertCircle className="h-4.5 w-4.5 text-state-error shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="font-bold">Analysis Suspended</p>
              <p className="mt-1">{error}</p>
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
          <div className="space-y-4">
            <div className="prose prose-sm max-w-none text-surface-700 prose-headings:text-state-success prose-a:text-state-success font-sans leading-relaxed">
              <ReactMarkdown>{insight}</ReactMarkdown>
            </div>
            <GroundingCitationsBar
              citations={groundingCitations}
              isFallback={isFallback}
              fallbackLabel="Deterministic DMS 2015 Fallback Mode — Live AI quota or service unavailable"
            />
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center text-center py-6">
            <MessageSquare className="h-8 w-8 text-state-success mb-2" />
            <p className="text-xs text-state-success font-medium">Ready to explain the statutory DMS development rights.</p>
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
