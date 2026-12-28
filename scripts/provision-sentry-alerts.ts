/**
 * ============================================================
 * FILE: scripts/provision-sentry-alerts.ts
 * PURPOSE:
 *   Idempotent provisioning script for Sentry Crons monitors and
 *   alert rules in project `ferdi-fd/capewise` covering:
 *     1. Scheduled synthetic probe monitor (`capewise-production-synthetic-probe`)
 *     2. Alert rule for missed/failed synthetic monitor check-ins
 *     3. Alert rule for production HTTP 5xx error spikes
 *
 * RESPONSIBILITIES:
 *   - Define canonical Sentry monitor and alert rule payloads
 *   - Support `--dry-run` for offline validation without credentials
 *   - Upsert monitor and alert rules via Sentry REST API when
 *     `SENTRY_AUTH_TOKEN` is supplied
 *
 * ARCHITECTURE ROLE:
 *   Operator/CI provisioning utility for Sentry observability alerts.
 *   Usage:
 *     npx tsx scripts/provision-sentry-alerts.ts --dry-run
 *     SENTRY_AUTH_TOKEN=... npx tsx scripts/provision-sentry-alerts.ts
 *
 * DEPENDENCIES:
 *   - Global fetch (Node 18+), node:url
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial Sentry Crons monitor and alert rule provisioner.
 * ============================================================
 */

import { pathToFileURL } from 'node:url';

export const SENTRY_ORG = process.env.SENTRY_ORG || 'ferdi-fd';
export const SENTRY_PROJECT = process.env.SENTRY_PROJECT || 'capewise';
export const SYNTHETIC_MONITOR_SLUG = 'capewise-production-synthetic-probe';

export const SYNTHETIC_MONITOR_SPEC = {
  name: 'CapeWise Production Synthetic Probe',
  slug: SYNTHETIC_MONITOR_SLUG,
  type: 'cron_job',
  config: {
    schedule_type: 'crontab',
    schedule: '*/15 * * * *',
    checkin_margin: 5,
    max_runtime: 10,
    timezone: 'UTC',
    failure_issue_threshold: 1,
    recovery_threshold: 1,
  },
  alert_rule: {
    targets: [{ target_type: 'IssueOwners' }],
  },
} as const;

export const SENTRY_ALERT_RULE_SPECS = [
  {
    name: 'CapeWise Production Synthetic Monitor Missed or Failed',
    environment: 'production',
    actionMatch: 'any',
    filterMatch: 'all',
    frequency: 15,
    conditions: [
      { id: 'sentry.rules.conditions.first_seen_event.FirstSeenEventCondition' },
      { id: 'sentry.rules.conditions.regression_event.RegressionEventCondition' },
    ],
    filters: [
      {
        id: 'sentry.rules.filters.tagged_event.TaggedEventFilter',
        key: 'monitor.slug',
        match: 'eq',
        value: SYNTHETIC_MONITOR_SLUG,
      },
    ],
    actions: [
      {
        id: 'sentry.mail.actions.NotifyEmailAction',
        targetType: 'IssueOwners',
      },
    ],
  },
  {
    name: 'CapeWise Production API 5xx Spike',
    environment: 'production',
    actionMatch: 'all',
    filterMatch: 'all',
    frequency: 15,
    conditions: [
      {
        id: 'sentry.rules.conditions.event_frequency.EventFrequencyCondition',
        interval: '5m',
        value: 5,
      },
    ],
    filters: [
      {
        id: 'sentry.rules.filters.tagged_event.TaggedEventFilter',
        key: 'mechanism',
        match: 'is',
        value: 'sendSafeError',
      },
    ],
    actions: [
      {
        id: 'sentry.mail.actions.NotifyEmailAction',
        targetType: 'IssueOwners',
      },
    ],
  },
] as const;

async function sentryRequest(path: string, method: string, body?: unknown): Promise<unknown> {
  const token = (process.env.SENTRY_AUTH_TOKEN || '').trim();
  if (!token) {
    throw new Error('SENTRY_AUTH_TOKEN is required to provision Sentry monitors and alert rules.');
  }
  const baseUrl = (process.env.SENTRY_URL || 'https://sentry.io').replace(/\/$/, '');
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Sentry API ${method} ${path} failed (${res.status}): ${text}`);
  }
  return res.json();
}

export async function provisionSentryAlerts(dryRun = false): Promise<void> {
  if (dryRun) {
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          org: SENTRY_ORG,
          project: SENTRY_PROJECT,
          monitor: SYNTHETIC_MONITOR_SPEC,
          alertRules: SENTRY_ALERT_RULE_SPECS,
        },
        null,
        2
      )
    );
    return;
  }

  console.log(`Provisioning Sentry Crons monitor '${SYNTHETIC_MONITOR_SLUG}' in ${SENTRY_ORG}/${SENTRY_PROJECT}...`);
  await sentryRequest(
    `/api/0/projects/${SENTRY_ORG}/${SENTRY_PROJECT}/monitors/${SYNTHETIC_MONITOR_SLUG}/`,
    'PUT',
    SYNTHETIC_MONITOR_SPEC
  ).catch(async () => {
    await sentryRequest(
      `/api/0/projects/${SENTRY_ORG}/${SENTRY_PROJECT}/monitors/`,
      'POST',
      SYNTHETIC_MONITOR_SPEC
    );
  });

  const existingRules = (await sentryRequest(
    `/api/0/projects/${SENTRY_ORG}/${SENTRY_PROJECT}/rules/`,
    'GET'
  )) as Array<{ id: string; name: string }>;

  for (const rule of SENTRY_ALERT_RULE_SPECS) {
    const existing = existingRules.find((r) => r.name === rule.name);
    if (existing) {
      console.log(`Updating alert rule '${rule.name}' (${existing.id})...`);
      await sentryRequest(
        `/api/0/projects/${SENTRY_ORG}/${SENTRY_PROJECT}/rules/${existing.id}/`,
        'PUT',
        rule
      );
    } else {
      console.log(`Creating alert rule '${rule.name}'...`);
      await sentryRequest(
        `/api/0/projects/${SENTRY_ORG}/${SENTRY_PROJECT}/rules/`,
        'POST',
        rule
      );
    }
  }

  console.log('Sentry Crons monitor and alert rules provisioned successfully.');
}

const isMainModule =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainModule) {
  const dryRun = process.argv.includes('--dry-run');
  provisionSentryAlerts(dryRun).catch((err) => {
    console.error('Failed to provision Sentry alerts:', err);
    process.exit(1);
  });
}
