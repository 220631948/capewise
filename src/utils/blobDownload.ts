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
 *   - downloadPdfBytes(bytes, filename)
 *
 * DEPENDENCIES:
 *   - None (browser/standard Web APIs only: URL, document, setTimeout)
 *
 * DATA FLOW:
 *   Input:
 *     Blob payload or PDF Uint8Array bytes and target download filename string
 *   Output:
 *     Triggers a browser file download and schedules URL revocation after 1000ms
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Added downloadPdfBytes(bytes, filename) backed by downloadBlob
 *     so all statutory PDF export surfaces share 1000ms deferred URL revocation.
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

export function downloadPdfBytes(bytes: Uint8Array, filename: string): void {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: 'application/pdf' });
  downloadBlob(blob, filename);
}

/**
 * Opens generated vector PDF bytes in a new browser tab for native PDF viewer
 * preview and printing, falling back to a direct file download if popups are blocked.
 */
export function openPdfBytesForPreview(bytes: Uint8Array, filename: string): void {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);

  const openedWindow =
    typeof window !== 'undefined' && typeof window.open === 'function'
      ? window.open(url, '_blank', 'noopener,noreferrer')
      : null;

  if (!openedWindow) {
    URL.revokeObjectURL(url);
    downloadBlob(blob, filename);
    return;
  }

  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
