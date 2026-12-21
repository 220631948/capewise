/**
 * ============================================================
 * FILE: src/hooks/useScenarioEngine.ts
 * PURPOSE:
 *   Tenant-scoped planning scenario engine for CapeWise GIS.
 *   Manages scenario CRUD against Firestore at
 *   `scenarios/{tenantId}` (one document per scenario), active
 *   scenario state, and parcel-level modifications.
 *
 * RESPONSIBILITIES:
 *   - Load all scenarios for the current tenant from Firestore
 *   - Create/update/delete scenarios (persisted as JSON blobs)
 *   - Set active scenario (tenant-wide visibility toggle)
 *   - Manage parcel-level modifications (field overrides per erf)
 *   - Offline-first: local state + sync queue for pending writes
 *
 * ARCHITECTURE ROLE:
 *   State root for scenario-driven planning workflows. Consumed by
 *   scenario UI components (selector, editor, visibility toggle)
 *   and ActiveVectorLayer rendering (scenario overrides applied to
 *   symbology/config).
 *
 * KEY ELEMENTS:
 *   - useScenarioEngine() hook returning ScenarioEngineState
 *   - Firestore path: scenarios/{tenantId}/{scenarioId}
 *   - Local state for active scenario + modifications
 *
 * DEPENDENCIES:
 *   - firebase/firestore (doc, collection, query, where, getDocs, setDoc, deleteDoc, serverTimestamp)
 *   - @/lib/safeFirestore (setDoc, deleteDoc)
 *   - @/lib/firebase (db, getDocWithRetry)
 *   - @/contexts/AuthContext (useAuth)
 *   - @/types/scenario (Scenario, ScenarioParcelModification, etc.)
 *
 * DATA FLOW:
 *   Input:
 *     User scenario edits + parcel modifications
 *   Output:
 *     Persisted Scenario in Firestore; active scenario applied
 *     to map rendering
 * ============================================================
 */

import { useState, useEffect, useCallback, useMemo } from 'react';
import { collection, query, where, getDocs, doc } from 'firebase/firestore';
import { setDoc, deleteDoc } from '@/lib/safeFirestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';
import type { Scenario, ScenarioParcelModification, ScenarioEngineState } from '@/types/scenario';

const COLLECTION = 'scenarios';

export function useScenarioEngine(): ScenarioEngineState {
  const { user } = useAuth();
  const tenantId = (user as any)?.tenantId || null;
  const uid = user?.uid || null;

  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [activeScenario, setActiveScenarioState] = useState<Scenario | null>(null);
  const [scenarioModeEnabled, setScenarioModeEnabled] = useState(false);
  const [parcelModifications, setParcelModifications] = useState<ScenarioParcelModification[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Load scenarios for the current tenant
  useEffect(() => {
    if (!tenantId || !db) {
      setScenarios([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);

    const scenariosRef = collection(db, COLLECTION);
    const q = query(scenariosRef, where('tenantId', '==', tenantId));

    getDocs(q)
      .then((snapshot) => {
        if (cancelled) return;
        const loaded: Scenario[] = snapshot.docs.map((docSnap) => ({
          id: docSnap.id,
          ...(docSnap.data() as Omit<Scenario, 'id'>),
        }));
        setScenarios(loaded);
        // If no active scenario is set yet, default to null (baseline)
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : 'Failed to load scenarios';
        setError(message);
        setLoading(false);
        console.warn('[useScenarioEngine] load failed:', message);
      });

    return () => {
      cancelled = true;
    };
  }, [tenantId, db]);

  const setActiveScenario = useCallback((scenario: Scenario | null) => {
    setActiveScenarioState(scenario);
    if (scenario) {
      setScenarioModeEnabled(true);
      // Apply parcel modifications from the active scenario
      setParcelModifications([...scenario.parcelModifications]);
    } else {
      setScenarioModeEnabled(false);
      setParcelModifications([]);
    }
  }, []);

  const toggleScenarioMode = useCallback((enabled: boolean) => {
    setScenarioModeEnabled(enabled);
    if (!enabled) {
      setActiveScenarioState(null);
      setParcelModifications([]);
    }
  }, []);

  const createScenario = useCallback(
    async (
      scenarioInput: Omit<
        Scenario,
        'id' | 'createdAt' | 'updatedAt' | 'createdByUid' | 'updatedByUid'
      >
    ) => {
      if (!uid || !tenantId) throw new Error('Must be logged in to create a scenario');
      const id = `scenario_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;
      const now = new Date().toISOString();
      const scenario: Scenario = {
        ...scenarioInput,
        id,
        tenantId,
        createdAt: now,
        updatedAt: now,
        createdByUid: uid,
        updatedByUid: uid,
      };
      const ref = doc(db, COLLECTION, id);
      await setDoc(ref, scenario);
      setScenarios((prev) => [...prev, scenario]);
    },
    [uid, tenantId, db]
  );

  const updateScenario = useCallback(
    async (scenarioId: string, updates: Partial<Scenario>) => {
      if (!uid || !tenantId) throw new Error('Must be logged in to update a scenario');
      const ref = doc(db, COLLECTION, scenarioId);
      await setDoc(
        ref,
        { ...updates, updatedByUid: uid, updatedAt: new Date().toISOString() },
        { merge: true }
      );
      setScenarios((prev) =>
        prev.map((s) =>
          s.id === scenarioId
            ? { ...s, ...updates, updatedByUid: uid, updatedAt: new Date().toISOString() }
            : s
        )
      );
      if (activeScenario?.id === scenarioId) {
        setActiveScenarioState((prev) =>
          prev
            ? { ...prev, ...updates, updatedByUid: uid, updatedAt: new Date().toISOString() }
            : null
        );
      }
    },
    [uid, tenantId, db, activeScenario]
  );

  const deleteScenario = useCallback(
    async (scenarioId: string) => {
      if (!tenantId) throw new Error('Cannot delete scenario without tenant');
      const ref = doc(db, COLLECTION, scenarioId);
      await deleteDoc(ref);
      setScenarios((prev) => prev.filter((s) => s.id !== scenarioId));
      if (activeScenario?.id === scenarioId) {
        setActiveScenarioState(null);
        setScenarioModeEnabled(false);
        setParcelModifications([]);
      }
    },
    [tenantId, db, activeScenario]
  );

  const addParcelModification = useCallback((modification: ScenarioParcelModification) => {
    setParcelModifications((prev) => {
      // Replace any existing modification for the same erfId + field
      const existing = prev.find(
        (m) => m.erfId === modification.erfId && m.field === modification.field
      );
      if (existing) {
        return prev.map((m) =>
          m.erfId === modification.erfId && m.field === modification.field ? modification : m
        );
      }
      return [...prev, modification];
    });
  }, []);

  const removeParcelModification = useCallback((erfId: string, field: string) => {
    setParcelModifications((prev) => prev.filter((m) => !(m.erfId === erfId && m.field === field)));
  }, []);

  const clearModifications = useCallback(() => {
    setParcelModifications([]);
  }, []);

  return useMemo<ScenarioEngineState>(
    () => ({
      activeScenario,
      scenarioModeEnabled,
      scenarios,
      loading,
      error,
      setActiveScenario,
      toggleScenarioMode,
      createScenario,
      updateScenario,
      deleteScenario,
      addParcelModification,
      removeParcelModification,
      clearModifications,
    }),
    [
      activeScenario,
      scenarioModeEnabled,
      scenarios,
      loading,
      error,
      setActiveScenario,
      toggleScenarioMode,
      createScenario,
      updateScenario,
      deleteScenario,
      addParcelModification,
      removeParcelModification,
      clearModifications,
    ]
  );
}

export default useScenarioEngine;
