/**
 * ============================================================
 * FILE: src/types/__tests__/domain.unit.test.ts
 * PURPOSE:
 *   Unit tests for canonical deal-stage guidance helpers exported by
 *   src/types/domain.ts (DEAL_STAGE_NEXT_ACTIONS and nextActionForStage).
 *
 * RESPONSIBILITIES:
 *   - Verify DEAL_STAGE_NEXT_ACTIONS covers every DEAL_STAGES_ORDERED entry
 *   - Verify nextActionForStage returns exact guidance copy for all 10 stages
 *   - Verify unknown or malformed runtime values fall back to 'Update stage'
 *
 * ARCHITECTURE ROLE:
 *   Unit test run via tsx --test and auto-discovered by npm run test:discover.
 *
 * KEY ELEMENTS:
 *   - DEAL_STAGES_ORDERED
 *   - DEAL_STAGE_NEXT_ACTIONS
 *   - nextActionForStage
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../domain.ts
 *
 * DATA FLOW:
 *   Input: canonical DealStage values and invalid runtime strings
 *   Output: TAP assertions on stage guidance strings and fallback copy
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created unit tests for centralized nextActionForStage helper.
 *
 * AI AGENT NOTES:
 *   - Keep expected stage copy aligned with canonical DEAL_STAGE_NEXT_ACTIONS.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEAL_STAGES_ORDERED,
  DEAL_STAGE_NEXT_ACTIONS,
  nextActionForStage,
  type DealStage,
} from '../domain.ts';

const EXPECTED_STAGE_GUIDANCE: Record<DealStage, string> = {
  lead: 'Qualify & assign — confirm owner & mandate',
  qualified: 'Run site & zoning feasibility (DMS 2015)',
  site_analysis: 'Complete due diligence checklist & OSINT',
  due_diligence: 'Order valuation & GV2025 rates audit',
  valuation: 'Prepare offer terms & negotiation deck',
  negotiation: 'Issue LOI / offer and track acceptance',
  offer: 'Move to conveyancing — conditions precedent',
  under_contract: 'Lodge transfer & monitor registration',
  closed: 'Archive & hand over — no action',
  lost: 'Post-mortem & archive — no action',
};

test('DEAL_STAGE_NEXT_ACTIONS has exact key parity with DEAL_STAGES_ORDERED', () => {
  assert.deepEqual(Object.keys(DEAL_STAGE_NEXT_ACTIONS), [...DEAL_STAGES_ORDERED]);
});

test('nextActionForStage returns the exact guidance string for every ordered DealStage', () => {
  for (const stage of DEAL_STAGES_ORDERED) {
    assert.equal(nextActionForStage(stage), EXPECTED_STAGE_GUIDANCE[stage]);
    assert.equal(nextActionForStage(stage), DEAL_STAGE_NEXT_ACTIONS[stage]);
  }
});

test('nextActionForStage falls back to Update stage for unknown runtime values', () => {
  assert.equal(nextActionForStage('unknown_stage' as DealStage), 'Update stage');
  assert.equal(nextActionForStage('' as DealStage), 'Update stage');
  assert.equal(nextActionForStage('toString' as DealStage), 'Update stage');
  assert.equal(nextActionForStage(undefined as unknown as DealStage), 'Update stage');
});
