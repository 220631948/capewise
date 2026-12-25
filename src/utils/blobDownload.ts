/**
 * ============================================================
 * FILE: src/utils/blobDownload.ts
 * PURPOSE:
 *   Shared browser Blob file download utility providing uniform hidden
 *   anchor DOM attachment, try/finally cleanup, and 1000ms deferred
 *   object URL revocation across all frontend export surfaces.
 *
 * RESPONSIBILITIES:
 *   - Create an object URL from a Blob using global URL.createObjectURL
 *   - Attach a hidden anchor element with the download attribute to document.body
 *   - Trigger the browser download click and guarantee anchor removal and
 *     1000ms deferred URL revocation in a try/finally block
 *
 * ARCHITECTURE ROLE:
 *   Zero-dependency leaf utility imported by pages, components, services,
 *   and other utilities that export client-side Blobs (CSV, GeoJSON, DXF,
 *   JSON, PDF, TXT, IPYNB, PY).
 *
 * KEY ELEMENTS:
 *   - downloadBlob(blob, filename)
 *
 * DEPENDENCIES:
 *   - None (browser/standard Web APIs only: URL, document, setTimeout)
 *
 * DATA FLOW:
 *   Input:
 *     Blob payload and target download filename string
 *   Output:
 *     Triggers a browser file download and schedules URL revocation after 1000ms
 *
 * CHANGE NOTES:
 *   - 1000ms deferred revocation prevents interrupted downloads across browsers
 *     and preserves synchronous resolveObjectURL inspection in regression tests.
 *   - Uses global URL (not window.URL) and tracks append state before removal
 *     so Node test environments and error paths remain deterministic.
 *
 * AI AGENT NOTES:
 *   - Keep this module free of internal imports (especially src/services/ or
 *     PDF libraries) so lazy chunk boundary checks stay green.
 * ============================================================
 */

export function downloadBlob(blob: Blob, filename: string): void {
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
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
