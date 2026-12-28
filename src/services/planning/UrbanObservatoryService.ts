/**
 * ============================================================
 * FILE: src/services/planning/UrbanObservatoryService.ts
 * PURPOSE:
 *   Cape Town Urban Data Observatory & Automated Planning Report engine.
 *   Computes observatory metrics strictly from verified live datasets via
 *   DatasetAdapterService and returns structured DATA_UNAVAILABLE payloads
 *   when live indicators are not connected — never hardcoded Retreat metrics,
 *   false 'Authoritative' ratings, or fabricated Keysers River reports.
 *
 * RESPONSIBILITIES:
 *   - Query verified live datasets for observatory indicators
 *   - Never label unbacked or static figures as 'Authoritative'
 *   - Return structured DATA_UNAVAILABLE status when live observatory feeds are absent
 *   - Compile honest AutomatedPlanningReport documents grounded only in actual query outputs
 *
 * ARCHITECTURE ROLE:
 *   Macro-level analytics and reporting service powering the
 *   Observatory Dashboard and Automated Report Studio in /app/planning.
 *
 * KEY ELEMENTS:
 *   - getObservatoryMetricsWithStatus(geographyLevel, geographyName, queryOptions)
 *   - getObservatoryMetrics(geographyLevel, geographyName, queryOptions)
 *   - generateAutomatedReport(type, targetGeography, userId, tenantId, queryOptions)
 *
 * DEPENDENCIES:
 *   - @/types/planning (ObservatoryMetric, AutomatedPlanningReport, PlanningDataStatus)
 *   - ./DatasetAdapterService
 *
 * DATA FLOW:
 *   Input:
 *     Geography level (city, district, ward, suburb), geography name, optional query options
 *   Output:
 *     Live observatory metrics or explicit DATA_UNAVAILABLE status and truthful report
 *
 * CHANGE NOTES:
 *   - Created 2026-09-03 for CapeWise Urban Planning Intelligence.
 *   - 2026-12-28: Removed all 6 hardcoded Retreat / Cafda Village static metrics,
 *     false 'Authoritative' ratings, Keysers River / Retreat Road report prose,
 *     and fabricated evidence citations.
 *
 * AI AGENT NOTES:
 *   - Narrative sections must only explain verified numeric metrics.
 *   - Never stamp unbacked or fallback numbers with confidenceRating: 'Authoritative'.
 * ============================================================
 */

import {
  ObservatoryMetric,
  AutomatedPlanningReport,
  PlanningDataStatus,
} from '@/types/planning';
import {
  DatasetAdapterService,
  DatasetQueryOptions,
  DatasetOriginTier,
} from './DatasetAdapterService';

export interface ObservatoryMetricsResult {
  dataStatus: PlanningDataStatus;
  originTier: DatasetOriginTier;
  metrics: ObservatoryMetric[];
  unavailableReason?: string;
}

export class UrbanObservatoryService {
  /**
   * Queries verified live datasets for observatory indicators and returns
   * structured DATA_UNAVAILABLE status when no live observatory feeds are connected.
   */
  public static async getObservatoryMetricsWithStatus(
    geographyLevel: 'city' | 'planning_district' | 'ward' | 'suburb' = 'suburb',
    geographyName = 'Cape Town',
    queryOptions: DatasetQueryOptions = {}
  ): Promise<ObservatoryMetricsResult> {
    const [valRes, obsRes] = await Promise.all([
      DatasetAdapterService.queryFeaturesWithMeta('coct_valuation_roll', undefined, 200, queryOptions),
      DatasetAdapterService.queryFeaturesWithMeta('property_observations', undefined, 200, queryOptions),
    ]);

    const metrics: ObservatoryMetric[] = [];
    const retrievedDate = new Date().toISOString().slice(0, 10);

    if (valRes.originTier !== 'unavailable' && valRes.features.length > 0) {
      const valuations = valRes.features
        .map((f) => Number(f.properties.current_valuation_zar ?? 0))
        .filter((v) => Number.isFinite(v) && v > 0);
      if (valuations.length > 0) {
        const avgVal = Math.round(valuations.reduce((s, v) => s + v, 0) / valuations.length);
        metrics.push({
          id: 'metric-live-mean-valuation',
          indicatorKey: 'mean_municipal_valuation_zar',
          title: 'Mean Recorded Municipal Valuation',
          category: 'housing',
          currentValue: avgVal,
          unit: 'ZAR',
          historicalTrendPct: 0,
          geographyLevel,
          geographyName,
          lastUpdated: retrievedDate,
          confidenceRating: 'Derived Model',
          sourceCustodian: 'CapeWise PostGIS Spatial Store',
          originTier: valRes.originTier,
        });
      }
    }

    if (obsRes.originTier !== 'unavailable' && obsRes.features.length > 0) {
      metrics.push({
        id: 'metric-live-field-observations',
        indicatorKey: 'property_field_observations_count',
        title: 'Recorded Field Observations',
        category: 'service_delivery',
        currentValue: obsRes.features.length,
        unit: 'records',
        historicalTrendPct: 0,
        geographyLevel,
        geographyName,
        lastUpdated: retrievedDate,
        confidenceRating: 'Community Sampled',
        sourceCustodian: 'CapeWise PostGIS Spatial Store',
        originTier: obsRes.originTier,
      });
    }

    if (metrics.length === 0) {
      return {
        dataStatus: 'DATA_UNAVAILABLE',
        originTier: 'unavailable',
        metrics: [],
        unavailableReason: `DATA_UNAVAILABLE: No live municipal observatory datasets are connected for ${geographyName}.`,
      };
    }

    const originTier: DatasetOriginTier =
      valRes.originTier !== 'unavailable' ? valRes.originTier : obsRes.originTier;

    return {
      dataStatus: 'AVAILABLE',
      originTier,
      metrics,
    };
  }

  /**
   * Retrieves observatory metrics across sectors for a selected geography.
   * Returns an empty array when live observatory datasets are unavailable.
   */
  public static async getObservatoryMetrics(
    geographyLevel: 'city' | 'planning_district' | 'ward' | 'suburb' = 'suburb',
    geographyName = 'Cape Town',
    queryOptions: DatasetQueryOptions = {}
  ): Promise<ObservatoryMetric[]> {
    const res = await this.getObservatoryMetricsWithStatus(geographyLevel, geographyName, queryOptions);
    return res.metrics;
  }

  /**
   * Generates an automated, auditable planning report grounded strictly in
   * live query results, degrading honestly to data_unavailable when no live
   * observatory feeds are connected.
   */
  public static async generateAutomatedReport(
    reportType: AutomatedPlanningReport['reportType'],
    targetGeography = 'Cape Town',
    userId = 'analyst-current',
    tenantId = 'capewise-default',
    queryOptions: DatasetQueryOptions = {}
  ): Promise<AutomatedPlanningReport> {
    const result = await this.getObservatoryMetricsWithStatus('suburb', targetGeography, queryOptions);
    const createdAt = new Date().toISOString();

    if (result.dataStatus === 'DATA_UNAVAILABLE' || result.metrics.length === 0) {
      return {
        id: `rep-${Date.now()}`,
        reportType,
        title: `Advisory Planning Intelligence Briefing: ${targetGeography}`,
        targetGeography,
        generatedByUserId: userId,
        tenantId,
        createdAt,
        executiveSummary: `DATA_UNAVAILABLE: Live municipal observatory datasets are not connected for ${targetGeography}. No synthetic or fallback baseline figures have been substituted.`,
        keyIndicators: [],
        spatialFindings: [
          `No live municipal indicators were returned for ${targetGeography}; connect a verified PostGIS or live CoCT provider to populate this briefing.`,
        ],
        statutoryRuleSummary:
          'Advisory reference only: formal submissions must be verified against the City of Cape Town Municipal Planning By-Law (2015) and official municipal registers.',
        mitigationMatrix: [],
        evidenceCitations: [],
        status: 'data_unavailable',
        dataStatus: 'DATA_UNAVAILABLE',
        unavailableReason: result.unavailableReason,
      };
    }

    const summaryMetrics = result.metrics
      .map((m) => `${m.title}: ${m.currentValue} ${m.unit} (${m.confidenceRating})`)
      .join('; ');

    return {
      id: `rep-${Date.now()}`,
      reportType,
      title: `Advisory Planning Intelligence Briefing: ${targetGeography}`,
      targetGeography,
      generatedByUserId: userId,
      tenantId,
      createdAt,
      executiveSummary: `Advisory spatial planning brief compiled from ${result.metrics.length} live indicator(s) for ${targetGeography}: ${summaryMetrics}.`,
      keyIndicators: result.metrics,
      spatialFindings: result.metrics.map(
        (m) => `${m.title} recorded at ${m.currentValue} ${m.unit} via ${m.sourceCustodian}.`
      ),
      statutoryRuleSummary:
        'Advisory reference only: formal submissions must be verified against the City of Cape Town Municipal Planning By-Law (2015) and official municipal registers.',
      mitigationMatrix: [],
      evidenceCitations: result.metrics.map((m) => ({
        sourceName: m.title,
        custodian: m.sourceCustodian,
        date: m.lastUpdated,
        license: 'City-owned / Internal',
      })),
      status: 'ready',
      dataStatus: 'AVAILABLE',
    };
  }
}
