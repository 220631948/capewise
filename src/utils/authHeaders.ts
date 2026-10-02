/**
 * ============================================================
 * FILE: src/utils/authHeaders.ts
 * PURPOSE:
 *   Centralized authentication header builder for authenticated backend
 *   requests, including /api/gemini and planning copilot endpoints.
 *
 * RESPONSIBILITIES:
 *   - Retrieve current Firebase Auth ID token asynchronously
 *   - Formulate 'Authorization: Bearer <idToken>' header
 *   - Provide fallback headers when unauthenticated (fail-soft for client,
 *     server middleware will strictly enforce policy)
 *
 * ARCHITECTURE ROLE:
 *   Shared client-side header helper for authenticated browser-to-server
 *   calls. Imported by geminiService, firebaseAi, AIZoningPanel,
 *   FeatureVerificationPage, and siteAssemblyService after /api/gemini was
 *   gated with requireAuth(). Deliberately dependency-light (Firebase auth
 *   only) to avoid the circular import that previously existed between
 *   geminiService and firebaseAi.
 *
 * KEY ELEMENTS:
 *   - getAuthHeaders()
 *
 * DEPENDENCIES:
 *   - @/lib/firebase (auth)
 *
 * DATA FLOW:
 *   Input: Active Firebase user session
 *   Output: Record<string, string> containing Content-Type and Authorization
 *
 * CHANGE NOTES:
 *   - 2026-10-01: Extracted shared getAuthHeaders helper to eliminate circular
 *     dependencies between geminiService and firebaseAi.
 *
 * AI AGENT NOTES:
 *   - Never cache tokens indefinitely; always call getIdToken() to allow
 *     Firebase SDK to refresh expired tokens automatically.
 * ============================================================
 */
import { auth } from '@/lib/firebase';

export async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  try {
    const token = await auth.currentUser?.getIdToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
  } catch {
    // Fail-soft: server auth middleware will enforce
  }
  return headers;
}
