/**
 * ============================================================
 * FILE: src/services/EvidenceEngine.ts
 * PURPOSE:
 *   Multi-tenant persistence and query service for GeoVerity / CapeWise
 *   VerifiedEvidenceItems and SpatialFindings in Firestore.
 *   Enforces EPSG:4326 coordinate invariants, Null Island guardrails,
 *   multi-tenant isolation, and resilient index-fallback queries.
 *
 * RESPONSIBILITIES:
 *   - Persist VerifiedEvidenceItems to Firestore `project_evidence` collection
 *   - Persist SpatialFindings to Firestore `spatial_findings` collection
 *   - Provide tenant-isolated queries by propertyId, projectId, or evidence type
 *   - Enforce EPSG:4326 coordinate ranges and reject Null Island [0,0]
 *   - Handle missing Firestore composite indexes gracefully with in-memory filtering/sorting
 *
 * ARCHITECTURE ROLE:
 *   Core service layer for Phase 2 (Evidence & Multi-Source Queries).
 *   Bridges the AI spatial agent loop, EvidenceFindingService, and
 *   due diligence report preflight views.
 *
 * KEY ELEMENTS:
 *   - EvidenceEngine.saveEvidenceItem(item, tenantId)
 *   - EvidenceEngine.getEvidenceItemById(id, tenantId)
 *   - EvidenceEngine.queryEvidenceByProperty(propertyId, tenantId, options?)
 *   - EvidenceEngine.queryEvidenceByProject(projectId, tenantId)
 *   - EvidenceEngine.saveSpatialFinding(finding, tenantId)
 *   - EvidenceEngine.queryFindingsByProperty(propertyId, tenantId)
 *
 * DEPENDENCIES:
 *   - firebase/firestore
 *   - @/lib/safeFirestore (getDoc, getDocs, setDoc)
 *   - @/lib/firebase (db)
 *   - @/types/evidence (VerifiedEvidenceItem, SpatialFinding, EvidenceType)
 *   - @/types/domain (isValidLngLat, LngLatTuple)
 *
 * DATA FLOW:
 *   Input:
 *     VerifiedEvidenceItem / SpatialFinding objects, target tenantId
 *   Output:
 *     Firestore collection writes, typed arrays of evidence items / findings
 *
 * CHANGE NOTES:
 *   - Initial creation for Phase 2 Task 2.3 EvidenceEngine persistence.
 *
 * AI AGENT NOTES:
 *   - All spatial coordinates must adhere to EPSG:4326 [lng, lat].
 *   - All reads/writes must inject and check `tenantId` to enforce multi-tenant isolation.
 * ============================================================
 */

import { collection, query, where, orderBy, doc } from 'firebase/firestore';
import { getDoc, getDocs, setDoc } from '@/lib/safeFirestore';
import { db } from '@/lib/firebase';
import { VerifiedEvidenceItem, SpatialFinding } from '@/types/evidence';
import { LngLatTuple, isValidLngLat } from '@/types/domain';

export class EvidenceEngine {
  /**
   * Validates coordinate inputs against EPSG:4326 and Null Island guardrails.
   */
  public static validateCoordinates(coordinates?: LngLatTuple): void {
    if (!coordinates) return;
    const [lng, lat] = coordinates;
    if (
      typeof lng !== 'number' ||
      typeof lat !== 'number' ||
      Number.isNaN(lng) ||
      Number.isNaN(lat)
    ) {
      throw new Error('Coordinates must be valid numbers.');
    }
    if (lng === 0 && lat === 0) {
      throw new Error('Spatial evidence cannot be anchored on Null Island [0,0].');
    }
    if (!isValidLngLat(coordinates)) {
      throw new Error(`Coordinates [${lng}, ${lat}] violate EPSG:4326 boundary thresholds.`);
    }
  }

  /**
   * Persists a VerifiedEvidenceItem to Firestore under the target tenant container.
   */
  public static async saveEvidenceItem(
    item: VerifiedEvidenceItem,
    tenantId: string
  ): Promise<string> {
    if (!tenantId || typeof tenantId !== 'string') {
      throw new Error('Tenant isolation error: tenantId is required to save evidence.');
    }

    if (item.coordinates) {
      this.validateCoordinates(item.coordinates);
    }

    const payload = {
      ...item,
      tenantId,
      updatedAt: new Date().toISOString(),
    };

    const docRef = doc(db, 'project_evidence', item.id);
    await setDoc(docRef, payload);
    return item.id;
  }

  /**
   * Retrieves a single VerifiedEvidenceItem by ID with tenant isolation verification.
   */
  public static async getEvidenceItemById(
    id: string,
    tenantId: string
  ): Promise<VerifiedEvidenceItem | null> {
    if (!tenantId) {
      throw new Error('Tenant isolation error: tenantId is required.');
    }

    const docRef = doc(db, 'project_evidence', id);
    const snap = await getDoc(docRef);

    if (!snap || !snap.exists()) {
      return null;
    }

    const data = snap.data() as VerifiedEvidenceItem & { tenantId?: string };

    // Strict tenancy boundary check
    if (data.tenantId && data.tenantId !== tenantId) {
      throw new Error(`Tenancy violation: Evidence item ${id} belongs to a different tenant.`);
    }

    return data;
  }

  /**
   * Queries VerifiedEvidenceItems by propertyId with tenant isolation and index-fallback handling.
   */
  public static async queryEvidenceByProperty(
    propertyId: string,
    tenantId: string,
    options?: { minTier?: number; limit?: number }
  ): Promise<VerifiedEvidenceItem[]> {
    if (!tenantId) {
      throw new Error('Tenant isolation error: tenantId is required.');
    }

    try {
      const q = query(
        collection(db, 'project_evidence'),
        where('propertyId', '==', propertyId),
        where('tenantId', '==', tenantId),
        orderBy('provenance.capturedAt', 'desc')
      );
      const snap = await getDocs(q);
      let results = snap.docs.map((d) => d.data() as VerifiedEvidenceItem);

      if (options?.limit) {
        results = results.slice(0, options.limit);
      }
      return results;
    } catch (err: any) {
      // Fallback for missing Firestore composite index (still server-side tenant scoped)
      const qFallback = query(
        collection(db, 'project_evidence'),
        where('tenantId', '==', tenantId),
        where('propertyId', '==', propertyId)
      );
      const snap = await getDocs(qFallback);
      let results = snap.docs
        .map((d) => d.data() as VerifiedEvidenceItem & { tenantId?: string })
        .filter((d) => d.tenantId === tenantId);

      results.sort((a, b) => {
        const timeA = new Date(a.provenance?.capturedAt || 0).getTime();
        const timeB = new Date(b.provenance?.capturedAt || 0).getTime();
        return timeB - timeA;
      });

      if (options?.limit) {
        results = results.slice(0, options.limit);
      }
      return results;
    }
  }

  /**
   * Queries VerifiedEvidenceItems by projectId with tenant isolation and index-fallback handling.
   */
  public static async queryEvidenceByProject(
    projectId: string,
    tenantId: string
  ): Promise<VerifiedEvidenceItem[]> {
    if (!tenantId) {
      throw new Error('Tenant isolation error: tenantId is required.');
    }

    try {
      const q = query(
        collection(db, 'project_evidence'),
        where('projectId', '==', projectId),
        where('tenantId', '==', tenantId),
        orderBy('provenance.capturedAt', 'desc')
      );
      const snap = await getDocs(q);
      return snap.docs.map((d) => d.data() as VerifiedEvidenceItem);
    } catch (err: any) {
      const qFallback = query(
        collection(db, 'project_evidence'),
        where('tenantId', '==', tenantId),
        where('projectId', '==', projectId)
      );
      const snap = await getDocs(qFallback);
      const results = snap.docs
        .map((d) => d.data() as VerifiedEvidenceItem & { tenantId?: string })
        .filter((d) => d.tenantId === tenantId);

      results.sort((a, b) => {
        const timeA = new Date(a.provenance?.capturedAt || 0).getTime();
        const timeB = new Date(b.provenance?.capturedAt || 0).getTime();
        return timeB - timeA;
      });

      return results;
    }
  }

  /**
   * Persists a SpatialFinding to Firestore `spatial_findings` collection.
   */
  public static async saveSpatialFinding(
    finding: SpatialFinding,
    tenantId: string
  ): Promise<string> {
    if (!tenantId) {
      throw new Error('Tenant isolation error: tenantId is required.');
    }

    if (!finding.linkedEvidenceIds || finding.linkedEvidenceIds.length === 0) {
      throw new Error(
        'Governance invariant: SpatialFinding must link at least one VerifiedEvidenceItem ID.'
      );
    }

    const payload = {
      ...finding,
      tenantId,
      updatedAt: new Date().toISOString(),
    };

    const docRef = doc(db, 'spatial_findings', finding.id);
    await setDoc(docRef, payload);
    return finding.id;
  }

  /**
   * Queries SpatialFindings by propertyId with tenant isolation.
   */
  public static async queryFindingsByProperty(
    propertyId: string,
    tenantId: string
  ): Promise<SpatialFinding[]> {
    if (!tenantId) {
      throw new Error('Tenant isolation error: tenantId is required.');
    }

    try {
      const q = query(
        collection(db, 'spatial_findings'),
        where('propertyId', '==', propertyId),
        where('tenantId', '==', tenantId),
        orderBy('createdAt', 'desc')
      );
      const snap = await getDocs(q);
      return snap.docs.map((d) => d.data() as SpatialFinding);
    } catch (err: any) {
      const qFallback = query(
        collection(db, 'spatial_findings'),
        where('tenantId', '==', tenantId),
        where('propertyId', '==', propertyId)
      );
      const snap = await getDocs(qFallback);
      const results = snap.docs
        .map((d) => d.data() as SpatialFinding & { tenantId?: string })
        .filter((d) => d.tenantId === tenantId);

      results.sort((a, b) => {
        const timeA = new Date(a.createdAt || 0).getTime();
        const timeB = new Date(b.createdAt || 0).getTime();
        return timeB - timeA;
      });

      return results;
    }
  }
}
