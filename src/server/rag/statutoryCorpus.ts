/**
 * ============================================================
 * FILE: src/server/rag/statutoryCorpus.ts
 * PURPOSE:
 *   Canonical seeded statutory corpus for CapeWise RAG retrieval covering
 *   the City of Cape Town Development Management Scheme (DMS 2015),
 *   City of Cape Town Municipal Planning By-Law (MPBL 2015), Spatial
 *   Planning and Land Use Management Act (SPLUMA Act 16 of 2013), and
 *   National Heritage Resources Act (NHRA Act 25 of 1999).
 *
 * RESPONSIBILITIES:
 *   - Provide verifiable, structured clause identifiers, titles, statutory
 *     excerpts, zoning applicability tags, and official reference URLs.
 *   - Serve as the seed dataset for `rag.bylaw_clauses` and the deterministic
 *     offline fallback corpus when PostgreSQL is unconfigured.
 *
 * ARCHITECTURE ROLE:
 *   Consumed by `embeddingService.ts` (seeding) and `hybridRetrievalService.ts`
 *   (in-memory fallback and statutory citation verification). Does not replace
 *   the deterministic `DMS_2015_RULES_MATRIX` rules engine.
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript data module)
 *
 * AI AGENT NOTES:
 *   - Every clause ID must be stable and human-citable (e.g., `DMS-2015-ITEM-22`,
 *     `MPBL-2015-S99`, `SPLUMA-2013-S7`).
 *   - All statutory summaries remain indicative advisory references and never
 *     substitute for official municipal zoning certificates or SACPLAN advice.
 * ============================================================
 */

export type StatutoryCorpusStatute =
  | 'DMS_2015'
  | 'MPBL_2015'
  | 'SPLUMA_2013'
  | 'NHRA_1999';

export interface StatutoryClauseSeed {
  id: string;
  statute: StatutoryCorpusStatute;
  clauseRef: string;
  title: string;
  body: string;
  zoningCodes: string[];
  sourceUrl: string;
  effectiveDate: string;
}

const COCT_PLANNING_URL =
  'https://www.capetown.gov.za/Work%20and%20business/Planning-portal/Regulations-and-legislation/Municipal-Planning-By-law';
const SPLUMA_URL =
  'https://www.gov.za/documents/spatial-planning-and-land-use-management-act';
const NHRA_URL =
  'https://www.gov.za/documents/national-heritage-resources-act';

export const STATUTORY_BYLAW_CORPUS: readonly StatutoryClauseSeed[] = [
  // =========================================================================
  // MPBL 2015 — City of Cape Town Municipal Planning By-Law
  // =========================================================================
  {
    id: 'MPBL-2015-S42A',
    statute: 'MPBL_2015',
    clauseRef: 'MPBL 2015 Section 42(a)',
    title: 'Application for Rezoning of Land',
    body:
      'Section 42(a) of the City of Cape Town Municipal Planning By-Law (2015) governs applications for the rezoning of land, including rezoning to a subdivisional area overlay zone. An applicant must submit a written motivation demonstrating alignment with the Municipal Spatial Development Framework (MSDF), applicable District Plan, and Section 99 adjudication criteria.',
    zoningCodes: ['SR1', 'SR2', 'GR1', 'GR2', 'GR3', 'GR4', 'GB1', 'GB2', 'GB3', 'MU1', 'MU2', 'MU3', 'GI1', 'GI2'],
    sourceUrl: COCT_PLANNING_URL,
    effectiveDate: '2015-07-01',
  },
  {
    id: 'MPBL-2015-S42B',
    statute: 'MPBL_2015',
    clauseRef: 'MPBL 2015 Section 42(b)',
    title: 'Application for Permanent Departure from Development Rules',
    body:
      'Section 42(b) of the MPBL (2015) authorizes applications for permanent departures from the development management scheme (DMS) rules, including relaxations of common boundary building lines, street boundary setbacks, maximum permissible height, floor factor, coverage percentage, and on-site parking ratios. Permanent departures are evaluated against Section 99 desirability criteria.',
    zoningCodes: ['SR1', 'SR2', 'GR1', 'GR2', 'GR3', 'GR4', 'GB1', 'GB2', 'MU1', 'MU2', 'GI1'],
    sourceUrl: COCT_PLANNING_URL,
    effectiveDate: '2015-07-01',
  },
  {
    id: 'MPBL-2015-S42D',
    statute: 'MPBL_2015',
    clauseRef: 'MPBL 2015 Section 42(d)',
    title: 'Application for Subdivision of Land',
    body:
      'Section 42(d) of the MPBL (2015) regulates the subdivision of land into smaller erven or portions, subject to minimum erf size rules in the applicable base zone, access provision, and municipal engineering services clearance under Section 137 prior to transfer.',
    zoningCodes: ['SR1', 'SR2', 'GR1', 'GR2', 'GB1', 'MU1', 'GI1'],
    sourceUrl: COCT_PLANNING_URL,
    effectiveDate: '2015-07-01',
  },
  {
    id: 'MPBL-2015-S42G',
    statute: 'MPBL_2015',
    clauseRef: 'MPBL 2015 Section 42(g)',
    title: 'Removal, Suspension or Amendment of Restrictive Title Deed Conditions',
    body:
      'Section 42(g) of the MPBL (2015), read with Section 48(4) and Section 39(5) of LUPA, governs applications to remove, suspend, or amend restrictive title deed conditions (such as single-dwelling restrictions, setback servitudes, or building-line clauses) where those conditions conflict with proposed rezoning or departures.',
    zoningCodes: ['SR1', 'GR1', 'GR2', 'GB1', 'MU1'],
    sourceUrl: COCT_PLANNING_URL,
    effectiveDate: '2015-07-01',
  },
  {
    id: 'MPBL-2015-S42I',
    statute: 'MPBL_2015',
    clauseRef: 'MPBL 2015 Section 42(i)',
    title: 'Application for Consent, Approval or Permission in Terms of the DMS',
    body:
      'Section 42(i) of the MPBL (2015) covers applications for consent uses (such as guest houses, places of instruction, or rooftop base telecommunication stations) and Council approvals required under overlay zones including Heritage Protection Overlay Zones (HPOZ).',
    zoningCodes: ['SR1', 'SR2', 'GR1', 'GR2', 'GB1', 'MU1', 'CO1', 'CO2'],
    sourceUrl: COCT_PLANNING_URL,
    effectiveDate: '2015-07-01',
  },
  {
    id: 'MPBL-2015-S99-1',
    statute: 'MPBL_2015',
    clauseRef: 'MPBL 2015 Section 99(1)',
    title: 'Minimum Threshold Requirements for Deciding Applications',
    body:
      'Section 99(1) of the MPBL (2015) mandates that an application must be refused unless it complies with minimum threshold requirements: (a) the application complies with the By-Law; (b) the proposed land use complies with or is consistent with the Municipal Spatial Development Framework (MSDF), or if it deviates, site-specific circumstances justify the deviation; (c) the proposed land use is desirable as contemplated in subsection (3); and (d) in the case of a departure relating to floor space or height, approval does not have the effect of granting the property the development rules of the next subzone.',
    zoningCodes: ['SR1', 'SR2', 'GR1', 'GR2', 'GR3', 'GR4', 'GB1', 'GB2', 'GB3', 'MU1', 'MU2', 'MU3', 'GI1', 'GI2'],
    sourceUrl: COCT_PLANNING_URL,
    effectiveDate: '2015-07-01',
  },
  {
    id: 'MPBL-2015-S99-2',
    statute: 'MPBL_2015',
    clauseRef: 'MPBL 2015 Section 99(2)',
    title: 'Policy, Planning Framework and Impact Considerations',
    body:
      'Section 99(2) of the MPBL (2015) requires the decision-maker to consider: (a) any applicable spatial development framework (MSDF and District Plan); (b) relevant criteria contemplated in the DMS; (c) any applicable City policy or strategy (including Densification Policy, Transit-Oriented Development Strategic Framework, and Urban Design Policy); (d) the extent of desirability of the proposed land use in subsection (3); (e) impact on existing rights; and (f) other considerations prescribed in national or provincial legislation including SPLUMA Section 7 and LUPA Section 59.',
    zoningCodes: ['SR1', 'SR2', 'GR1', 'GR2', 'GR3', 'GR4', 'GB1', 'GB2', 'GB3', 'MU1', 'MU2', 'MU3', 'GI1', 'GI2'],
    sourceUrl: COCT_PLANNING_URL,
    effectiveDate: '2015-07-01',
  },
  {
    id: 'MPBL-2015-S99-3',
    statute: 'MPBL_2015',
    clauseRef: 'MPBL 2015 Section 99(3)',
    title: 'Desirability Assessment Criteria (Socio-Economic, Services, Heritage, Traffic)',
    body:
      'Section 99(3) of the MPBL (2015) enumerates the mandatory desirability considerations: (a) socio-economic impact; (d) compatibility with surrounding uses; (e) impact on external engineering services (water, sanitation, stormwater, electricity); (f) impact on safety, health and wellbeing of the surrounding community; (g) impact on heritage resources; (h) impact on the biophysical environment; (i) traffic impacts, parking, access and other transport-related considerations; and (j) whether the imposition of conditions can mitigate an adverse impact.',
    zoningCodes: ['SR1', 'SR2', 'GR1', 'GR2', 'GR3', 'GR4', 'GB1', 'GB2', 'GB3', 'MU1', 'MU2', 'MU3', 'GI1', 'GI2'],
    sourceUrl: COCT_PLANNING_URL,
    effectiveDate: '2015-07-01',
  },

  // =========================================================================
  // DMS 2015 — City of Cape Town Development Management Scheme
  // =========================================================================
  {
    id: 'DMS-2015-ITEM-21',
    statute: 'DMS_2015',
    clauseRef: 'DMS 2015 Item 21 (SR1)',
    title: 'Single Residential Zoning 1 (SR1): Primary and Consent Uses',
    body:
      'Item 21 of the DMS (2015) establishes Single Residential Zoning 1 (Conventional Housing). Primary uses are dwelling house, private road, and additional use rights including a second dwelling, third dwelling (subject to municipal services capacity), home occupation, bed and breakfast establishment, and home child care. Consent uses include utility service, place of instruction, place of worship, house shop, institution, guest house, rooftop base telecommunication station, and wind turbine infrastructure.',
    zoningCodes: ['SR1'],
    sourceUrl: COCT_PLANNING_URL,
    effectiveDate: '2015-07-01',
  },
  {
    id: 'DMS-2015-ITEM-22',
    statute: 'DMS_2015',
    clauseRef: 'DMS 2015 Item 22 (SR1 Development Rules)',
    title: 'SR1 Development Rules: Floor Factor, Coverage, Height and Setbacks',
    body:
      'Item 22 of the DMS (2015) sets development rules for SR1 erven based on land unit size. For erven >650m² to 1000m²: maximum floor space 1500m², maximum height 9.0m to wall-plate and 11.0m to top of roof, street building line 3.5m, common boundary building line 3.0m (0.0m permitted for first 12m along common boundary or up to 60% linear distance per Item 22(d)). For erven 350m²–650m²: street building line 3.5m, common boundary 0.0m for first 12m and 3.0m beyond, height 8.0m wall-plate / 10.0m roof.',
    zoningCodes: ['SR1'],
    sourceUrl: COCT_PLANNING_URL,
    effectiveDate: '2015-07-01',
  },
  {
    id: 'DMS-2015-ITEM-26',
    statute: 'DMS_2015',
    clauseRef: 'DMS 2015 Item 26–27 (SR2)',
    title: 'Single Residential Zoning 2 (SR2): Incremental Housing Rules',
    body:
      'Items 26 and 27 of the DMS (2015) govern Single Residential Zoning 2 (Incremental Housing), supporting affordable residential development, house shops, and small-scale informal trading with reduced street building lines (1.0m) and flexible common boundary setbacks (0.0m permitted for 60% of perimeter).',
    zoningCodes: ['SR2'],
    sourceUrl: COCT_PLANNING_URL,
    effectiveDate: '2015-07-01',
  },
  {
    id: 'DMS-2015-ITEM-40',
    statute: 'DMS_2015',
    clauseRef: 'DMS 2015 Item 40–41 (GR2–GR6)',
    title: 'General Residential Subzones (GR2–GR6): Flats, Coverage, Height and Setbacks',
    body:
      'Items 40 and 41 of the DMS (2015) prescribe development rules for General Residential subzones (GR2 to GR6) allowing flats, boarding houses, and residential buildings. GR2 allows floor factor 1.0, maximum coverage 60%, maximum height 15.0m, street building line 4.5m, and common boundary building line 4.5m (or 0.6 x height, whichever is greater, with 0.0m up to 18m from street boundary and 15m height). GR4 allows floor factor 1.5, coverage 60%, and height 24.0m.',
    zoningCodes: ['GR1', 'GR2', 'GR3', 'GR4', 'GR5', 'GR6'],
    sourceUrl: COCT_PLANNING_URL,
    effectiveDate: '2015-07-01',
  },
  {
    id: 'DMS-2015-ITEM-60',
    statute: 'DMS_2015',
    clauseRef: 'DMS 2015 Item 59–60 (GB1–GB7)',
    title: 'General Business Subzones (GB1–GB7): Bulk, Coverage, Height and Street Setbacks',
    body:
      'Items 59 and 60 of the DMS (2015) govern General Business subzones GB1 through GB7, permitting business premises, flats, hotel, offices, and shops as primary uses. Coverage is 100%. Floor factor ranges from 1.5 (GB1) and 2.0 (GB2) up to 12.0 (GB7), and maximum height ranges from 15.0m (GB1) and 25.0m (GB3–GB5) up to 60.0m (GB7). Street boundary setback is 0.0m up to 10.0m height (4.5m above 10.0m in GB1–GB4), and common boundary setback is 0.0m.',
    zoningCodes: ['GB1', 'GB2', 'GB3', 'GB4', 'GB5', 'GB6', 'GB7'],
    sourceUrl: COCT_PLANNING_URL,
    effectiveDate: '2015-07-01',
  },
  {
    id: 'DMS-2015-ITEM-64',
    statute: 'DMS_2015',
    clauseRef: 'DMS 2015 Item 63–64 (MU1–MU3)',
    title: 'Mixed Use Subzones (MU1–MU3): Combined Residential and Commercial Rules',
    body:
      'Items 63 and 64 of the DMS (2015) govern Mixed Use subzones MU1, MU2, and MU3, supporting active street frontages with ground-floor retail/office uses and upper-level residential flats. Coverage is 100%, floor factors are 1.5 (MU1), 4.0 (MU2), and 6.0 (MU3), and maximum heights are 15.0m (MU1), 25.0m (MU2), and 38.0m (MU3).',
    zoningCodes: ['MU1', 'MU2', 'MU3'],
    sourceUrl: COCT_PLANNING_URL,
    effectiveDate: '2015-07-01',
  },
  {
    id: 'DMS-2015-ITEM-70',
    statute: 'DMS_2015',
    clauseRef: 'DMS 2015 Item 69–70 (GI1–GI2)',
    title: 'General Industrial Subzones (GI1–GI2): Floor Factor, Coverage and Setbacks',
    body:
      'Items 69 and 70 of the DMS (2015) set rules for General Industrial subzones GI1 and GI2, permitting industry, warehouses, logistics, and factory shops. GI1 limits floor factor to 1.5, coverage to 75%, height to 18.0m, street building line to 5.0m, and common boundary to 3.0m (0.0m where abutting another industrial erf).',
    zoningCodes: ['GI1', 'GI2'],
    sourceUrl: COCT_PLANNING_URL,
    effectiveDate: '2015-07-01',
  },
  {
    id: 'DMS-2015-ITEM-121',
    statute: 'DMS_2015',
    clauseRef: 'DMS 2015 Item 121',
    title: 'Encroachment of Building Lines and Permitted Projections',
    body:
      'Item 121 of the DMS (2015) specifies permissible encroachments into street and common boundary building lines, including eaves, canopies, open balconies, pergolas, and boundary walls up to permitted heights. Structural habitable rooms encroaching beyond building lines require a Section 42(b) permanent departure.',
    zoningCodes: ['SR1', 'SR2', 'GR1', 'GR2', 'GR3', 'GR4', 'GB1', 'MU1'],
    sourceUrl: COCT_PLANNING_URL,
    effectiveDate: '2015-07-01',
  },
  {
    id: 'DMS-2015-ITEM-137',
    statute: 'DMS_2015',
    clauseRef: 'DMS 2015 Item 137–138',
    title: 'Off-Street Parking Requirements and PT1 / PT2 Transit Areas',
    body:
      'Items 137 and 138 of the DMS (2015) specify minimum off-street parking bay ratios across Standard, PT1 (Public Transport Area 1), and PT2 (Public Transport Area 2) zones. Properties inside designated PT2 zones benefit from zero minimum parking requirements for most uses, supporting transit-oriented densification; reductions outside PT2 require a Section 42(b) parking departure.',
    zoningCodes: ['SR1', 'GR1', 'GR2', 'GR3', 'GR4', 'GB1', 'GB2', 'GB3', 'MU1', 'MU2', 'MU3', 'GI1'],
    sourceUrl: COCT_PLANNING_URL,
    effectiveDate: '2015-07-01',
  },
  {
    id: 'DMS-2015-ITEM-162',
    statute: 'DMS_2015',
    clauseRef: 'DMS 2015 Item 162–164 (HPOZ)',
    title: 'Heritage Protection Overlay Zone (HPOZ) Approval Requirements',
    body:
      'Items 162 to 164 of the DMS (2015) require formal Council approval under Section 42(i) before carrying out external alterations, additions, demolition, earthworks, or signage on any property situated within a Heritage Protection Overlay Zone (HPOZ). The City must consider the impact on the heritage significance of the place and surrounding conservation area.',
    zoningCodes: ['SR1', 'GR1', 'GR2', 'GB1', 'MU1', 'OS1', 'CO1'],
    sourceUrl: COCT_PLANNING_URL,
    effectiveDate: '2015-07-01',
  },

  // =========================================================================
  // SPLUMA 2013 — Spatial Planning and Land Use Management Act 16 of 2013
  // =========================================================================
  {
    id: 'SPLUMA-2013-S7',
    statute: 'SPLUMA_2013',
    clauseRef: 'SPLUMA Act 16 of 2013 Section 7',
    title: 'Development Principles: Spatial Justice, Sustainability, Efficiency, Resilience & Good Administration',
    body:
      'Section 7 of the Spatial Planning and Land Use Management Act (Act 16 of 2013) mandates five binding national development principles for all land use decisions: (a) Spatial Justice — redressing past spatial imbalances and improving access to land and urban opportunities; (b) Spatial Sustainability — promoting land development in viable locations, protecting prime agricultural land, and upholding environmental sustainability; (c) Efficiency — optimizing existing municipal infrastructure and resources while minimizing negative financial, social, economic, or environmental impacts; (d) Spatial Resilience — flexibility in spatial plans and land use systems to ensure sustainable livelihoods; and (e) Good Administration — integrated, transparent, and timely public participation and decision-making.',
    zoningCodes: ['SR1', 'SR2', 'GR1', 'GR2', 'GR3', 'GR4', 'GB1', 'GB2', 'GB3', 'MU1', 'MU2', 'MU3', 'GI1', 'GI2'],
    sourceUrl: SPLUMA_URL,
    effectiveDate: '2015-07-01',
  },
  {
    id: 'SPLUMA-2013-S42',
    statute: 'SPLUMA_2013',
    clauseRef: 'SPLUMA Act 16 of 2013 Section 42',
    title: 'Deciding Land Development Applications',
    body:
      'Section 42 of SPLUMA requires a Municipal Planning Tribunal or authorised official to be guided by the Section 7 development principles, make a decision consistent with norms and standards, consider the public interest, constitutional transformation imperatives, and the respective rights and obligations of all affected parties.',
    zoningCodes: ['SR1', 'GR1', 'GR2', 'GB1', 'MU1', 'GI1'],
    sourceUrl: SPLUMA_URL,
    effectiveDate: '2015-07-01',
  },

  // =========================================================================
  // NHRA 1999 — National Heritage Resources Act 25 of 1999
  // =========================================================================
  {
    id: 'NHRA-1999-S34',
    statute: 'NHRA_1999',
    clauseRef: 'NHRA Act 25 of 1999 Section 34',
    title: 'Structures Older Than 60 Years — Heritage Western Cape Permit',
    body:
      'Section 34(1) of the National Heritage Resources Act (Act 25 of 1999) prohibits any person from altering or demolishing any structure or part of a structure which is older than 60 years without a permit issued by the relevant provincial heritage resources authority (Heritage Western Cape). This applies independently of whether the property lies inside a municipal HPOZ.',
    zoningCodes: ['SR1', 'SR2', 'GR1', 'GR2', 'GB1', 'MU1', 'CO1'],
    sourceUrl: NHRA_URL,
    effectiveDate: '2000-04-01',
  },
];
