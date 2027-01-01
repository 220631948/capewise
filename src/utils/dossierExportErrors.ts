/**
 * ============================================================
 * FILE: src/utils/dossierExportErrors.ts
 * PURPOSE:
 *   Maps HTTP error responses from server-side PDF sealing endpoints
 *   (POST /api/planning/dossier/generate) into clear, actionable recovery
 *   messages for compliance workbenches without client-side seal fallback.
 *
 * RESPONSIBILITIES:
 *   - Format HTTP 400 (missing/invalid parcel attributes), 401 (unauthenticated),
 *     402 (quota/credits exhausted), 403 (forbidden/tenant missing),
 *     429 (rate limited), and 5xx (server/sealing failure) responses
 *   - Keep all user-facing copy free of internal jargon or governance markers
 *
 * ARCHITECTURE ROLE:
 *   Shared browser-safe utility consumed by LiquorSitingWorkbench and
 *   OutdoorAdvertisingWorkbench.
 *
 * KEY ELEMENTS:
 *   - DossierExportErrorPayload
 *   - DossierExportErrorPresentation
 *   - mapDossierExportError()
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript)
 *
 * DATA FLOW:
 *   Input:  HTTP status code + optional parsed JSON error payload
 *   Output: { title, message, recoveryHint } for inline banners or toasts
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created for unified server-sealed PDF export error handling.
 * ============================================================
 */

export interface DossierExportErrorPayload {
  error?: string;
  code?: string;
  missingFields?: string[];
}

export interface DossierExportErrorPresentation {
  title: string;
  message: string;
}

const FIELD_LABELS: Record<string, string> = {
  erfNumber: 'Erf number',
  suburb: 'suburb',
  zoningCode: 'zoning code',
  extentM2: 'parcel area (m²)',
  valuationZar: 'municipal valuation',
  coordinates: 'parcel coordinates',
  screening: 'screening results',
};

function formatMissingFields(missingFields?: string[]): string | null {
  if (!Array.isArray(missingFields) || missingFields.length === 0) {
    return null;
  }
  const labels = missingFields.map((field) => FIELD_LABELS[field] || field);
  return labels.join(', ');
}

/**
 * Maps an HTTP error status and optional server JSON payload from a sealed
 * dossier export endpoint to a clear, actionable user-facing error message.
 */
export function mapDossierExportError(
  status: number,
  payload?: DossierExportErrorPayload | null,
): DossierExportErrorPresentation {
  if (status === 400) {
    const missingList = formatMissingFields(payload?.missingFields);
    if (missingList) {
      return {
        title: 'Incomplete Parcel Details',
        message: `Complete the required parcel details (${missingList}) before exporting a sealed PDF.`,
      };
    }
    return {
      title: 'Invalid Export Details',
      message:
        payload?.error ||
        'Some required parcel or screening details are missing or invalid. Review the parcel inputs and try again.',
    };
  }

  if (status === 401) {
    return {
      title: 'Sign-In Required',
      message: 'Your session has expired or you are signed out. Sign in again to export a sealed PDF.',
    };
  }

  if (status === 402) {
    return {
      title: 'Export Quota Reached',
      message:
        'Your monthly export quota or prepaid credits are exhausted. Upgrade your plan or top up credits in Billing & Plans to export a sealed PDF.',
    };
  }

  if (status === 403) {
    return {
      title: 'Export Permission Required',
      message:
        'You do not have permission to export sealed dossiers for this workspace. Contact your workspace administrator or switch to an authorized account.',
    };
  }

  if (status === 429) {
    return {
      title: 'Too Many Export Requests',
      message: 'You have reached the temporary export rate limit. Wait a moment and try again.',
    };
  }

  if (status >= 500) {
    return {
      title: 'Sealing Service Unavailable',
      message:
        'The server could not seal and register this PDF right now. Please try again in a moment.',
    };
  }

  return {
    title: 'PDF Export Failed',
    message:
      payload?.error || `Unable to export a sealed PDF (status ${status}). Please try again.`,
  };
}
