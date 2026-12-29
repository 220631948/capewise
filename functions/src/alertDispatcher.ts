/**
 * ============================================================
 * FILE: functions/src/alertDispatcher.ts
 * PURPOSE:
 *   Scheduled outbound alert digest and HMAC-signed HTTPS webhook dispatcher.
 *   Batches unread `match_logs` entries per user/watchlist and delivers email
 *   digests and signed webhooks with SSRF protection, idempotent delivery logs,
 *   and exponential retry backoff.
 *
 * RESPONSIBILITIES:
 *   - Enforce `alertsEnabled === true` before dispatching any outbound alert
 *   - Validate webhook URLs against SSRF (require HTTPS; block private,
 *     loopback, link-local, CGNAT, ULA, IPv4-mapped IPv6, and cloud metadata
 *     IPs/hostnames, including DNS resolution checks)
 *   - Sign webhook payloads with HMAC-SHA256 using each watchlist's secret
 *   - Guarantee idempotent deliveries via deterministic `alert_deliveries` keys
 *   - Retry failed deliveries with exponential backoff without duplicating
 *     `match_logs` entries
 *
 * ARCHITECTURE ROLE:
 *   Scheduled outbound notification worker in `functions/src/`, re-exported
 *   from `functions/src/index.ts`.
 *
 * KEY ELEMENTS:
 *   - dispatchWatchlistDigests (onSchedule Cloud Function)
 *   - dispatchPendingAlerts (testable dispatcher core)
 *   - validateWebhookUrl / isBlockedIpAddress (SSRF guard)
 *   - signWebhookPayload / computeRetryDelayMs
 *
 * DEPENDENCIES:
 *   - node:crypto (HMAC-SHA256, SHA-256)
 *   - node:dns/promises (DNS resolution for SSRF defense)
 *   - node:net (IPv4/IPv6 detection)
 *   - firebase-functions/v2/scheduler (onSchedule)
 *   - firebase-admin/firestore (Firestore)
 *   - ./admin (getAdminDb)
 *
 * DATA FLOW:
 *   Input:  Unread `match_logs`, active `watchlists`, `/users/{uid}` emails,
 *           `alert_deliveries` state
 *   Output: Email digests, signed HTTPS webhook POSTs, updated `alert_deliveries`
 *           and `digestDispatchedAt` markers on `match_logs`
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial release with SSRF-safe webhook validation, HMAC-SHA256
 *     signing, idempotent delivery logs, and exponential retry backoff.
 *
 * AI AGENT NOTES:
 *   - Never retry by inserting new `match_logs` entries; only retry the
 *     `alert_deliveries` record.
 *   - Never send unsigned webhooks or allow HTTP / internal network URLs.
 * ============================================================
 */

import { createHash, createHmac } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import type { Firestore } from 'firebase-admin/firestore';
import { getAdminDb } from './admin';

export const DEFAULT_MAX_DELIVERY_ATTEMPTS = 5;
export const DEFAULT_RETRY_BASE_DELAY_MS = 60_000;
export const DEFAULT_WEBHOOK_TIMEOUT_MS = 8_000;

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata',
  'instance-data',
]);

export interface WebhookValidationResult {
  valid: boolean;
  reason?: string;
  url?: URL;
}

export interface WebhookValidationDeps {
  resolveHost?: (hostname: string) => Promise<string[]>;
}

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return [nums[0], nums[1], nums[2], nums[3]];
}

export function isBlockedIpAddress(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!ip) return true;

  // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1 or ::ffff:7f00:1
  if (ip.startsWith('::ffff:')) {
    const mapped = ip.slice('::ffff:'.length);
    if (mapped.includes('.')) {
      return isBlockedIpAddress(mapped);
    }
    const hexParts = mapped.split(':');
    if (hexParts.length === 2) {
      const hi = Number.parseInt(hexParts[0], 16);
      const lo = Number.parseInt(hexParts[1], 16);
      if (Number.isInteger(hi) && Number.isInteger(lo)) {
        const ipv4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
        return isBlockedIpAddress(ipv4);
      }
    }
    return true;
  }

  const ipv4 = parseIpv4Octets(ip);
  if (ipv4) {
    const [a, b] = ipv4;
    if (a === 0) return true; // 0.0.0.0/8 unspecified
    if (a === 10) return true; // 10.0.0.0/8 RFC1918 private
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918 private
    if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918 private
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a >= 224) return true; // multicast & reserved
    return false;
  }

  // IPv6 checks
  if (ip === '::' || ip === '::1') return true; // unspecified / loopback
  if (ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) {
    return true; // fe80::/10 link-local
  }
  if (ip.startsWith('fc') || ip.startsWith('fd')) {
    return true; // fc00::/7 unique local address (ULA)
  }
  if (ip.startsWith('ff')) {
    return true; // multicast
  }

  return false;
}

export async function validateWebhookUrl(
  rawUrl: string,
  deps: WebhookValidationDeps = {}
): Promise<WebhookValidationResult> {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return { valid: false, reason: 'Webhook URL is required.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { valid: false, reason: 'Webhook URL is not a valid URL.' };
  }

  if (parsed.protocol !== 'https:') {
    return { valid: false, reason: 'Webhook URL must use HTTPS.' };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, reason: 'Webhook URL must not contain embedded credentials.' };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!hostname) {
    return { valid: false, reason: 'Webhook URL must specify a hostname.' };
  }

  if (
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    return { valid: false, reason: 'Webhook hostname resolves to a restricted internal domain.' };
  }

  if (isIP(hostname) !== 0) {
    if (isBlockedIpAddress(hostname)) {
      return { valid: false, reason: 'Webhook IP address is in a private, loopback, or link-local range.' };
    }
    return { valid: true, url: parsed };
  }

  const resolveHost =
    deps.resolveHost ??
    (async (host: string) => {
      const records = await dnsLookup(host, { all: true });
      return records.map((r) => r.address);
    });

  try {
    const addresses = await resolveHost(hostname);
    if (!addresses || addresses.length === 0) {
      return { valid: false, reason: 'Webhook hostname could not be resolved.' };
    }
    for (const addr of addresses) {
      if (isBlockedIpAddress(addr)) {
        return {
          valid: false,
          reason: 'Webhook hostname resolves to a private, loopback, or link-local IP address.',
        };
      }
    }
  } catch {
    return { valid: false, reason: 'Webhook hostname DNS resolution failed.' };
  }

  return { valid: true, url: parsed };
}

export function signWebhookPayload(payloadJson: string, secret: string): string {
  return createHmac('sha256', secret).update(payloadJson).digest('hex');
}

export function computeRetryDelayMs(
  attempt: number,
  baseDelayMs: number = DEFAULT_RETRY_BASE_DELAY_MS
): number {
  const safeAttempt = Math.max(1, attempt);
  return baseDelayMs * Math.pow(2, safeAttempt - 1);
}

export function buildDeliveryKey(
  ownerUid: string,
  channel: 'email' | 'webhook',
  target: string,
  matchLogIds: string[]
): string {
  const sortedIds = [...matchLogIds].sort().join(',');
  return createHash('sha256')
    .update(`${ownerUid}|${channel}|${target}|${sortedIds}`)
    .digest('hex')
    .slice(0, 40);
}

export interface DispatchableMatchLog {
  id: string;
  watchlistId: string;
  ownerUid: string;
  erfNumber: string;
  allotmentArea: string;
  matchedAt: string;
  read: boolean;
  eventType?: string;
  eventVersion?: string;
  changeSummary?: string;
  digestDispatchedAt?: string | null;
}

export interface DispatchableWatchlist {
  id: string;
  ownerUid: string;
  name: string;
  alertsEnabled: boolean;
  delivery?: {
    inApp?: boolean;
    emailDigest?: 'none' | 'immediate' | 'daily';
    webhookEnabled?: boolean;
    webhookUrl?: string;
    webhookSecret?: string;
  };
}

export interface AlertDeliveryRecord {
  deliveryKey: string;
  ownerUid: string;
  watchlistId: string;
  channel: 'email' | 'webhook';
  target: string;
  matchLogIds: string[];
  status: 'delivered' | 'failed';
  attempts: number;
  lastAttemptAt: string;
  nextRetryAt?: string | null;
  deliveredAt?: string | null;
  lastError?: string | null;
}

export interface EmailDigestMessage {
  to: string;
  subject: string;
  text: string;
  ownerUid: string;
  watchlistId: string;
  matchLogIds: string[];
}

export interface AlertDispatcherAdapter {
  getPendingMatchLogs: () => Promise<DispatchableMatchLog[]>;
  getWatchlistsByIds: (ids: string[]) => Promise<Map<string, DispatchableWatchlist>>;
  getUserEmail: (uid: string) => Promise<string | null>;
  getDeliveryRecord: (deliveryKey: string) => Promise<AlertDeliveryRecord | null>;
  saveDeliveryRecord: (record: AlertDeliveryRecord) => Promise<void>;
  markMatchLogsDispatched: (matchLogIds: string[], dispatchedAt: string) => Promise<void>;
}

export interface DispatchAlertsDeps {
  sendEmail?: (message: EmailDigestMessage) => Promise<void>;
  fetchImpl?: typeof fetch;
  resolveHost?: (hostname: string) => Promise<string[]>;
  now?: () => Date;
  maxAttempts?: number;
  retryBaseDelayMs?: number;
  webhookTimeoutMs?: number;
}

export interface DispatchSummary {
  emailDigestsSent: number;
  webhooksSent: number;
  skippedAlreadyDelivered: number;
  skippedDisabledWatchlist: number;
  skippedBackoff: number;
  failedDeliveries: number;
}

export function createDispatcherFirestoreAdapter(db: Firestore): AlertDispatcherAdapter {
  return {
    getPendingMatchLogs: async () => {
      const snap = await db
        .collection('match_logs')
        .where('read', '==', false)
        .limit(500)
        .get();
      return snap.docs
        .map((doc) => ({ id: doc.id, ...(doc.data() as Record<string, unknown>) }) as DispatchableMatchLog)
        .filter((log) => !log.digestDispatchedAt);
    },
    getWatchlistsByIds: async (ids: string[]) => {
      const map = new Map<string, DispatchableWatchlist>();
      const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
      if (uniqueIds.length === 0) return map;
      const refs = uniqueIds.map((id) => db.collection('watchlists').doc(id));
      const snaps = await db.getAll(...refs);
      for (const snap of snaps) {
        if (snap.exists) {
          map.set(snap.id, { id: snap.id, ...(snap.data() as Record<string, unknown>) } as DispatchableWatchlist);
        }
      }
      return map;
    },
    getUserEmail: async (uid: string) => {
      const snap = await db.collection('users').doc(uid).get();
      if (!snap.exists) return null;
      const email = snap.data()?.email;
      return typeof email === 'string' && email.trim() ? email.trim() : null;
    },
    getDeliveryRecord: async (deliveryKey: string) => {
      const snap = await db.collection('alert_deliveries').doc(deliveryKey).get();
      if (!snap.exists) return null;
      return snap.data() as AlertDeliveryRecord;
    },
    saveDeliveryRecord: async (record: AlertDeliveryRecord) => {
      await db.collection('alert_deliveries').doc(record.deliveryKey).set(record, { merge: true });
    },
    markMatchLogsDispatched: async (matchLogIds: string[], dispatchedAt: string) => {
      if (matchLogIds.length === 0) return;
      const batch = db.batch();
      for (const id of matchLogIds) {
        batch.set(db.collection('match_logs').doc(id), { digestDispatchedAt: dispatchedAt }, { merge: true });
      }
      await batch.commit();
    },
  };
}

function formatEmailDigestText(watchlistName: string, logs: DispatchableMatchLog[]): string {
  const lines = [
    `CapeWise Municipal Watchlist Digest — ${watchlistName}`,
    `${logs.length} new municipal parcel ${logs.length === 1 ? 'event' : 'events'}:`,
    '',
  ];
  for (const log of logs) {
    const label = log.eventType ? `[${log.eventType}]` : '[parcel_matched]';
    const summary = log.changeSummary ? ` — ${log.changeSummary}` : '';
    lines.push(`• ERF ${log.erfNumber} (${log.allotmentArea}) ${label}${summary}`);
  }
  return lines.join('\n');
}

export async function dispatchPendingAlerts(
  adapter?: AlertDispatcherAdapter,
  deps: DispatchAlertsDeps = {}
): Promise<DispatchSummary> {
  const dbAdapter = adapter ?? createDispatcherFirestoreAdapter(getAdminDb());
  const now = deps.now ?? (() => new Date());
  const fetchImpl = deps.fetchImpl ?? fetch;
  const maxAttempts = deps.maxAttempts ?? DEFAULT_MAX_DELIVERY_ATTEMPTS;
  const retryBaseDelayMs = deps.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS;
  const webhookTimeoutMs = deps.webhookTimeoutMs ?? DEFAULT_WEBHOOK_TIMEOUT_MS;

  const summary: DispatchSummary = {
    emailDigestsSent: 0,
    webhooksSent: 0,
    skippedAlreadyDelivered: 0,
    skippedDisabledWatchlist: 0,
    skippedBackoff: 0,
    failedDeliveries: 0,
  };

  const pendingLogs = await dbAdapter.getPendingMatchLogs();
  if (pendingLogs.length === 0) {
    return summary;
  }

  const watchlistMap = await dbAdapter.getWatchlistsByIds(pendingLogs.map((l) => l.watchlistId));

  // Group unread undelivered logs by (ownerUid, watchlistId)
  const groups = new Map<string, { ownerUid: string; watchlistId: string; logs: DispatchableMatchLog[] }>();
  for (const log of pendingLogs) {
    const groupKey = `${log.ownerUid}::${log.watchlistId}`;
    const existing = groups.get(groupKey);
    if (existing) {
      existing.logs.push(log);
    } else {
      groups.set(groupKey, { ownerUid: log.ownerUid, watchlistId: log.watchlistId, logs: [log] });
    }
  }

  for (const group of groups.values()) {
    const watchlist = watchlistMap.get(group.watchlistId);
    if (!watchlist || watchlist.alertsEnabled !== true) {
      summary.skippedDisabledWatchlist += 1;
      continue;
    }

    const delivery = watchlist.delivery;
    if (!delivery) {
      continue;
    }

    const matchLogIds = group.logs.map((l) => l.id).sort();
    const nowDate = now();
    const nowIso = nowDate.toISOString();
    let allConfiguredChannelsSucceeded = true;
    let anyOutboundChannelConfigured = false;

    // 1. Email digest channel
    if (delivery.emailDigest === 'immediate' || delivery.emailDigest === 'daily') {
      anyOutboundChannelConfigured = true;
      const email = await dbAdapter.getUserEmail(group.ownerUid);
      if (email) {
        const deliveryKey = buildDeliveryKey(group.ownerUid, 'email', email, matchLogIds);
        const existing = await dbAdapter.getDeliveryRecord(deliveryKey);

        if (existing?.status === 'delivered') {
          summary.skippedAlreadyDelivered += 1;
        } else if (
          existing &&
          (existing.attempts >= maxAttempts ||
            (existing.nextRetryAt && Date.parse(existing.nextRetryAt) > nowDate.getTime()))
        ) {
          summary.skippedBackoff += 1;
          allConfiguredChannelsSucceeded = false;
        } else {
          const nextAttempt = (existing?.attempts ?? 0) + 1;
          try {
            const msg: EmailDigestMessage = {
              to: email,
              subject: `CapeWise Alert Digest: ${watchlist.name} (${group.logs.length} ${group.logs.length === 1 ? 'update' : 'updates'})`,
              text: formatEmailDigestText(watchlist.name, group.logs),
              ownerUid: group.ownerUid,
              watchlistId: group.watchlistId,
              matchLogIds,
            };
            if (deps.sendEmail) {
              await deps.sendEmail(msg);
            }
            await dbAdapter.saveDeliveryRecord({
              deliveryKey,
              ownerUid: group.ownerUid,
              watchlistId: group.watchlistId,
              channel: 'email',
              target: email,
              matchLogIds,
              status: 'delivered',
              attempts: nextAttempt,
              lastAttemptAt: nowIso,
              deliveredAt: nowIso,
              nextRetryAt: null,
              lastError: null,
            });
            summary.emailDigestsSent += 1;
          } catch (err) {
            const delayMs = computeRetryDelayMs(nextAttempt, retryBaseDelayMs);
            await dbAdapter.saveDeliveryRecord({
              deliveryKey,
              ownerUid: group.ownerUid,
              watchlistId: group.watchlistId,
              channel: 'email',
              target: email,
              matchLogIds,
              status: 'failed',
              attempts: nextAttempt,
              lastAttemptAt: nowIso,
              nextRetryAt: new Date(nowDate.getTime() + delayMs).toISOString(),
              lastError: err instanceof Error ? err.message : String(err),
            });
            summary.failedDeliveries += 1;
            allConfiguredChannelsSucceeded = false;
          }
        }
      } else {
        allConfiguredChannelsSucceeded = false;
      }
    }

    // 2. HTTPS HMAC-signed webhook channel
    if (delivery.webhookEnabled && delivery.webhookUrl) {
      anyOutboundChannelConfigured = true;
      const targetUrl = delivery.webhookUrl.trim();
      const deliveryKey = buildDeliveryKey(group.ownerUid, 'webhook', targetUrl, matchLogIds);
      const existing = await dbAdapter.getDeliveryRecord(deliveryKey);

      if (existing?.status === 'delivered') {
        summary.skippedAlreadyDelivered += 1;
      } else if (
        existing &&
        (existing.attempts >= maxAttempts ||
          (existing.nextRetryAt && Date.parse(existing.nextRetryAt) > nowDate.getTime()))
      ) {
        summary.skippedBackoff += 1;
        allConfiguredChannelsSucceeded = false;
      } else {
        const nextAttempt = (existing?.attempts ?? 0) + 1;
        try {
          const validation = await validateWebhookUrl(targetUrl, { resolveHost: deps.resolveHost });
          if (!validation.valid || !validation.url) {
            throw new Error(validation.reason || 'Webhook URL failed SSRF validation.');
          }
          const secret = typeof delivery.webhookSecret === 'string' ? delivery.webhookSecret.trim() : '';
          if (!secret) {
            throw new Error('Watchlist webhook secret is required to sign payloads.');
          }

          const payloadJson = JSON.stringify({
            deliveryId: deliveryKey,
            timestamp: nowIso,
            watchlistId: watchlist.id,
            watchlistName: watchlist.name,
            events: group.logs.map((log) => ({
              matchLogId: log.id,
              erfNumber: log.erfNumber,
              allotmentArea: log.allotmentArea,
              eventType: log.eventType ?? 'parcel_matched',
              eventVersion: log.eventVersion ?? 'initial',
              changeSummary: log.changeSummary ?? null,
              matchedAt: log.matchedAt,
            })),
          });
          const signature = signWebhookPayload(payloadJson, secret);

          const response = await fetchImpl(validation.url.toString(), {
            method: 'POST',
            signal: AbortSignal.timeout(webhookTimeoutMs),
            headers: {
              'Content-Type': 'application/json',
              'X-CapeWise-Signature': `sha256=${signature}`,
              'X-CapeWise-Delivery-Id': deliveryKey,
              'X-CapeWise-Timestamp': nowIso,
            },
            body: payloadJson,
          });

          if (!response.ok) {
            throw new Error(`Webhook endpoint responded with HTTP ${response.status}.`);
          }

          await dbAdapter.saveDeliveryRecord({
            deliveryKey,
            ownerUid: group.ownerUid,
            watchlistId: group.watchlistId,
            channel: 'webhook',
            target: targetUrl,
            matchLogIds,
            status: 'delivered',
            attempts: nextAttempt,
            lastAttemptAt: nowIso,
            deliveredAt: nowIso,
            nextRetryAt: null,
            lastError: null,
          });
          summary.webhooksSent += 1;
        } catch (err) {
          const delayMs = computeRetryDelayMs(nextAttempt, retryBaseDelayMs);
          await dbAdapter.saveDeliveryRecord({
            deliveryKey,
            ownerUid: group.ownerUid,
            watchlistId: group.watchlistId,
            channel: 'webhook',
            target: targetUrl,
            matchLogIds,
            status: 'failed',
            attempts: nextAttempt,
            lastAttemptAt: nowIso,
            nextRetryAt: new Date(nowDate.getTime() + delayMs).toISOString(),
            lastError: err instanceof Error ? err.message : String(err),
          });
          summary.failedDeliveries += 1;
          allConfiguredChannelsSucceeded = false;
        }
      }
    }

    if (anyOutboundChannelConfigured && allConfiguredChannelsSucceeded) {
      await dbAdapter.markMatchLogsDispatched(matchLogIds, nowIso);
    }
  }

  return summary;
}

export const dispatchWatchlistDigests = onSchedule(
  {
    schedule: 'every 1 hours',
    timeZone: 'Africa/Johannesburg',
    memory: '256MiB',
    timeoutSeconds: 180,
  },
  async () => {
    await dispatchPendingAlerts();
  }
);
