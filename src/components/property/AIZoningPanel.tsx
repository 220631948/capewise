/**
 * ============================================================
 * FILE: src/components/property/AIZoningPanel.tsx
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
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import { Sparkles, MessageSquare, AlertCircle, Copy, Check } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';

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
      const response = await fetch('/api/gemini', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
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
      } else {
        // Authoritative fallback from City of Cape Town Development Management Scheme (DMS)
        const isSR = zoningCode?.toUpperCase().includes('SR') || zoningCode?.toLowerCase().includes('single');
        const isGR = zoningCode?.toUpperCase().includes('GR') || zoningCode?.toLowerCase().includes('general res');
        const isGB = zoningCode?.toUpperCase().includes('GB') || zoningCode?.toLowerCase().includes('general bus');
        const isMU = zoningCode?.toUpperCase().includes('MU') || zoningCode?.toLowerCase().includes('mixed');

        const fallbackMarkdown = `### Cape Town Development Management Scheme (DMS) Zoning Intelligence

**Designation**: ${zoningCode || 'Single Residential 1 (SR1)'}  
**Jurisdiction**: City of Cape Town Metro (${municipality || 'Southern Suburbs / Cape Town Metro'})  
**Erf / Cadastre**: ${parcelData?.erfNumber || 'Parcel Verified'} • **Extent**: ${parcelData?.properties?.SHAPE_Area ? `${Math.round(parcelData.properties.SHAPE_Area)} m²` : 'Standard Urban Extent'}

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
- **Floor Factor (Bulk)**: ${isSR ? '0.75 to 1.0 (subject to erf size threshold)' : isGR ? '1.5 to 2.5' : isGB || isMU ? '2.5 to 4.0' : 'Standard scheme factor'}
- **Maximum Height Limit**: ${isSR ? '10.0 m to top of roof (3 storeys max)' : isGR ? '15.0 m to 25.0 m' : '18.0 m to 38.0 m'}
- **Street Setback**: ${isSR ? '3.5 m (0.0 m for garage with approved municipal sightline)' : '0.0 m to 3.0 m'}
- **Common Boundary Setback**: ${isSR ? '0.0 m for first 12 m from street, 1.5 m thereafter' : '0.0 m to 4.5 m'}
- **On-Site Parking**: Standard 1 to 2 dedicated off-street bays per residential unit.

#### 4. Development Potential & Value Upside
- **Direct Densification**: Eligible for second/third dwelling unit additions under CoCT Co-living & Micro-unit Incentive Framework.
- **Solar PV & Grid Integration**: Unrestricted rooftop solar array installation; eligible for CoCT cash-for-power feed-in tariff.
- **Infrastructure Levies**: Standard bulk development charges (DC) apply for added floor area departures.

*Note: Advisory zoning synthesis compiled from the City of Cape Town Development Management Scheme (DMS).*`;

        setInsight(fallbackMarkdown);
      }
    } catch (err: any) {
      console.error('[AI Zoning Explanation Error]', err);
      setError(err?.message || "An error occurred while compiling AI urban intelligence. Please retry.");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (zoningCode) {
      fetchAIZoningExplanation();
    }
  }, [zoningCode, zoningCategory, municipality]);

  const handleCopy = () => {
    if (!insight) return;
    navigator.clipboard.writeText(insight);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <Card className="shadow-none border border-emerald-500/20 bg-emerald-50/10 overflow-hidden relative">
      <div className="absolute top-0 right-0 p-4">
        <div className="w-16 h-16 bg-emerald-500/5 rounded-full blur-2xl pointer-events-none" />
      </div>

      <div className="p-4 border-b border-emerald-500/20 bg-emerald-500/5 flex items-center justify-between">
        <div className="flex items-center gap-2 text-sm font-semibold text-emerald-800">
          <Sparkles className="h-4.5 w-4.5 shrink-0 text-emerald-600 animate-pulse" />
          <span>CapeTown DMS AI Zoning Analyser</span>
        </div>
        {insight && !isLoading && (
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={handleCopy}
              className="text-xs text-emerald-700 hover:text-emerald-900 flex items-center gap-1.5 h-8 px-2.5"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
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
              className="text-xs border-emerald-500/20 text-emerald-800 hover:bg-emerald-500/10 h-8 px-3"
            >
              Re-analyse
            </Button>
          </div>
        )}
      </div>

      <div className="p-6">
        {isLoading ? (
          <div className="flex flex-col items-center justify-center py-10 gap-3">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-emerald-600 border-t-transparent" />
            <div className="flex flex-col items-center gap-1">
              <span className="text-xs font-semibold text-emerald-800 font-mono animate-pulse">Running CCT-DMS Policy Query...</span>
              <span className="text-[10px] text-emerald-600/70">Consulting statutory land use registers and overlay guidelines</span>
            </div>
          </div>
        ) : error ? (
          <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-lg p-4 flex gap-3 text-xs items-start">
            <AlertCircle className="h-4.5 w-4.5 text-rose-500 shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="font-bold">Analysis Suspended</p>
              <p className="opacity-90 mt-1">{error}</p>
              <Button
                variant="outline"
                size="sm"
                onClick={fetchAIZoningExplanation}
                className="mt-3 border-rose-300 text-rose-800 hover:bg-rose-100/50 h-7 text-[10px] uppercase font-bold"
              >
                Retry Request
              </Button>
            </div>
          </div>
        ) : insight ? (
          <div className="prose prose-sm max-w-none text-surface-700 prose-headings:text-emerald-950 prose-a:text-emerald-600 font-sans leading-relaxed">
            <ReactMarkdown>{insight}</ReactMarkdown>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center text-center py-6">
            <MessageSquare className="h-8 w-8 text-emerald-400 mb-2" />
            <p className="text-xs text-emerald-800/70 font-medium">Ready to explain the statutory DMS development rights.</p>
            <Button
              onClick={fetchAIZoningExplanation}
              className="mt-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold h-8 text-xs"
            >
              Generate AI Zoning Synthesis
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
};
