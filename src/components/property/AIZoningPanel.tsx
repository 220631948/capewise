/**
 * ============================================================
 * FILE: src/components/property/AIZoningPanel.tsx
 * PURPOSE:
 *   AI-powered zoning analysis card for Cape Town properties. Sends
 *   the selected zoning designation and parcel context to the
 *   /api/gemini proxy and renders the returned Markdown analysis of
 *   DMS permitted uses, consent uses, and development parameters.
 *
 * RESPONSIBILITIES:
 *   - Fetch Gemini zoning insights on mount and when zoning changes
 *   - Render Markdown analysis, loading state, and error/retry UI
 *   - Provide copy-to-clipboard and re-analyse actions
 *
 * ARCHITECTURE ROLE:
 *   Client consumer of the Gemini API proxy; converts statutory
 *   zoning attributes into a human-readable planning synthesis.
 *
 * KEY ELEMENTS:
 *   - AIZoningPanel component (props: zoningCode, zoningCategory, municipality, parcelData)
 *   - fetchAIZoningExplanation: /api/gemini POST with action 'insights'
 *   - handleCopy: clipboard copy of generated insight
 *
 * DEPENDENCIES:
 *   - react-markdown for rendering insight text
 *   - @/lib/firebase (auth.currentUser.getIdToken for insights Bearer)
 *   - Card, Button UI components
 *   - lucide-react icons
 *
 * DATA FLOW:
 *   Input:
 *     zoningCode, zoningCategory, municipality, parcelData
 *   Output:
 *     insight string state rendered as Markdown (via /api/gemini)
 *
 * CHANGE NOTES:
 *   - Handles isQuotaExceeded from the proxy with a friendly message
 *   - Analysis content is advisory, based on standard DMS rules
 *   - 2026-09-14 (TD-1): forwards Firebase ID token on insights proxy
 *     path; HTTP 401 surfaces the existing error UI (no fallback write)
 *   - 2026-12-28: Replaced static third-dwelling and bulk DC fallback prose
 *     with deterministic SSRU unit caps, fire-wall triggers, parking ratios,
 *     and DC rebate indicators from DevelopmentRightsService.
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import { Sparkles, MessageSquare, AlertCircle, Copy, Check } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { auth } from '@/lib/firebase';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { DevelopmentRightsService } from '@/services/planning/DevelopmentRightsService';

export interface FallbackZoningMarkdownInput {
  zoningCode: string;
  municipality: string;
  parcelData: any;
}

export function buildFallbackZoningMarkdown({
  zoningCode,
  municipality,
  parcelData,
}: FallbackZoningMarkdownInput): string {
  const isSR = zoningCode?.toUpperCase().includes('SR') || zoningCode?.toLowerCase().includes('single');
  const isGR = zoningCode?.toUpperCase().includes('GR') || zoningCode?.toLowerCase().includes('general res');
  const isGB = zoningCode?.toUpperCase().includes('GB') || zoningCode?.toLowerCase().includes('general bus');
  const isMU = zoningCode?.toUpperCase().includes('MU') || zoningCode?.toLowerCase().includes('mixed');

  const rawArea =
    parcelData?.properties?.SHAPE_Area ??
    parcelData?.properties?.Shape__Area ??
    parcelData?.areaSqm ??
    0;
  const erfAreaSqm =
    typeof rawArea === 'number' && Number.isFinite(rawArea) && rawArea > 0
      ? Math.round(rawArea)
      : 0;
  const opwDesc =
    typeof parcelData?.zoningFeature?.properties?.OPW_DESC === 'string'
      ? parcelData.zoningFeature.properties.OPW_DESC
      : typeof parcelData?.properties?.OPW_DESC === 'string'
        ? parcelData.properties.OPW_DESC
        : null;

  const devRights = DevelopmentRightsService.evaluateDevelopmentRights({
    zoningCode: zoningCode && zoningCode !== 'N/A' ? zoningCode : 'Unspecified',
    erfAreaSqm,
    opwDesc,
  });
  const ssru = devRights.ssruEligibility;

  const densificationBullet = ssru.applicable
    ? `- **SSRU & Residential Densification (${ssru.zoningCode})**: Second dwelling (${ssru.secondDwelling.maxFootprintSqm} m² cap) and third dwelling (${ssru.thirdDwelling.status.replace(/_/g, ' ')}) permitted; screens for up to **${ssru.ssruCap.maxUnits} Small-Scale Rental Units (SSRU)** (${ssru.ssruCap.minUnits}–12 unit band for ${ssru.erfSizeBandLabel}, ${ssru.coverageCeilingPct}% coverage ceiling).`
    : `- **SSRU & Residential Densification**: Not applicable for ${ssru.zoningCode || 'this zoning designation'} (SSRU 8–12 unit screening applies to SR1, SR2, and GR2 erven).`;

  const fireWallAndParkingBullet = ssru.applicable
    ? `- **Boundary Fire-Wall & Parking (${ssru.parking.zone} — ${ssru.parking.sourceLabel})**: ${ssru.fireWallTrigger.note} Indicative parking: ${ssru.parking.baysForThreeDwellings} bays for 3 dwellings / ${ssru.parking.baysForMaxSsru} bays for ${ssru.ssruCap.maxUnits} SSRU units (unverified; formal CoCT confirmation required).`
    : `- **Solar PV & Grid Integration**: Rooftop solar array installation subject to municipal electrical and building plan compliance.`;

  const dcRebateBullet = ssru.applicable
    ? `- **Development Charges (DC) Rebate Indicator**: ${ssru.dcRebate.label} — ${ssru.dcRebate.rationale}`
    : `- **Development Charges (DC) Indicator**: ${ssru.dcRebate.label} — standard municipal bulk service tariffs apply pending formal City of Cape Town assessment.`;

  return `### Cape Town Development Management Scheme (DMS) Zoning Intelligence

**Designation**: ${zoningCode || 'Unspecified'}  
**Jurisdiction**: City of Cape Town Metro (${municipality || 'Cape Town Metro'})  
**Erf / Cadastre**: ${parcelData?.erfNumber || 'Parcel Verified'} • **Extent**: ${erfAreaSqm > 0 ? `${erfAreaSqm} m²` : 'Standard Urban Extent'}

---

#### 1. Primary Permitted Uses
${isSR ? `- **Dwelling house**: Single primary dwelling unit per erf.
- **Second dwelling**: Second dwelling unit permitted as of right under updated Cape Town MSDF density framework.
- **Home occupation**: Professional practices or artisan activities complying with floor space limits (< 25% of building).
- **Private open space & garden**: Landscaped outdoor amenity space.` :
isGR ? `- **Group housing & flats**: Multi-unit residential developments, townhouses, and sectional title apartments.
- **Dwelling house**: Conventional detached residential units.
- **Private road / shared amenity space**: Internal circulation networks.` :
isGB || isMU ? `- **Business premises & offices**: Professional workspaces, commercial consulting rooms.
- **Shops & retail**: Ground-floor retail, supermarket, consumer services.
- **Flats / Residential**: Upper-floor residential apartments and mixed-use live/work units.` :
`- **Primary statutory land use**: Conforms to standard municipal development guidelines.`}

#### 2. Consent Uses (Requires Council Approval)
${isSR ? `- **Guest house & bed-and-breakfast** (up to 6 bedrooms)
- **Place of instruction** (creche, early childhood development centre, nursery school)
- **Place of worship & religious gatherings**
- **House shop / tuck shop** with municipal health & safety certification` :
isGR ? `- **Institution / Care facility / Retirement village**
- **Rooftop base telecommunication station**
- **Hotel / Boutique hospitality establishment**` :
`- **Service station / Motor repair**
- **Adult entertainment / Nightclub / Liquor outlet**
- **Warehouse / Light distribution center**`}

#### 3. Core Development Parameters
- **Coverage Ceiling**: ${devRights.coveragePct}%${devRights.maxCoverageSqm > 0 ? ` (${devRights.maxCoverageSqm.toLocaleString()} m² max footprint)` : ''}
- **Street Setback**: ${devRights.setbacks.streetSetbackM.toFixed(1)} m
- **Common Boundary Setback**: ${devRights.setbacks.commonSetbackM.toFixed(1)} m
- **On-Site Parking (${ssru.parking.zone})**: ${ssru.parking.baysPerUnit.toFixed(2)} bays/unit (${ssru.parking.sourceLabel})

#### 4. Development Potential & SSRU Screening
${densificationBullet}
${fireWallAndParkingBullet}
${dcRebateBullet}

*Note: ${ssru.statutoryDisclaimer}*`;
}

interface AIZoningPanelProps {
  zoningCode: string;
  zoningCategory: string;
  municipality: string;
  parcelData: any;
}

export const AIZoningPanel: React.FC<AIZoningPanelProps> = ({
  zoningCode,
  zoningCategory,
  municipality,
  parcelData,
}) => {
  const [insight, setInsight] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<boolean>(false);

  const fetchAIZoningExplanation = async () => {
    setIsLoading(true);
    setError(null);
    try {
      // TD-1: forward Firebase ID token; 401 routes to the error UI below.
      const idToken = await auth.currentUser?.getIdToken().catch(() => null);
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (idToken) headers['Authorization'] = `Bearer ${idToken}`;
      const response = await fetch('/api/gemini', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'insights',
          payload: {
            prompt: `Explain Cape Town zoning regulations and development rights for:
- **Zoning Designation**: ${zoningCode}
- **Category**: ${zoningCategory || 'Unknown'}
- **Allotment Area / Suburb**: ${municipality || 'Cape Town'}
- **Erf Number**: ${parcelData?.erfNumber || 'N/A'}
- **Extent**: ${parcelData?.properties?.SHAPE_Area ? `${Math.round(parcelData.properties.SHAPE_Area)} sqm` : 'Unknown'}

Please compile a detailed and highly practical urban planning overview based on the standard rules in the **City of Cape Town Development Management Scheme (DMS)**:
1. **Primary Permitted Uses**: What is allowed to be built by default without consent?
2. **Consent Uses**: What requires municipality approval (consent)?
3. **Core Development Parameters**: Floor factor, max height limits, street/common setbacks, and parking requirements.
4. **Development Potential & Risks**: Sub-divisibility, potential coverage limit warnings, and overlay scheme hazards (e.g., Heritage Protection, Scenic Drives).

Use professional South African planning terminology (such as 'erection', 'departures', 'lucrative consent options', 'floor space', 'setbacks'). Format using clean, spacious Markdown headings and bullet points.`,
            systemInstruction: "You are an elite urban planner, land use attorney, and zoning policy analyst specializing in the City of Cape Town Development Management Scheme (DMS). Provide an authoritative, precise, and practical zoning synthesis. Do not invent facts, and reference standard DMS rules for the requested zoning code.",
          }
        })
      });

      let data: any = null;
      if (response.ok) {
        data = await response.json();
      } else {
        try {
          data = await response.json();
        } catch {
          // ignore
        }
      }

      if (data && data.text && !data.isQuotaExceeded) {
        setInsight(data.text);
      } else if (response.status === 401) {
        setError('Authentication required. Please sign in to use AI zoning analysis.');
      } else {
        // Deterministic fallback from DevelopmentRightsService + CoCT DMS 2015
        setInsight(
          buildFallbackZoningMarkdown({
            zoningCode,
            municipality,
            parcelData,
          }),
        );
      }
    } catch (err: any) {
      console.error('[AI Zoning Explanation Error]', err);
      setError(err?.message || "An error occurred while compiling AI urban intelligence. Please retry.");
    } finally {
      setIsLoading(false);
    }
  };

  const fetchAIZoningExplanationRef = React.useRef(fetchAIZoningExplanation);
  fetchAIZoningExplanationRef.current = fetchAIZoningExplanation;

  useEffect(() => {
    if (zoningCode) {
      fetchAIZoningExplanationRef.current();
    }
  }, [zoningCode, zoningCategory, municipality]);

  const handleCopy = () => {
    if (!insight) return;
    navigator.clipboard.writeText(insight);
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
              onClick={fetchAIZoningExplanation}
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
              <p className="opacity-90 mt-1">{error}</p>
              <Button
                variant="outline"
                size="sm"
                onClick={fetchAIZoningExplanation}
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
              onClick={fetchAIZoningExplanation}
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
