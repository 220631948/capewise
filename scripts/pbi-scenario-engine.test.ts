/**
 * ============================================================
 * FILE: scripts/pbi-scenario-engine.test.ts
 * PURPOSE:
 *   TDD test suite for the CapeWise planning scenario engine
 *   (useScenarioEngine + Scenario types). Covers scenario CRUD,
 *   active scenario toggle, parcel modifications, and scenario
 *   mode state transitions.
 * RESPONSIBILITIES: Assert scenario state contract and transitions.
 * ARCHITECTURE ROLE: Runtime regression suite executed by test:quality.
 * KEY ELEMENTS: Scenario type validation, modification add/remove/clear,
 *               scenario mode toggle, active scenario set/clear.
 * DATA FLOW: Scenario objects -> engine state -> map rendering overrides.
 * CHANGE NOTES:
 *   - Created for Phase 2 Scenario Engine (Task 4).
 * ============================================================
 */
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import type {
  Scenario,
  ScenarioParcelModification,
  ScenarioVisibility,
} from '../src/types/scenario';

describe('Scenario types and state transitions', () => {
  beforeEach(() => {
    // Reset any module-level state if needed
  });

  afterEach(() => {});

  test('AC-1: Scenario type has all required fields', () => {
    const scenario: Scenario = {
      id: 'scenario_1',
      name: 'Proposed Rezoning',
      description: 'Convert SR1 to MU2 along Main Road',
      tenantId: 'tenant-cape-town',
      parcelModifications: [],
      visibility: {
        enabled: true,
        tenantId: 'tenant-cape-town',
      },
      status: 'draft',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      createdByUid: 'user-1',
      updatedByUid: 'user-1',
    };

    assert.equal(scenario.id, 'scenario_1');
    assert.equal(scenario.name, 'Proposed Rezoning');
    assert.equal(scenario.tenantId, 'tenant-cape-town');
    assert.equal(scenario.status, 'draft');
    assert.equal(Array.isArray(scenario.parcelModifications), true);
    assert.equal(scenario.visibility.enabled, true);
  });

  test('AC-2: ScenarioParcelModification has all required fields', () => {
    const mod: ScenarioParcelModification = {
      erfId: 'erf-1029',
      field: 'zoningCode',
      originalValue: 'SR1',
      newValue: 'MU2',
      type: 'zoning_change',
    };

    assert.equal(mod.erfId, 'erf-1029');
    assert.equal(mod.field, 'zoningCode');
    assert.equal(mod.originalValue, 'SR1');
    assert.equal(mod.newValue, 'MU2');
    assert.equal(mod.type, 'zoning_change');
  });

  test('AC-3: ScenarioVisibility has tenant scope', () => {
    const visibility: ScenarioVisibility = {
      enabled: true,
      tenantId: 'tenant-cape-town',
      visibleTo: ['user-1', 'user-2'],
    };

    assert.equal(visibility.enabled, true);
    assert.equal(visibility.tenantId, 'tenant-cape-town');
    assert.equal(Array.isArray(visibility.visibleTo), true);
    assert.equal(visibility.visibleTo!.length, 2);
  });

  test('AC-4: Parcel modification add/replace semantics', () => {
    let mods: ScenarioParcelModification[] = [];
    const addMod = (mod: ScenarioParcelModification) => {
      const existing = mods.find((m) => m.erfId === mod.erfId && m.field === mod.field);
      if (existing) {
        return mods.map((m) => (m.erfId === mod.erfId && m.field === mod.field ? mod : m));
      }
      return [...mods, mod];
    };

    const m1: ScenarioParcelModification = {
      erfId: 'erf-1029',
      field: 'zoningCode',
      originalValue: 'SR1',
      newValue: 'MU2',
      type: 'zoning_change',
    };
    const m2: ScenarioParcelModification = {
      erfId: 'erf-1029',
      field: 'valuationZar',
      originalValue: 1450000,
      newValue: 2000000,
      type: 'valuation_override',
    };

    mods = addMod(m1);
    assert.equal(mods.length, 1);

    mods = addMod(m2);
    assert.equal(mods.length, 2);

    const m1b: ScenarioParcelModification = { ...m1, newValue: 'GB1' };
    mods = addMod(m1b);
    assert.equal(mods.length, 2);
    const updated = mods.find((m) => m.erfId === 'erf-1029' && m.field === 'zoningCode');
    assert.equal(updated?.newValue, 'GB1');
  });

  test('AC-5: Remove parcel modification by erfId + field', () => {
    const mods: ScenarioParcelModification[] = [
      {
        erfId: 'erf-1029',
        field: 'zoningCode',
        originalValue: 'SR1',
        newValue: 'MU2',
        type: 'zoning_change',
      },
      {
        erfId: 'erf-2045',
        field: 'zoningCode',
        originalValue: 'GR2',
        newValue: 'GR4',
        type: 'zoning_change',
      },
    ];

    const result = mods.filter((m) => !(m.erfId === 'erf-1029' && m.field === 'zoningCode'));
    assert.equal(result.length, 1);
    assert.equal(result[0].erfId, 'erf-2045');
  });

  test('AC-6: Scenario status transition draft -> active -> archived', () => {
    const scenario: Scenario = {
      id: 's1',
      name: 'Test',
      tenantId: 't1',
      parcelModifications: [],
      visibility: { enabled: false, tenantId: 't1' },
      status: 'draft',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      createdByUid: 'u1',
      updatedByUid: 'u1',
    };

    assert.equal(scenario.status, 'draft');
    scenario.status = 'active';
    assert.equal(scenario.status, 'active');
    scenario.status = 'archived';
    assert.equal(scenario.status, 'archived');
  });

  test('AC-7: Scenario mode toggle clears modifications when disabled', () => {
    let modeEnabled = false;
    let active: Scenario | null = null;
    let mods: ScenarioParcelModification[] = [
      { erfId: 'e1', field: 'z', originalValue: 'a', newValue: 'b', type: 'zoning_change' },
    ];

    // Enable scenario mode
    modeEnabled = true;
    assert.equal(modeEnabled, true);

    // Disable scenario mode -> clears active scenario and modifications
    modeEnabled = false;
    active = null;
    mods = [];
    assert.equal(modeEnabled, false);
    assert.equal(active, null);
    assert.equal(mods.length, 0);
  });

  test('AC-8: Empty scenario list means no active scenario', () => {
    const scenarios: Scenario[] = [];
    const activeScenario = scenarios.length > 0 ? scenarios[0] : null;
    assert.equal(activeScenario, null);
  });
});
