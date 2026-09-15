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
 *   - Replaced Node.js 'crypto' import with synchronous Web Crypto / pure JS SHA-256 helper for universal browser/Node compatibility.
 *
 * AI AGENT NOTES:
 *   - Never bypass preflight gates to force publication
 *   - Content hash must be deterministic across identical inputs
 * ============================================================
 */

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

/**
 * Pure TypeScript synchronous SHA-256 digest computation with standard literal constants.
 * Operates cross-platform in browser and Node without requiring Node native 'crypto' imports.
 */
function sha256Sync(str: string): string {
  function rightRotate(value: number, amount: number): number {
    return (value >>> amount) | (value << (32 - amount));
  }

  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef4a3f7, 0xc67178f2
  ];

  const H = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
  ];

  const encoder = new TextEncoder();
  const bytes = encoder.encode(str);
  const bitLength = bytes.length * 8;

  // Pre-processing (Padding)
  const paddedLength = ((bytes.length + 9 + 63) & ~63);
  const padded = new Uint8Array(paddedLength);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  // Append bit length as 64-bit big-endian integer
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLength - 4, bitLength & 0xffffffff, false);
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 4294967296), false);

  const W = new Int32Array(64);

  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i++) {
      W[i] = view.getInt32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rightRotate(W[i - 15], 7) ^ rightRotate(W[i - 15], 18) ^ (W[i - 15] >>> 3);
      const s1 = rightRotate(W[i - 2], 17) ^ rightRotate(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
    }

    let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];

    for (let i = 0; i < 64; i++) {
      const S1 = rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + W[i]) | 0;
      const S0 = rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) | 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) | 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) | 0;
    }

    H[0] = (H[0] + a) | 0;
    H[1] = (H[1] + b) | 0;
    H[2] = (H[2] + c) | 0;
    H[3] = (H[3] + d) | 0;
    H[4] = (H[4] + e) | 0;
    H[5] = (H[5] + f) | 0;
    H[6] = (H[6] + g) | 0;
    H[7] = (H[7] + h) | 0;
  }

  return H.map(v => (v >>> 0).toString(16).padStart(8, '0')).join('');
}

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

    const contentHashSha256 = sha256Sync(JSON.stringify(payloadToHash));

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

    const computedHash = sha256Sync(JSON.stringify(payloadToHash));

    return computedHash === snapshot.contentHashSha256;
  }
}
