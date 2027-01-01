/**
 * ============================================================
 * FILE: src/services/permitwise/filmEventsComplianceScreener.ts
 * PURPOSE:
 *   Deterministic compliance engine for the public City of Cape Town film
 *   production and municipal events location permit screener
 *   (/film-events-screener). Classifies micro, small, medium, and large film
 *   shoots and municipal event attendance tiers, maps triggered primary-source
 *   statutory citations from statutoryCitationRegistry.ts, and generates a
 *   required permit lead-time checklist with fail-closed UNKNOWN_COVERAGE logic.
 *
 * RESPONSIBILITIES:
 *   - Classify film shoot scale presets (micro, small, medium, large) under
 *     the City of Cape Town Filming By-Law (2005)
 *   - Classify municipal event attendance presets (small, medium, large, major)
 *     under the City of Cape Town Events By-Law (2009)
 *   - Map spatial overlays (heritage, coastal, biodiversity/SANParks, scenic
 *     routes) and operational triggers (road closure, noise/generators, night
 *     operations, public space) to verified statutory citations
 *   - Enforce fail-closed UNKNOWN_COVERAGE status whenever any spatial or
 *     weather layer could not be verified, blocking any clear claim
 *   - Export explicit indicative advisory disclaimer
 *
 * ARCHITECTURE ROLE:
 *   Pure-TypeScript domain compliance engine consumed by
 *   FilmEventsScreenerPage, filmEventsBriefPdf.ts, and unit tests.
 *
 * KEY ELEMENTS:
 *   - FILM_SCALE_PRESETS, EVENT_SCALE_PRESETS
 *   - screenFilmEventsCompliance()
 *   - FILM_EVENTS_STATUTORY_DISCLAIMER
 *
 * DEPENDENCIES:
 *   - ./statutoryCitationRegistry (getStatutoryCitation, StatutoryCitationEntry, StatutoryCitationKey)
 *
 * DATA FLOW:
 *   Input:  FilmEventsComplianceInput (mode, scale, operational & spatial flags)
 *   Output: FilmEventsComplianceResult (tier, overallStatus, citations, checklist, disclaimer)
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created deterministic film & events permit compliance engine.
 *
 * AI AGENT NOTES:
 *   - Never emit raw statutory strings; always resolve citations through
 *     getStatutoryCitation() so npm run citations:statutory remains green.
 *   - Never report an overall clear verdict when unknownCoverageCount > 0.
 * ============================================================
 */

import {
  getStatutoryCitation,
  type StatutoryCitationEntry,
  type StatutoryCitationKey,
} from './statutoryCitationRegistry';

export type FilmEventsMode = 'film' | 'event';

export type FilmScalePreset = 'micro' | 'small' | 'medium' | 'large';
export type EventScalePreset = 'small_event' | 'medium_event' | 'large_event' | 'major_event';
export type FilmEventsScalePreset = FilmScalePreset | EventScalePreset;

export type FilmEventsOverallStatus =
  | 'CLEAR_INDICATIVE'
  | 'PERMIT_REQUIRED'
  | 'CO_PERMITS_REQUIRED'
  | 'UNKNOWN_COVERAGE';

export interface ScalePresetDefinition<TCode extends FilmEventsScalePreset> {
  readonly code: TCode;
  readonly mode: FilmEventsMode;
  readonly label: string;
  readonly summary: string;
  readonly crewOrAttendanceRange: string;
  readonly vehiclesOrFootprint: string;
  readonly leadTimeWorkingDays: number;
  readonly leadTimeLabel: string;
  readonly authorityOffice: string;
}

export const FILM_SCALE_PRESETS: readonly ScalePresetDefinition<FilmScalePreset>[] = [
  {
    code: 'micro',
    mode: 'film',
    label: 'Micro Shoot',
    summary: 'Handheld camera, minimal gear, no road or parking bay reservation.',
    crewOrAttendanceRange: 'Up to 15 cast & crew',
    vehiclesOrFootprint: '1-3 standard vehicles, no generator truck',
    leadTimeWorkingDays: 2,
    leadTimeLabel: '2-3 working days (Film Permit Office)',
    authorityOffice: 'City of Cape Town Film Permit Office',
  },
  {
    code: 'small',
    mode: 'film',
    label: 'Small Shoot',
    summary: 'Standard location shoot with lighting stands, unit base, or minor parking bays.',
    crewOrAttendanceRange: '16-30 cast & crew',
    vehiclesOrFootprint: '4-6 production vehicles / limited curb bays',
    leadTimeWorkingDays: 3,
    leadTimeLabel: '3-5 working days (Film Permit Office)',
    authorityOffice: 'City of Cape Town Film Permit Office',
  },
  {
    code: 'medium',
    mode: 'film',
    label: 'Medium Shoot',
    summary: 'Multi-truck unit base, intermittent traffic control, or public park footprint.',
    crewOrAttendanceRange: '31-60 cast & crew',
    vehiclesOrFootprint: '7-15 trucks & basecamp vehicles',
    leadTimeWorkingDays: 5,
    leadTimeLabel: '5-7 working days (Film Permit Office + Traffic)',
    authorityOffice: 'City of Cape Town Film Permit Office',
  },
  {
    code: 'large',
    mode: 'film',
    label: 'Large / Very Large Shoot',
    summary: 'Full road closures, stunts, cranes, SFX, night exterior lighting, or major public sites.',
    crewOrAttendanceRange: '60+ cast & crew',
    vehiclesOrFootprint: '15+ vehicles, cranes, basecamp & road closures',
    leadTimeWorkingDays: 10,
    leadTimeLabel: '10-15 working days (Film Permit Office + JOC review)',
    authorityOffice: 'City of Cape Town Film Permit Office',
  },
] as const;

export const EVENT_SCALE_PRESETS: readonly ScalePresetDefinition<EventScalePreset>[] = [
  {
    code: 'small_event',
    mode: 'event',
    label: 'Small Event',
    summary: 'Community gathering, pop-up market, or park activation with limited infrastructure.',
    crewOrAttendanceRange: '50-200 attendees',
    vehiclesOrFootprint: 'Minimal temporary structures, no road closure',
    leadTimeWorkingDays: 15,
    leadTimeLabel: '15 working days (Events Permit Office)',
    authorityOffice: 'City of Cape Town Events Permit Office',
  },
  {
    code: 'medium_event',
    mode: 'event',
    label: 'Medium Event',
    summary: 'Ticketed outdoor festival, concert, or sporting event requiring safety & traffic plans.',
    crewOrAttendanceRange: '201-2,000 attendees',
    vehiclesOrFootprint: 'Stages, marquees, amplified PA & marshalling',
    leadTimeWorkingDays: 20,
    leadTimeLabel: '20 working days (Events Permit Office + Safety Plan)',
    authorityOffice: 'City of Cape Town Events Permit Office',
  },
  {
    code: 'large_event',
    mode: 'event',
    label: 'Large Event',
    summary: 'High-attendance public festival or street event requiring multi-department JOC sign-off.',
    crewOrAttendanceRange: '2,001-10,000 attendees',
    vehiclesOrFootprint: 'Multi-stage infrastructure, road closures & VOC',
    leadTimeWorkingDays: 60,
    leadTimeLabel: '3 months / 60 working days (Events Permit Office + JOC)',
    authorityOffice: 'City of Cape Town Events Permit Office',
  },
  {
    code: 'major_event',
    mode: 'event',
    label: 'Major / Stadium Event',
    summary: 'City-scale festival, marathon, or stadium event requiring SASREA risk categorisation.',
    crewOrAttendanceRange: '10,000+ attendees',
    vehiclesOrFootprint: 'Full precinct management, emergency VOC & transit plan',
    leadTimeWorkingDays: 120,
    leadTimeLabel: '6 months / 120 working days (Events Permit Office + SASREA)',
    authorityOffice: 'City of Cape Town Events Permit Office',
  },
] as const;

export const FILM_EVENTS_STATUTORY_DISCLAIMER =
  'Indicative pre-screening advisory only. These results summarize public City of Cape Town and Western Cape spatial layers and by-law triggers, and do not replace a formal City of Cape Town Film Permit Office or Events Permit Office application, Event Safety Plan, Traffic Management Plan, or statutory co-permit approval.';

export interface FilmEventsComplianceInput {
  mode: FilmEventsMode;
  scalePreset: FilmEventsScalePreset;
  requiresRoadClosure?: boolean;
  usesAmplifiedSoundOrGenerators?: boolean;
  nightOperations?: boolean;
  publicSpaceOrPark?: boolean;
  inHeritageOverlay?: boolean;
  inCoastalZone?: boolean;
  inBiodiversityOrProtectedArea?: boolean;
  onScenicRouteOrDrive?: boolean;
  /** Count of spatial or weather layers that returned UNKNOWN_COVERAGE. */
  unknownCoverageCount?: number;
  /** Names of layers with UNKNOWN_COVERAGE for explicit manual verification guidance. */
  unknownCoverageLayers?: readonly string[];
}

export interface FilmEventsPermitChecklistItem {
  id: string;
  title: string;
  authority: string;
  leadTimeWorkingDays: number;
  required: boolean;
  reason: string;
  citationKey: StatutoryCitationKey;
  citationText: string;
}

export interface FilmEventsComplianceResult {
  mode: FilmEventsMode;
  scalePreset: FilmEventsScalePreset;
  tierCode: string;
  tierLabel: string;
  authorityOffice: string;
  overallStatus: FilmEventsOverallStatus;
  overallStatusLabel: string;
  overallStatusSummary: string;
  minimumLeadTimeWorkingDays: number;
  estimatedReviewWindowLabel: string;
  requiresCoPermits: boolean;
  hasUnknownCoverage: boolean;
  unknownCoverageLayers: string[];
  triggeredCitations: StatutoryCitationEntry[];
  checklist: FilmEventsPermitChecklistItem[];
  operationalWarnings: string[];
  disclaimer: string;
}

function resolvePreset(
  mode: FilmEventsMode,
  scalePreset: FilmEventsScalePreset,
): ScalePresetDefinition<FilmEventsScalePreset> {
  if (mode === 'film') {
    const found = FILM_SCALE_PRESETS.find((p) => p.code === scalePreset);
    return found ?? FILM_SCALE_PRESETS[1]; // default 'small'
  }
  const found = EVENT_SCALE_PRESETS.find((p) => p.code === scalePreset);
  return found ?? EVENT_SCALE_PRESETS[1]; // default 'medium_event'
}

function pushUniqueCitation(
  keys: StatutoryCitationKey[],
  key: StatutoryCitationKey,
): void {
  if (!keys.includes(key)) {
    keys.push(key);
  }
}

/**
 * Deterministically classifies a Cape Town film shoot or municipal event site,
 * maps triggered statutory by-laws, and generates a lead-time permit checklist.
 */
export function screenFilmEventsCompliance(
  input: FilmEventsComplianceInput,
): FilmEventsComplianceResult {
  const preset = resolvePreset(input.mode, input.scalePreset);
  const citationKeys: StatutoryCitationKey[] = [];
  const checklist: FilmEventsPermitChecklistItem[] = [];
  const operationalWarnings: string[] = [];

  const requiresRoadClosure = Boolean(input.requiresRoadClosure) || preset.code === 'large' || preset.code === 'large_event' || preset.code === 'major_event';
  const usesNoise = Boolean(input.usesAmplifiedSoundOrGenerators) || Boolean(input.nightOperations);
  const nightOps = Boolean(input.nightOperations);
  const publicSpace = Boolean(input.publicSpaceOrPark) || input.mode === 'event';
  const unknownLayers = Array.isArray(input.unknownCoverageLayers)
    ? input.unknownCoverageLayers.filter((s) => typeof s === 'string' && s.trim().length > 0)
    : [];
  const unknownCoverageCount = Math.max(
    typeof input.unknownCoverageCount === 'number' && Number.isFinite(input.unknownCoverageCount)
      ? Math.max(0, Math.round(input.unknownCoverageCount))
      : 0,
    unknownLayers.length,
  );
  const hasUnknownCoverage = unknownCoverageCount > 0;

  let coPermitCount = 0;

  // 1. Primary municipal by-law permit
  const primaryKey: StatutoryCitationKey =
    input.mode === 'film' ? 'COCT_FILMING_BYLAW_2005' : 'COCT_EVENTS_BYLAW_2009';
  pushUniqueCitation(citationKeys, primaryKey);
  const primaryCitation = getStatutoryCitation(primaryKey);

  const isMicroPrivateOnly =
    input.mode === 'film' &&
    preset.code === 'micro' &&
    !publicSpace &&
    !requiresRoadClosure &&
    !usesNoise;

  checklist.push({
    id: input.mode === 'film' ? 'coct-film-permit' : 'coct-event-permit',
    title:
      input.mode === 'film'
        ? `${preset.label} Municipal Film Permit`
        : `${preset.label} Municipal Event Permit & Safety Plan`,
    authority: preset.authorityOffice,
    leadTimeWorkingDays: preset.leadTimeWorkingDays,
    required: !isMicroPrivateOnly,
    reason: isMicroPrivateOnly
      ? 'Micro-scale shoots wholly on private property with no public-space or parking impact may qualify for notification-only confirmation; verify with the Film Permit Office.'
      : `${preset.label} (${preset.crewOrAttendanceRange}) triggers formal municipal permit review and fee assessment.`,
    citationKey: primaryKey,
    citationText: primaryCitation.fullCitation,
  });

  // 2. Road closure / Scenic route / Traffic Management Plan
  if (requiresRoadClosure || input.onScenicRouteOrDrive) {
    pushUniqueCitation(citationKeys, 'COCT_FILMING_BYLAW_2005');
    if (input.mode === 'event') {
      pushUniqueCitation(citationKeys, 'COCT_EVENTS_BYLAW_2009');
    }
    const trafficLeadDays = requiresRoadClosure ? Math.max(preset.leadTimeWorkingDays, 10) : Math.max(preset.leadTimeWorkingDays, 5);
    checklist.push({
      id: 'traffic-management-plan',
      title: requiresRoadClosure
        ? 'Traffic Management Plan & Road Closure Authorisation'
        : 'Scenic Route / Arterial Corridor Traffic Coordination',
      authority: 'City of Cape Town Transport & Traffic Services',
      leadTimeWorkingDays: trafficLeadDays,
      required: true,
      reason: requiresRoadClosure
        ? 'Full or intermittent road closures, crane placement, or lane reservations require an approved Traffic Management Plan and Metro Police / Traffic officer booking.'
        : 'Location intersects or abuts a designated Cape Town scenic route or scenic drive; curb-lane and traffic-flow restrictions apply.',
      citationKey: primaryKey,
      citationText: primaryCitation.fullCitation,
    });
    if (requiresRoadClosure) {
      coPermitCount += 1;
    }
  }

  // 3. Western Cape Noise Control Regulations (amplified sound, generators, night ops)
  if (usesNoise) {
    pushUniqueCitation(citationKeys, 'WC_NOISE_CONTROL_REGS_2013');
    const noiseCitation = getStatutoryCitation('WC_NOISE_CONTROL_REGS_2013');
    checklist.push({
      id: 'wc-noise-exemption',
      title: 'Municipal Noise Exemption Certificate',
      authority: 'City of Cape Town City Health (Environmental Health)',
      leadTimeWorkingDays: Math.max(5, Math.min(preset.leadTimeWorkingDays, 15)),
      required: true,
      reason: nightOps
        ? 'Night-time operations, generators, or amplified sound require a formal noise exemption and neighbouring resident notification letter.'
        : 'Amplified PA systems or production generators trigger disturbing-noise controls under provincial noise regulations.',
      citationKey: 'WC_NOISE_CONTROL_REGS_2013',
      citationText: noiseCitation.fullCitation,
    });
    coPermitCount += 1;
  }

  // 4. Heritage overlay / NHRA co-permit
  if (input.inHeritageOverlay) {
    pushUniqueCitation(citationKeys, 'NHRA_SECTION_27');
    pushUniqueCitation(citationKeys, 'NHRA_SECTION_34');
    const heritageCitation = getStatutoryCitation('NHRA_SECTION_27');
    checklist.push({
      id: 'heritage-consent',
      title: 'Heritage Western Cape / CoCT Heritage Branch Clearance',
      authority: 'City of Cape Town Heritage Resources Management / Heritage Western Cape',
      leadTimeWorkingDays: Math.max(preset.leadTimeWorkingDays, 10),
      required: true,
      reason:
        'Site falls within or adjacent to a mapped heritage site or Heritage Protection Overlay Zone; rigging, set dressing, or temporary structures require heritage clearance.',
      citationKey: 'NHRA_SECTION_27',
      citationText: heritageCitation.fullCitation,
    });
    coPermitCount += 1;
  }

  // 5. Coastal management line / NEM:ICMA
  if (input.inCoastalZone) {
    pushUniqueCitation(citationKeys, 'NEM_ICMA_COASTAL_HAZARD');
    const coastalCitation = getStatutoryCitation('NEM_ICMA_COASTAL_HAZARD');
    checklist.push({
      id: 'coastal-clearance',
      title: 'Coastal Management Branch / Beach Access Authorisation',
      authority: 'City of Cape Town Coastal Management Branch',
      leadTimeWorkingDays: Math.max(preset.leadTimeWorkingDays, 7),
      required: true,
      reason:
        'Location intersects or lies near the Coastal Management Line; vehicles on beaches, dune access, and coastal staging require specific coastal environmental conditions.',
      citationKey: 'NEM_ICMA_COASTAL_HAZARD',
      citationText: coastalCitation.fullCitation,
    });
    coPermitCount += 1;
  }

  // 6. Biodiversity network / SANParks Table Mountain National Park co-permit
  if (input.inBiodiversityOrProtectedArea) {
    pushUniqueCitation(citationKeys, 'SANPARKS_TMNP_CO_PERMIT');
    pushUniqueCitation(citationKeys, 'NEM_PAA_PROTECTED_AREA');
    const sanparksCitation = getStatutoryCitation('SANPARKS_TMNP_CO_PERMIT');
    checklist.push({
      id: 'sanparks-biodiversity-copermit',
      title: 'SANParks / Biodiversity Environmental Co-Permit',
      authority: 'SANParks (Table Mountain National Park) / CoCT Biodiversity Management',
      leadTimeWorkingDays: Math.max(preset.leadTimeWorkingDays, 10),
      required: true,
      reason:
        'Site intersects or abuts the Western Cape Biodiversity Network or protected conservation estate; a separate SANParks or reserve manager co-permit is mandatory before entry.',
      citationKey: 'SANPARKS_TMNP_CO_PERMIT',
      citationText: sanparksCitation.fullCitation,
    });
    coPermitCount += 1;
  }

  // 7. Public park / municipal open-space booking
  if (publicSpace) {
    operationalWarnings.push(
      'Public parks, sports grounds, and municipal open spaces require venue booking confirmation and public liability insurance prior to permit issue.',
    );
  }

  if (hasUnknownCoverage) {
    operationalWarnings.push(
      `Manual spatial verification required: ${unknownCoverageCount} upstream data layer${unknownCoverageCount === 1 ? '' : 's'} returned UNKNOWN_COVERAGE${unknownLayers.length > 0 ? ` (${unknownLayers.join(', ')})` : ''}. Do not treat unverified constraints as clear.`,
    );
  }

  const minimumLeadTimeWorkingDays = checklist.reduce(
    (max, item) => (item.required ? Math.max(max, item.leadTimeWorkingDays) : max),
    preset.leadTimeWorkingDays,
  );

  // Fail-closed overall verdict: never claim clear when any layer is UNKNOWN_COVERAGE
  let overallStatus: FilmEventsOverallStatus;
  let overallStatusLabel: string;
  let overallStatusSummary: string;

  if (hasUnknownCoverage) {
    overallStatus = 'UNKNOWN_COVERAGE';
    overallStatusLabel = 'Incomplete Coverage — Manual Verification Required';
    overallStatusSummary = `One or more municipal or provincial spatial/weather layers could not be verified (${unknownCoverageCount} unavailable). Indicative tier is ${preset.label}, but no clear verdict can be issued until all layers respond.`;
  } else if (coPermitCount > 0) {
    overallStatus = 'CO_PERMITS_REQUIRED';
    overallStatusLabel = 'Municipal Permit + Co-Permits Triggered';
    overallStatusSummary = `${preset.label} requires ${preset.authorityOffice} approval plus ${coPermitCount} additional statutory clearance${coPermitCount === 1 ? '' : 's'} (minimum ${minimumLeadTimeWorkingDays} working days lead time).`;
  } else if (isMicroPrivateOnly) {
    overallStatus = 'CLEAR_INDICATIVE';
    overallStatusLabel = 'Indicative Low-Impact / Micro-Shoot Profile';
    overallStatusSummary =
      'No mapped heritage, coastal, biodiversity, or scenic-route overlays were triggered in the checked radius for a private-property micro shoot. Confirm final exemption directly with the City of Cape Town Film Permit Office.';
  } else {
    overallStatus = 'PERMIT_REQUIRED';
    overallStatusLabel = 'Municipal Permit Required';
    overallStatusSummary = `${preset.label} requires a formal ${input.mode === 'film' ? 'Film Permit' : 'Events Permit'} via ${preset.authorityOffice} (minimum ${minimumLeadTimeWorkingDays} working days lead time).`;
  }

  const triggeredCitations = citationKeys.map((key) => getStatutoryCitation(key));

  return {
    mode: input.mode,
    scalePreset: preset.code,
    tierCode: preset.code.toUpperCase(),
    tierLabel: preset.label,
    authorityOffice: preset.authorityOffice,
    overallStatus,
    overallStatusLabel,
    overallStatusSummary,
    minimumLeadTimeWorkingDays,
    estimatedReviewWindowLabel: preset.leadTimeLabel,
    requiresCoPermits: coPermitCount > 0,
    hasUnknownCoverage,
    unknownCoverageLayers: [...unknownLayers],
    triggeredCitations,
    checklist,
    operationalWarnings,
    disclaimer: FILM_EVENTS_STATUTORY_DISCLAIMER,
  };
}
