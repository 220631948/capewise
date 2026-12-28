/*
 * FILE: src/hooks/__tests__/useOSINTVerification.unit.test.ts
 * PURPOSE: Strictly offline unit tests for useOSINTVerification (auth guard,
 *   verified_locations write contract, and best-effort feature update fallback).
 */
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import type { OSINTVerificationDeps } from '../useOSINTVerification';

interface MountedHook {
  container: HTMLDivElement;
  root: Root;
  dom: JSDOM;
}

const mounted: MountedHook[] = [];

function setupDom(): JSDOM {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/',
  });
  const g = globalThis as Record<string, unknown>;
  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  return dom;
}

function cleanupDom(): void {
  while (mounted.length > 0) {
    const entry = mounted.pop();
    if (!entry) continue;
    act(() => {
      entry.root.unmount();
    });
    entry.container.remove();
    entry.dom.window.close();
  }
}

describe('useOSINTVerification', () => {
  const originalConsoleWarn = console.warn;

  beforeEach(() => {
    console.warn = originalConsoleWarn;
  });

  afterEach(() => {
    console.warn = originalConsoleWarn;
    cleanupDom();
  });

  async function mountHook(
    user: { uid: string } | null,
    deps: Partial<OSINTVerificationDeps>
  ): Promise<{
    saveVerification: (
      layerId: string,
      featureId: string,
      originalCoords: [number, number],
      newCoords: [number, number],
      reason: string
    ) => Promise<void>;
  }> {
    const dom = setupDom();
    const { createRoot } = await import('react-dom/client');
    const { AuthContext } = await import('@/contexts/AuthContext');
    const { useOSINTVerification } = await import('../useOSINTVerification');

    let captured: ReturnType<typeof useOSINTVerification> | null = null;

    function Harness() {
      captured = useOSINTVerification(deps);
      return null;
    }

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);
    mounted.push({ container, root, dom });

    const authValue = {
      user,
    } as unknown as React.ContextType<typeof AuthContext>;

    await act(async () => {
      root.render(
        React.createElement(
          AuthContext.Provider,
          { value: authValue },
          React.createElement(Harness)
        )
      );
    });

    assert.ok(captured, 'expected hook to initialize');
    return captured;
  }

  it('rejects with "Must be logged in" when no authenticated user is present', async () => {
    let setDocCalls = 0;
    const deps: Partial<OSINTVerificationDeps> = {
      setDoc: (async () => {
        setDocCalls += 1;
      }) as unknown as OSINTVerificationDeps['setDoc'],
    };

    const { saveVerification } = await mountHook(null, deps);

    await assert.rejects(
      () => saveVerification('cct_zoning', '42', [18.42, -33.92], [18.425, -33.921], 'Confirmed via survey'),
      /Must be logged in/
    );
    assert.equal(setDocCalls, 0);
  });

  it('writes verified_locations keyed by layerId_featureId and updates imported feature status', async () => {
    const docCalls: Array<unknown[]> = [];
    const setDocCalls: Array<{ ref: unknown; data: Record<string, unknown> }> = [];
    const updateDocCalls: Array<{ ref: unknown; data: Record<string, unknown> }> = [];
    const fakeTimestamp = { _sentinel: 'SERVER_TIMESTAMP' };

    const deps: Partial<OSINTVerificationDeps> = {
      db: { _fakeDb: true } as unknown as OSINTVerificationDeps['db'],
      doc: ((...args: unknown[]) => {
        docCalls.push(args);
        return { path: args.slice(1).join('/') };
      }) as unknown as OSINTVerificationDeps['doc'],
      serverTimestamp: (() => fakeTimestamp) as unknown as OSINTVerificationDeps['serverTimestamp'],
      setDoc: (async (ref: unknown, data: Record<string, unknown>) => {
        setDocCalls.push({ ref, data });
      }) as unknown as OSINTVerificationDeps['setDoc'],
      updateDoc: (async (ref: unknown, data: Record<string, unknown>) => {
        updateDocCalls.push({ ref, data });
      }) as unknown as OSINTVerificationDeps['updateDoc'],
    };

    const { saveVerification } = await mountHook({ uid: 'analyst-uid-123' }, deps);

    await saveVerification(
      'cct_parcels',
      '9001',
      [18.423, -33.918],
      [18.424, -33.919],
      'Entrance shifted 20m north'
    );

    assert.equal(setDocCalls.length, 1);
    assert.deepEqual(setDocCalls[0].ref, { path: 'verified_locations/cct_parcels_9001' });
    assert.deepEqual(setDocCalls[0].data, {
      layerId: 'cct_parcels',
      originalCoords: [18.423, -33.918],
      newCoords: [18.424, -33.919],
      reason: 'Entrance shifted 20m north',
      verifiedBy: 'analyst-uid-123',
      verifiedAt: fakeTimestamp,
    });

    assert.equal(updateDocCalls.length, 1);
    assert.deepEqual(updateDocCalls[0].ref, {
      path: 'importedGeoJsonLayers/cct_parcels/features/9001',
    });
    assert.deepEqual(updateDocCalls[0].data, {
      'properties.verification_status': 'pending_review',
      updatedAt: fakeTimestamp,
    });
    assert.equal(docCalls.length, 2);
  });

  it('treats imported feature updateDoc failures as best-effort without throwing', async () => {
    let setDocCalls = 0;
    const warnings: unknown[][] = [];
    console.warn = (...args: unknown[]) => {
      warnings.push(args);
    };

    const deps: Partial<OSINTVerificationDeps> = {
      db: { _fakeDb: true } as unknown as OSINTVerificationDeps['db'],
      doc: ((...args: unknown[]) => ({ path: args.slice(1).join('/') })) as unknown as OSINTVerificationDeps['doc'],
      serverTimestamp: (() => 'TS') as unknown as OSINTVerificationDeps['serverTimestamp'],
      setDoc: (async () => {
        setDocCalls += 1;
      }) as unknown as OSINTVerificationDeps['setDoc'],
      updateDoc: (async () => {
        throw new Error('PERMISSION_DENIED: read-only vector tileset');
      }) as unknown as OSINTVerificationDeps['updateDoc'],
    };

    const { saveVerification } = await mountHook({ uid: 'analyst-uid-456' }, deps);

    await assert.doesNotReject(() =>
      saveVerification('cct_zoning', '77', [18.41, -33.91], [18.411, -33.911], 'Verified on site')
    );
    assert.equal(setDocCalls, 1);
    assert.equal(warnings.length, 1);
    assert.match(String(warnings[0][0]), /Could not update original feature verification_status/);
  });
});
