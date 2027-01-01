/**
 * ============================================================
 * FILE: src/services/environmental/nvffaFirebreakEvaluator.ts
 * PURPOSE:
 *   Deterministic evaluator for statutory firebreak, Fire Protection
 *   Association (FPA) membership, and defensible-space advisories under
 *   the National Veld and Forest Fire Act (Act 101 of 1998).
 *
 * RESPONSIBILITIES:
 *   - Evaluate parcel Wildland-Urban Interface (WUI) proximity against
 *     configured NVFFA buffer thresholds.
 *   - Fail closed to `UNKNOWN_COVERAGE` when WUI distance is unavailable.
 *   - Preserve advisory framing (screening intelligence, not formal legal
 *     or actuarial certification).
 *
 * ARCHITECTURE ROLE:
 *   Shared regulatory evaluator consumed by ClimateResilienceService and
 *   wildfireRiskService.
 * ============================================================
 */

export type NvffaComplianceStatus =
  | 'MANDATORY_INTERFACE'
  | 'BUFFER_ADVISORY'
  | 'STANDARD_COMPLIANCE'
  | 'UNKNOWN_COVERAGE';

export interface NvffaEvaluationInput {
  wuiDistanceMeters: number | null;
  wuiBoundaryStatus: 'available' | 'unavailable';
  fireWeatherElevated?: boolean;
  isRuralOrAgricultural?: boolean;
}

export interface NvffaFirebreakAssessment {
  status: NvffaComplianceStatus;
  firebreakPreparationRequired: boolean | null;
  fpaMembershipAdvisory: boolean;
  defensibleSpaceRequiredMeters: number | null;
  wuiBufferThresholdMeters: number;
  statutoryCitation: string;
  obligations: string[];
  advisoryNotice: string;
}

export const NVFFA_MANDATORY_WUI_BUFFER_METERS = 100;
export const NVFFA_ADVISORY_WUI_BUFFER_METERS = 500;
export const NVFFA_STATUTORY_CITATION =
  'National Veld and Forest Fire Act (Act 101 of 1998), Sections 12 and 34';

/**
 * Deterministically evaluates NVFFA (Act 101 of 1998) firebreak preparation,
 * Fire Protection Association membership advisories, and defensible-space
 * obligations from measured WUI conservation interface distance.
 */
export function evaluateNvffaFirebreakObligations(
  input: NvffaEvaluationInput,
): NvffaFirebreakAssessment {
  const { wuiDistanceMeters, wuiBoundaryStatus, fireWeatherElevated, isRuralOrAgricultural } = input;

  if (
    wuiBoundaryStatus !== 'available' ||
    wuiDistanceMeters === null ||
    !Number.isFinite(wuiDistanceMeters) ||
    wuiDistanceMeters < 0
  ) {
    return {
      status: 'UNKNOWN_COVERAGE',
      firebreakPreparationRequired: null,
      fpaMembershipAdvisory: true,
      defensibleSpaceRequiredMeters: null,
      wuiBufferThresholdMeters: NVFFA_ADVISORY_WUI_BUFFER_METERS,
      statutoryCitation: NVFFA_STATUTORY_CITATION,
      obligations: [
        'Live WUI conservation boundary coverage is unavailable; verify boundary adjacency against regional Fire Protection Association maps.',
        'Confirm statutory firebreak preparation duties under Section 12 of the National Veld and Forest Fire Act (Act 101 of 1998).',
        'Verify Fire Protection Association membership to avoid the statutory presumption of negligence under Section 34(1).',
      ],
      advisoryNotice:
        'Advisory screening notice: WUI distance could not be verified from live conservation boundaries. This output is screening intelligence and does not constitute formal legal or actuarial certification.',
    };
  }

  const roundedDistance = Math.round(wuiDistanceMeters);

  if (roundedDistance <= NVFFA_MANDATORY_WUI_BUFFER_METERS || isRuralOrAgricultural) {
    const defensibleSpace = roundedDistance <= 30 || fireWeatherElevated ? 30 : 15;
    const obligations = [
      `Prepare and maintain statutory boundary firebreaks under Section 12 of the National Veld and Forest Fire Act (Act 101 of 1998) (parcel is ${roundedDistance} m from conservation vegetation edge).`,
      'Enroll in the local Fire Protection Association (FPA) to mitigate the statutory presumption of negligence under Section 34(1).',
      `Maintain a ${defensibleSpace} m defensible-space fuel-reduction zone, ember-resistant vents, and non-combustible roof/gutter clearance.`,
    ];
    if (fireWeatherElevated) {
      obligations.push(
        'Elevated fire weather observed: suspend open burning and verify on-site firefighting water supply and access clearance.',
      );
    }

    return {
      status: 'MANDATORY_INTERFACE',
      firebreakPreparationRequired: true,
      fpaMembershipAdvisory: true,
      defensibleSpaceRequiredMeters: defensibleSpace,
      wuiBufferThresholdMeters: NVFFA_MANDATORY_WUI_BUFFER_METERS,
      statutoryCitation: NVFFA_STATUTORY_CITATION,
      obligations,
      advisoryNotice:
        'Advisory screening notice: Parcel lies within the immediate 100 m Wildland-Urban Interface zone. Confirm site-specific firebreak widths with the local Fire Protection Association and municipal fire chief; this is not formal legal or actuarial certification.',
    };
  }

  if (roundedDistance <= NVFFA_ADVISORY_WUI_BUFFER_METERS) {
    const defensibleSpace = fireWeatherElevated ? 15 : 10;
    const obligations = [
      `Parcel is ${roundedDistance} m from mapped conservation vegetation (within the ${NVFFA_ADVISORY_WUI_BUFFER_METERS} m ember-exposure buffer).`,
      `Maintain a ${defensibleSpace} m defensible-space clearance around structures and clear flammable vegetation from boundaries in alignment with Section 12 of Act 101 of 1998.`,
      'Consider Fire Protection Association (FPA) membership and estate-level fire management coordination under Sections 3 and 34.',
    ];
    if (fireWeatherElevated) {
      obligations.push(
        'Elevated fire weather observed: wind-borne ember spotting can exceed 500 m in Cape fynbos conditions.',
      );
    }

    return {
      status: 'BUFFER_ADVISORY',
      firebreakPreparationRequired: true,
      fpaMembershipAdvisory: true,
      defensibleSpaceRequiredMeters: defensibleSpace,
      wuiBufferThresholdMeters: NVFFA_ADVISORY_WUI_BUFFER_METERS,
      statutoryCitation: NVFFA_STATUTORY_CITATION,
      obligations,
      advisoryNotice:
        'Advisory screening notice: Parcel falls within the 500 m WUI ember-exposure buffer. Confirm municipal fire safety and FPA firebreak obligations; this output is screening intelligence rather than formal legal or actuarial certification.',
    };
  }

  return {
    status: 'STANDARD_COMPLIANCE',
    firebreakPreparationRequired: false,
    fpaMembershipAdvisory: false,
    defensibleSpaceRequiredMeters: 5,
    wuiBufferThresholdMeters: NVFFA_ADVISORY_WUI_BUFFER_METERS,
    statutoryCitation: NVFFA_STATUTORY_CITATION,
    obligations: [
      `Measured ${roundedDistance} m from mapped conservation vegetation (outside the 500 m immediate WUI buffer).`,
      'Maintain standard municipal fire safety compliance, cleared gutters, and seasonal veld-fire readiness; distance from conservation boundaries does not guarantee fire immunity.',
    ],
    advisoryNotice:
      'Advisory screening notice: Parcel is outside the 500 m immediate WUI buffer, but seasonal wind-driven embers and unmapped urban-edge vegetation can still pose fire risk. This is screening intelligence rather than formal legal or actuarial certification.',
  };
}
