/**
 * ============================================================
 * FILE: src/utils/zoningLookup.ts
 * PURPOSE:
 *   Provides a comprehensive City of Cape Town statutory zoning database and lookup
 *   that resolves any zoning code or name into a detailed restriction profile used
 *   by zoning panels and PDF property reports.
 *
 * RESPONSIBILITIES:
 *   - Define the ZoningRestrictionDetails schema and ZONING_DATABASE for 13+ zoning codes
 *   - Resolve arbitrary zoning strings via direct code match, then keyword fallbacks
 *
 * ARCHITECTURE ROLE:
 *   Domain data source for zoning intelligence, consumed by info panels, buffers,
 *   and the PDF report generator.
 *
 * KEY ELEMENTS:
 *   - ZoningRestrictionDetails, ZoningCodeOption interfaces
 *   - ZONING_DATABASE record, COCT_DMS_ZONING_OPTIONS list
 *   - getZoningDetails()
 *
 * DEPENDENCIES:
 *   - None external
 *
 * DATA FLOW:
 *   Input:
 *     zoningRaw: string (code or descriptive name)
 *   Output:
 *     ZoningRestrictionDetails (code, name, category, uses, setbacks, FAR, etc.)
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Exported COCT_DMS_ZONING_OPTIONS and ZoningCodeOption for structured zoning pickers.
 *   - Unknown codes fall back to SR1 defaults with the raw name preserved.
 *   - Each entry includes a developmentOpportunityScore (0-100).
 *
 * AI AGENT NOTES:
 *   - Direct match uses includes()/startsWith() so composite strings like
 *     "SR2-Commercial" still resolve to a base entry.
 * ============================================================
 */
export interface ZoningRestrictionDetails {
  code: string;
  name: string;
  category: 'Residential' | 'Commercial' | 'Mixed Use' | 'Industrial' | 'Community' | 'Open Space' | 'Transport' | 'Other';
  primaryUses: string[];
  consentUses: string[];
  maxHeight: string;
  maxCoverage: string;
  far: string; // Floor Area Ratio
  setbacks: {
    street: string;
    side: string;
    rear: string;
  };
  restrictionsSummary: string[];
  developmentOpportunityScore: number; // 0 - 100
}

const ZONING_DATABASE: Record<string, ZoningRestrictionDetails> = {
  SR1: {
    code: 'SR1',
    name: 'Single Residential 1: Conventional Housing',
    category: 'Residential',
    primaryUses: ['Dwelling house', 'Second dwelling (up to 60m²)', 'Home occupation', 'Bed & Breakfast'],
    consentUses: ['Crèche / Day care', 'Place of instruction', 'Guest house', 'House shop', 'Place of worship'],
    maxHeight: '10.0m to wall plate, 11.0m to top of roof pitch',
    maxCoverage: '50% (350m²-650m² plot) / 60% (<350m²)',
    far: '1.0',
    setbacks: {
      street: '3.5m (garages 5.0m)',
      side: '1.5m (0m on 1 boundary for plot <350m²)',
      rear: '3.0m'
    },
    restrictionsSummary: [
      'Maximum 2 dwelling units per registered erf',
      'Garages and carports must maintain a 5.0m street boundary clearance',
      'Second dwelling floor area capped at 60m² unless consent is granted'
    ],
    developmentOpportunityScore: 65
  },
  SR2: {
    code: 'SR2',
    name: 'Single Residential 2: Incremental Housing',
    category: 'Residential',
    primaryUses: ['Dwelling house', 'Shelter', 'Second dwelling', 'Home occupation'],
    consentUses: ['Place of instruction', 'House shop', 'Place of worship', 'Community facility'],
    maxHeight: '8.0m to wall plate, 10.0m overall height',
    maxCoverage: '80%',
    far: '1.0',
    setbacks: {
      street: '1.0m',
      side: '0.0m on 1 boundary, 1.0m on second',
      rear: '1.5m'
    },
    restrictionsSummary: [
      'Flexible zero-line side boundary permissions for incremental development',
      'Minimum plot boundary clearance of 1.0m for street elevation',
      'Maximum 2 storeys above finished ground level'
    ],
    developmentOpportunityScore: 70
  },
  GR1: {
    code: 'GR1',
    name: 'General Residential 1: Group Housing',
    category: 'Residential',
    primaryUses: ['Group housing development', 'Dwelling houses', 'Second dwellings'],
    consentUses: ['Boarding house', 'Day care centre', 'Place of instruction'],
    maxHeight: '8.0m to wall plate, 10.0m to top of roof',
    maxCoverage: '50%',
    far: '0.9',
    setbacks: {
      street: '3.0m',
      side: '3.0m internal perimeter setback',
      rear: '3.0m'
    },
    restrictionsSummary: [
      'Mandatory communal open space provision of 50m² per dwelling unit',
      'Minimum internal road width of 5.5m for vehicular access',
      'Uniform architectural theme required across group housing scheme'
    ],
    developmentOpportunityScore: 75
  },
  GR2: {
    code: 'GR2',
    name: 'General Residential 2: Low-Density Apartments',
    category: 'Residential',
    primaryUses: ['Flats / Apartments', 'Group housing', 'Boarding house', 'Residential building'],
    consentUses: ['Institution', 'Place of instruction', 'Medical consulting rooms'],
    maxHeight: '12.0m to wall plate, 15.0m to top of roof',
    maxCoverage: '60%',
    far: '1.0',
    setbacks: {
      street: '4.5m',
      side: '3.0m or H/2 (whichever is greater)',
      rear: '3.0m'
    },
    restrictionsSummary: [
      'Minimum 1.25 parking bays required per flat unit',
      'Screening required along common boundary walls above 1.8m',
      'Maximum floor area factor of 1.0'
    ],
    developmentOpportunityScore: 82
  },
  GR4: {
    code: 'GR4',
    name: 'General Residential 4: High-Density Flats',
    category: 'Residential',
    primaryUses: ['Block of flats', 'Boarding house', 'Hotel', 'Residential building'],
    consentUses: ['Institution', 'Conference facility', 'Restaurant ancillary to hotel'],
    maxHeight: '24.0m to top of structure',
    maxCoverage: '60%',
    far: '2.5',
    setbacks: {
      street: '4.5m',
      side: '4.5m or H/2',
      rear: '4.5m'
    },
    restrictionsSummary: [
      'High-density residential development rights up to FAR 2.5',
      'Visitor parking minimum of 0.25 bays per dwelling unit',
      'Refuse room mandatory within property perimeter'
    ],
    developmentOpportunityScore: 90
  },
  GB1: {
    code: 'GB1',
    name: 'General Business 1: Mixed Commercial & Retail',
    category: 'Commercial',
    primaryUses: ['Business premises', 'Retail shops', 'Offices', 'Flats / Apartments above ground floor', 'Restaurant'],
    consentUses: ['Place of entertainment', 'Service station', 'Place of assembly', 'Motor repair garage'],
    maxHeight: '15.0m to top of roof',
    maxCoverage: '100% ground floor, 75% upper storeys',
    far: '1.5',
    setbacks: {
      street: '0.0m (zero-line street front active edge)',
      side: '0.0m up to 10m height, then 3.0m',
      rear: '3.0m'
    },
    restrictionsSummary: [
      'Zero-line active street facade encouraged for retail frontage',
      'Residential flats permitted on upper levels without rezoning',
      'Loading bay clearance required for delivery vehicles'
    ],
    developmentOpportunityScore: 88
  },
  GB3: {
    code: 'GB3',
    name: 'General Business 3: Commercial Hub',
    category: 'Commercial',
    primaryUses: ['Offices', 'Business premises', 'Supermarket', 'Hotel', 'Flats', 'Medical center'],
    consentUses: ['Nightclub', 'Drive-through restaurant', 'Informal trading space'],
    maxHeight: '25.0m to top of structure',
    maxCoverage: '100% (with street setback zero-line)',
    far: '3.0',
    setbacks: {
      street: '0.0m',
      side: '0.0m up to 12m, 4.5m thereafter',
      rear: '4.5m'
    },
    restrictionsSummary: [
      'Prime commercial corridor zone allowing high floor factor (FAR 3.0)',
      'Basement parking levels excluded from floor space calculation',
      'Aesthetic street canopy extension permitted up to 1.5m over sidewalk'
    ],
    developmentOpportunityScore: 94
  },
  MU1: {
    code: 'MU1',
    name: 'Mixed Use 1: Mixed Commercial & Residential',
    category: 'Mixed Use',
    primaryUses: ['Offices', 'Shops', 'Flats', 'Restaurants', 'Medical consulting', 'Artist studio'],
    consentUses: ['Light industrial', 'Place of instruction', 'Service station'],
    maxHeight: '15.0m',
    maxCoverage: '75%',
    far: '2.0',
    setbacks: {
      street: '0.0m',
      side: '0.0m up to 10m height, 3.0m above',
      rear: '3.0m'
    },
    restrictionsSummary: [
      'Flexible urban mixed-use zoning combining employment and residential space',
      'Ground floor active frontage required along designated activity spines',
      'Noise attenuation measures compulsory for residential units'
    ],
    developmentOpportunityScore: 89
  },
  LB1: {
    code: 'LB1',
    name: 'Local Business 1: Neighbourhood Retail & Office',
    category: 'Commercial',
    primaryUses: ['Offices', 'Neighbourhood shop', 'Flat above ground floor', 'Medical consulting'],
    consentUses: ['Service station', 'Place of instruction', 'Restaurant', 'Veterinary clinic'],
    maxHeight: '10.0m to wall plate, 12.0m overall',
    maxCoverage: '75%',
    far: '1.0',
    setbacks: {
      street: '3.0m',
      side: '1.5m',
      rear: '3.0m'
    },
    restrictionsSummary: [
      'Designed to serve localized residential neighborhood commercial needs',
      'Floor area for retail shop limited to 250m² per establishment',
      'Operating hours restricted between 07:00 and 21:00 unless consented'
    ],
    developmentOpportunityScore: 78
  },
  CO1: {
    code: 'CO1',
    name: 'Community Zone 1: Education & Civic',
    category: 'Community',
    primaryUses: ['Place of instruction (School/University)', 'Clinic', 'Library', 'Community hall'],
    consentUses: ['Place of assembly', 'Cemetery', 'Rooftop telecommunications station'],
    maxHeight: '12.0m to top of roof',
    maxCoverage: '60%',
    far: '1.2',
    setbacks: {
      street: '5.0m',
      side: '5.0m',
      rear: '5.0m'
    },
    restrictionsSummary: [
      'Dedicated civic and educational land use preservation',
      'Minimum 5.0m boundary buffer along all adjacent residential properties',
      'On-site student pick-up and drop-off zone mandatory'
    ],
    developmentOpportunityScore: 60
  },
  OS1: {
    code: 'OS1',
    name: 'Open Space 1: Environmental Conservation',
    category: 'Open Space',
    primaryUses: ['Environmental conservation area', 'Public park', 'Nature reserve'],
    consentUses: ['Kiosk', 'Environmental education facility', 'Informal trading'],
    maxHeight: '8.0m',
    maxCoverage: '5%',
    far: '0.05',
    setbacks: {
      street: '5.0m',
      side: '5.0m',
      rear: '5.0m'
    },
    restrictionsSummary: [
      'Strict statutory environmental preservation zone',
      'No permanent residential or commercial building construction permitted',
      'All alterations subject to Environmental Management Framework clearance'
    ],
    developmentOpportunityScore: 20
  },
  GI1: {
    code: 'GI1',
    name: 'General Industrial 1: Manufacturing & Logistics',
    category: 'Industrial',
    primaryUses: ['Factory', 'Warehouse', 'Industrial hive', 'Motor repair garage', 'Transport depot'],
    consentUses: ['Scrap yard', 'Abattoir', 'Service station', 'Container yard'],
    maxHeight: '18.0m to top of structure',
    maxCoverage: '75%',
    far: '1.5',
    setbacks: {
      street: '5.0m',
      side: '3.0m',
      rear: '3.0m'
    },
    restrictionsSummary: [
      'Heavy-duty industrial and logistics infrastructure rights',
      'Minimum 5.0m setback from public street reserves',
      'Mandatory environmental emissions and effluent disposal compliance'
    ],
    developmentOpportunityScore: 84
  },
  GI2: {
    code: 'GI2',
    name: 'General Industrial 2: Heavy Industry & Logistics',
    category: 'Industrial',
    primaryUses: ['Industry', 'Warehouse', 'Cold-storage & logistics depot', 'Factory shop', 'Service station', 'Motor repair garage'],
    consentUses: ['Noxious industry', 'Scrap yard', 'Abattoir', 'Refuse site', 'Container depot'],
    maxHeight: '25.0m to top of structure',
    maxCoverage: '75%',
    far: '2.0',
    setbacks: {
      street: '5.0m',
      side: '3.0m',
      rear: '3.0m'
    },
    restrictionsSummary: [
      'Heavy industrial, cold-chain, and data-centre bulk rights up to FAR 2.0 and 25.0m height',
      'Minimum 5.0m street boundary and 3.0m common boundary building lines',
      'Minimum 25% open site area for heavy-vehicle circulation, loading bays, and fire access'
    ],
    developmentOpportunityScore: 86
  },
  RI: {
    code: 'RI',
    name: 'Risk Industry: High-Hazard & Noxious Industrial',
    category: 'Industrial',
    primaryUses: ['Noxious trade', 'Risk activity', 'Industry', 'Warehouse', 'Bulk hazardous storage', 'Utility service'],
    consentUses: ['Abattoir', 'Crematorium', 'Scrap yard', 'Refuse site', 'Service station'],
    maxHeight: '25.0m to top of structure (subject to risk assessment)',
    maxCoverage: '75%',
    far: '2.0',
    setbacks: {
      street: '5.0m',
      side: '5.0m',
      rear: '5.0m'
    },
    restrictionsSummary: [
      'Designated CoCT DMS 2015 Risk Industry zone for noxious or hazardous industrial operations',
      'Mandatory Risk Assessment and Major Hazard Installation (MHI) clearance prior to approval',
      'Minimum 5.0m street, side, and rear perimeter setbacks for hazard buffering and emergency access'
    ],
    developmentOpportunityScore: 80
  }
};

// Pre-allocated zoning key array and token-boundary matchers to prevent substring collisions (e.g. RI inside INDUSTRIAL)
const ZONING_KEYS = Object.keys(ZONING_DATABASE);
const ZONING_KEY_MATCHERS: ReadonlyArray<{ key: string; regex: RegExp }> = ZONING_KEYS.map((key) => ({
  key,
  regex: new RegExp(`(^|[^A-Z0-9])${key}([^A-Z0-9]|$)`),
}));

export interface ZoningCodeOption {
  code: string;
  name: string;
  category: ZoningRestrictionDetails['category'];
}

export const COCT_DMS_ZONING_OPTIONS: readonly ZoningCodeOption[] = ZONING_KEYS.map((key) => {
  const entry = ZONING_DATABASE[key];
  return {
    code: entry.code,
    name: entry.name,
    category: entry.category,
  };
});

// Bounded Map cache for O(1) zoning detail lookup during repeated spatial/property evaluations
const CACHE_LIMIT = 500;
const zoningLookupCache = new Map<string, ZoningRestrictionDetails>();

/**
 * Resolves comprehensive City of Cape Town statutory zoning details from any zoning string or code.
 * Optimized with module-level key list and bounded Map cache for O(1) resolution performance.
 */
export function getZoningDetails(zoningRaw?: string): ZoningRestrictionDetails {
  if (!zoningRaw) {
    return ZONING_DATABASE.SR1;
  }

  const cached = zoningLookupCache.get(zoningRaw);
  if (cached) {
    return cached;
  }

  const str = zoningRaw.toUpperCase().trim();
  let result: ZoningRestrictionDetails | undefined;

  // Direct code match check using token boundaries so short codes like RI never collide with words like INDUSTRIAL
  for (const { key, regex } of ZONING_KEY_MATCHERS) {
    if (regex.test(str)) {
      result = ZONING_DATABASE[key];
      break;
    }
  }

  if (!result) {
    // Name keyword fallback checks
    if (str.includes('RISK INDUSTRY') || str.includes('RISK-INDUSTRY') || str.includes('NOXIOUS')) {
      result = ZONING_DATABASE.RI;
    } else if (str.includes('GENERAL INDUSTRIAL 2') || str.includes('GI 2') || str.includes('GI-2') || str.includes('HEAVY INDUSTRY')) {
      result = ZONING_DATABASE.GI2;
    } else if (str.includes('GENERAL INDUSTRIAL 1') || str.includes('GI 1') || str.includes('GI-1')) {
      result = ZONING_DATABASE.GI1;
    } else if (str.includes('BUSINESS') || str.includes('RETAIL') || str.includes('COMMERCIAL')) {
      result = ZONING_DATABASE.GB1;
    } else if (str.includes('MIXED')) {
      result = ZONING_DATABASE.MU1;
    } else if (str.includes('FLAT') || str.includes('APARTMENT') || str.includes('GENERAL RES')) {
      result = ZONING_DATABASE.GR2;
    } else if (str.includes('INDUSTRIAL') || str.includes('FACTORY')) {
      result = ZONING_DATABASE.GI1;
    } else if (str.includes('SCHOOL') || str.includes('COMMUNITY') || str.includes('CIVIC')) {
      result = ZONING_DATABASE.CO1;
    } else if (str.includes('PARK') || str.includes('OPEN SPACE') || str.includes('CONSERVATION')) {
      result = ZONING_DATABASE.OS1;
    } else {
      // Default fallback
      result = {
        ...ZONING_DATABASE.SR1,
        name: zoningRaw.length > 3 ? zoningRaw : `Zoning Code (${zoningRaw})`,
        code: str.slice(0, 6) || 'SR1'
      };
    }
  }

  if (zoningLookupCache.size >= CACHE_LIMIT) {
    zoningLookupCache.clear();
  }
  zoningLookupCache.set(zoningRaw, result);

  return result;
}
