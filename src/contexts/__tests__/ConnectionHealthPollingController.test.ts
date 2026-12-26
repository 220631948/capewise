/**
 * ============================================================
 * FILE: src/contexts/__tests__/ConnectionHealthPollingController.test.ts
 * PURPOSE:
 *   Deterministic unit and regression tests for the visibility-gated
 *   connection health polling controller and its wiring in
 *   ConnectionHealthContext.tsx.
 *
 * RESPONSIBILITIES:
 *   - Verify hidden tabs issue zero automatic health probes over multi-hour
 *     intervals and never start polling timers while hidden
 *   - Verify visibilitychange transitions pause/resume the 5-minute interval,
 *     cancel pending idle/timeout handles on hide, and enforce the 5-minute
 *     cooldown on tab return
 *   - Verify idle handle tracking replaces and cancels prior unexecuted
 *     requestIdleCallback or fallback setTimeout handles across multiple ticks
 *   - Verify window `online` events are suppressed while hidden and deferred
 *     until the tab becomes visible, while firing immediately when visible
 *   - Verify manual forced checks execute unconditionally inside cooldown and
 *     reset the cooldown timer on completion
 *   - Verify unmount/dispose cleanup cancels active intervals, pending idle
 *     handles, and DOM listeners
 *   - Verify ConnectionHealthContext.tsx wires the visibility-gated controller
 *
 * ARCHITECTURE ROLE:
 *   Runs under `npm run test:health` and `npm run test:discover` using
 *   `node:test` with fake clocks and mock DOM targets (no browser or Firebase
 *   emulator required).
 *
 * KEY ELEMENTS:
 *   - FakeDocument, FakeWindow, createFakeTimers helpers
 *   - Tests for createHealthPollingController and ConnectionHealthContext wiring
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - ../connectionHealthPollingController
 *
 * DATA FLOW:
 *   Input: synthetic visibilitychange, online, interval, idle, and timeout ticks
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created regression suite for visibility-gated health polling
 *     controller with idle handle tracking.
 *
 * AI AGENT NOTES:
 *   - Keep tests deterministic with fake clocks/timers and explicit disposal.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  HEALTH_IDLE_FALLBACK_DELAY_MS,
  HEALTH_IDLE_TIMEOUT_MS,
  HEALTH_POLL_COOLDOWN_MS,
  HEALTH_POLL_INTERVAL_MS,
  createHealthPollingController,
  isDocumentVisible,
  type HealthPollingWindowLike,
  type VisibilityDocumentLike,
} from '../connectionHealthPollingController';

class FakeEventTarget {
  private listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();

  addEventListener(type: string, listener: EventListenerOrEventListenerObject) {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, new Set());
    }
    this.listeners.get(type)!.add(listener);
  }

  removeEventListener(type: string, listener: EventListenerOrEventListenerObject) {
    this.listeners.get(type)?.delete(listener);
  }

  dispatch(type: string) {
    const set = this.listeners.get(type);
    if (!set) return;
    for (const listener of [...set]) {
      if (typeof listener === 'function') {
        listener({ type } as Event);
      } else {
        listener.handleEvent({ type } as Event);
      }
    }
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

class FakeDocument extends FakeEventTarget implements VisibilityDocumentLike {
  hidden: boolean;
  visibilityState: string;

  constructor(visible = true) {
    super();
    this.hidden = !visible;
    this.visibilityState = visible ? 'visible' : 'hidden';
  }

  setVisible(visible: boolean) {
    this.hidden = !visible;
    this.visibilityState = visible ? 'visible' : 'hidden';
    this.dispatch('visibilitychange');
  }
}

class FakeWindow extends FakeEventTarget implements HealthPollingWindowLike {
  triggerOnline() {
    this.dispatch('online');
  }
}

function createFakeTimers() {
  let nextIntervalId = 1;
  let nextIdleId = 100;
  let nextTimeoutId = 1000;

  const intervals = new Map<number, { cb: () => void; ms: number }>();
  const idleCallbacks = new Map<number, { cb: () => void; timeout?: number }>();
  const timeouts = new Map<number, { cb: () => void; ms: number }>();

  const cancelledIdleIds: number[] = [];
  const cancelledTimeoutIds: number[] = [];

  return {
    setIntervalFn: (cb: () => void, ms: number) => {
      const id = nextIntervalId++;
      intervals.set(id, { cb, ms });
      return id as unknown as ReturnType<typeof setInterval>;
    },
    clearIntervalFn: (id: ReturnType<typeof setInterval>) => {
      intervals.delete(id as unknown as number);
    },
    requestIdleCallbackFn: (cb: () => void, options?: { timeout?: number }) => {
      const id = nextIdleId++;
      idleCallbacks.set(id, { cb, timeout: options?.timeout });
      return id;
    },
    cancelIdleCallbackFn: (id: number) => {
      cancelledIdleIds.push(id);
      idleCallbacks.delete(id);
    },
    setTimeoutFn: (cb: () => void, ms: number) => {
      const id = nextTimeoutId++;
      timeouts.set(id, { cb, ms });
      return id as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimeoutFn: (id: ReturnType<typeof setTimeout>) => {
      const numericId = id as unknown as number;
      cancelledTimeoutIds.push(numericId);
      timeouts.delete(numericId);
    },
    activeIntervalCount: () => intervals.size,
    activeIdleCount: () => idleCallbacks.size,
    activeTimeoutCount: () => timeouts.size,
    getIntervalDelays: () => [...intervals.values()].map((entry) => entry.ms),
    getIdleTimeouts: () => [...idleCallbacks.values()].map((entry) => entry.timeout),
    getTimeoutDelays: () => [...timeouts.values()].map((entry) => entry.ms),
    getCancelledIdleIds: () => [...cancelledIdleIds],
    getCancelledTimeoutIds: () => [...cancelledTimeoutIds],
    tickIntervals: () => {
      for (const { cb } of [...intervals.values()]) {
        cb();
      }
    },
    flushIdleCallbacks: () => {
      const entries = [...idleCallbacks.entries()];
      idleCallbacks.clear();
      for (const [, { cb }] of entries) {
        cb();
      }
    },
    flushTimeouts: () => {
      const entries = [...timeouts.entries()];
      timeouts.clear();
      for (const [, { cb }] of entries) {
        cb();
      }
    },
  };
}

describe('createHealthPollingController', () => {
  test('isDocumentVisible gates on both hidden and visibilityState', () => {
    assert.equal(isDocumentVisible({ hidden: false, visibilityState: 'visible' }), true);
    assert.equal(isDocumentVisible({ hidden: true, visibilityState: 'hidden' }), false);
    assert.equal(isDocumentVisible({ hidden: true, visibilityState: 'visible' }), false);
    assert.equal(isDocumentVisible({ hidden: false, visibilityState: 'hidden' }), false);
    assert.equal(isDocumentVisible(null), false);
  });

  test('hidden tabs issue zero automatic probes over multi-hour intervals', async () => {
    let nowMs = 1_000_000;
    const doc = new FakeDocument(false);
    const win = new FakeWindow();
    const timers = createFakeTimers();
    let probeCount = 0;

    const controller = createHealthPollingController({
      doc,
      win,
      now: () => nowMs,
      setIntervalFn: timers.setIntervalFn,
      clearIntervalFn: timers.clearIntervalFn,
      requestIdleCallbackFn: timers.requestIdleCallbackFn,
      cancelIdleCallbackFn: timers.cancelIdleCallbackFn,
      setTimeoutFn: timers.setTimeoutFn,
      clearTimeoutFn: timers.clearTimeoutFn,
      onCheck: async () => {
        probeCount++;
      },
    });

    const dispose = controller.start();

    assert.equal(timers.activeIntervalCount(), 0, 'hidden tab must not start polling interval');
    assert.equal(timers.activeIdleCount(), 0, 'hidden tab must not schedule idle probe');
    assert.equal(timers.activeTimeoutCount(), 0, 'hidden tab must not schedule fallback timeout');

    // Simulate 3 hours (36 five-minute intervals) while tab remains hidden
    for (let i = 0; i < 36; i++) {
      nowMs += HEALTH_POLL_INTERVAL_MS;
      timers.tickIntervals();
      timers.flushIdleCallbacks();
      timers.flushTimeouts();
      await controller.triggerCheck();
    }

    assert.equal(probeCount, 0, 'hidden tab must issue zero automatic probes over multi-hour intervals');
    assert.equal(controller.isIntervalActive(), false);
    assert.equal(controller.hasPendingIdleCheck(), false);

    dispose();
  });

  test('enforces 5-minute cooldown on tab return and pauses interval + idle handle on hide', async () => {
    let nowMs = 2_000_000;
    const doc = new FakeDocument(true);
    const win = new FakeWindow();
    const timers = createFakeTimers();
    let probeCount = 0;

    const controller = createHealthPollingController({
      doc,
      win,
      now: () => nowMs,
      setIntervalFn: timers.setIntervalFn,
      clearIntervalFn: timers.clearIntervalFn,
      requestIdleCallbackFn: timers.requestIdleCallbackFn,
      cancelIdleCallbackFn: timers.cancelIdleCallbackFn,
      onCheck: async () => {
        probeCount++;
      },
    });

    const dispose = controller.start();

    // Initial visible mount schedules idle probe (8000ms timeout) and 5-minute interval
    assert.equal(timers.activeIntervalCount(), 1);
    assert.deepEqual(timers.getIntervalDelays(), [HEALTH_POLL_INTERVAL_MS]);
    assert.equal(timers.activeIdleCount(), 1);
    assert.deepEqual(timers.getIdleTimeouts(), [HEALTH_IDLE_TIMEOUT_MS]);
    assert.equal(probeCount, 0, 'initial probe must remain idle-deferred');

    // Execute initial idle probe
    timers.flushIdleCallbacks();
    await Promise.resolve();
    assert.equal(probeCount, 1);
    assert.equal(controller.getLastCheckedAt(), nowMs);

    // Hide tab -> stops interval
    doc.setVisible(false);
    assert.equal(timers.activeIntervalCount(), 0);
    assert.equal(controller.isIntervalActive(), false);

    // Return after 4m 59s (< 5m cooldown) -> resumes interval, skips idle refresh
    nowMs += HEALTH_POLL_COOLDOWN_MS - 1_000;
    doc.setVisible(true);
    assert.equal(timers.activeIntervalCount(), 1);
    assert.equal(timers.activeIdleCount(), 0, 'must skip idle refresh when < 5 minutes elapsed');
    assert.equal(probeCount, 1);

    // Hide again, then return after reaching >= 5m since last check -> resumes interval & schedules idle refresh
    doc.setVisible(false);
    assert.equal(timers.activeIntervalCount(), 0);

    nowMs += 1_000; // Now exactly 5m since last check
    doc.setVisible(true);
    assert.equal(timers.activeIntervalCount(), 1);
    assert.equal(timers.activeIdleCount(), 1, 'must schedule idle refresh when >= 5 minutes elapsed');

    // If tab hides before the scheduled idle callback executes, it must cancel the pending handle
    doc.setVisible(false);
    assert.equal(timers.activeIntervalCount(), 0);
    assert.equal(timers.activeIdleCount(), 0);
    assert.equal(timers.getCancelledIdleIds().length, 1);
    assert.equal(probeCount, 1);

    // Return visible again (still >= 5m elapsed) -> schedules and completes idle refresh
    doc.setVisible(true);
    assert.equal(timers.activeIdleCount(), 1);
    timers.flushIdleCallbacks();
    await Promise.resolve();
    assert.equal(probeCount, 2);

    dispose();
  });

  test('cancels prior unexecuted idle handles across multiple interval ticks and on dispose', () => {
    let nowMs = 3_000_000;
    const doc = new FakeDocument(true);
    const win = new FakeWindow();
    const timers = createFakeTimers();
    let probeCount = 0;

    const controller = createHealthPollingController({
      doc,
      win,
      now: () => nowMs,
      setIntervalFn: timers.setIntervalFn,
      clearIntervalFn: timers.clearIntervalFn,
      requestIdleCallbackFn: timers.requestIdleCallbackFn,
      cancelIdleCallbackFn: timers.cancelIdleCallbackFn,
      onCheck: async () => {
        probeCount++;
      },
    });

    const dispose = controller.start();
    // Initial idle handle (#100) is pending
    assert.equal(timers.activeIdleCount(), 1);
    assert.equal(timers.getCancelledIdleIds().length, 0);

    // First interval tick while #100 has not executed -> cancels #100, schedules #101
    nowMs += HEALTH_POLL_INTERVAL_MS;
    timers.tickIntervals();
    assert.equal(timers.activeIdleCount(), 1);
    assert.deepEqual(timers.getCancelledIdleIds(), [100]);

    // Second interval tick while #101 has not executed -> cancels #101, schedules #102
    nowMs += HEALTH_POLL_INTERVAL_MS;
    timers.tickIntervals();
    assert.equal(timers.activeIdleCount(), 1);
    assert.deepEqual(timers.getCancelledIdleIds(), [100, 101]);

    // Dispose cancels both the interval and the latest idle handle (#102) and removes listeners
    dispose();
    assert.equal(timers.activeIntervalCount(), 0);
    assert.equal(timers.activeIdleCount(), 0);
    assert.deepEqual(timers.getCancelledIdleIds(), [100, 101, 102]);
    assert.equal(doc.listenerCount('visibilitychange'), 0);
    assert.equal(win.listenerCount('online'), 0);
    assert.equal(probeCount, 0);
  });

  test('tracks and cancels fallback setTimeout (4000ms) handles when requestIdleCallback is unavailable', async () => {
    let nowMs = 4_000_000;
    const doc = new FakeDocument(true);
    const win = new FakeWindow();
    const timers = createFakeTimers();
    let probeCount = 0;

    const controller = createHealthPollingController({
      doc,
      win,
      now: () => nowMs,
      setIntervalFn: timers.setIntervalFn,
      clearIntervalFn: timers.clearIntervalFn,
      requestIdleCallbackFn: null,
      cancelIdleCallbackFn: null,
      setTimeoutFn: timers.setTimeoutFn,
      clearTimeoutFn: timers.clearTimeoutFn,
      onCheck: async () => {
        probeCount++;
      },
    });

    const dispose = controller.start();

    assert.equal(timers.activeTimeoutCount(), 1);
    assert.deepEqual(timers.getTimeoutDelays(), [HEALTH_IDLE_FALLBACK_DELAY_MS]);

    // Interval tick replaces and cancels the previous unexecuted timeout (#1000 -> #1001)
    nowMs += HEALTH_POLL_INTERVAL_MS;
    timers.tickIntervals();
    assert.equal(timers.activeTimeoutCount(), 1);
    assert.deepEqual(timers.getCancelledTimeoutIds(), [1000]);

    // Hide cancels the pending fallback timeout (#1001)
    doc.setVisible(false);
    assert.equal(timers.activeTimeoutCount(), 0);
    assert.deepEqual(timers.getCancelledTimeoutIds(), [1000, 1001]);

    // Return visible schedules #1002 and executes probe when flushed
    doc.setVisible(true);
    assert.equal(timers.activeTimeoutCount(), 1);
    timers.flushTimeouts();
    await Promise.resolve();
    assert.equal(probeCount, 1);

    // Next interval tick schedules #1003, and dispose cancels it
    nowMs += HEALTH_POLL_INTERVAL_MS;
    timers.tickIntervals();
    assert.equal(timers.activeTimeoutCount(), 1);

    dispose();
    assert.equal(timers.activeTimeoutCount(), 0);
    assert.equal(timers.activeIntervalCount(), 0);
    assert.deepEqual(timers.getCancelledTimeoutIds(), [1000, 1001, 1003]);
  });

  test('gates window online events on visibility and defers hidden reconnect refresh until visible', async () => {
    let nowMs = 5_000_000;
    const doc = new FakeDocument(true);
    const win = new FakeWindow();
    const timers = createFakeTimers();
    let probeCount = 0;

    const controller = createHealthPollingController({
      doc,
      win,
      now: () => nowMs,
      setIntervalFn: timers.setIntervalFn,
      clearIntervalFn: timers.clearIntervalFn,
      requestIdleCallbackFn: timers.requestIdleCallbackFn,
      cancelIdleCallbackFn: timers.cancelIdleCallbackFn,
      onCheck: async () => {
        probeCount++;
      },
    });

    const dispose = controller.start();

    // Complete initial check at t=0
    timers.flushIdleCallbacks();
    await Promise.resolve();
    assert.equal(probeCount, 1);

    // Hide tab, then fire `online` event 30 seconds later (well inside 5m cooldown)
    doc.setVisible(false);
    nowMs += 30_000;
    win.triggerOnline();
    await Promise.resolve();
    assert.equal(probeCount, 1, 'hidden tab must not probe on window online event');
    assert.equal(timers.activeIdleCount(), 0);

    // Tab becomes visible 10 seconds later (still inside 5m cooldown) -> deferred online refresh schedules
    nowMs += 10_000;
    doc.setVisible(true);
    assert.equal(timers.activeIdleCount(), 1, 'returning visible after hidden online event must schedule deferred refresh');
    timers.flushIdleCallbacks();
    await Promise.resolve();
    assert.equal(probeCount, 2);

    // Online event while visible refreshes immediately
    nowMs += 5_000;
    win.triggerOnline();
    await Promise.resolve();
    assert.equal(probeCount, 3, 'visible tab should refresh immediately on online reconnect');

    dispose();
  });

  test('manual forced check executes immediately inside cooldown and resets cooldown timer on completion', async () => {
    let nowMs = 6_000_000;
    const doc = new FakeDocument(true);
    const win = new FakeWindow();
    const timers = createFakeTimers();
    let probeCount = 0;

    const controller = createHealthPollingController({
      doc,
      win,
      now: () => nowMs,
      setIntervalFn: timers.setIntervalFn,
      clearIntervalFn: timers.clearIntervalFn,
      requestIdleCallbackFn: timers.requestIdleCallbackFn,
      cancelIdleCallbackFn: timers.cancelIdleCallbackFn,
      onCheck: async () => {
        probeCount++;
      },
    });

    const dispose = controller.start();

    // Complete initial probe at t=0
    timers.flushIdleCallbacks();
    await Promise.resolve();
    assert.equal(probeCount, 1);
    assert.equal(controller.getLastCheckedAt(), 6_000_000);

    // 4 minutes later, manual forced check runs immediately inside cooldown and resets lastCheckedAt
    nowMs += 4 * 60 * 1000;
    await controller.triggerCheck({ force: true });
    assert.equal(probeCount, 2);
    assert.equal(controller.getLastCheckedAt(), nowMs);

    // 1 minute later (5m since initial, but only 1m since manual check): hide & return must skip automatic probe
    nowMs += 60 * 1000;
    doc.setVisible(false);
    doc.setVisible(true);
    assert.equal(timers.activeIdleCount(), 0, 'manual check must reset the 5-minute cooldown window');

    // Interval tick 1 minute after manual check schedules idle callback which also respects cooldown
    timers.tickIntervals();
    timers.flushIdleCallbacks();
    await Promise.resolve();
    assert.equal(probeCount, 2, 'automatic tick within 5m of manual check must be skipped');

    // Once 5m elapses after the manual check, automatic probe runs again
    nowMs += 4 * 60 * 1000;
    timers.tickIntervals();
    timers.flushIdleCallbacks();
    await Promise.resolve();
    assert.equal(probeCount, 3);

    dispose();
  });
});

describe('ConnectionHealthContext.tsx wiring regression checks', () => {
  test('ConnectionHealthContext uses createHealthPollingController and removes un-gated interval/online polling', () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), 'src/contexts/ConnectionHealthContext.tsx'),
      'utf8',
    );

    assert.match(
      source,
      /createHealthPollingController/,
      'ConnectionHealthContext must delegate polling to createHealthPollingController',
    );
    assert.match(
      source,
      /if\s*\(!hasConsumers\)\s*return;/,
      'ConnectionHealthContext must preserve consumer-aware arming (hasConsumers)',
    );
    assert.match(
      source,
      /lastCheckedAtRef\.current\s*=\s*Date\.now\(\)/,
      'Manual checkAllServices must update lastCheckedAtRef on completion',
    );
    assert.doesNotMatch(
      source,
      /setInterval\s*\(/,
      'ConnectionHealthContext must not retain an un-gated setInterval loop',
    );
    assert.doesNotMatch(
      source,
      /window\.addEventListener\(\s*['"]online['"]/,
      'ConnectionHealthContext must gate online reconnects via the polling controller rather than an un-gated window listener',
    );
  });
});
