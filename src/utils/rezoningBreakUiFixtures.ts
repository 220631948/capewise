/**
 * ============================================================
 * FILE: src/utils/rezoningBreakUiFixtures.ts
 * PURPOSE:
 *   Dev-only worst-case / empty / demo fixtures for stress-testing
 *   RezoningWizard (/app/planning/wizard) under realistic extreme data.
 *   MUST only be loaded dynamically behind `import.meta.env?.DEV` so zero
 *   bytes enter production `dist/assets/` bundles.
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for Planning Rezoning Wizard /break-ui audit.
 * ============================================================
 */

import type { WizardState } from '@/pages/planning/RezoningWizard';

export type RezoningBreakUiMode = 'demo' | 'worst' | 'empty';

export function readRezoningBreakUiMode(): RezoningBreakUiMode {
  if (typeof window === 'undefined') return 'demo';
  const raw = new URLSearchParams(window.location.search).get('data')?.toLowerCase();
  if (raw === 'worst' || raw === 'empty') return raw;
  return 'demo';
}

export function getRezoningBreakUiPreset(mode: RezoningBreakUiMode): WizardState | null {
  if (mode === 'demo') return null;

  if (mode === 'empty') {
    return {
      erfNumber: '',
      parcelId: '',
      suburb: '',
      extentM2: 0,
      currentZoning: 'SR1',
      proposedZoning: 'GR2',
      proposedCoveragePercent: 0,
      proposedHeightMeters: 0,
      proposedFar: 0,
      proposedParkingBays: 0,
      streetSetbackMeters: 0,
      commonBoundarySetbackMeters: 0,
      coordinates: [18.4241, -33.9249],
      parcelProvenance: 'DEMO_FIXTURE_CADASTRE',
      splumaAlignment: {
        spatialJustice: '',
        sustainability: '',
        efficiency: '',
        resilience: '',
        goodAdministration: '',
      },
      aiDraftedMotivation: '',
    };
  }

  // 'worst': realistic extreme suburb, unmapped live zoning, extreme/negative numbers, empty SPLUMA
  return {
    erfNumber: '2415-RE-PORTION-12-SECTION-4',
    parcelId: 'erf-2415-re-portion-12',
    suburb: 'Bloubergstrand Industrial & Coastal Management Precinct Extension',
    extentM2: 99999999,
    currentZoning: 'Residential 2 : Incremental Housing',
    proposedZoning: 'MU2',
    proposedCoveragePercent: 185,
    proposedHeightMeters: 250,
    proposedFar: 12.5,
    proposedParkingBays: 9999,
    streetSetbackMeters: -2,
    commonBoundarySetbackMeters: -5,
    coordinates: [18.4654, -33.9806],
    parcelProvenance: 'live-cadastre',
    splumaAlignment: {
      spatialJustice: '',
      sustainability: 'O'.repeat(180),
      efficiency: '',
      resilience: 'Mixed-use resilience note with diacritics: Khayelitsha — André Brink / Mühleberg',
      goodAdministration: '',
    },
    aiDraftedMotivation: '',
  };
}
