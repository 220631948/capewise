/**
 * ============================================================
 * FILE: src/components/ui/__tests__/ConnectionHealthUi.unit.test.tsx
 * PURPOSE:
 *   Unit tests for `ConnectionDashboard` and `DataStatusBanner` verifying
 *   fail-closed health status rendering: `errorMessage` display for both
 *   `offline` and `degraded` services, static warning icon for `degraded`,
 *   and `offlineServices` listing inside `DataStatusBanner` global alerts.
 *
 * RESPONSIBILITIES:
 *   - Assert `ConnectionDashboard` shows `errorMessage` for `offline` and `degraded`
 *   - Assert `ConnectionDashboard` uses a static warning icon (no `animate-spin`) for `degraded`
 *   - Assert `DataStatusBanner` (`globalAlert`) lists offline services with their failure reason
 *
 * ARCHITECTURE ROLE:
 *   Component-level unit test guarding health diagnostics and global alert UI surfaces.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, react, react-dom/server
 *   - @/contexts/ConnectionHealthContext (`ConnectionHealthProvider`, `ServiceHealth`)
 *   - @/components/ui/ConnectionDashboard
 *   - @/components/ui/DataStatusBanner
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial unit tests for ConnectionDashboard degraded/offline indicators
 *     and DataStatusBanner globalAlert offline service listing.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  ConnectionHealthProvider,
  type ServiceHealth,
} from '@/contexts/ConnectionHealthContext';
import { ConnectionDashboard } from '@/components/ui/ConnectionDashboard';
import { DataStatusBanner } from '@/components/ui/DataStatusBanner';

describe('ConnectionDashboard', () => {
  it('displays errorMessage for both offline and degraded services and uses a static icon for degraded', () => {
    const services: ServiceHealth[] = [
      {
        id: 'firestore',
        name: 'Firebase Database',
        endpoint: 'Firestore',
        status: 'offline',
        lastChecked: new Date('2026-12-28T10:00:00Z'),
        errorMessage: 'Probe timed out',
      },
      {
        id: 'cct-parcels',
        name: 'CCT Cadastral Parcels (Open Data)',
        endpoint: 'https://gis.capetown.gov.za/parcels?f=json',
        status: 'degraded',
        lastChecked: new Date('2026-12-28T10:00:00Z'),
        errorMessage: 'CoCT EGISViewer 499: Token Required',
      },
      {
        id: 'open-basemap',
        name: 'Open MapGL Tile Services',
        endpoint: '/api/health',
        status: 'operational',
        lastChecked: new Date('2026-12-28T10:00:00Z'),
      },
    ];

    const html = renderToStaticMarkup(
      <ConnectionHealthProvider initialServices={services}>
        <ConnectionDashboard />
      </ConnectionHealthProvider>,
    );

    assert.ok(
      html.includes('OFFLINE (Probe timed out)'),
      'offline badge must include errorMessage',
    );
    assert.ok(
      html.includes('DEGRADED (CoCT EGISViewer 499: Token Required)'),
      'degraded badge must include errorMessage',
    );
    assert.ok(
      !html.includes('animate-spin'),
      'degraded status must use a static warning icon, not a spinning icon',
    );
  });

  it('uses spinning indicator only when status is checking', () => {
    const services: ServiceHealth[] = [
      {
        id: 'firestore',
        name: 'Firebase Database',
        endpoint: 'Firestore',
        status: 'checking',
        lastChecked: null,
      },
    ];

    const html = renderToStaticMarkup(
      <ConnectionHealthProvider initialServices={services}>
        <ConnectionDashboard />
      </ConnectionHealthProvider>,
    );

    assert.ok(html.includes('animate-spin'), 'checking status should show spinning RefreshCw');
  });
});

describe('DataStatusBanner (globalAlert)', () => {
  it('lists offline services alongside failed static sources in the global alert', () => {
    const services: ServiceHealth[] = [
      {
        id: 'firestore',
        name: 'Firebase Database',
        endpoint: 'Firestore',
        status: 'offline',
        lastChecked: new Date('2026-12-28T10:00:00Z'),
        errorMessage: 'Failed to get document because the client is offline.',
      },
      {
        id: 'cct-parcels',
        name: 'CCT Cadastral Parcels (Open Data)',
        endpoint: 'https://gis.capetown.gov.za/parcels?f=json',
        status: 'offline',
        lastChecked: new Date('2026-12-28T10:00:00Z'),
      },
    ];

    const html = renderToStaticMarkup(
      <ConnectionHealthProvider initialServices={services}>
        <DataStatusBanner globalAlert />
      </ConnectionHealthProvider>,
    );

    assert.match(html, /role="alert"/);
    assert.ok(
      html.includes('Firebase Database: Failed to get document because the client is offline.'),
      'global alert must list offline service name and errorMessage',
    );
    assert.ok(
      html.includes('CCT Cadastral Parcels (Open Data): Offline'),
      'global alert must fall back to Offline when errorMessage is absent',
    );
  });
});
