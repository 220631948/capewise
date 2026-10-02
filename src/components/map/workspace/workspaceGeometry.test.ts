/**
 * ============================================================
 * FILE: src/components/map/workspace/workspaceGeometry.test.ts
 * PURPOSE:
 *   Node-test coverage for the MapPage workspace composition contract, which
 *   had none. Pins the overlay collision rules (one owner per exclusive band,
 *   losers must yield), the safe-area inset math, the CSS custom-property bus
 *   that body-level portals compose against, and the declared omni-search caps.
 * RESPONSIBILITIES:
 *   - Prove resolveExclusiveGroups() and resolveYields() cannot leave a band
 *     with two simultaneously visible surfaces
 *   - Prove computeSafeAreaInsets() tracks chrome and never goes negative
 *   - Prove buildWorkspaceCssVars() emits px values consistent with the insets
 *   - Pin getPlacement('omni-search') category, zone and maxWidth
 * ARCHITECTURE ROLE:
 *   Pure-node guardrail for the placement layer, run by `npm run
 *   test:workspace`. Imports no zustand store: overlayRegistryStore wraps these
 *   same functions but needs a React runtime.
 * KEY ELEMENTS:       - BANDS, bandOwnershipViolations(), bandOwnerViolations()
 * DEPENDENCIES:       - node:test, node:assert/strict, ./workspaceGeometry (SUT)
 * DATA FLOW:
 *   Input:  synthetic open-id sets and WorkspaceMeasurements fixtures.
 *   Output: node:test assertions on owners, yield sets, insets, CSS var maps.
 * CHANGE NOTES:
 *   - Two assertions are expected RED and must not be weakened: a band loser is
 *     never added to the yield set, and the search band can elect an owner that
 *     resolveYields() itself marks hidden. Both are source defects.
 *   - computeSafeAreaInsets() deliberately ignores dock widths (the viewport is
 *     a flex sibling); occupancy is composed in CSS from --dock-*-width.
 * AI AGENT NOTES:
 *   - A red test here is a report, not an obstacle: fix workspaceGeometry.ts.
 *   - BANDS mirrors the group literals at workspaceGeometry.ts:515-518 and must
 *     move in lockstep with them, or the test pins the wrong contract.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAJOR_OVERLAY_IDS,
  MODAL_SURFACE_IDS,
  OVERLAY_PLACEMENTS,
  WORKSPACE_CHROME,
  buildWorkspaceCssVars,
  computeSafeAreaInsets,
  getPlacement,
  resolveExclusiveGroups,
  resolveYields,
  type OverlayPlacement,
  type SafeAreaInsets,
  type WorkspaceMeasurements,
} from './workspaceGeometry';

/**
 * The exclusive bands, mirrored from resolveExclusiveGroups(). Pinned here on
 * purpose: silently editing band membership is exactly how a collision between
 * two top-center surfaces would reappear.
 */
const BANDS: Record<string, readonly string[]> = {
  primaryTool: ['spatial-action-pill', 'draw-toolbar'],
  search: ['omni-search', 'spatial-command-bar'],
  contextualTool: [
    'buffer-panel',
    'measurement-hud',
    'intersection-panel',
    'spatial-action-hud',
    'time-series-hud',
  ],
  majorOverlay: [...MAJOR_OVERLAY_IDS],
  modal: [...MODAL_SURFACE_IDS],
};

function desktop(overrides: Partial<WorkspaceMeasurements> = {}): WorkspaceMeasurements {
  return {
    leftDockWidth: 0,
    rightDockWidth: 0,
    viewportWidth: 1600,
    viewportHeight: 900,
    isDesktop: true,
    isDragging: false,
    ...overrides,
  };
}

function insets(m: WorkspaceMeasurements): SafeAreaInsets {
  return computeSafeAreaInsets(m);
}

/** Every open band loser that resolveYields() forgot to hide. */
function bandOwnershipViolations(): string[] {
  const violations: string[] = [];
  for (const [band, members] of Object.entries(BANDS)) {
    const owners = resolveExclusiveGroups(members);
    const yielded = resolveYields(members);
    const owner = owners[band];
    if (!owner) continue;
    assert.ok(members.includes(owner), `${band}: owner ${owner} is not an open member`);
    for (const loser of members.filter((id) => id !== owner)) {
      if (yielded.has(loser)) continue;
      const placement: OverlayPlacement | undefined = getPlacement(loser);
      const why = placement
        ? `yieldsTo=[${placement.yieldsTo.join(',')}] does not list ${owner}`
        : 'no placement registered, so it can never be told to yield';
      violations.push(`${band}: owner=${owner} loser=${loser} stays visible (${why})`);
    }
  }
  return violations;
}

/** Every band winner that resolveYields() simultaneously marks as hidden. */
function bandOwnerViolations(): string[] {
  const violations: string[] = [];
  for (const [band, members] of Object.entries(BANDS)) {
    for (const a of members) {
      for (const b of members) {
        if (a === b) continue;
        const open = [a, b];
        const owner = resolveExclusiveGroups(open)[band];
        const yielded = resolveYields(open);
        if (owner && yielded.has(owner)) {
          violations.push(
            `${band}: open=[${open.join(',')}] elected owner=${owner} ` +
              `but resolveYields() also hides it (priority ` +
              `${getPlacement(owner)?.priority ?? 'unregistered'} tie, asymmetric yieldsTo)`
          );
        }
      }
    }
  }
  return [...new Set(violations)];
}

test('INV-01/02/03/05 structural: each exclusive band elects at most one owner', () => {
  for (const [band, members] of Object.entries(BANDS)) {
    const owners = resolveExclusiveGroups(members);
    assert.deepEqual(
      Object.keys(owners).sort(),
      ['contextualTool', 'majorOverlay', 'modal', 'primaryTool', 'search']
    );
    assert.ok(members.includes(String(owners[band])), `${band} owner must be one of the open members`);
    for (const other of Object.keys(owners).filter((k) => k !== band)) {
      assert.equal(owners[other], null, `${other} must stay null while only ${band} members are open`);
    }
  }
});

test('INV-03 structural: at most one MAJOR_OVERLAY owner even with every major open', () => {
  const owners = resolveExclusiveGroups(MAJOR_OVERLAY_IDS);
  const nonNull = Object.values(owners).filter((v) => v !== null);
  assert.equal(nonNull.length, 1, `expected exactly one band owner, got ${JSON.stringify(nonNull)}`);
  assert.ok((MAJOR_OVERLAY_IDS as readonly string[]).includes(String(owners.majorOverlay)));
});

test('INV-01/02/03/05 enforcement: an open band loser must appear in the yield set', () => {
  const violations = bandOwnershipViolations();
  assert.equal(
    violations.length,
    0,
    `resolveExclusiveGroups() elects a winner but resolveYields() leaves these losers ` +
      `visible, so the band can render two owners at once:\n  ` +
      violations.join('\n  ')
  );
});

test('INV-02 self-consistency: a band owner is never itself marked yielding', () => {
  const violations = bandOwnerViolations();
  assert.equal(
    violations.length,
    0,
    `resolveExclusiveGroups() and resolveYields() disagree:\n  ${violations.join('\n  ')}`
  );
});

test('resolveYields: a declared yieldsTo chain fires when either target is open', () => {
  const bySearch = resolveYields(['omni-search']);
  assert.ok(bySearch.has('buffer-panel'), 'buffer-panel declares yieldsTo omni-search');
  assert.ok(bySearch.has('spatial-action-pill'), 'spatial-action-pill declares yieldsTo omni-search');
  assert.ok(bySearch.has('spatial-command-bar'), 'spatial-command-bar declares yieldsTo omni-search');
  assert.ok(!bySearch.has('omni-search'), 'the open surface must not yield to itself');

  for (const major of MAJOR_OVERLAY_IDS) {
    const byMajor = resolveYields([major]);
    assert.ok(byMajor.has('buffer-panel'), `buffer-panel must yield to major ${major}`);
    assert.ok(byMajor.has('map-legend'), `map-legend must yield to major ${major}`);
  }

  assert.equal(resolveYields([]).size, 0, 'nothing open means nothing yields');
  for (const lone of ['buffer-panel', 'measurement-hud', 'draw-toolbar', 'similar-parcels-hud']) {
    assert.ok(!resolveYields([lone]).has(lone), `${lone} has no open yielder and must stay visible`);
  }
});

test('resolveYields: modal is terminal, yields to nobody, and hides everyone else', () => {
  const yielded = resolveYields(['modal']);
  assert.equal(yielded.size, OVERLAY_PLACEMENTS.length - 1);
  assert.ok(!yielded.has('modal'));
  assert.ok(yielded.has('omni-search'));
  assert.ok(yielded.has('left-dock'), 'docks yield to a modal too');
  assert.ok(yielded.has('viewport-status-bar'));
  assert.deepEqual([...(getPlacement('modal')?.yieldsTo ?? [])], []);
  for (const placement of OVERLAY_PLACEMENTS) {
    assert.ok(!placement.yieldsTo.includes(placement.id), `${placement.id} must not yield to itself`);
  }
});

test('resolveYields: a concrete modal id is promoted to the modal yield alias', () => {
  const terminal = resolveYields(['modal']);
  for (const surface of MODAL_SURFACE_IDS) {
    const bySurface = resolveYields([surface]);
    for (const yielded of terminal) {
      assert.ok(bySurface.has(yielded), `${yielded} must yield to ${surface} as it does to 'modal'`);
    }
    assert.ok(!bySurface.has(surface), `${surface} must not yield to itself`);
  }
  // The alias is what makes INV-04 real; a boot dialog that suppresses nothing
  // is the defect this pins.
  assert.ok(resolveYields(['guided-tour']).has('omni-search'));
  assert.ok(resolveYields(['onboarding-modal']).has('left-dock'));
});

test('resolveExclusiveGroups: only one blocking dialog owns the modal band', () => {
  const owners = resolveExclusiveGroups(['guided-tour', 'onboarding-modal', 'onboarding-flow']);
  assert.equal(owners.modal, 'guided-tour');
  const yielded = resolveYields(['guided-tour', 'onboarding-modal', 'onboarding-flow']);
  assert.ok(yielded.has('onboarding-modal') && yielded.has('onboarding-flow'));
  assert.deepEqual(resolveExclusiveGroups([]).modal, null);
});

test('declared major overlay ids without a placement are locked debt', () => {
  const unregistered = MAJOR_OVERLAY_IDS.filter((id) => !getPlacement(id));
  assert.deepEqual(
    [...unregistered].sort(),
    ['compare-modal', 'gis-agent', 'market-chat', 'osint-drawer', 'similar-parcels'],
    'these MAJOR_OVERLAY_IDS are dangling yieldsTo targets; adding more breaks a band'
  );
});

test('computeSafeAreaInsets: zero dock widths reproduce the chrome baseline exactly', () => {
  const result = insets(desktop());
  assert.equal(result.top, WORKSPACE_CHROME.toolbarBandPx);
  assert.equal(result.bottom, WORKSPACE_CHROME.statusBarPx + WORKSPACE_CHROME.gutterPx);
  assert.equal(result.left, WORKSPACE_CHROME.gutterPx);
  assert.equal(result.right, WORKSPACE_CHROME.gutterPx);
  assert.equal(result.width, 1600 - result.left - result.right);
  assert.equal(result.height, 900 - result.top - result.bottom);
  assert.deepEqual(
    { top: result.top, right: result.right, bottom: result.bottom, left: result.left },
    { top: 72, right: 16, bottom: 48, left: 16 },
    'literal desktop baseline (regression tripwire)'
  );
});

test('computeSafeAreaInsets: bottom inset always accounts for the status-bar chrome', () => {
  for (const isDesktop of [true, false]) {
    for (const height of [200, 900, 2160]) {
      const result = insets(desktop({ isDesktop, viewportHeight: height }));
      if (isDesktop) {
        assert.equal(result.bottom, WORKSPACE_CHROME.statusBarPx + WORKSPACE_CHROME.gutterPx);
      } else {
        assert.equal(result.bottom, WORKSPACE_CHROME.gutterPx, 'mobile drops the desktop status rail');
        assert.equal(result.top, WORKSPACE_CHROME.gutterPx);
      }
    }
  }
});

test('computeSafeAreaInsets: dock widths never leak into the insets', () => {
  const withoutDocks = insets(desktop());
  const leftOnly = insets(desktop({ leftDockWidth: 400 }));
  const both = insets(desktop({ leftDockWidth: 400, rightDockWidth: 520 }));
  assert.deepEqual(leftOnly, withoutDocks, 'the viewport is a flex sibling: dock width is already subtracted');
  assert.deepEqual(both, withoutDocks, 'adding dock occupancy again would offset the camera twice');
  assert.deepEqual(insets(desktop({ isDragging: true })), withoutDocks);
});

test('computeSafeAreaInsets: insets stay non-negative and the box clamps at zero', () => {
  const cases: WorkspaceMeasurements[] = [
    desktop({ viewportWidth: 10, viewportHeight: 10 }),
    desktop({ viewportWidth: 0, viewportHeight: 0 }),
    desktop({ viewportWidth: -500, viewportHeight: -500 }),
    desktop({ isDesktop: false, viewportWidth: 320, viewportHeight: 240 }),
    desktop({ isDesktop: false, viewportWidth: 1, viewportHeight: 1 }),
  ];
  for (const m of cases) {
    const result = insets(m);
    for (const key of ['top', 'right', 'bottom', 'left'] as const) {
      assert.ok(result[key] >= 0, `${key} went negative for ${JSON.stringify(m)}`);
    }
    assert.ok(result.width >= 0 && result.height >= 0, `usable box went negative for ${JSON.stringify(m)}`);
    assert.equal(result.width, Math.max(0, m.viewportWidth - result.left - result.right));
    assert.equal(result.height, Math.max(0, m.viewportHeight - result.top - result.bottom));
  }
});

test('buildWorkspaceCssVars: publishes safe-area, corner and dock vars in px', () => {
  const m = desktop({ leftDockWidth: 400.4, rightDockWidth: 520 });
  const result = insets(m);
  const vars = buildWorkspaceCssVars(m, result);
  for (const [name, value] of Object.entries(vars)) {
    assert.match(value, /^-?\d+px$/, `${name} must be a rounded px value, got ${value}`);
  }
  assert.equal(vars['--map-safe-top'], `${Math.round(result.top)}px`);
  assert.equal(vars['--map-safe-right'], `${Math.round(result.right)}px`);
  assert.equal(vars['--map-safe-bottom'], `${Math.round(result.bottom)}px`);
  assert.equal(vars['--map-safe-left'], `${Math.round(result.left)}px`);
  assert.equal(vars['--map-safe-width'], `${Math.round(result.width)}px`);
  assert.equal(vars['--map-safe-height'], `${Math.round(result.height)}px`);
  assert.equal(vars['--dock-left-width'], '400px', 'dock occupancy is published here, not in the insets');
  assert.equal(vars['--dock-right-width'], '520px');
  assert.equal(vars['--map-corner-left'], `${WORKSPACE_CHROME.leftCornerRailPx}px`);
  assert.equal(vars['--map-corner-right'], `${WORKSPACE_CHROME.rightCornerRailPx}px`);
  assert.equal(vars['--map-corner-band'], `${WORKSPACE_CHROME.cornerBandPx}px`);
  assert.equal(vars['--map-control-rail'], `${WORKSPACE_CHROME.controlRailPx}px`);
  assert.equal(vars['--map-scale-rail'], `${WORKSPACE_CHROME.scaleRailPx}px`);
});

test('buildWorkspaceCssVars: supplies every term the .map-search-band composition reads', () => {
  const m = desktop({ leftDockWidth: 360, rightDockWidth: 480, isDesktop: false });
  const vars = buildWorkspaceCssVars(m, insets(m));
  for (const name of [
    '--dock-left-width',
    '--dock-right-width',
    '--map-safe-left',
    '--map-safe-right',
    '--map-safe-top',
    '--map-safe-bottom',
    '--map-corner-left',
    '--map-corner-right',
  ]) {
    assert.ok(name in vars, `${name} is consumed by src/index.css and must stay published`);
  }
  const bandLeft = Number.parseInt(vars['--dock-left-width'], 10) + Number.parseInt(vars['--map-safe-left'], 10);
  assert.ok(bandLeft > 0, 'the desktop search band must be pushed clear of the left dock');
});

test('getPlacement: omni-search carries the caps OmniSearchPalette reads', () => {
  const placement = getPlacement('omni-search');
  assert.ok(placement, 'omni-search must stay registered');
  assert.equal(placement.category, 'SEARCH');
  assert.equal(placement.zone, 'top-center');
  assert.equal(placement.maxWidth, 672, 'replaces the hardcoded max-w-2xl (42rem)');
  assert.equal(placement.priority, 40);
  assert.equal(placement.mobileMode, 'fullscreen');
  assert.equal(placement.maxHeight, undefined, 'band height is clamped by --map-safe-* in CSS, not a px cap');
  assert.equal(getPlacement('no-such-surface'), undefined);
});

test('OVERLAY_PLACEMENTS registry is unique and round-trips through getPlacement', () => {
  const ids = OVERLAY_PLACEMENTS.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length, 'duplicate placement ids silently drop surfaces');
  for (const placement of OVERLAY_PLACEMENTS) {
    assert.equal(getPlacement(placement.id), placement);
    assert.ok(placement.priority >= 0);
  }
});
