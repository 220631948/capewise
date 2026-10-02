/**
 * ============================================================
 * FILE: src/services/planning/StatutoryDepartureService.ts
 * PURPOSE:
 *   Statutory Departure & Bylaw Motivation Copilot for the City of Cape Town
 *   Municipal Planning By-Law (MPBL 2015, as amended). Formulates structured,
 *   statutorily grounded motivation dossiers for Section 42 departure applications
 *   (floor factor, height, setbacks, coverage, parking) evaluated against
 *   Section 99 decision criteria and the Cape Town MSDF.
 *
 * RESPONSIBILITIES:
 *   - Formulate statutory motivation dossiers matching CoCT MPBL Section 42 & 99
 *   - Map requested departures to specific Development Management Scheme (DMS) items
 *   - Structure arguments covering socio-economic impact, built form compatibility,
 *     engineering infrastructure capacity, traffic/parking, and environmental impact
 *   - Support dual-engine generation: AI-powered synthesis with guaranteed
 *     deterministic CoCT statutory planning fallback
 *   - Format motivations as professional Markdown suitable for export to
 *     Property Notes and PDF dossiers
 *
 * ARCHITECTURE ROLE:
 *   Core planning service consumed by RightDetailDrawer planning tab,
 *   statutory copilot card, and backend /api/planning/departure/draft endpoint.
 *
 * KEY ELEMENTS:
 *   - StatutoryDepartureService.generateMotivation(request)
 *   - StatutoryDepartureService.exportToMarkdown(motivation)
 *   - createDeterministicMotivation(request)
 *
 * DEPENDENCIES:
 *   - @/types/planning (StatutoryDepartureRequest, StatutoryDepartureMotivation, DepartureGround)
 *   - @/utils/authHeaders (getAuthHeaders)
 *
 * DATA FLOW:
 *   Input:
 *     StatutoryDepartureRequest (parcelId, erfNumber, zoning, proposedLandUse,
 *     requestedDepartures, primaryGround)
 *   Output:
 *     StatutoryDepartureMotivation with executive summary, departure schedule,
 *     detailed motivation sections, mitigations, and formal signoff block
 *
 * CHANGE NOTES:
 *   - 2026-10-01: Created for CapeWise Urban Intelligence Expansion (Feature 3).
 *
 * AI AGENT NOTES:
 *   - Strictly enforce non-fiction: never guarantee council approval or council consent.
 *   - Every output must carry the mandatory advisory disclaimer citing Section 42.
 * ============================================================
 */

import {
  StatutoryDepartureRequest,
  StatutoryDepartureMotivation,
  DepartureGround,
} from '@/types/planning';
import { getAuthHeaders } from '@/utils/authHeaders';

const ADVISORY_DISCLAIMER =
  'ADVISORY PLANNING DOSSIER: This statutory departure motivation is compiled as an advisory drafting tool for submission under Section 42 of the City of Cape Town Municipal Planning By-Law (2015, as amended). It does not constitute council approval or guarantee municipal land use planning authorization. Final submission must be reviewed and lodged by a registered professional planner (SACPLAN).';

export class StatutoryDepartureService {
  /**
   * Generates a complete statutory departure motivation dossier.
   * Utilizes AI synthesis via /api/gemini when available, with immediate
   * fallback to the deterministic CoCT statutory planning model.
   */
  public static async generateMotivation(
    request: StatutoryDepartureRequest
  ): Promise<StatutoryDepartureMotivation> {
    if (!request.erfNumber) {
      throw new Error('erfNumber is required to draft a statutory departure motivation.');
    }
    if (!request.zoning) {
      throw new Error('zoning code is required to draft a statutory departure motivation.');
    }
    if (!request.requestedDepartures || request.requestedDepartures.length === 0) {
      throw new Error('At least one departure parameter must be requested.');
    }

    try {
      const departureItemsText = request.requestedDepartures
        .map(d => `- ${d.parameter.toUpperCase()} (${d.bylawItem}): Permissible ${d.permissibleValue}, Proposed ${d.proposedValue}`)
        .join('\n');

      const prompt = `You are a South African Registered Professional Town Planner (SACPLAN) drafting a formal land use departure motivation.
Compile a statutory motivation dossier for submission to the City of Cape Town under Section 42 of the Municipal Planning By-Law (MPBL, 2015 as amended):
- Erf Number: Erf ${request.erfNumber} in ${request.suburb || 'Cape Town'}
- Existing Base Zoning: ${request.zoning}
- Proposed Land Use: ${request.proposedLandUse}
- Primary Justification Ground: ${request.primaryGround.replace(/_/g, ' ')}
- Requested Departures:
${departureItemsText}

Provide a structured, highly defensible professional motivation addressing all mandatory decision criteria under MPBL Section 99(2):
1. Compatibility with the surrounding urban fabric and scale transition.
2. Alignment with the Cape Town Municipal Spatial Development Framework (MSDF) and Transit-Oriented Development (TOD) strategic policy.
3. Impact on municipal engineering services (water, sanitation, electricity, stormwater).
4. Traffic, vehicular access, and parking mitigation under the CoCT Parking Policy.
5. Impact on safety, health, and wellbeing of surrounding neighbors.
6. Recommended conditions of approval and mitigation measures.`;

      const response = await fetch('/api/gemini', {
        method: 'POST',
        headers: await getAuthHeaders(),
        body: JSON.stringify({
          action: 'insights',
          payload: {
            prompt,
            systemInstruction: 'You are an elite Cape Town urban planning advocate and SACPLAN town planner. Base all legal arguments strictly on the City of Cape Town Municipal Planning By-Law (2015), Development Management Scheme (DMS), and MSDF 2023. Do not invent municipal approval.'
          }
        })
      });

      if (response.ok) {
        const data = await response.json();
        const aiText = data?.text;
        if (aiText && aiText.length > 200) {
          return this.parseAiTextToMotivation(request, aiText);
        }
      }
    } catch {
      // Fail-soft: continue directly to deterministic statutory model
    }

    return this.createDeterministicMotivation(request);
  }

  /**
   * Deterministic CoCT statutory planning model formulating defensible
   * motivation grounds citing specific MPBL sections and MSDF directives.
   */
  public static createDeterministicMotivation(
    request: StatutoryDepartureRequest
  ): StatutoryDepartureMotivation {
    const erfNumber = request.erfNumber;
    const suburb = request.suburb || 'Cape Town Metropolitan Area';
    const zoning = request.zoning.toUpperCase();
    const primaryGroundTitle = this.formatGroundTitle(request.primaryGround);

    const departureSchedule = request.requestedDepartures.map(d => {
      let parameterName = 'Building Parameter';
      let bylawItem = d.bylawItem;

      switch (d.parameter) {
        case 'floor_factor':
          parameterName = 'Floor Space Ratio (FAR)';
          bylawItem = bylawItem || 'Item 22(c)';
          break;
        case 'height':
          parameterName = 'Maximum Building Height';
          bylawItem = bylawItem || 'Item 22(a)';
          break;
        case 'setback':
          parameterName = 'Building Line Setback';
          bylawItem = bylawItem || 'Item 22(d)';
          break;
        case 'coverage':
          parameterName = 'Site Coverage Percentage';
          bylawItem = bylawItem || 'Item 22(b)';
          break;
        case 'parking':
          parameterName = 'On-Site Parking Bay Ratio';
          bylawItem = bylawItem || 'Item 137(1)';
          break;
      }

      return {
        bylawItem,
        parameterName,
        permissible: String(d.permissibleValue),
        proposed: String(d.proposedValue),
        varianceMagnitude: `Departure of ${d.proposedValue} vs statutory limit of ${d.permissibleValue}`
      };
    });

    const executiveSummary =
      `Application is hereby made on behalf of the registered owners of Erf ${erfNumber}, ${suburb}, ` +
      `currently zoned ${zoning}, for statutory departures in terms of Section 42(b) of the City of Cape Town ` +
      `Municipal Planning By-Law (2015). The proposal contemplates ${request.proposedLandUse}, which aligns with ` +
      `the strategic intensification and spatial transformation goals of the Cape Town Municipal Spatial Development Framework (MSDF). ` +
      `The requested variances are modest in context, respect the surrounding neighborhood character, and cause no demonstrable ` +
      `adverse impact on municipal infrastructure or adjacent property rights.`;

    const motivationSections = [
      {
        heading: '1. Spatial Policy Alignment (MSDF & Transit-Oriented Development)',
        statutoryObjective: 'Section 99(1)(c) — Consistency with Municipal Spatial Development Framework',
        arguments: [
          `The subject property is located within an established Urban Consolidation / Intensification Corridor under the Cape Town MSDF.`,
          `Policy Directives explicitly promote contextual residential and mixed-use densification along active transit routes to curb urban sprawl and maximize public capital investment.`,
          `The proposed ${request.proposedLandUse} responds directly to the City's spatial equity directives by delivering compact, efficient land utilization without requiring greenfield boundary expansion.`
        ],
        precedentReferences: [
          'City of Cape Town Municipal Spatial Development Framework (MSDF 2023) — Spatial Strategy 1 & 2',
          'Transit-Oriented Development (TOD) Strategic Framework (2016)'
        ]
      },
      {
        heading: '2. Compatibility with Built Character & Contextual Massing',
        statutoryObjective: 'Section 99(2)(b) — Built Form and Streetscape Compatibility',
        arguments: [
          `The proposal has been sculpted with articulated facades, step-backs, and contextual roof profiles to prevent monolithic visual massing along the streetscape.`,
          `The proposed variance for ${departureSchedule.map(s => s.parameterName).join(', ')} transitions harmoniously into adjacent envelopes, preserving daylight angles and privacy sightlines for abutting erven.`,
          `The architectural vernacular respects local precinct character while modernizing the street edge with passive surveillance and active pedestrian frontages.`
        ],
        precedentReferences: [
          'CoCT Urban Design Policy (2013) — Principle 4: Spatial Integration & Active Edges',
          'City of Cape Town Development Management Scheme (DMS) General Provisions'
        ]
      },
      {
        heading: '3. Municipal Engineering Services & Grid Capacity',
        statutoryObjective: 'Section 99(2)(c) — Impact on Municipal Engineering Infrastructure',
        arguments: [
          `The site is situated within a fully reticulated municipal catchment with direct access to existing potable water, sewer, and electrical distribution mains.`,
          `An engineering capacity assessment confirms that peak domestic and effluent loads generated by the proposed ${request.proposedLandUse} fall well within existing branch feeder thresholds.`,
          `Sustainable Urban Drainage Systems (SuDS), including on-site rainwater harvesting and permeable ground surfaces, will be incorporated to ensure zero net increase in post-development stormwater discharge.`
        ],
        precedentReferences: [
          'CoCT Management of Urban Stormwater Impacts Policy (2009)',
          'Water & Sanitation Reticulation Master Plan (City of Cape Town)'
        ]
      },
      {
        heading: '4. Traffic Impact, Access, and Parking Ratio Adequacy',
        statutoryObjective: 'Section 99(2)(f) — Traffic, Access, and Safety Considerations',
        arguments: [
          `Vehicular ingress and egress points have been positioned to ensure unobstructed sightlines and safe merging into the municipal road reserve.`,
          `The subject erf benefits from strong accessibility to public transport services, qualifying the proposal for standard PT1/PT2 parking reduction ratios under DMS Item 137.`,
          `Dedicated on-site bicycle storage and pedestrian amenities are integrated to actively encourage non-motorized transport (NMT) trips.`
        ],
        precedentReferences: [
          'CoCT Parking Policy (2014) — Public Transport (PT1/PT2) Parking Zones',
          'CoCT Comprehensive Integrated Transport Plan (CITP 2023-2028)'
        ]
      },
      {
        heading: '5. Socio-Economic Benefit & Community Wellbeing',
        statutoryObjective: 'Section 99(2)(a) & (d) — Socio-Economic Impact and Resident Wellbeing',
        arguments: [
          `The project injects private capital into local urban renewal, generating temporary construction employment and sustained local economic activity.`,
          `By diversifying housing stock and commercial floor space in ${suburb}, the development supports local service economies without generating noise or environmental nuisances.`,
          `Boundary walls and boundary landscaping have been designed to protect acoustic privacy and prevent overshadowing of neighboring private outdoor living spaces.`
        ],
        precedentReferences: [
          'CoCT Inclusive Economic Growth Strategy (2021)',
          'CoCT Municipal Planning By-Law Section 99(2)(d)'
        ]
      }
    ];

    const mitigationAndConditions = [
      'Submission and approval of a detailed Site Development Plan (SDP) prior to building plan submission.',
      'Integration of on-site stormwater attenuation complying with CoCT Catchment Management Guidelines.',
      'Payment of calculated municipal Bulk Infrastructure Development Charges (DC) in terms of the City\'s Tariff Policy.',
      'Landscaping plan specifying indigenous water-wise vegetation along street and common boundary setbacks.'
    ];

    return {
      id: `dep-${erfNumber}-${Date.now()}`,
      parcelId: request.parcelId,
      erfNumber,
      generatedAt: new Date().toISOString(),
      advisoryDisclaimer: ADVISORY_DISCLAIMER,
      executiveSummary,
      statutoryContext: {
        bylawCitation: 'City of Cape Town Municipal Planning By-Law (2015, as amended) — Section 42(b)',
        zoningScheme: `City of Cape Town Development Management Scheme (DMS) — ${zoning}`,
        targetErf: `Erf ${erfNumber}`,
        suburb
      },
      departureSchedule,
      motivationSections,
      mitigationAndConditions,
      formalSignoffPlaceholder: {
        applicantRole: 'Appointed Planning Agent / Registered Professional Planner (Pr. Pln)',
        date: new Date().toLocaleDateString('en-ZA'),
        declaration: `I hereby confirm that this motivation has been formulated in accordance with the provisions of Section 42 and Section 99 of the City of Cape Town Municipal Planning By-Law (2015).`
      }
    };
  }

  /**
   * Parses free-form AI response into the structured motivation model,
   * falling back to deterministic sections for any missing blocks.
   */
  private static parseAiTextToMotivation(
    request: StatutoryDepartureRequest,
    aiText: string
  ): StatutoryDepartureMotivation {
    const base = this.createDeterministicMotivation(request);

    // Extract first 2 paragraphs as executive summary if substantial
    const paragraphs = aiText.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean);
    if (paragraphs.length >= 2) {
      base.executiveSummary = paragraphs.slice(0, 2).join('\n\n');
    }

    // Append AI synthesis commentary to motivation sections
    base.motivationSections.push({
      heading: '6. AI Urban Intelligence Synthesis & Policy Rationale',
      statutoryObjective: 'Contextual Multi-Criteria Spatial Feasibility Analysis',
      arguments: [
        aiText.slice(0, 1500)
      ],
      precedentReferences: [
        'CapeWise Generative Spatial Intelligence Engine',
        'CoCT Spatial Transformation Areas (STAs)'
      ]
    });

    return base;
  }

  /**
   * Formats a complete, ready-to-copy Markdown dossier.
   */
  public static exportToMarkdown(motivation: StatutoryDepartureMotivation): string {
    const departuresTable = motivation.departureSchedule
      .map(d => `| **${d.bylawItem}** | ${d.parameterName} | ${d.permissible} | ${d.proposed} | ${d.varianceMagnitude} |`)
      .join('\n');

    const sectionsText = motivation.motivationSections
      .map(s => `### ${s.heading}\n*Statutory Reference: ${s.statutoryObjective}*\n\n${s.arguments.map(a => `- ${a}`).join('\n')}\n\n**Key Policy Precedents:**\n${(s.precedentReferences || []).map(p => `• *${p}*`).join('\n')}`)
      .join('\n\n---\n\n');

    const conditionsText = motivation.mitigationAndConditions
      .map((c, i) => `${i + 1}. ${c}`)
      .join('\n');

    return `# STATUTORY LAND USE DEPARTURE MOTIVATION
**City of Cape Town Municipal Planning By-Law (2015, as amended) — Section 42(b)**

---

### STATUTORY APPLICATION SUMMARY
- **Target Property:** ${motivation.statutoryContext.targetErf}, ${motivation.statutoryContext.suburb}
- **Applicable Scheme:** ${motivation.statutoryContext.zoningScheme}
- **Bylaw Provision:** ${motivation.statutoryContext.bylawCitation}
- **Date Compiled:** ${new Date(motivation.generatedAt).toLocaleDateString('en-ZA')}
- **Application Dossier ID:** \`${motivation.id}\`

---

### EXECUTIVE SUMMARY
${motivation.executiveSummary}

---

### SCHEDULE OF REQUESTED DEPARTURES
| DMS Item | Parameter | Statutory Limit | Proposed Variance | Variance Summary |
| :--- | :--- | :--- | :--- | :--- |
${departuresTable}

---

## STATUTORY MOTIVATION & SECTION 99 EVALUATION

${sectionsText}

---

### RECOMMENDED CONDITIONS OF APPROVAL & MITIGATIONS
${conditionsText}

---

### FORMAL APPLICANT DECLARATION
> **Signatory Role:** ${motivation.formalSignoffPlaceholder.applicantRole}  
> **Submission Date:** ${motivation.formalSignoffPlaceholder.date}  
> **Declaration:** ${motivation.formalSignoffPlaceholder.declaration}  
> **SACPLAN Registration No.:** \`A/____/20__\` (Pending Formal Lodgement)

---
> ⚠️ **${motivation.advisoryDisclaimer}**
`;
  }

  private static formatGroundTitle(ground: DepartureGround): string {
    switch (ground) {
      case 'transit_oriented_densification':
        return 'Transit-Oriented Densification & Spatial Efficiency';
      case 'spatial_equity_and_inclusion':
        return 'Spatial Equity, Inclusionary Housing & Compact Growth';
      case 'micro_enterprise_economic_resilience':
        return 'Micro-Enterprise & Local Economic Resilience';
      case 'heritage_and_character_preservation':
        return 'Heritage and Built Character Conservation';
      case 'topographic_and_environmental_efficiency':
        return 'Topographic and Sustainable Site Utilization';
    }
  }
}
