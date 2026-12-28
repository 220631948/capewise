/**
 * ============================================================
 * FILE: packages/privacy-egress/src/index.ts
 * PURPOSE:
 *   Public entry point for the @capewise/privacy-egress pure-TypeScript
 *   package. Re-exports allowlist DTO projectors, the LlmEgressGateway
 *   wrapper, centralized MCP response serializer, free-text PII redactor,
 *   and redacted server-side audit logger.
 *
 * RESPONSIBILITIES:
 *   - Expose a single shared privacy egress API to root app and functions/
 *
 * ARCHITECTURE ROLE:
 *   Package barrel exported via package.json dual ESM/CJS entry points.
 *
 * KEY ELEMENTS:
 *   - createLlmEgressGateway, LlmEgressGateway
 *   - projectParcelFeature, projectParcelFeatureCollection, projectParcelPayload
 *   - projectAgentToolResult, projectPropertyDossier
 *   - projectMcpToolResponse, serializeMcpToolResponse
 *   - redactFreeTextPii, stripControlChars
 *   - emitPrivacyAuditEvent, setDefaultPrivacyAuditLogger
 *
 * DEPENDENCIES:
 *   - ./auditLog.js, ./llmGateway.js, ./mcpSerializer.js, ./projectors.js,
 *     ./redactor.js, ./types.js
 *
 * DATA FLOW:
 *   Input/Output: Re-exported pure-TypeScript functions and types.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial package barrel export.
 *
 * AI AGENT NOTES:
 *   - Maintain zero framework dependencies and zero Node-only imports in src/.
 * ============================================================
 */

export * from './types.js';
export * from './auditLog.js';
export * from './redactor.js';
export * from './projectors.js';
export * from './llmGateway.js';
export * from './mcpSerializer.js';
