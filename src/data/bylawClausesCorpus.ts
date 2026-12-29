/**
 * ============================================================
 * FILE: src/data/bylawClausesCorpus.ts
 * PURPOSE:
 *   Structured, curated statutory clause corpus for City of Cape Town
 *   Development Management Scheme (DMS 2015), Municipal Planning By-Law
 *   (MPBL 2015), and Spatial Planning and Land Use Management Act
 *   (SPLUMA Act 16 of 2013).
 *
 * RESPONSIBILITIES:
 *   - Provide verified statutory section references, zoning tags,
 *     keywords, and concise advisory clause excerpts for lexical RAG
 *   - Serve as both the PostgreSQL seed dataset for `rag.bylaw_clauses`
 *     and the offline/Firestore-mode retrieval corpus when SQL is inactive
 *
 * ARCHITECTURE ROLE:
 *   Data module consumed by `src/server/rag/lexicalRagService.ts`.
 *   Complements — and never replaces — the deterministic numeric rules
 *   matrix in `src/services/permitwise/dms2015RulesMatrix.ts`.
 *
 * DEPENDENCIES:
 *   - Pure TypeScript, zero external packages
 *
 * CHANGE NOTES:
 *   - Created for zero-extension PostgreSQL lexical RAG for bylaws and notes.
 *
 * AI AGENT NOTES:
 *   - Keep numeric bulk checks delegated to `DMS_2015_RULES_MATRIX`;
 *     clauses here provide statutory context, adjudication criteria,
 *     and verified section citations.
 * ============================================================
 */

export type StatutoryInstrument = 'DMS 2015' | 'MPBL 2015' | 'SPLUMA 2013';

export interface BylawClauseRecord {
  clauseCode: string;
  instrument: StatutoryInstrument;
  sectionNumber: string;
  title: string;
  zoningTags: string[];
  keywords: string[];
  excerpt: string;
  sourceUrl: string;
  effectiveDate: string;
}

const COCT_MPBL_URL =
  'https://www.capetown.gov.za/Work%20and%20business/Planning-portal/Regulations-and-legislation/Municipal-Planning-By-law';
const SPLUMA_URL =
  'https://www.gov.za/documents/spatial-planning-and-land-use-management-act';

export const BYLAW_CLAUSES_CORPUS: readonly BylawClauseRecord[] = [
  {
    clauseCode: 'MPBL-2015-S42-AB',
    instrument: 'MPBL 2015',
    sectionNumber: 'Section 42(a)-(b)',
    title: 'Rezoning and Permanent Departure Applications',
    zoningTags: ['SR1', 'SR2', 'GR1', 'GR2', 'GR3', 'GR4', 'GB1', 'GB2', 'GB3', 'GB4', 'GB5', 'GB6', 'GB7', 'MU1', 'MU2', 'MU3', 'CO1', 'CO2', 'GI1', 'GI2'],
    keywords: ['rezoning', 'departure', 'permanent departure', 'section 42', 'application', 'land use', 'development rules', 'setback', 'height', 'coverage'],
    excerpt:
      'Section 42(a) governs applications for the rezoning of land from one zoning to another. Section 42(b) governs applications for permanent departures from the development rules of the Development Management Scheme (including height, coverage, floor factor, building lines, and parking).',
    sourceUrl: COCT_MPBL_URL,
    effectiveDate: '2015-07-01',
  },
  {
    clauseCode: 'MPBL-2015-S42-GI',
    instrument: 'MPBL 2015',
    sectionNumber: 'Section 42(g)-(i)',
    title: 'Restrictive Title Conditions and Consent Uses',
    zoningTags: ['SR1', 'SR2', 'GR1', 'GR2', 'GR3', 'GR4', 'GB1', 'MU1', 'CO1', 'GI1'],
    keywords: ['title deed', 'restrictive condition', 'removal', 'amendment', 'consent use', 'section 42(g)', 'section 42(i)', 'approval'],
    excerpt:
      'Section 42(g) provides for the amendment, suspension, or removal of a restrictive title deed condition. Section 42(i) governs applications for a consent, approval, or permission required in terms of a condition of approval or the Development Management Scheme.',
    sourceUrl: COCT_MPBL_URL,
    effectiveDate: '2015-07-01',
  },
  {
    clauseCode: 'MPBL-2015-S99-1',
    instrument: 'MPBL 2015',
    sectionNumber: 'Section 99(1)',
    title: 'Minimum Threshold Requirements for Decision-Making',
    zoningTags: ['SR1', 'SR2', 'GR1', 'GR2', 'GR3', 'GR4', 'GB1', 'GB2', 'GB3', 'GB4', 'GB5', 'GB6', 'GB7', 'MU1', 'MU2', 'MU3', 'CO1', 'CO2', 'GI1', 'GI2'],
    keywords: ['section 99', 'section 99(1)', 'minimum threshold', 'msdf', 'desirability', 'refusal', 'adjudication', 'rezoning', 'departure'],
    excerpt:
      'Section 99(1) requires an application to be refused if it fails to comply with minimum threshold requirements: consistency with the Municipal Spatial Development Framework (MSDF) unless site-specific circumstances justify deviation, and general desirability of the proposed land use.',
    sourceUrl: COCT_MPBL_URL,
    effectiveDate: '2015-07-01',
  },
  {
    clauseCode: 'MPBL-2015-S99-2',
    instrument: 'MPBL 2015',
    sectionNumber: 'Section 99(2)',
    title: 'Relevant Considerations in Land Use Adjudication',
    zoningTags: ['SR1', 'SR2', 'GR1', 'GR2', 'GR3', 'GR4', 'GB1', 'GB2', 'GB3', 'GB4', 'GB5', 'GB6', 'GB7', 'MU1', 'MU2', 'MU3', 'CO1', 'CO2', 'GI1', 'GI2'],
    keywords: ['section 99', 'section 99(2)', 'spatial development framework', 'policy', 'existing rights', 'impact', 'adjudication', 'criteria'],
    excerpt:
      'Section 99(2) requires the decision-maker to consider any applicable spatial development framework, relevant City policies (including Densification Policy and TOD Strategic Framework), the desirability criteria in Section 99(3), impact on existing rights, and compliance with procedural requirements.',
    sourceUrl: COCT_MPBL_URL,
    effectiveDate: '2015-07-01',
  },
  {
    clauseCode: 'MPBL-2015-S99-3',
    instrument: 'MPBL 2015',
    sectionNumber: 'Section 99(3)',
    title: 'Desirability Criteria (Socio-Economic, Compatibility, Services, Heritage, Traffic)',
    zoningTags: ['SR1', 'SR2', 'GR1', 'GR2', 'GR3', 'GR4', 'GB1', 'GB2', 'GB3', 'GB4', 'GB5', 'GB6', 'GB7', 'MU1', 'MU2', 'MU3', 'CO1', 'CO2', 'GI1', 'GI2'],
    keywords: ['section 99', 'section 99(3)', 'desirability', 'socio-economic', 'compatibility', 'engineering services', 'safety', 'health', 'wellbeing', 'heritage', 'biophysical', 'traffic', 'parking', 'access'],
    excerpt:
      'Section 99(3) evaluates desirability across: (a) socio-economic impact, (d) compatibility with surrounding uses, (e) impact on external engineering services, (f) impact on safety, health, and wellbeing of the surrounding community, (g) impact on heritage, (h) impact on the biophysical environment, and (i) traffic impacts, parking, access, and transport considerations.',
    sourceUrl: COCT_MPBL_URL,
    effectiveDate: '2015-07-01',
  },
  {
    clauseCode: 'SPLUMA-2013-S7',
    instrument: 'SPLUMA 2013',
    sectionNumber: 'Section 7',
    title: 'SPLUMA Development Principles',
    zoningTags: ['SR1', 'SR2', 'GR1', 'GR2', 'GR3', 'GR4', 'GB1', 'GB2', 'GB3', 'GB4', 'GB5', 'GB6', 'GB7', 'MU1', 'MU2', 'MU3', 'CO1', 'CO2', 'GI1', 'GI2'],
    keywords: ['spluma', 'section 7', 'spatial justice', 'spatial sustainability', 'efficiency', 'spatial resilience', 'good administration', 'act 16 of 2013', 'principles'],
    excerpt:
      'Section 7 of the Spatial Planning and Land Use Management Act (Act 16 of 2013) establishes five binding development principles for all spatial planning and land use decisions: (a) Spatial Justice, (b) Spatial Sustainability, (c) Efficiency, (d) Spatial Resilience, and (e) Good Administration.',
    sourceUrl: SPLUMA_URL,
    effectiveDate: '2015-07-01',
  },
  {
    clauseCode: 'DMS-2015-SR1-ITEM21',
    instrument: 'DMS 2015',
    sectionNumber: 'Item 21-22',
    title: 'Single Residential Zoning 1 (SR1): Conventional Housing Development Rules',
    zoningTags: ['SR1'],
    keywords: ['sr1', 'single residential', 'dwelling house', 'second dwelling', 'third dwelling', 'height', 'building line', 'setback', 'common boundary', 'street boundary', 'floor space', 'item 21', 'item 22'],
    excerpt:
      'DMS 2015 Items 21-22 govern Single Residential Zoning 1 (SR1). Primary uses include a dwelling house, private road, and additional use rights for second and third dwellings subject to conditions. Development rules scale by erf size band (floor factor, maximum height to wallplate and top of roof, street and common boundary building lines, and linear distance exemptions).',
    sourceUrl: COCT_MPBL_URL,
    effectiveDate: '2015-07-01',
  },
  {
    clauseCode: 'DMS-2015-SR2-ITEM26',
    instrument: 'DMS 2015',
    sectionNumber: 'Item 26-27',
    title: 'Single Residential Zoning 2 (SR2): Incremental Housing Rules',
    zoningTags: ['SR2'],
    keywords: ['sr2', 'incremental housing', 'single residential', 'shelter', 'house shop', 'setback', 'height', 'item 26', 'item 27'],
    excerpt:
      'DMS 2015 Items 26-27 govern Single Residential Zoning 2 (SR2) for incremental upgrading and informal settlement regularisation, providing relaxed building lines, primary residential and shelter rights, and additional use rights for home occupation and house shops subject to scale limits.',
    sourceUrl: COCT_MPBL_URL,
    effectiveDate: '2015-07-01',
  },
  {
    clauseCode: 'DMS-2015-GR1-ITEM35',
    instrument: 'DMS 2015',
    sectionNumber: 'Item 35',
    title: 'General Residential Subzoning 1 (GR1): Group Housing',
    zoningTags: ['GR1'],
    keywords: ['gr1', 'group housing', 'general residential', 'density', 'open space', 'height', 'item 35'],
    excerpt:
      'DMS 2015 Item 35 governs General Residential Subzoning 1 (GR1) for group housing developments, specifying maximum dwelling density, communal private open space requirements, height limits, and perimeter building lines for integrated residential clusters.',
    sourceUrl: COCT_MPBL_URL,
    effectiveDate: '2015-07-01',
  },
  {
    clauseCode: 'DMS-2015-GR2-6-ITEM40',
    instrument: 'DMS 2015',
    sectionNumber: 'Item 40-41',
    title: 'General Residential Subzonings GR2 to GR6: Flats and Medium-to-High Density',
    zoningTags: ['GR2', 'GR3', 'GR4', 'GR5', 'GR6'],
    keywords: ['gr2', 'gr3', 'gr4', 'gr5', 'gr6', 'general residential', 'flats', 'apartments', 'coverage', 'floor factor', 'height', 'setback', 'common boundary', 'densification', 'item 40', 'item 41'],
    excerpt:
      'DMS 2015 Items 40-41 establish progressive bulk parameters across GR2 through GR6 for flats, boarding houses, and medium-to-high density residential development, governing maximum coverage, floor factor, height above existing ground level, and height-proportional common boundary setbacks.',
    sourceUrl: COCT_MPBL_URL,
    effectiveDate: '2015-07-01',
  },
  {
    clauseCode: 'DMS-2015-GB1-7-ITEM60',
    instrument: 'DMS 2015',
    sectionNumber: 'Item 60',
    title: 'General Business Subzonings GB1 to GB7: Bulk, Height, and Street Setbacks',
    zoningTags: ['GB1', 'GB2', 'GB3', 'GB4', 'GB5', 'GB6', 'GB7'],
    keywords: ['gb1', 'gb2', 'gb3', 'gb4', 'gb5', 'gb6', 'gb7', 'general business', 'commercial', 'business premises', 'flats', 'coverage', 'floor factor', 'height', 'street setback', 'canopy', 'item 60'],
    excerpt:
      'DMS 2015 Item 60 governs General Business Subzonings GB1 to GB7, allowing business premises, flats, offices, and shops as primary uses with up to 100% coverage, tiered floor factors and height ceilings, and street setback requirements above specified podium heights.',
    sourceUrl: COCT_MPBL_URL,
    effectiveDate: '2015-07-01',
  },
  {
    clauseCode: 'DMS-2015-MU1-3-ITEM64',
    instrument: 'DMS 2015',
    sectionNumber: 'Item 64',
    title: 'Mixed Use Subzonings MU1 to MU3: Integrated Commercial and Residential Rules',
    zoningTags: ['MU1', 'MU2', 'MU3'],
    keywords: ['mu1', 'mu2', 'mu3', 'mixed use', 'commercial', 'residential', 'floor factor', 'height', 'coverage', 'street frontage', 'item 64'],
    excerpt:
      'DMS 2015 Item 64 governs Mixed Use Subzonings MU1 to MU3, enabling integrated business, residential, and light industry uses along urban corridors with tiered floor factors, height ceilings, active street frontages, and setback transitions above podium levels.',
    sourceUrl: COCT_MPBL_URL,
    effectiveDate: '2015-07-01',
  },
  {
    clauseCode: 'DMS-2015-CO1-2-ITEM46',
    instrument: 'DMS 2015',
    sectionNumber: 'Item 46-50',
    title: 'Community Zoning CO1 & CO2: Institutional and Civic Facilities',
    zoningTags: ['CO1', 'CO2'],
    keywords: ['co1', 'co2', 'community', 'place of instruction', 'school', 'clinic', 'place of worship', 'institution', 'item 46', 'item 50'],
    excerpt:
      'DMS 2015 Items 46-50 govern Community Zoning 1 (Local) and Community Zoning 2 (Regional) for educational, healthcare, worship, and civic facilities, establishing coverage, floor factor, height, and 5m street and common boundary setbacks.',
    sourceUrl: COCT_MPBL_URL,
    effectiveDate: '2015-07-01',
  },
  {
    clauseCode: 'DMS-2015-GI1-2-ITEM68',
    instrument: 'DMS 2015',
    sectionNumber: 'Item 68',
    title: 'General Industrial Zoning GI1 & GI2: Industrial Bulk and Boundary Buffers',
    zoningTags: ['GI1', 'GI2'],
    keywords: ['gi1', 'gi2', 'general industrial', 'industry', 'warehouse', 'factory', 'coverage', 'floor factor', 'height', 'setback', 'item 68'],
    excerpt:
      'DMS 2015 Item 68 governs General Industrial Subzonings GI1 and GI2 for manufacturing, warehousing, and logistics, specifying maximum coverage, floor factor, height ceilings, and boundary setbacks adjacent to non-industrial zones.',
    sourceUrl: COCT_MPBL_URL,
    effectiveDate: '2015-07-01',
  },
  {
    clauseCode: 'DMS-2015-ITEM121-ENCROACHMENT',
    instrument: 'DMS 2015',
    sectionNumber: 'Item 121',
    title: 'Encroachment of Building Lines and Setback Departures',
    zoningTags: ['SR1', 'SR2', 'GR1', 'GR2', 'GR3', 'GR4', 'GB1', 'MU1'],
    keywords: ['item 121', 'encroachment', 'building line', 'setback', 'common boundary', 'street boundary', 'eaves', 'balcony', 'departure'],
    excerpt:
      'DMS 2015 Item 121 specifies permitted minor projections across street and common boundary building lines (such as eaves, pergolas, and boundary walls within height limits) and clarifies when structural encroachments require a Section 42(b) permanent departure.',
    sourceUrl: COCT_MPBL_URL,
    effectiveDate: '2015-07-01',
  },
  {
    clauseCode: 'DMS-2015-ITEM137-PARKING',
    instrument: 'DMS 2015',
    sectionNumber: 'Item 137-141',
    title: 'Off-Street Parking Requirements, PT1/PT2 Areas, and Carriageway Crossings',
    zoningTags: ['SR1', 'GR1', 'GR2', 'GR3', 'GR4', 'GB1', 'GB2', 'GB3', 'MU1', 'MU2', 'MU3', 'CO1', 'GI1'],
    keywords: ['item 137', 'item 140', 'item 141', 'parking', 'pt1', 'pt2', 'public transport', 'bays', 'carriageway crossing', 'access', 'traffic'],
    excerpt:
      'DMS 2015 Items 137-141 prescribe minimum off-street parking bay ratios by land use for Standard, PT1, and PT2 public transport zones, together with site access, carriageway crossing widths, and manoeuvring requirements.',
    sourceUrl: COCT_MPBL_URL,
    effectiveDate: '2015-07-01',
  },
  {
    clauseCode: 'DMS-2015-ITEM162-HPOZ',
    instrument: 'DMS 2015',
    sectionNumber: 'Item 162',
    title: 'Heritage Protection Overlay Zone (HPOZ) Approval Requirements',
    zoningTags: ['SR1', 'GR1', 'GR2', 'GB1', 'MU1', 'CO1'],
    keywords: ['item 162', 'hpoz', 'heritage', 'overlay zone', 'demolition', 'alteration', 'conservation', 'nhra'],
    excerpt:
      'DMS 2015 Item 162 requires City approval prior to demolition, external alteration, subdivision, or new building work within a Heritage Protection Overlay Zone (HPOZ), operating alongside provincial heritage requirements under NHRA Section 34 for structures older than 60 years.',
    sourceUrl: COCT_MPBL_URL,
    effectiveDate: '2015-07-01',
  },
];
