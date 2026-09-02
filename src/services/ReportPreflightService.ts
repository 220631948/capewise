/**
 * ============================================================
 * FILE: src/services/ReportPreflightService.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's services layer, contributing to overall system architecture.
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
 * FILE: src/services/ReportPreflightService.ts
 * PURPOSE:
 *   Publication preflight validation engine and immutable report snapshot
 *   generator for GeoVerity / CapeWise. Ensures zero-hallucination,
 *   strictly verified reports before publication, PDF assembly, or delivery.
 *
 * RESPONSIBILITIES:
 *   - Execute deterministic preflight rules (Identity, Spatial, Evidence, Governance)
 *   - Enforce 100% evidence-to-finding provenance tracking
 *   - Block publication on fatal errors (missing evidence, NaN calculations, null island)
 *   - Generate cryptographic SHA-256 content hashes for immutable report versions
 *   - Attach human sign-off approvals
 *
 * ARCHITECTURE ROLE:
 *   Core service for Slice 08-09 (Report -> Preflight -> Human Review -> Delivery).
 *   Stateless, deterministic quality gate.
 *
 * KEY ELEMENTS:
 *   - ReportPreflightService.runPreflight()
 *   - ReportPreflightService.generateSnapshot()
 *   - ReportPreflightService.verifySnapshotIntegrity()
 *
 * DEPENDENCIES:
 *   - node:crypto (createHash)
 *   - ../types/evidence (PreflightResult, ReportPreflightCheck, ImmutableReportSnapshot, ...)
 *   - ../types/spatial (LngLatTuple)
 *
 * DATA FLOW:
 *   Input:
 *     Project, Property metadata, Findings[], Evidence[], Approver credentials
 *   Output:
 *     PreflightResult (canPublish boolean) and ImmutableReportSnapshot with SHA-256 digest
 *
 * CHANGE NOTES:
 *   - Initial implementation of the GeoVerity Publication Preflight pipeline
 *
 * AI AGENT NOTES:
 *   - Never bypass preflight gates to force publication
 *   - Content hash must be deterministic across identical inputs
 * ============================================================
 */

import crypto from 'crypto';
import { 
  PreflightResult, 
  ReportPreflightCheck, 
  PreflightStatus,
  SpatialFinding, 
  VerifiedEvidenceItem, 
  ImmutableReportSnapshot,
  SignOffApproval,
  ResearchBrief
} from '../types/evidence';
import { LngLatTuple } from '../types/spatial';

export class ReportPreflightService {
  /**
   * Executes a comprehensive deterministic publication preflight audit across all layers.
   */
  static runPreflight(params: {
    propertyId: string;
    erfNumber: string;
    suburb: string;
    municipality?: string;
    coordinates?: LngLatTuple;
    findings: SpatialFinding[];
    evidence: VerifiedEvidenceItem[];
    researchBrief?: ResearchBrief;
    evaluatorUid?: string;
  }): PreflightResult {
    const checks: ReportPreflightCheck[] = [];
    const timestamp = new Date().toISOString();

    // ── Check 1: Property Identity ──────────────────────────────────────────
    const hasValidErf = Boolean(params.erfNumber && params.erfNumber.trim().length > 1);
    const hasValidSuburb = Boolean(params.suburb && params.suburb.trim().length > 1);

    checks.push({
      id: 'CHK-IDENTITY-01',
      name: 'Property Cadastral Identity Verification',
      category: 'identity',
      passed: hasValidErf && hasValidSuburb,
      severity: 'fatal',
      message: (hasValidErf && hasValidSuburb)
        ? `Site identity confirmed: ${params.erfNumber}, ${params.suburb}`
        : 'Property identity incomplete. ERF Number and Suburb are mandatory.',
      evaluatedAt: timestamp
    });

    // ── Check 2: Spatial Invariant Compliance ───────────────────────────────
    let spatialPassed = false;
    let spatialMessage: string;

    if (!params.coordinates) {
      spatialMessage = 'Missing site geographic coordinates.';
    } else {
      const [lng, lat] = params.coordinates;
      if (isNaN(lng) || isNaN(lat)) {
        spatialMessage = 'Coordinates contain invalid NaN values.';
      } else if (lng === 0 && lat === 0) {
        spatialMessage = 'Coordinates centered on Null Island [0,0].';
      } else if (Math.abs(lng) > 180 || Math.abs(lat) > 90) {
        spatialMessage = `Coordinates [${lng}, ${lat}] violate EPSG:4326 geographic limits.`;
      } else {
        spatialPassed = true;
        spatialMessage = `Spatial coordinates verified in EPSG:4326: [${lng.toFixed(5)}, ${lat.toFixed(5)}]`;
      }
    }

    checks.push({
      id: 'CHK-SPATIAL-01',
      name: 'Spatial Coordinates & EPSG:4326 Invariant Check',
      category: 'spatial',
      passed: spatialPassed,
      severity: 'fatal',
      message: spatialMessage,
      evaluatedAt: timestamp
    });

    // ── Check 3: Finding Presence ───────────────────────────────────────────
    const hasFindings = params.findings.length > 0;
    checks.push({
      id: 'CHK-FINDING-01',
      name: 'Analytical Findings Population',
      category: 'evidence',
      passed: hasFindings,
      severity: 'fatal',
      message: hasFindings 
        ? `Report contains ${params.findings.length} analytical findings.`
        : 'Report contains zero analytical findings. Publication blocked.',
      evaluatedAt: timestamp
    });

    // ── Check 4: Evidence-to-Finding Provenance Linkage ─────────────────────
    const evidenceMap = new Map(params.evidence.map(e => [e.id, e]));
    let orphanFindingsCount = 0;
    let unverifiedEvidenceCount = 0;

    for (const finding of params.findings) {
      if (!finding.linkedEvidenceIds || finding.linkedEvidenceIds.length === 0) {
        orphanFindingsCount++;
      } else {
        for (const evId of finding.linkedEvidenceIds) {
          const ev = evidenceMap.get(evId);
          if (!ev || !ev.verified) {
            unverifiedEvidenceCount++;
          }
        }
      }
    }

    const provenancePassed = orphanFindingsCount === 0 && unverifiedEvidenceCount === 0;
    checks.push({
      id: 'CHK-PROVENANCE-01',
      name: 'Finding-to-Evidence Provenance & Verification Audit',
      category: 'evidence',
      passed: provenancePassed,
      severity: 'fatal',
      message: provenancePassed
        ? 'All findings have verified, traceable evidence links.'
        : `Provenance audit failed: ${orphanFindingsCount} orphan findings, ${unverifiedEvidenceCount} unverified evidence links.`,
      evaluatedAt: timestamp
    });

    // ── Check 5: Research Brief Resolution (Warning if partial) ─────────────
    if (params.researchBrief) {
      const unresolvedQuestions = params.researchBrief.questions.filter(q => !q.isResolved);
      const briefPassed = unresolvedQuestions.length === 0;
      checks.push({
        id: 'CHK-BRIEF-01',
        name: 'Research Objectives & Brief Completion',
        category: 'governance',
        passed: briefPassed,
        severity: 'warning',
        message: briefPassed
          ? 'All defined research questions in project brief are resolved.'
          : `${unresolvedQuestions.length} research question(s) remain unresolved in the brief.`,
        evaluatedAt: timestamp
      });
    }

    // ── Evaluate Overall Preflight Status ────────────────────────────────────
    const fatalErrorsCount = checks.filter(c => !c.passed && c.severity === 'fatal').length;
    const warningsCount = checks.filter(c => !c.passed && c.severity === 'warning').length;

    let overallStatus: PreflightStatus = 'PASSED';
    if (fatalErrorsCount > 0) {
      overallStatus = 'FAILED';
    } else if (warningsCount > 0) {
      overallStatus = 'WARNING';
    }

    return {
      overallStatus,
      canPublish: fatalErrorsCount === 0,
      checks,
      fatalErrorsCount,
      warningsCount,
      preflightTimestamp: timestamp,
      evaluatedBy: params.evaluatorUid || 'system-preflight-engine'
    };
  }

  /**
   * Generates a sealed, immutable snapshot with cryptographic SHA-256 integrity hash.
   */
  static generateSnapshot(params: {
    projectId: string;
    propertyId: string;
    title: string;
    siteSummary: {
      erfNumber: string;
      suburb: string;
      municipality: string;
      zoning: string;
      valuationZar: number;
      coordinates: LngLatTuple;
    };
    findings: SpatialFinding[];
    evidence: VerifiedEvidenceItem[];
    preflight: PreflightResult;
    approval?: SignOffApproval;
  }): ImmutableReportSnapshot {
    if (!params.preflight.canPublish) {
      throw new Error(`Cannot generate report snapshot: Preflight status is ${params.preflight.overallStatus} with ${params.preflight.fatalErrorsCount} fatal errors.`);
    }

    const generatedAt = new Date().toISOString();
    const snapshotId = `rep-snap-${params.propertyId}-${Date.now()}`;
    const reportVersion = '1.0.0';

    const evidenceDigest = params.evidence.map(e => ({
      id: e.id,
      type: e.type,
      title: e.title,
      source: e.provenance.sourceName
    }));

    // Canonical payload for hash computation
    const payloadToHash = {
      snapshotId,
      projectId: params.projectId,
      propertyId: params.propertyId,
      siteSummary: params.siteSummary,
      findings: params.findings,
      evidenceDigest,
      preflight: {
        status: params.preflight.overallStatus,
        passedChecks: params.preflight.checks.filter(c => c.passed).map(c => c.id)
      },
      generatedAt
    };

    const contentHashSha256 = crypto
      .createHash('sha256')
      .update(JSON.stringify(payloadToHash))
      .digest('hex');

    return {
      snapshotId,
      projectId: params.projectId,
      propertyId: params.propertyId,
      reportVersion,
      generatedAt,
      title: params.title,
      siteSummary: params.siteSummary,
      findings: params.findings,
      evidenceDigest,
      preflight: params.preflight,
      approval: params.approval,
      contentHashSha256
    };
  }

  /**
   * Verifies the cryptographic integrity of an existing snapshot.
   */
  static verifySnapshotIntegrity(snapshot: ImmutableReportSnapshot): boolean {
    const payloadToHash = {
      snapshotId: snapshot.snapshotId,
      projectId: snapshot.projectId,
      propertyId: snapshot.propertyId,
      siteSummary: snapshot.siteSummary,
      findings: snapshot.findings,
      evidenceDigest: snapshot.evidenceDigest,
      preflight: {
        status: snapshot.preflight.overallStatus,
        passedChecks: snapshot.preflight.checks.filter(c => c.passed).map(c => c.id)
      },
      generatedAt: snapshot.generatedAt
    };

    const computedHash = crypto
      .createHash('sha256')
      .update(JSON.stringify(payloadToHash))
      .digest('hex');

    return computedHash === snapshot.contentHashSha256;
  }
}
