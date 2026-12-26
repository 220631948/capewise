/**
 * ============================================================
 * FILE: src/contexts/__tests__/ConnectionHealthCoordinator.test.ts
 * PURPOSE:
 *   Deterministic unit and regression tests for the visibility-gated
 *   cross-tab health probe coordinator (`connectionHealthCoordinator.ts`)
 *   and its wiring into `ConnectionHealthContext.tsx`.
 *
 * RESPONSIBILITIES:
 *   - Verify hidden tabs issue zero automatic health probes
 *   - Verify initial idle deferral (`requestIdleCallback` 8000ms timeout
 *     and 4000ms `setTimeout` fallback) and complete handle cleanup on
 *     hide and dispose/unmount
 *   - Verify multi-tab coordination across 2+ visible tabs shares a single
 *     probe cycle per 5-minute window via BroadcastChannel and localStorage
 *   - Verify non-sensitive payload serialization and Date rehydration of
 *     `lastChecked` on sibling tabs
 *   - Verify expired/abandoned 15-second leases allow sibling takeover
 *   - Verify unconditional manual checks broadcast results to sibling tabs
 *   - Verify graceful fallback when BroadcastChannel and/or localStorage
 *     are unavailable or throw runtime errors
 *
 * ARCHITECTURE ROLE:
 *   Runs under `npm run test:health` and `npm run test:discover` using
 *   `node:test` with deterministic fake clocks, channels, storage, and DOM.
 *
 * KEY ELEMENTS:
 *   - FakeDocument, FakeWindow, FakeStorage, FakeBroadcastHub, FakeTimers
 *   - Serialization/rehydration tests, multi-tab simulation tests,
 *     lease expiry tests, fallback tests, and static wiring checks
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - ../connectionHealthCoordinator
 *
 * DATA FLOW:
 *   Input: synthetic visibility, storage, BroadcastChannel, and timer events
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created to verify visibility-gated polling and cross-tab
 *     BroadcastChannel + localStorage probe coordination.
 *
 * AI AGENT NOTES:
 *   - Keep tests fully deterministic with fake clocks and explicit cleanup.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  HEALTH_BROADCAST_CHANNEL_NAME,
  HEALTH_FALLBACK_DELAY_MS,
  HEALTH_IDLE_TIMEOUT_MS,
  HEALTH_LEASE_STORAGE_KEY,
  HEALTH_POLL_INTERVAL_MS,
  HEALTH_PROBE_LEASE_MS,
  HEALTH_SNAPSHOT_STORAGE_KEY,
  createConnectionHealthCoordinator,
  mergeHealthSnapshot,
  serializeServiceHealthList,
  type BroadcastChannelLike,
  type CoordinatedServiceHealth,
  type CoordinatorWindowLike,
  type StorageLike,
} from '../connectionHealthCoordinator';
import type { VisibilityDocumentLike } from '../authRefreshController';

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

  dispatch(type: string, eventInit: Record<string, unknown> = {}) {
    const set = this.listeners.get(type);
    if (!set) return;
    const event = { type, ...eventInit } as unknown as Event;
    for (const listener of [...set]) {
      if (typeof listener === 'function') {
        listener(event);
      } else {
        listener.handleEvent(event);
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

class FakeWindow extends FakeEventTarget implements CoordinatorWindowLike {
  localStorage?: StorageLike;

  constructor(storage?: StorageLike) {
    super();
    this.localStorage = storage;
  }

  dispatchStorageEvent(key: string | null, newValue: string | null) {
    this.dispatch('storage', { key, newValue });
  }
}

class FakeSharedStorage implements StorageLike {
  private data = new Map<string, string>();
  private subscribers = new Set<{ tabId: string; win: FakeWindow }>();
  private activeWriterTabId: string | null = null;

  registerWindow(tabId: string, win: FakeWindow) {
    this.subscribers.add({ tabId, win });
  }

  createScopedView(tabId: string): StorageLike {
    return {
      getItem: (key) => this.getItem(key),
      setItem: (key, value) => {
        this.activeWriterTabId = tabId;
        try {
          this.setItem(key, value);
        } finally {
          this.activeWriterTabId = null;
        }
      },
      removeItem: (key) => this.removeItem(key),
    };
  }

  getItem(key: string): string | null {
    return this.data.has(key) ? this.data.get(key)! : null;
  }

  setItem(key: string, value: string): void {
    this.data.set(key, value);
    // Notify sibling windows (just like browser `storage` events)
    for (const sub of this.subscribers) {
      if (sub.tabId !== this.activeWriterTabId) {
        sub.win.dispatchStorageEvent(key, value);
      }
    }
  }

  removeItem(key: string): void {
    this.data.delete(key);
  }
}

class FakeBroadcastHub {
  private channels = new Map<string, Set<FakeBroadcastChannel>>();
  public postedMessages: unknown[] = [];

  createCtor() {
    return createHubChannelCtor(this);
  }

  register(channel: FakeBroadcastChannel) {
    if (!this.channels.has(channel.name)) {
      this.channels.set(channel.name, new Set());
    }
    this.channels.get(channel.name)!.add(channel);
  }

  unregister(channel: FakeBroadcastChannel) {
    this.channels.get(channel.name)?.delete(channel);
  }

  broadcast(sender: FakeBroadcastChannel, message: unknown) {
    this.postedMessages.push(message);
    const peers = this.channels.get(sender.name);
    if (!peers) return;
    // Structured clone simulation via JSON roundtrip
    const cloned = JSON.parse(JSON.stringify(message));
    for (const peer of [...peers]) {
      if (peer !== sender) {
        peer.deliver(cloned);
      }
    }
  }

  openChannelCount(name = HEALTH_BROADCAST_CHANNEL_NAME): number {
    return this.channels.get(name)?.size ?? 0;
  }
}

class FakeBroadcastChannel implements BroadcastChannelLike {
  readonly name: string;
  private hub: FakeBroadcastHub;
  private listeners = new Set<(event: { data: unknown }) => void>();
  private closed = false;

  constructor(name: string, hub: FakeBroadcastHub) {
    this.name = name;
    this.hub = hub;
    hub.register(this);
  }

  postMessage(message: unknown) {
    if (this.closed) {
      throw new Error('Channel is closed');
    }
    this.hub.broadcast(this, message);
  }

  addEventListener(_type: 'message', listener: (event: { data: unknown }) => void) {
    this.listeners.add(listener);
  }

  removeEventListener(_type: 'message', listener: (event: { data: unknown }) => void) {
    this.listeners.delete(listener);
  }

  deliver(data: unknown) {
    if (this.closed) return;
    for (const listener of [...this.listeners]) {
      listener({ data });
    }
  }

  close() {
    this.closed = true;
    this.listeners.clear();
    this.hub.unregister(this);
  }
}

function createHubChannelCtor(hub: FakeBroadcastHub) {
  return class HubChannel extends FakeBroadcastChannel {
    constructor(name: string) {
      super(name, hub);
    }
  };
}

function createFakeTimers() {
  let nextId = 1;
  const idleCallbacks = new Map<number, { cb: () => void; timeout?: number }>();
  const timeouts = new Map<number, { cb: () => void; ms: number }>();
  const intervals = new Map<number, { cb: () => void; ms: number }>();

  return {
    requestIdleCallbackFn: (cb: () => void, opts?: { timeout?: number }) => {
      const id = nextId++;
      idleCallbacks.set(id, { cb, timeout: opts?.timeout });
      return id;
    },
    cancelIdleCallbackFn: (id: number) => {
      idleCallbacks.delete(id);
    },
    setTimeoutFn: (cb: () => void, ms: number) => {
      const id = nextId++;
      timeouts.set(id, { cb, ms });
      return id as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimeoutFn: (id: ReturnType<typeof setTimeout>) => {
      timeouts.delete(id as unknown as number);
    },
    setIntervalFn: (cb: () => void, ms: number) => {
      const id = nextId++;
      intervals.set(id, { cb, ms });
      return id as unknown as ReturnType<typeof setInterval>;
    },
    clearIntervalFn: (id: ReturnType<typeof setInterval>) => {
      intervals.delete(id as unknown as number);
    },
    pendingIdleCount: () => idleCallbacks.size,
    pendingTimeoutCount: () => timeouts.size,
    activeIntervalCount: () => intervals.size,
    getIdleTimeouts: () => [...idleCallbacks.values()].map((entry) => entry.timeout),
    getTimeoutDelays: () => [...timeouts.values()].map((entry) => entry.ms),
    getIntervalDelays: () => [...intervals.values()].map((entry) => entry.ms),
    flushIdle: () => {
      for (const [id, entry] of [...idleCallbacks.entries()]) {
        idleCallbacks.delete(id);
        entry.cb();
      }
    },
    flushTimeouts: () => {
      for (const [id, entry] of [...timeouts.entries()]) {
        timeouts.delete(id);
        entry.cb();
      }
    },
    tickIntervals: () => {
      for (const entry of [...intervals.values()]) {
        entry.cb();
      }
    },
  };
}

function makeBaseServices(): CoordinatedServiceHealth[] {
  return [
    {
      id: 'firestore',
      name: 'Firebase Database',
      endpoint: 'Firestore',
      status: 'operational',
      lastChecked: null,
    },
    {
      id: 'cct-parcels',
      name: 'CCT Cadastral Parcels (Open Data)',
      endpoint: 'https://gis.capetown.gov.za/parcels?f=json',
      status: 'operational',
      lastChecked: null,
    },
    {
      id: 'cct-zoning',
      name: 'CCT Zoning Base (Open Data)',
      endpoint: 'https://gis.capetown.gov.za/zoning?f=json',
      status: 'operational',
      lastChecked: null,
    },
    {
      id: 'open-basemap',
      name: 'Open MapGL Tile Services',
      endpoint: '/api/health',
      status: 'operational',
      lastChecked: null,
    },
  ];
}

function makeProbeResult(timestampMs: number): CoordinatedServiceHealth[] {
  const checkedAt = new Date(timestampMs);
  return [
    {
      id: 'firestore',
      name: 'Firebase Database',
      endpoint: 'Firestore',
      status: 'operational',
      lastChecked: checkedAt,
    },
    {
      id: 'cct-parcels',
      name: 'CCT Cadastral Parcels (Open Data)',
      endpoint: 'https://gis.capetown.gov.za/parcels?f=json',
      status: 'degraded',
      lastChecked: checkedAt,
      httpCode: 200,
      errorMessage: 'CoCT EGISViewer 499: Token Required',
    },
    {
      id: 'cct-zoning',
      name: 'CCT Zoning Base (Open Data)',
      endpoint: 'https://gis.capetown.gov.za/zoning?f=json',
      status: 'operational',
      lastChecked: checkedAt,
      httpCode: 200,
    },
    {
      id: 'open-basemap',
      name: 'Open MapGL Tile Services',
      endpoint: '/api/health',
      status: 'offline',
      lastChecked: checkedAt,
      httpCode: 503,
      errorMessage: 'HTTP 503',
    },
  ];
}

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe('serializeServiceHealthList & mergeHealthSnapshot', () => {
  test('serializes only non-sensitive fields and rehydrates lastChecked ISO strings to Date instances', () => {
    const probed = makeProbeResult(1_760_000_000_000);
    const serialized = serializeServiceHealthList(probed);

    assert.equal(serialized.length, 4);
    for (const entry of serialized) {
      const keys = Object.keys(entry);
      assert.equal(keys.includes('name'), false, 'must not serialize service name');
      assert.equal(keys.includes('endpoint'), false, 'must not serialize service endpoint');
      assert.equal(typeof entry.id, 'string');
      assert.equal(typeof entry.status, 'string');
      assert.equal(typeof entry.lastChecked, 'string');
    }

    const base = makeBaseServices();
    const merged = mergeHealthSnapshot(base, serialized);

    assert.equal(merged.length, 4);
    assert.equal(merged[0].name, 'Firebase Database');
    assert.equal(merged[0].endpoint, 'Firestore');
    assert.equal(merged[0].status, 'operational');
    assert.ok(merged[0].lastChecked instanceof Date);
    assert.equal(merged[0].lastChecked.getTime(), 1_760_000_000_000);

    assert.equal(merged[1].status, 'degraded');
    assert.equal(merged[1].httpCode, 200);
    assert.equal(merged[1].errorMessage, 'CoCT EGISViewer 499: Token Required');
    assert.ok(merged[1].lastChecked instanceof Date);

    assert.equal(merged[3].status, 'offline');
    assert.equal(merged[3].httpCode, 503);
    assert.equal(merged[3].errorMessage, 'HTTP 503');
  });
});

describe('createConnectionHealthCoordinator — visibility gating and timer cleanup', () => {
  test('hidden tabs issue zero automatic health probes and start no timers', async () => {
    let nowMs = 1_760_000_000_000;
    const doc = new FakeDocument(false);
    const storage = new FakeSharedStorage();
    const win = new FakeWindow(storage);
    const timers = createFakeTimers();
    let probeCount = 0;

    const coordinator = createConnectionHealthCoordinator({
      tabId: 'tab-hidden',
      doc,
      win,
      storage,
      BroadcastChannelCtor: null,
      now: () => nowMs,
      ...timers,
      runProbe: async () => {
        probeCount++;
        return makeProbeResult(nowMs);
      },
      onRemoteSnapshot: () => {},
    });

    const dispose = coordinator.start();

    assert.equal(timers.pendingIdleCount(), 0);
    assert.equal(timers.pendingTimeoutCount(), 0);
    assert.equal(timers.activeIntervalCount(), 0);

    for (let i = 0; i < 12; i++) {
      nowMs += HEALTH_POLL_INTERVAL_MS;
      const ran = await coordinator.triggerAutomaticCheck();
      assert.equal(ran, false);
    }

    assert.equal(probeCount, 0, 'hidden tab must issue zero automatic probes');
    dispose();
  });

  test('preserves requestIdleCallback (8000ms) and setTimeout (4000ms) fallback and cancels every handle on hide/dispose', async () => {
    const nowMs = 1_760_000_000_000;
    const doc = new FakeDocument(true);
    const storage = new FakeSharedStorage();
    const win = new FakeWindow(storage);
    const hub = new FakeBroadcastHub();
    const timers = createFakeTimers();
    let probeCount = 0;

    // 1. requestIdleCallback path
    const coordIdle = createConnectionHealthCoordinator({
      tabId: 'tab-idle',
      doc,
      win,
      storage,
      BroadcastChannelCtor: hub.createCtor(),
      now: () => nowMs,
      ...timers,
      runProbe: async () => {
        probeCount++;
        return makeProbeResult(nowMs);
      },
      onRemoteSnapshot: () => {},
    });

    const disposeIdle = coordIdle.start();
    assert.deepEqual(timers.getIdleTimeouts(), [HEALTH_IDLE_TIMEOUT_MS]);
    assert.deepEqual(timers.getIntervalDelays(), [HEALTH_POLL_INTERVAL_MS]);
    assert.equal(timers.pendingIdleCount(), 1);
    assert.equal(timers.activeIntervalCount(), 1);

    // Interval tick replaces previous idle handle rather than leaking it
    timers.tickIntervals();
    assert.equal(timers.pendingIdleCount(), 1, 'interval tick must replace previous idle handle');

    // Hiding tab cancels both pending idle handle and interval
    doc.setVisible(false);
    assert.equal(timers.pendingIdleCount(), 0);
    assert.equal(timers.activeIntervalCount(), 0);

    // Becoming visible again re-arms interval + idle handle
    doc.setVisible(true);
    assert.equal(timers.pendingIdleCount(), 1);
    assert.equal(timers.activeIntervalCount(), 1);

    // Disposing cancels all timers, listeners, and closes BroadcastChannel
    disposeIdle();
    assert.equal(timers.pendingIdleCount(), 0);
    assert.equal(timers.activeIntervalCount(), 0);
    assert.equal(doc.listenerCount('visibilitychange'), 0);
    assert.equal(win.listenerCount('storage'), 0);
    assert.equal(hub.openChannelCount(), 0);
    assert.equal(probeCount, 0);

    // 2. setTimeout 4000ms fallback path when requestIdleCallback is unavailable
    const timersFallback = createFakeTimers();
    const coordTimeout = createConnectionHealthCoordinator({
      tabId: 'tab-timeout',
      doc,
      win,
      storage,
      BroadcastChannelCtor: null,
      now: () => nowMs,
      requestIdleCallbackFn: null,
      cancelIdleCallbackFn: null,
      setTimeoutFn: timersFallback.setTimeoutFn,
      clearTimeoutFn: timersFallback.clearTimeoutFn,
      setIntervalFn: timersFallback.setIntervalFn,
      clearIntervalFn: timersFallback.clearIntervalFn,
      runProbe: async () => {
        probeCount++;
        return makeProbeResult(nowMs);
      },
      onRemoteSnapshot: () => {},
    });

    const disposeTimeout = coordTimeout.start();
    assert.deepEqual(timersFallback.getTimeoutDelays(), [HEALTH_FALLBACK_DELAY_MS]);
    assert.equal(timersFallback.pendingTimeoutCount(), 1);

    // Interval tick schedules another timeout and cancels prior handle
    timersFallback.tickIntervals();
    assert.equal(timersFallback.pendingTimeoutCount(), 1);

    disposeTimeout();
    assert.equal(timersFallback.pendingTimeoutCount(), 0);
    assert.equal(timersFallback.activeIntervalCount(), 0);
    assert.equal(probeCount, 0);
  });
});

describe('createConnectionHealthCoordinator — multi-tab BroadcastChannel & localStorage coordination', () => {
  test('two visible tabs share one probe cycle per 5-minute window and sibling receives valid Date lastChecked', async () => {
    let nowMs = 1_760_000_000_000;
    const sharedStorage = new FakeSharedStorage();
    const hub = new FakeBroadcastHub();
    const ChannelCtor = hub.createCtor();

    const docA = new FakeDocument(true);
    const winA = new FakeWindow(sharedStorage.createScopedView('tab-A'));
    sharedStorage.registerWindow('tab-A', winA);
    const timersA = createFakeTimers();
    let servicesA = makeBaseServices();
    let probesA = 0;

    const docB = new FakeDocument(true);
    const winB = new FakeWindow(sharedStorage.createScopedView('tab-B'));
    sharedStorage.registerWindow('tab-B', winB);
    const timersB = createFakeTimers();
    let servicesB = makeBaseServices();
    let probesB = 0;

    const coordA = createConnectionHealthCoordinator({
      tabId: 'tab-A',
      doc: docA,
      win: winA,
      storage: sharedStorage.createScopedView('tab-A'),
      BroadcastChannelCtor: ChannelCtor,
      now: () => nowMs,
      ...timersA,
      runProbe: async () => {
        probesA++;
        const next = makeProbeResult(nowMs);
        servicesA = next;
        return next;
      },
      onRemoteSnapshot: (incoming) => {
        servicesA = mergeHealthSnapshot(servicesA, incoming);
      },
    });

    const coordB = createConnectionHealthCoordinator({
      tabId: 'tab-B',
      doc: docB,
      win: winB,
      storage: sharedStorage.createScopedView('tab-B'),
      BroadcastChannelCtor: ChannelCtor,
      now: () => nowMs,
      ...timersB,
      runProbe: async () => {
        probesB++;
        const next = makeProbeResult(nowMs);
        servicesB = next;
        return next;
      },
      onRemoteSnapshot: (incoming) => {
        servicesB = mergeHealthSnapshot(servicesB, incoming);
      },
    });

    const disposeA = coordA.start();
    const disposeB = coordB.start();

    // Tab A's idle callback runs first
    timersA.flushIdle();
    await flushMicrotasks();

    // Tab B's idle callback runs shortly after -> must skip due to 5-min cooldown
    nowMs += 500;
    timersB.flushIdle();
    await flushMicrotasks();

    assert.equal(probesA + probesB, 1, 'only one tab may probe per 5-minute window');
    assert.equal(probesA, 1);
    assert.equal(probesB, 0);

    // Tab B received rehydrated ServiceHealth[] with valid Date instances
    assert.equal(servicesB[1].status, 'degraded');
    assert.equal(servicesB[3].status, 'offline');
    assert.ok(servicesB[0].lastChecked instanceof Date);
    assert.equal(servicesB[0].lastChecked.getTime(), 1_760_000_000_000);
    assert.equal(servicesB[1].endpoint, 'https://gis.capetown.gov.za/parcels?f=json');

    // Verify stored snapshot has only non-sensitive fields
    const rawSnapshot = JSON.parse(sharedStorage.getItem(HEALTH_SNAPSHOT_STORAGE_KEY)!);
    for (const s of rawSnapshot.services) {
      assert.equal('endpoint' in s, false);
      assert.equal('name' in s, false);
    }

    // Advance 5 minutes: both tabs tick -> only one probes again
    nowMs += HEALTH_POLL_INTERVAL_MS;
    timersB.tickIntervals();
    timersA.tickIntervals();
    timersB.flushIdle();
    await flushMicrotasks();
    timersA.flushIdle();
    await flushMicrotasks();

    assert.equal(probesA + probesB, 2, 'second 5-minute cycle executes exactly one probe');
    assert.equal(probesB, 1);
    assert.equal(probesA, 1);
    assert.ok(servicesA[0].lastChecked instanceof Date);
    assert.equal(servicesA[0].lastChecked.getTime(), nowMs);

    disposeA();
    disposeB();
  });

  test('background tab receives passive updates and skips redundant probe when returning to visible', async () => {
    let nowMs = 1_760_000_000_000;
    const sharedStorage = new FakeSharedStorage();
    const hub = new FakeBroadcastHub();
    const ChannelCtor = hub.createCtor();

    const docVisible = new FakeDocument(true);
    const winVisible = new FakeWindow(sharedStorage.createScopedView('tab-visible'));
    sharedStorage.registerWindow('tab-visible', winVisible);
    const timersVisible = createFakeTimers();
    let visibleProbes = 0;

    const docBg = new FakeDocument(false);
    const winBg = new FakeWindow(sharedStorage.createScopedView('tab-bg'));
    sharedStorage.registerWindow('tab-bg', winBg);
    const timersBg = createFakeTimers();
    let bgServices = makeBaseServices();
    let bgProbes = 0;

    const coordVisible = createConnectionHealthCoordinator({
      tabId: 'tab-visible',
      doc: docVisible,
      win: winVisible,
      storage: sharedStorage.createScopedView('tab-visible'),
      BroadcastChannelCtor: ChannelCtor,
      now: () => nowMs,
      ...timersVisible,
      runProbe: async () => {
        visibleProbes++;
        return makeProbeResult(nowMs);
      },
      onRemoteSnapshot: () => {},
    });

    const coordBg = createConnectionHealthCoordinator({
      tabId: 'tab-bg',
      doc: docBg,
      win: winBg,
      storage: sharedStorage.createScopedView('tab-bg'),
      BroadcastChannelCtor: ChannelCtor,
      now: () => nowMs,
      ...timersBg,
      runProbe: async () => {
        bgProbes++;
        return makeProbeResult(nowMs);
      },
      onRemoteSnapshot: (incoming) => {
        bgServices = mergeHealthSnapshot(bgServices, incoming);
      },
    });

    const disposeVisible = coordVisible.start();
    const disposeBg = coordBg.start();

    timersVisible.flushIdle();
    await flushMicrotasks();

    assert.equal(visibleProbes, 1);
    assert.equal(bgProbes, 0);
    assert.equal(bgServices[3].status, 'offline');
    assert.ok(bgServices[3].lastChecked instanceof Date);

    // User switches to the background tab 60 seconds later -> fresh state, no redundant probe
    nowMs += 60_000;
    docBg.setVisible(true);
    timersBg.flushIdle();
    await flushMicrotasks();

    assert.equal(bgProbes, 0, 'returning tab must skip probe when sibling probed within cooldown');
    assert.equal(timersBg.activeIntervalCount(), 1, 'returning visible tab starts periodic interval');

    disposeVisible();
    disposeBg();
  });

  test('storage event delivers updates to sibling tab when BroadcastChannel is unavailable', async () => {
    const nowMs = 1_760_000_000_000;
    const sharedStorage = new FakeSharedStorage();

    const docA = new FakeDocument(true);
    const winA = new FakeWindow(sharedStorage.createScopedView('tab-A'));
    sharedStorage.registerWindow('tab-A', winA);
    const timersA = createFakeTimers();

    const docB = new FakeDocument(false);
    const winB = new FakeWindow(sharedStorage.createScopedView('tab-B'));
    sharedStorage.registerWindow('tab-B', winB);
    const timersB = createFakeTimers();
    let servicesB = makeBaseServices();

    const coordA = createConnectionHealthCoordinator({
      tabId: 'tab-A',
      doc: docA,
      win: winA,
      storage: sharedStorage.createScopedView('tab-A'),
      BroadcastChannelCtor: null,
      now: () => nowMs,
      ...timersA,
      runProbe: async () => makeProbeResult(nowMs),
      onRemoteSnapshot: () => {},
    });

    const coordB = createConnectionHealthCoordinator({
      tabId: 'tab-B',
      doc: docB,
      win: winB,
      storage: sharedStorage.createScopedView('tab-B'),
      BroadcastChannelCtor: null,
      now: () => nowMs,
      ...timersB,
      runProbe: async () => makeProbeResult(nowMs),
      onRemoteSnapshot: (incoming) => {
        servicesB = mergeHealthSnapshot(servicesB, incoming);
      },
    });

    const disposeA = coordA.start();
    const disposeB = coordB.start();

    timersA.flushIdle();
    await flushMicrotasks();

    assert.equal(servicesB[1].status, 'degraded');
    assert.ok(servicesB[1].lastChecked instanceof Date);
    assert.equal(servicesB[1].lastChecked.getTime(), nowMs);

    disposeA();
    disposeB();
  });

  test('active lease prevents concurrent sibling probe; expired/abandoned lease allows takeover', async () => {
    let nowMs = 1_760_000_000_000;
    const sharedStorage = new FakeSharedStorage();

    // Simulate a crashed tab that left an unexpired lease in localStorage
    sharedStorage.setItem(
      HEALTH_LEASE_STORAGE_KEY,
      JSON.stringify({ ownerId: 'crashed-tab', expiresAt: nowMs + HEALTH_PROBE_LEASE_MS }),
    );

    const docB = new FakeDocument(true);
    const winB = new FakeWindow(sharedStorage.createScopedView('tab-B'));
    const timersB = createFakeTimers();
    let probesB = 0;

    const coordB = createConnectionHealthCoordinator({
      tabId: 'tab-B',
      doc: docB,
      win: winB,
      storage: sharedStorage.createScopedView('tab-B'),
      BroadcastChannelCtor: null,
      now: () => nowMs,
      ...timersB,
      runProbe: async () => {
        probesB++;
        return makeProbeResult(nowMs);
      },
      onRemoteSnapshot: () => {},
    });

    const disposeB = coordB.start();

    // While lease is still unexpired (after 5s), Tab B skips probing
    nowMs += 5_000;
    const ranWhileLocked = await coordB.triggerAutomaticCheck();
    assert.equal(ranWhileLocked, false);
    assert.equal(probesB, 0);

    // Once the 15-second lease expires, Tab B takes over cleanly without stalling
    nowMs += HEALTH_PROBE_LEASE_MS;
    const ranAfterExpiry = await coordB.triggerAutomaticCheck();
    assert.equal(ranAfterExpiry, true);
    assert.equal(probesB, 1);

    // Lease is released cleanly after completion
    assert.equal(sharedStorage.getItem(HEALTH_LEASE_STORAGE_KEY), null);

    disposeB();
  });

  test('manual checkAllServices runs unconditionally and broadcasts results to sibling tabs', async () => {
    let nowMs = 1_760_000_000_000;
    const sharedStorage = new FakeSharedStorage();
    const hub = new FakeBroadcastHub();
    const ChannelCtor = hub.createCtor();

    const docA = new FakeDocument(true);
    const winA = new FakeWindow(sharedStorage.createScopedView('tab-A'));
    sharedStorage.registerWindow('tab-A', winA);
    const timersA = createFakeTimers();
    let probesA = 0;

    const docB = new FakeDocument(true);
    const winB = new FakeWindow(sharedStorage.createScopedView('tab-B'));
    sharedStorage.registerWindow('tab-B', winB);
    const timersB = createFakeTimers();
    let servicesB = makeBaseServices();

    const coordA = createConnectionHealthCoordinator({
      tabId: 'tab-A',
      doc: docA,
      win: winA,
      storage: sharedStorage.createScopedView('tab-A'),
      BroadcastChannelCtor: ChannelCtor,
      now: () => nowMs,
      ...timersA,
      runProbe: async () => {
        probesA++;
        return makeProbeResult(nowMs);
      },
      onRemoteSnapshot: () => {},
    });

    const coordB = createConnectionHealthCoordinator({
      tabId: 'tab-B',
      doc: docB,
      win: winB,
      storage: sharedStorage.createScopedView('tab-B'),
      BroadcastChannelCtor: ChannelCtor,
      now: () => nowMs,
      ...timersB,
      runProbe: async () => makeProbeResult(nowMs),
      onRemoteSnapshot: (incoming) => {
        servicesB = mergeHealthSnapshot(servicesB, incoming);
      },
    });

    const disposeA = coordA.start();
    const disposeB = coordB.start();

    // First automatic probe
    timersA.flushIdle();
    await flushMicrotasks();
    assert.equal(probesA, 1);

    // 10 seconds later (well inside 5-minute cooldown): manual retry runs unconditionally
    nowMs += 10_000;
    await coordA.runManualCheck();

    assert.equal(probesA, 2, 'manual check must bypass 5-minute cooldown');
    assert.ok(servicesB[0].lastChecked instanceof Date);
    assert.equal(servicesB[0].lastChecked.getTime(), nowMs, 'sibling tab must receive manual check broadcast');

    disposeA();
    disposeB();
  });
});

describe('createConnectionHealthCoordinator — graceful fallback in restricted contexts', () => {
  test('falls back to per-tab visibility-gated polling when BroadcastChannel and localStorage throw', async () => {
    let nowMs = 1_760_000_000_000;
    const doc = new FakeDocument(true);
    const throwingStorage: StorageLike = {
      getItem: () => {
        throw new Error('SecurityError: storage denied');
      },
      setItem: () => {
        throw new Error('QuotaExceededError: storage denied');
      },
      removeItem: () => {
        throw new Error('SecurityError: storage denied');
      },
    };
    const ThrowingBroadcastChannel = class {
      constructor() {
        throw new Error('SecurityError: BroadcastChannel unavailable');
      }
    } as unknown as new (name: string) => BroadcastChannelLike;

    const win = new FakeWindow(throwingStorage);
    const timers = createFakeTimers();
    let probeCount = 0;

    const coordinator = createConnectionHealthCoordinator({
      tabId: 'tab-restricted',
      doc,
      win,
      storage: throwingStorage,
      BroadcastChannelCtor: ThrowingBroadcastChannel,
      now: () => nowMs,
      ...timers,
      runProbe: async () => {
        probeCount++;
        return makeProbeResult(nowMs);
      },
      onRemoteSnapshot: () => {},
    });

    const dispose = coordinator.start();

    // Initial visible idle check runs without throwing
    timers.flushIdle();
    await flushMicrotasks();
    assert.equal(probeCount, 1);

    // Local cooldown prevents immediate re-probe
    nowMs += 60_000;
    const skipped = await coordinator.triggerAutomaticCheck();
    assert.equal(skipped, false);
    assert.equal(probeCount, 1);

    // Hiding stops polling; hidden trigger does nothing
    doc.setVisible(false);
    nowMs += HEALTH_POLL_INTERVAL_MS;
    const hiddenRun = await coordinator.triggerAutomaticCheck();
    assert.equal(hiddenRun, false);
    assert.equal(probeCount, 1);

    // Becoming visible after 5 minutes triggers next per-tab probe cleanly
    doc.setVisible(true);
    timers.flushIdle();
    await flushMicrotasks();
    assert.equal(probeCount, 2);

    dispose();
  });
});

describe('ConnectionHealthContext.tsx wiring regression checks', () => {
  test('uses createConnectionHealthCoordinator and removes unguarded setInterval polling', () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), 'src/contexts/ConnectionHealthContext.tsx'),
      'utf8',
    );
    assert.match(source, /createConnectionHealthCoordinator/);
    assert.match(source, /mergeHealthSnapshot/);
    assert.match(source, /if\s*\(!hasConsumers\)/);
    assert.doesNotMatch(source, /setInterval\s*\(/, 'ConnectionHealthContext must delegate intervals to coordinator');
  });
});
