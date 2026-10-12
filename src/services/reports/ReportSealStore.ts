/**
 * ============================================================
 * FILE: src/services/reports/ReportSealStore.ts
 * PURPOSE:
 *   Firestore repository for /report_seals with dual-identifier lookup (PBI-006).
 *
 * INVARIANTS:
 *   - Primary document ID: 64-char lowercase SHA-256 hex digest.
 *   - Secondary index: shortCode field (e.g. "CW-A1B2C3D4").
 *   - Immutable: Seals cannot be updated once created.
 * ============================================================
 */

import type { ReportSealRecord } from './types.js';

export interface ReportSealStoreDeps {
  db: {
    collection: (name: string) => {
      doc: (id: string) => any;
      where: (field: string, op: string, val: any) => any;
    };
  };
}

export class ReportSealStore {
  private collectionName = 'report_seals';

  constructor(private deps: ReportSealStoreDeps) {}

  async saveSeal(record: ReportSealRecord): Promise<void> {
    const docRef = this.deps.db.collection(this.collectionName).doc(record.id);
    await docRef.set(record);
  }

  async getSealById(id: string): Promise<ReportSealRecord | null> {
    const cleanId = id.toLowerCase().trim();
    const docRef = this.deps.db.collection(this.collectionName).doc(cleanId);
    const snap = await docRef.get();
    if (!snap.exists) {
      return null;
    }
    return snap.data() as ReportSealRecord;
  }

  async getSealByShortCode(shortCode: string): Promise<ReportSealRecord | null> {
    const formatted = shortCode.toUpperCase().trim();
    const codeToSearch = formatted.startsWith('CW-') ? formatted : `CW-${formatted}`;

    const querySnap = await this.deps.db
      .collection(this.collectionName)
      .where('shortCode', '==', codeToSearch)
      .limit(1)
      .get();

    if (querySnap.empty || querySnap.docs.length === 0) {
      return null;
    }

    return querySnap.docs[0].data() as ReportSealRecord;
  }

  async getSealByIdOrShortCode(query: string): Promise<ReportSealRecord | null> {
    const clean = query.trim();
    if (clean.length === 64) {
      const byId = await this.getSealById(clean);
      if (byId) return byId;
    }

    return this.getSealByShortCode(clean);
  }
}
