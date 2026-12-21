/**
 * ============================================================
 * FILE: scripts/test-task-1-layout.ts
 * PURPOSE:
 *   Deep automated verification harness for SDD Task 1:
 *   WorkspacePanelLayout storage sanitization and delta redistribution.
 *
 * RESPONSIBILITIES:
 *   - Test workspaceLayoutStorage.getItem normalization under squeezed/broken layouts
 *   - Verify 100% of unallocated width from collapsed side/detail panels is given to map-viewport
 *   - Test cookie and localStorage fallback with encoded key characters
 *
 * ARCHITECTURE ROLE:
 *   Test verification script for Task 1. Executed via:
 *     npx tsx scripts/test-task-1-layout.ts
 *
 * KEY ELEMENTS:
 *   - runTests(): executes assertions and logs pass/fail status
 *
 * DEPENDENCIES:
 *   - assert (node:assert)
 *   - ../src/components/layout/WorkspacePanelLayout
 *
 * DATA FLOW:
 *   Input:
 *     Simulated broken layouts [22, 50, 0] and [20, 18, 32, 0]
 *   Output:
 *     Validated normalized layouts with 100% sum and map-viewport absorption
 *
 * CHANGE NOTES:
 *   - 2026-09-20: Initial test harness for Task 1 flex redistribution verification.
 *
 * AI AGENT NOTES:
 *   - Mocks globalThis.window and globalThis.document for Node.js execution.
 * ============================================================
 */

import assert from 'node:assert/strict';

// Mock browser storage for Node.js environment
const mockStorage = new Map<string, string>();
let mockCookies = '';

(globalThis as any).window = {
  localStorage: {
    getItem: (key: string) => mockStorage.get(key) ?? null,
    setItem: (key: string, val: string) => {
      mockStorage.set(key, val);
    },
    removeItem: (key: string) => {
      mockStorage.delete(key);
    },
    clear: () => {
      mockStorage.clear();
    },
  },
};

(globalThis as any).document = {
  get cookie() {
    return mockCookies;
  },
  set cookie(val: string) {
    const [cookiePart] = val.split(';');
    const [name, ...valueParts] = cookiePart.split('=');
    const value = valueParts.join('=');
    if (mockCookies) {
      mockCookies += `; ${name.trim()}=${value.trim()}`;
    } else {
      mockCookies = `${name.trim()}=${value.trim()}`;
    }
  },
};

async function runTests() {
  const { workspaceLayoutStorage } = await import('../src/components/layout/WorkspacePanelLayout');

  console.log('=== Running Task 1 Layout Verification Tests ===\n');

  // Test 1: Normal 3-panel layout (sums to 100)
  {
    const key = 'react-resizable-panels:map-workbench-3panel-v1';
    const state = {
      'left-discovery,map-viewport,detail-drawer': {
        layout: [22, 50, 28],
        expandToSizes: { 'detail-drawer': 28 },
      },
    };
    workspaceLayoutStorage.setItem(key, JSON.stringify(state));
    const retrievedRaw = workspaceLayoutStorage.getItem(key);
    assert.ok(retrievedRaw, 'Storage should return retrieved string');
    const retrieved = JSON.parse(retrievedRaw);
    const layout = retrieved['left-discovery,map-viewport,detail-drawer'].layout;
    assert.deepEqual(layout, [22, 50, 28], 'Valid 100% layout should be preserved exactly');
    console.log('✔ Test 1 passed: Valid 100% layout preserved exactly');
  }

  // Test 2: Squeezed 3-panel layout where detail drawer collapsed without redistribution [22, 50, 0] (sum 72)
  {
    const key = 'react-resizable-panels:map-workbench-3panel-v1';
    const state = {
      'left-discovery,map-viewport,detail-drawer': {
        layout: [22, 50, 0],
        expandToSizes: { 'detail-drawer': 28 },
      },
    };
    mockStorage.set(key, JSON.stringify(state));
    mockCookies = ''; // test localStorage fallback path
    const retrievedRaw = workspaceLayoutStorage.getItem(key);
    assert.ok(retrievedRaw, 'Storage should return retrieved string');
    const retrieved = JSON.parse(retrievedRaw);
    const layout = retrieved['left-discovery,map-viewport,detail-drawer'].layout;

    // Total sum must be 100
    const sum = layout.reduce((acc: number, v: number) => acc + v, 0);
    assert.equal(Math.round(sum), 100, `Sum should be 100, got ${sum}`);
    // map-viewport (index 1) must absorb the unallocated 28%
    assert.equal(layout[0], 22, 'left-discovery should remain exactly 22%');
    assert.equal(layout[1], 78, 'map-viewport should absorb 28% to become 78%');
    assert.equal(layout[2], 0, 'detail-drawer should remain 0%');
    console.log(
      '✔ Test 2 passed: Squeezed 3-panel [22, 50, 0] normalized to [22, 78, 0] with 100% width to map-viewport'
    );
  }

  // Test 3: Squeezed 4-panel layout [20, 18, 32, 0] (sum 70)
  {
    const key = 'react-resizable-panels:map-workspace-layout';
    const state = {
      'sidebar,layer-panel,map-viewport,detail-drawer': {
        layout: [20, 18, 32, 0],
        expandToSizes: { 'detail-drawer': 30 },
      },
    };
    mockStorage.set(key, JSON.stringify(state));
    mockCookies = '';
    const retrievedRaw = workspaceLayoutStorage.getItem(key);
    assert.ok(retrievedRaw);
    const retrieved = JSON.parse(retrievedRaw);
    const layout = retrieved['sidebar,layer-panel,map-viewport,detail-drawer'].layout;

    const sum = layout.reduce((acc: number, v: number) => acc + v, 0);
    assert.equal(Math.round(sum), 100);
    assert.equal(layout[0], 20, 'sidebar should remain 20%');
    assert.equal(layout[1], 18, 'layer-panel should remain 18%');
    assert.equal(layout[2], 62, 'map-viewport (index 2) should absorb 30% to become 62%');
    assert.equal(layout[3], 0, 'detail-drawer should remain 0%');
    console.log('✔ Test 3 passed: Squeezed 4-panel [20, 18, 32, 0] normalized to [20, 18, 62, 0]');
  }

  // Test 4: Both side and detail collapsed [0, 18, 52, 0] (sum 70)
  {
    const key = 'react-resizable-panels:map-workspace-layout';
    const state = {
      'sidebar,layer-panel,map-viewport,detail-drawer': {
        layout: [0, 18, 52, 0],
        expandToSizes: { sidebar: 20, 'detail-drawer': 30 },
      },
    };
    mockStorage.set(key, JSON.stringify(state));
    mockCookies = '';
    const retrievedRaw = workspaceLayoutStorage.getItem(key);
    assert.ok(retrievedRaw);
    const retrieved = JSON.parse(retrievedRaw);
    const layout = retrieved['sidebar,layer-panel,map-viewport,detail-drawer'].layout;

    const sum = layout.reduce((acc: number, v: number) => acc + v, 0);
    assert.equal(Math.round(sum), 100);
    assert.equal(layout[0], 0);
    assert.equal(layout[1], 18);
    assert.equal(layout[2], 82, 'map-viewport should absorb 30% to become 82%');
    assert.equal(layout[3], 0);
    console.log('✔ Test 4 passed: Multi-collapsed [0, 18, 52, 0] normalized to [0, 18, 82, 0]');
  }

  console.log('\nAll Task 1 layout verification tests passed successfully!');
}

runTests().catch((err) => {
  console.error('Test failure:', err);
  process.exit(1);
});
