/**
 * ============================================================
 * FILE: src/server/text/sanitizeAgentText.ts
 * PURPOSE:
 *   Pure text normalizer shared by server.ts planning handlers and the
 *   extracted valuation objection packet handler. Promoted verbatim from
 *   server.ts as part of modularization slice S2 so both call sites use the
 *   exact same control-character stripping and truncation semantics.
 *
 * RESPONSIBILITIES:
 *   - Coerce any value to a string
 *   - Strip C0 control characters that pdf-lib cannot render (except tab,
 *     line feed and carriage return)
 *   - Truncate to the caller-supplied maximum length (default 2000)
 *
 * ARCHITECTURE ROLE:
 *   Framework-free server text helper. No Express, Firebase or DB imports;
 *   safe to import from route handler factories and from the host.
 *
 * KEY ELEMENTS:
 *   - sanitizeAgentText
 *
 * DEPENDENCIES:
 *   - None (standard library String prototype only)
 *
 * DATA FLOW:
 *   Input: untrusted request field and optional max length.
 *   Output: sanitized string, safe for PDF rendering and JSON echo.
 *
 * CHANGE NOTES:
 *   - Body is byte-identical to the former local definition in server.ts.
 *   - Do not "improve" the regex: changing which control characters survive
 *     changes generated dossier content.
 *
 * AI AGENT NOTES:
 *   - This is not an authorization or HTML-escaping function. Do not rely on
 *     it to prevent injection; it only normalizes unprintable characters.
 * ============================================================
 */

export function sanitizeAgentText(value: string, max = 2000): string {
  // Intentional: pdf-lib cannot render these C0 controls; regex is the original byte contract.
  // eslint-disable-next-line no-control-regex
  const controlChars = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g;
  return String(value || '')
    .replace(controlChars, '')
    .slice(0, max);
}
