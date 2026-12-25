/**
 * ============================================================
 * FILE: src/utils/blobDownload.ts
 * PURPOSE:
 *   Shared browser Blob file download utility used across map,
 *   planning, property, valuation, and billing export flows.
 *   Centralizes object URL creation, hidden anchor attachment,
 *   try/finally DOM cleanup, and immediate or deferred URL revocation.
 *
 * RESPONSIBILITIES:
 *   - Create an object URL via global URL.createObjectURL(blob)
 *   - Attach a hidden anchor element to document.body and trigger click()
 *   - Remove the anchor element in finally even if click() throws
 *   - Revoke the object URL immediately or after options.revokeDelayMs
 *
 * ARCHITECTURE ROLE:
 *   Zero-dependency utility imported by frontend services, pages,
 *   components, and utility modules that trigger Blob downloads.
 *
 * KEY ELEMENTS:
 *   - DownloadBlobOptions
 *   - downloadBlob
 *
 * DEPENDENCIES:
 *   - Browser / Node globals: Blob, URL, document, setTimeout
 *   - Zero internal module imports
 *
 * DATA FLOW:
 *   Input:
 *     blob: Blob, filename: string, options?: DownloadBlobOptions
 *   Output:
 *     Side effect triggering a browser file download and object URL cleanup
 *
 * CHANGE NOTES:
 *   - Uses global URL (not window.URL) so Node test environments without
 *     window work reliably.
 *   - Uses setAttribute('download', filename) and style.display = 'none'
 *     for compatibility with minimal anchor stubs in regression tests.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly free of internal imports (especially
 *     src/services/ or pdf-lib) to preserve lazy chunk boundaries.
 * ============================================================
 */

export interface DownloadBlobOptions {
  /**
   * Optional delay in milliseconds before calling `URL.revokeObjectURL(url)`.
   * When omitted or non-positive, the object URL is revoked immediately in `finally`.
   */
  revokeDelayMs?: number;
}

/**
 * Triggers a browser file download for a Blob with deterministic DOM cleanup
 * and configurable object URL revocation timing.
 */
export function downloadBlob(
  blob: Blob,
  filename: string,
  options?: DownloadBlobOptions,
): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  let appended = false;

  try {
    a.href = url;
    a.setAttribute('download', filename);
    a.style.display = 'none';
    document.body.appendChild(a);
    appended = true;
    a.click();
  } finally {
    if (appended) {
      document.body.removeChild(a);
    }
    const revokeDelayMs = options?.revokeDelayMs;
    if (typeof revokeDelayMs === 'number' && Number.isFinite(revokeDelayMs) && revokeDelayMs > 0) {
      setTimeout(() => URL.revokeObjectURL(url), revokeDelayMs);
    } else {
      URL.revokeObjectURL(url);
    }
  }
}
