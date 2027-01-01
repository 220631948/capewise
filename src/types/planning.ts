/**
 * ============================================================
 * FILE: src/types/planning.ts
 * PURPOSE:
 *   Comprehensive domain contracts and type schemas for the unified
 *   CapeWise Urban Planning Intelligence platform. Powers ten integrated
 *   capabilities sharing a single evidence model, dataset registry,
 *   background-job system, and spatial data contract.
 *
 * RESPONSIBILITIES:
 *   - Define pre-screening input parameters, rule assessments, and advisory schemas
 *   - Define urban growth and multi-temporal settlement change observations
 *   - Define 15-minute accessibility isochrones, network bands, and destination categories
 *   - Define affordable housing MCDA criteria weights, scores, and scenarios
 *   - Define predictive infrastructure demand scenario inputs and service coefficients
 *   - Define multi-hazard climate resilience assessments (flood, wildfire, heat, storm)
 *   - Define anonymised C3 service request hotspot structures and temporal aggregation
 *   - Define parcel development potential scoring and structured API response formats
 *   - Define participatory community mapping submissions and moderation workflows
 *   - Define urban data observatory metrics, indicator registries, and automated reports
 *   - Define bounded agent tool schemas, execution policies, and activity logs
 *
 * ARCHITECTURE ROLE:
 *   Universal planning type library imported across services, hooks,
 *   UI components, Express API routes, and Playwright verification suites.
 *
 * KEY ELEMENTS:
 *   - ScreeningAssessment, ScreeningRuleResult, DevelopmentProposal
 *   - UrbanChangeObservation, SettlementChangeResult
 *   - AccessibilityIsochrone, DestinationCategory, FifteenMinuteScore
 *   - HousingSuitabilityCriteria, HousingSuitabilityScenario, McdaScore
 *   - InfrastructureDemandScenario, InfrastructureImpactResult, UtilityCoefficients
 *   - ClimateRiskAssessment, HazardExposure, ClimateHazardType
 *   - ServiceRequestHotspot, HotspotCluster, HotspotCategory
 *   - ParcelPotentialProfile, ParcelPotentialResponse
 *   - ParticipatorySubmission, ModerationStatus, CivicFeedbackCategory
 *   - ObservatoryIndicator, ObservatoryMetric, AutomatedPlanningReport
 *   - PlanningAgentTool, PlanningAgentExecution, PlanningJob
 *
 * DEPENDENCIES:
 *   - @/types/spatial (Wgs84Coord, ErfRecord)
 *   - @/types/evidence-model (Evidence, EvidenceOrigin)
 *   - @/types/dataset-registry (DatasetMetadata)
 *
 * DATA FLOW:
 *   Input:
 *     User proposal parameters, spatial feature geometries, dataset registry metadata
 *   Output:
 *     Typed assessments, scenarios, isochrones, risk profiles, and evidence payloads
 *
 * CHANGE NOTES:
 *   - Initialized 2026-09-03 for CapeWise Urban Planning Intelligence multi-agent mission.
 *   - Complies with EPSG:4326 spatial invariants and CoCT statutory schemas.
 *   - 2026-11-07: `AccessibilityIsochroneBand` gained a required
 *     `geometryKind: 'straight-line-estimate'` discriminator (PBI-053).
 *
 * AI AGENT NOTES:
 *   - All geographic coordinates MUST strictly follow [lng, lat] (EPSG:4326).
 *   - Never output legal or municipal determinations as final — always preserve advisory framing.
 * ============================================================
 */

import { Wgs84Coord } from './spatial';
import { Evidence } from './evidence-model';
import type { ParcelRecord } from './domain';

// ---------------------------------------------------------------------------
// 1. AI-Assisted Development Application Pre-Screening (Feature 1)
// ---------------------------------------------------------------------------

export type ScreeningStatus = 'clear' | 'review_required' | 'constraint_identified' | 'insufficient_data';

export interface DevelopmentProposalInput {
  proposedLandUse: string; // e.g., 'Residential Multi-Unit', 'Commercial Office', 'Mixed Use'
  estimatedFloorAreaM2: number;
  estimatedUnits?: number;
  proposedHeightM: number;
  proposedStoreys?: number;
  parkingBaysProvided?: number;
  hasHeritageStructure?: boolean;
  hasTreesToFell?: boolean;
  notes?: string;
}

export interface StatutoryRuleEvaluation {
  ruleId: string;
  ruleName: string;
  ruleVersion: string;
  category: 'zoning_envelope' | 'parking' | 'heritage' | 'environmental' | 'infrastructure_access' | 'servitude';
  status: ScreeningStatus;
  thresholdValue: string | number;
  proposedValue: string | number;
  message: string;
  policyReference: string; // e.g. "CoCT Municipal Planning By-Law (2015) Item 22"
  recommendedFollowUp: string;
  evidenceRefId?: string;
}

export interface ScreeningAssessment {
  id: string;
  parcelId: string;
  erfNumber: string;
  proposal: DevelopmentProposalInput;
  overallStatus: ScreeningStatus;
  ruleEvaluations: StatutoryRuleEvaluation[];
  summaryNarrative: string;
  advisoryDisclaimer: string;
  evaluatedAt: string;
  datasetVersions: Record<string, string>;
  tenantId: string;
}

// ---------------------------------------------------------------------------
// 2. Automated Urban-Growth & Settlement-Change Detection (Feature 2)
// ---------------------------------------------------------------------------

export type ChangeCategory = 
  | 'new_structure' 
  | 'increased_density' 
  | 'settlement_expansion' 
  | 'land_clearing' 
  | 'infrastructure_corridor' 
  | 'uncertain_artefact';

export type VerificationStatus = 'unverified' | 'confirmed_by_planner' | 'false_positive' | 'flagged_for_fieldwork';

export interface UrbanChangeObservation {
  id: string;
  clusterId?: string;
  suburb: string;
  coordinates: Wgs84Coord;
  polygon?: [number, number][][];
  baselineDate: string;
  observationDate: string;
  changeCategory: ChangeCategory;
  confidence: number; // 0.0 to 1.0
  areaChangeM2: number;
  estimatedUnitsShift?: number;
  verificationStatus: VerificationStatus;
  verifiedBy?: string;
  verifiedAt?: string;
  evidenceId: string;
  notes?: string;
}

// ---------------------------------------------------------------------------
// 3. Fifteen-Minute-City Accessibility Analysis (Feature 3)
// ---------------------------------------------------------------------------

export type TravelMode = 'walking' | 'cycling' | 'public_transit';

export type DestinationCategory =
  | 'school'
  | 'early_childhood'
  | 'clinic'
  | 'hospital'
  | 'library'
  | 'park_open_space'
  | 'sports_facility'
  | 'public_transport_stop'
  | 'employment_hub'
  | 'food_grocery'
  | 'civic_social_service'
  | 'digital_access_centre';

export interface DestinationPoint {
  id: string;
  name: string;
  category: DestinationCategory;
  coordinates: Wgs84Coord;
  distanceM: number;
  travelTimeMinutes: number;
  mode: TravelMode;
}

export type AccessibilityGeometryKind = 'routed-network' | 'straight-line-estimate';

export interface AccessibilityIsochroneBand {
  timeMinutes: number; // e.g. 5, 10, 15
  mode: TravelMode;
  /**
   * Discriminates routed street-network contours from straight-line estimates.
   */
  geometryKind: AccessibilityGeometryKind;
  polygon: [number, number][][];
  destinationsCovered: DestinationPoint[];
  categoryCoverage: Record<DestinationCategory, number>;
}

export interface FifteenMinuteCityProfile {
  id: string;
  parcelId?: string;
  originCoordinates: Wgs84Coord;
  status?: 'available' | 'unavailable' | 'timeout';
  unavailableReason?: string;
  overallScore: number; // 0 to 100
  walkingScore: number;
  cyclingScore: number;
  transitScore: number;
  isochroneBands: AccessibilityIsochroneBand[];
  missingDestinations: DestinationCategory[];
  keyRecommendations: string[];
  evaluatedAt: string;
  networkDatasetVersion: string;
  provenance?: {
    networkVersion: string;
    evidenceTier: 'Tier 0' | 'unavailable';
  };
}

// ---------------------------------------------------------------------------
// 4. Affordable-Housing Land Suitability (Feature 4)
// ---------------------------------------------------------------------------

export interface HousingSuitabilityWeights {
  publicLandFeasibility: number; // 0 to 10
  parcelExtent: number;          // 0 to 10
  zoningCompatibility: number;  // 0 to 10
  transportProximity: number;   // 0 to 10
  socialInfrastructure: number; // 0 to 10
  environmentalSlopeSafety: number; // 0 to 10
  climateRiskBuffer: number;    // 0 to 10
  spatialTransformationIndex: number; // 0 to 10
}

export interface CriteriaBreakdown {
  criterion: keyof HousingSuitabilityWeights;
  rawScore: number;       // 0 to 100
  weight: number;
  weightedScore: number;
  contributionNote: string;
  status: 'favourable' | 'neutral' | 'restrictive' | 'unavailable';
}

export interface HousingSuitabilitySpatialContext {
  isMunicipalDisposal?: boolean;
  disposalMethod?: string | null;
  reservePriceZar?: number | null;
  nearestTransitDistanceMeters?: number | null;
  nearestTransitStationName?: string | null;
  transitStopsWithin800m?: number | null;
  parkingZone?: 'Standard' | 'PT1' | 'PT2' | null;
  parkingZoneName?: string | null;
  socialFacilitiesCountWithin1km?: number | null;
  slopePercent?: number | null;
  climateHazardRiskScore?: number | null;
  inPriorityTransformationZone?: boolean | null;
}

export interface HousingSuitabilityScore {
  parcelId: string;
  erfNumber: string;
  address: string;
  suburb: string;
  coordinates: Wgs84Coord;
  extentM2: number;
  compositeScore: number; // 0 to 100
  tier: 'High Priority' | 'Moderate Suitability' | 'Constrained' | 'Unsuitable';
  estimatedHousingYieldUnits: number;
  breakdown: CriteriaBreakdown[];
  scenarioId?: string;
  evaluatedAt: string;
}

export interface HousingSuitabilityScenario {
  id: string;
  name: string;
  description: string;
  weights: HousingSuitabilityWeights;
  minExtentM2: number;
  excludedZoningCategories: string[];
  evaluatedParcelsCount: number;
  topRankedParcels: HousingSuitabilityScore[];
  createdAt: string;
  tenantId: string;
}

// ---------------------------------------------------------------------------
// 5. Predictive Infrastructure-Demand Digital Twin (Feature 5)
// ---------------------------------------------------------------------------

export interface UtilityDemandCoefficients {
  potableWaterLpdPerCapita: number;     // e.g. 150 litres/person/day
  sanitationFlowLpdPerCapita: number;   // e.g. 120 litres/person/day
  electricityPeakKvaPerUnit: number;    // e.g. 3.5 kVA/household
  solidWasteKgPerWeekPerHousehold: number; // e.g. 15 kg/week
  schoolSeatsPer100Households: number;  // e.g. 45 children/100 households
  clinicVisitsPerCapitaAnnual: number;  // e.g. 2.8 visits/person/year
}

export type DcLandUseCategory =
  | 'single_residential'
  | 'general_residential'
  | 'commercial_office'
  | 'commercial_retail'
  | 'industrial'
  | 'mixed_use';

export type DcEngineeringServiceId =
  | 'roads'
  | 'stormwater'
  | 'water'
  | 'sewerage'
  | 'solid_waste'
  | 'public_transport_community';

export interface DevelopmentChargeLineItem {
  serviceId: DcEngineeringServiceId;
  serviceLabel: string;
  demandDriver: string;
  unitRateZar: number;
  grossChargeZar: number;
  conversionCreditZar?: number;
  exemptionDiscountZar: number;
  netChargeZar: number;
}

export interface DevelopmentChargesEstimate {
  landUseCategory: DcLandUseCategory;
  baselineUnits: number;
  proposedUnits: number;
  netAdditionalUnits: number;
  baselineCommercialFloorAreaM2: number;
  proposedCommercialFloorAreaM2: number;
  netAdditionalCommercialFloorAreaM2: number;
  conversionCreditEnabled: boolean;
  surrenderedCommercialFloorAreaM2: number;
  conversionCreditTotalZar: number;
  conversionCreditReason: string | null;
  ssruOrAffordableExemption: boolean;
  exemptionReason: string | null;
  items: DevelopmentChargeLineItem[];
  grossTotalZar: number;
  exemptionDiscountZar: number;
  netPayableZar: number;
  vatRatePct: number;
  estimatedVatZar: number;
  netPayableInclVatZar: number;
  tariffEffectiveDate: string;
  financialYear: string;
  tariffScheduleVersion: string;
  statutoryReference: string;
  disclaimer: string;
}

export interface InfrastructureScenarioInput {
  scenarioName: string;
  targetSuburbOrDistrict: string;
  projectedNewUnits: number;
  projectedNewPopulation: number;
  targetDensityUnitsPerHa: number;
  commercialFloorAreaM2?: number;
  baselineUnits?: number;
  baselineCommercialFloorAreaM2?: number;
  landUseCategory?: DcLandUseCategory;
  enableConversionCredit?: boolean;
  ssruOrAffordableExemption?: boolean;
  suburbPropertyCount?: number;
  implementationYear: number;
  coefficients?: Partial<UtilityDemandCoefficients>;
}

export interface InfrastructureDemandMetrics {
  waterDailyDemandKilolitres: number;
  waterBaselineComparisonDeltaPct: number;
  sanitationDailyEffluentKilolitres: number;
  sanitationBaselineDeltaPct: number;
  peakElectricityDemandMva: number;
  solidWasteWeeklyTonnes: number;
  requiredSchoolClassrooms: number;
  requiredPrimaryHealthCareHoursWeekly: number;
  bottlenecksIdentified: Array<{
    network: 'water_reticulation' | 'bulk_sewer' | 'electrical_substation' | 'road_capacity' | 'social_amenity';
    severity: 'low' | 'moderate' | 'critical';
    description: string;
    suggestedCapitalProject: string;
  }>;
}

export interface InfrastructureScenarioResult {
  id: string;
  input: InfrastructureScenarioInput;
  baseline: {
    existingPopulation: number;
    existingUnits: number;
    existingWaterKlDay: number;
    existingPowerMva: number;
  };
  baselineSource?: string;
  projected: InfrastructureDemandMetrics;
  developmentCharges?: DevelopmentChargesEstimate;
  differenceSummary: string;
  confidenceScore: number;
  generatedAt: string;
  tenantId: string;
}

// ---------------------------------------------------------------------------
// 6. Flood, Fire & Climate-Resilience Planning (Feature 6)
// ---------------------------------------------------------------------------

export type ClimateHazardType = 
  | 'pluvial_flood' 
  | 'riverine_flood' 
  | 'coastal_storm_surge' 
  | 'wildland_fire_wui' 
  | 'urban_heat_island' 
  | 'drought_water_stress' 
  | 'slope_instability';

export type ResilienceDataStatus = 'available' | 'partial' | 'unavailable';

export interface HazardRiskFactor {
  hazard: ClimateHazardType;
  exposureRating: 'None' | 'Low' | 'Moderate' | 'Severe' | 'Critical';
  vulnerabilityScore: number; // 0 to 100
  bufferDistanceM?: number;
  returnPeriodYears?: number; // e.g. 50, 100
  regulatoryConstraintNote: string;
  mitigationRequirement: string;
  dataStatus?: ResilienceDataStatus;
  unavailableReason?: string | null;
  dataSources?: string[];
}

export interface PluvialFloodScreeningResult {
  status: ResilienceDataStatus;
  score: number | null;
  exposureRating: 'None' | 'Low' | 'Moderate' | 'Severe' | 'Critical' | 'Unavailable';
  intersectsFloodLine: boolean | null;
  floodZoneCount: number | null;
  nearWetland: boolean | null;
  wetlandCount: number | null;
  imperviousRatio: number;
  unavailableReason: string | null;
  sources: string[];
}

export interface DroughtWaterStressScreeningResult {
  status: ResilienceDataStatus;
  score: number | null;
  exposureRating: 'None' | 'Low' | 'Moderate' | 'Severe' | 'Critical' | 'Unavailable';
  suburbWaterBillingStatus: ResilienceDataStatus;
  billingTrendDeltaPct: number | null;
  latestBillingPeriod: string | null;
  sentinelNdwi: number | null;
  sentinelClearSkyPixels: number | null;
  sentinelSceneDate: string | null;
  aquiferCatchmentName: string;
  inCapeFlatsAquiferZone: boolean;
  waterTableDepthEstimate: string;
  unavailableReason: string | null;
  sources: string[];
}

export interface MusipDetentionSizingInputs {
  parcelAreaM2: number;
  existingImperviousRatio: number;
  proposedImperviousRatio: number;
  preDevelopmentRunoffCoefficient: number;
  postDevelopmentRunoffCoefficient: number;
  designRainfallDepthMm: number;
}

export interface MusipScreeningResult {
  status: 'available' | 'unavailable';
  musipTriggered: boolean;
  imperviousThresholdM2: number;
  proposedImperviousAreaM2: number | null;
  isGreenfieldConversion: boolean;
  triggerReasons: string[];
  detentionVolumeM3: number | null;
  formulaInputs: MusipDetentionSizingInputs | null;
  formulaSummary: string;
  statutoryDisclaimer: string;
}

export interface BoreholeChecklistItem {
  id: 'municipal_registration' | 'property_signage' | 'abstraction_metering' | 'dual_plumbing_separation';
  title: string;
  requirement: string;
  mandatory: boolean;
}

export interface BoreholeRegistrationChecklist {
  inCapeFlatsAquiferZone: boolean;
  inShallowWaterTableZone: boolean;
  aquiferCatchmentName: string;
  waterTableDepthEstimate: string;
  waterTableCaution: string | null;
  items: BoreholeChecklistItem[];
}

export interface StormwaterWaterResilienceProfile {
  pluvialFlood: PluvialFloodScreeningResult;
  droughtWaterStress: DroughtWaterStressScreeningResult;
  musip: MusipScreeningResult;
  boreholeChecklist: BoreholeRegistrationChecklist;
  statutoryDisclaimer: string;
}

export interface ParcelClimateResilienceProfile {
  id: string;
  parcelId: string;
  erfNumber: string;
  suburb: string;
  coordinates: Wgs84Coord;
  compositeClimateRiskScore: number; // 0 to 100 (100 = highest risk)
  resilienceRating: 'Resilient' | 'Moderate Risk' | 'High Risk' | 'Critical Exposure';
  hazards: HazardRiskFactor[];
  emergencyEvacuationRouteAccess: 'Optimal' | 'Constrained' | 'Vulnerable';
  evaluatedAt: string;
  sourceDatasetVersions: Record<string, string>;
  stormwaterWaterResilience?: StormwaterWaterResilienceProfile;
}

// ---------------------------------------------------------------------------
// 7. Intelligent Service-Request & Maintenance Hotspots (Feature 7)
// ---------------------------------------------------------------------------

export type ServiceComplaintCategory =
  | 'potholes_road_defect'
  | 'stormwater_flooding_drain'
  | 'illegal_dumping'
  | 'water_leak_pipe_burst'
  | 'sanitation_sewer_overflow'
  | 'street_light_outage'
  | 'vegetation_overgrowth'
  | 'traffic_signal_defect';

export interface ServiceHotspotCluster {
  id: string;
  suburb: string;
  gridCellId: string;
  centroidCoordinates: Wgs84Coord;
  category: ServiceComplaintCategory;
  requestCount30Days: number;
  requestCount90Days: number;
  trendVelocityPct: number; // e.g. +45% increase
  recurrenceScore: number;  // 0 to 100
  maintenancePriority: 'Normal' | 'Elevated' | 'Urgent' | 'Emergency Priority';
  anonymisedDescription: string;
  evidenceRef: string;
}

// ---------------------------------------------------------------------------
// 8. Parcel-Level Urban-Development Potential API (Feature 8)
// ---------------------------------------------------------------------------

export interface ParcelPotentialProfile {
  parcelId: string;
  erfNumber: string;
  address: string;
  suburb: string;
  municipality: string;
  extentM2: number;
  currentZoning: string;
  primaryPermittedUse: string;
  maxFloorFactor: number;
  maxPermissibleFloorAreaM2: number;
  maxPermissibleHeightM: number;
  statutorySetbacks: {
    streetM: number;
    commonM: number;
  };
  developmentPotentialScore: number; // 0 to 100
  scoreBreakdown: {
    zoningCapacityScore: number;
    accessibilityScore: number;
    infrastructureCapacityScore: number;
    climateResilienceScore: number;
    marketDemandScore: number;
  };
  keyOpportunities: string[];
  statutoryConstraints: string[];
  fifteenMinuteAccessSummary: string;
  climateExposureSummary: string;
  recommendedNextActions: string[];
  evidenceTrail: Evidence[];
  dataFreshnessTimestamp: string;
  licenseAttribution: string;
}

export interface ParcelPotentialApiResponse {
  success: boolean;
  timestamp: string;
  data?: ParcelPotentialProfile;
  error?: {
    code: string;
    message: string;
    details?: unknown;
  };
}

// ---------------------------------------------------------------------------
// 9. Participatory Planning & Community Mapping (Feature 9)
// ---------------------------------------------------------------------------

export type CivicFeedbackCategory =
  | 'dangerous_pedestrian_crossing'
  | 'missing_sidewalk_cycleway'
  | 'desired_park_recreation'
  | 'public_lighting_concern'
  | 'flooding_drainage_issue'
  | 'illegal_dumping_spot'
  | 'community_facility_need'
  | 'informal_public_pathway';

export type ModerationState = 'pending_review' | 'published' | 'hidden_inappropriate' | 'actioned_by_council';

export interface ParticipatorySubmission {
  id: string;
  tenantId: string;
  projectId: string | null;
  category: CivicFeedbackCategory;
  title: string;
  description: string;
  geometryType: 'Point' | 'LineString' | 'Polygon';
  coordinates: Wgs84Coord | [number, number][] | [number, number][][];
  moderationState: ModerationState;
  upvotes: number;
  attachmentUrl?: string;
  anonymisedAuthorTag: string; // e.g. "Resident #402"
  createdAt: string;
  moderatedAt?: string;
}

// ---------------------------------------------------------------------------
// 10. Cape Town Urban Data Observatory & Planning Reports (Feature 10)
// ---------------------------------------------------------------------------

export interface ObservatoryMetric {
  id: string;
  indicatorKey: string;
  title: string;
  category: 'demographics' | 'housing' | 'infrastructure' | 'climate' | 'mobility' | 'service_delivery';
  currentValue: number;
  unit: string;
  historicalTrendPct: number;
  geographyLevel: 'city' | 'planning_district' | 'ward' | 'suburb' | 'parcel';
  geographyName: string;
  lastUpdated: string;
  confidenceRating: 'Authoritative' | 'Derived Model' | 'Community Sampled';
  sourceCustodian: string;
}

export interface AutomatedPlanningReport {
  id: string;
  reportType: 'parcel_pre_feasibility' | 'suburb_resilience_audit' | 'housing_suitability_brief' | 'district_infrastructure_scan';
  title: string;
  targetGeography: string;
  generatedByUserId: string;
  tenantId: string;
  createdAt: string;
  executiveSummary: string;
  keyIndicators: ObservatoryMetric[];
  spatialFindings: string[];
  statutoryRuleSummary: string;
  mitigationMatrix: Array<{ item: string; priority: string; action: string }>;
  evidenceCitations: Array<{ sourceName: string; custodian: string; date: string; license: string }>;
  status: 'ready' | 'generating' | 'failed';
  downloadPdfUrl?: string;
}

// ---------------------------------------------------------------------------
// Bounded Planning Agent & Background Job Models
// ---------------------------------------------------------------------------

export type PlanningJobType = 
  | 'run_development_prescreen' 
  | 'detect_urban_growth' 
  | 'compute_15min_isochrones' 
  | 'evaluate_housing_mcda' 
  | 'simulate_infrastructure_demand' 
  | 'assess_climate_resilience' 
  | 'aggregate_service_hotspots' 
  | 'generate_planning_report';

export type PlanningJobStatus = 
  | 'queued' 
  | 'running' 
  | 'validating' 
  | 'completed' 
  | 'completed_with_warnings' 
  | 'failed' 
  | 'cancelled';

export interface PlanningJobRecord {
  id: string;
  type: PlanningJobType;
  tenantId: string;
  status: PlanningJobStatus;
  progressPct: number;
  payload: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: string;
  warnings?: string[];
  actorUid: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface PlanningAgentActivity {
  id: string;
  timestamp: string;
  action: string;
  toolInvoked: string;
  inputParamsSummary: string;
  status: 'started' | 'success' | 'warning' | 'rejected_policy';
  message: string;
  evidenceRefId?: string;
}

// ---------------------------------------------------------------------------
// Unified Server-Side Planning Workspace Contract
// ---------------------------------------------------------------------------

export type StudioAvailability = 'live' | 'derived' | 'empty' | 'gated' | 'unavailable';

export interface StudioProvenance {
  source: string;
  custodian: string;
  lastUpdated: string;
  version: string;
  availability: StudioAvailability;
  note?: string;
}

export interface PlanningSuburbSummary {
  suburb: string;
  medianValueZar: number;
  propertyCount: number;
  medianLandExtentM2: number;
  zarPerSqm: number;
  valueChangePct: number;
  source: string;
  lastUpdated: string;
}

export interface PlanningWorkspaceResponse {
  success: true;
  suburb: string;
  suburbStats: PlanningSuburbSummary | null;
  center: Wgs84Coord;
  activeParcel: ParcelRecord | null;
  commercialClearanceApproved: boolean;
  generatedAt: string;
  tenantId: string;
  studios: {
    observatory: {
      metrics: ObservatoryMetric[];
      provenance: StudioProvenance;
    };
    housing: {
      scores: HousingSuitabilityScore[];
      provenance: StudioProvenance;
    };
    infrastructure: {
      result: InfrastructureScenarioResult;
      provenance: StudioProvenance;
    };
    accessibility: {
      profile: FifteenMinuteCityProfile | null;
      provenance: StudioProvenance;
    };
    change: {
      observations: UrbanChangeObservation[];
      provenance: StudioProvenance;
    };
    hotspots: {
      clusters: ServiceHotspotCluster[];
      provenance: StudioProvenance;
    };
    climate: {
      profile: ParcelClimateResilienceProfile | null;
      provenance: StudioProvenance;
    };
    community: {
      submissions: ParticipatorySubmission[];
      provenance: StudioProvenance;
    };
    screening: {
      assessment: ScreeningAssessment | null;
      provenance: StudioProvenance;
    };
    reports: {
      provenance: StudioProvenance;
    };
    taxUdz: {
      provenance: StudioProvenance;
    };
  };
  agentActivities: PlanningAgentActivity[];
  agentToolCapabilities?: {
    implemented: string[];
    deferred: string[];
  };
}

