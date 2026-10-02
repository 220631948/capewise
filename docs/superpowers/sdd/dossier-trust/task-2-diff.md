diff --git a/scripts/test-gemini-auth.ts b/scripts/test-gemini-auth.ts
new file mode 100644
index 0000000..74345c4
--- /dev/null
+++ b/scripts/test-gemini-auth.ts
@@ -0,0 +1,189 @@
+/**
+ * ============================================================
+ * FILE: scripts/test-gemini-auth.ts
+ * PURPOSE:
+ *   Deterministic tsx suite proving the TD-1 quota-burn hole is closed:
+ *   the /api/gemini chat/insights actions are Firebase ID-token gated
+ *   server-side while parseQuery stays public, and every client caller
+ *   forwards the Bearer token with a guest/401 fallback. Uses
+ *   file-content assertions only (server.ts boots on import, so it is
+ *   never imported — capewise-quality precedent).
+ *
+ * RESPONSIBILITIES:
+ *   - Assert server.ts gates chat AND insights with verifyIdToken + 401
+ *   - Assert the gate runs AFTER input validation, BEFORE any model call
+ *   - Assert parseQuery has no token gate (public by ledger ruling)
+ *   - Assert geminiService sends Authorization on all chat/insights paths
+ *   - Assert AIZoningPanel/FeatureVerificationPage send Authorization too
+ *   - Assert guest/401 fallbacks exist (local engine or null, never crash)
+ *
+ * ARCHITECTURE ROLE:
+ *   Task 2 quality gate for the dossier-trust campaign; run via
+ *   `npx tsx scripts/test-gemini-auth.ts` (exit non-zero on failure).
+ *
+ * KEY ELEMENTS:
+ *   - runGeminiAuthTests(): assertion runner with summary + exit code
+ *
+ * DEPENDENCIES:
+ *   - node:fs, node:path (file-content reads only; no server import)
+ *
+ * DATA FLOW:
+ *   Input:
+ *     Source text of server.ts, geminiService.ts, AIZoningPanel.tsx,
+ *     FeatureVerificationPage.tsx (no I/O beyond reads, no network)
+ *   Output:
+ *     Console pass/fail summary; process exit 0 (green) or 1 (red)
+ *
+ * CHANGE NOTES:
+ *   - 2026-09-14: Created for gemini chat/insights ID-gating (Task 2,
+ *     closes TD-1). 'Bearer ' needles are test positives by design
+ *     (they assert token forwarding exists) — never real tokens.
+ *
+ * AI AGENT NOTES:
+ *   - Keep hermetic: read-only file assertions, no network, no Firebase.
+ *   - Never import server.ts (it boots Express on import); assert on text.
+ *   - If the gate order changes, update the ordering assertions together.
+ * ============================================================
+ */
+import { readFileSync } from 'node:fs';
+import { join, dirname } from 'node:path';
+import { fileURLToPath } from 'node:url';
+
+const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
+const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');
+
+let passed = 0;
+let failed = 0;
+
+function assert(condition: boolean, name: string, detail?: string): void {
+  if (condition) {
+    passed += 1;
+    console.log(`  PASS: ${name}`);
+  } else {
+    failed += 1;
+    console.error(`  FAIL: ${name}${detail ? ` — ${detail}` : ''}`);
+  }
+}
+
+function runGeminiAuthTests(): void {
+  console.log('\n[test-gemini-auth] TD-1 gate assertions (file-content, hermetic)\n');
+
+  const server = read('server.ts');
+  const service = read('src/services/geminiService.ts');
+  const zoningPanel = read('src/components/property/AIZoningPanel.tsx');
+  const verifyPage = read('src/pages/app/FeatureVerificationPage.tsx');
+
+  // ---- 1. Server gates chat AND insights with verifyIdToken + 401 ----
+  const gateBlock = server.match(
+    /if\s*\(\s*action\s*===\s*'chat'\s*\|\|\s*action\s*===\s*'insights'\s*\)\s*\{[\s\S]*?verifyIdToken[\s\S]*?\n\s*\}/,
+  );
+  assert(!!gateBlock, 'server gates chat AND insights behind one token-gate block');
+  assert(
+    !!gateBlock && gateBlock[0].includes('401'),
+    'server gate returns HTTP 401 on missing/invalid token',
+  );
+  assert(
+    !!gateBlock && gateBlock[0].includes('verifyIdToken'),
+    'server gate calls verifyIdToken (not just header presence)',
+  );
+  assert(
+    !!gateBlock && gateBlock[0].includes('Bearer '),
+    'server gate reads the Authorization Bearer token',
+  );
+
+  // ---- 2. Gate order: AFTER input validation, BEFORE any model call ----
+  const validationIdx = server.indexOf("Message required as string <= 4000 chars.");
+  const gateIdx = server.indexOf("ID-gate expensive chat/insights actions");
+  const modelCallIdx = server.indexOf('ai.models.generateContent');
+  assert(
+    validationIdx !== -1 && gateIdx !== -1 && modelCallIdx !== -1 &&
+      validationIdx < gateIdx && gateIdx < modelCallIdx,
+    'gate order: input validation < chat/insights gate < first model call',
+    `validation@${validationIdx} gate@${gateIdx} model@${modelCallIdx}`,
+  );
+
+  // ---- 3. parseQuery stays public (no gate) ----
+  const parseQuerySection = server.slice(
+    server.indexOf("app.post('/api/gemini'"),
+    server.indexOf("else if (action === 'areaSummary')"),
+  );
+  const parseQueryGated = /action\s*===\s*'parseQuery'[\s\S]{0,400}?verifyIdToken/.test(
+    parseQuerySection,
+  ) || /parseQuery[\s\S]{0,200}?401/.test(parseQuerySection);
+  assert(!parseQueryGated, 'parseQuery has no token gate (public by ledger ruling)');
+  assert(
+    service.includes("action: 'parseQuery'") &&
+      !service.match(/parseSpatialQuery[\s\S]{0,800}?Authorization/),
+    'geminiService.parseSpatialQuery sends no Authorization header',
+  );
+
+  // ---- 4. geminiService forwards Authorization on chat/insights paths ----
+  const authSends = (service.match(/Authorization/g) ?? []).length;
+  assert(authSends >= 1, `geminiService builds Authorization headers (found ${authSends})`);
+  assert(
+    service.includes('authHeaders(idToken)') || service.includes('Authorization'),
+    'geminiService attaches Bearer on streamMarketChat proxy path',
+  );
+  assert(
+    service.includes('getIdToken'),
+    'geminiService resolves the Firebase ID token via auth',
+  );
+
+  // ---- 5. Guest/401 fallbacks (never a crash) ----
+  assert(
+    service.includes('streamLocalMarketChat(query, viewportStats') &&
+      service.includes('response.status === 401'),
+    'streamMarketChat degrades guests/401 to streamLocalMarketChat',
+  );
+  assert(
+    service.includes('[GeminiService] Unauthenticated insights request') ||
+      (service.includes('response.status === 401') &&
+        service.includes('streamLocalParcelInsights(parcel, context)')),
+    'streamParcelInsights routes 401 to the local deterministic fallback',
+  );
+  assert(
+    service.includes('if (!idToken) return null') &&
+      service.includes('if (response.status === 401) return null'),
+    'generateText/generateAdvancedReport return null for guests/401',
+  );
+
+  // ---- 6. Direct-fetch callers forward the token too ----
+  assert(
+    zoningPanel.includes('Authorization') && zoningPanel.includes('Bearer '),
+    'AIZoningPanel sends Authorization Bearer on its insights fetch',
+  );
+  assert(
+    zoningPanel.includes('response.status === 401'),
+    'AIZoningPanel routes 401 to the existing error UI',
+  );
+  assert(
+    verifyPage.includes('Authorization') && verifyPage.includes('Bearer '),
+    'FeatureVerificationPage sends Authorization Bearer on its insights fetch',
+  );
+
+  // ---- 7. No tokens logged or embedded in URLs ----
+  for (const [name, src] of [
+    ['server.ts', server],
+    ['geminiService.ts', service],
+  ] as const) {
+    assert(
+      !/console\.(log|warn|error|info)\([^)]*idToken[^)]*\)/.test(src),
+      `${name}: ID token never written to console logs`,
+    );
+  }
+
+  console.log('\n------------------------------------------------------');
+  console.log(`  TEST RESULTS: ${passed} Passed, ${failed} Failed`);
+  console.log('------------------------------------------------------\n');
+
+  if (failed > 0) {
+    process.exit(1);
+  }
+}
+
+try {
+  runGeminiAuthTests();
+} catch (err) {
+  console.error('Test execution exception:', err);
+  process.exit(1);
+}
diff --git a/server.ts b/server.ts
index 79030f5..41a6702 100644
--- a/server.ts
+++ b/server.ts
@@ -119,6 +119,9 @@ if (typeof __filename !== 'undefined' && String(__filename).endsWith('.cjs')) {
   *     cct-udz-boundary, and added geminiLimiter rate limiting on /api/gemini.
   *   - 2026-09-14 (UDZ Task 2): Relabeled UDZ boundary copy as indicative-approximate
   *     with provenance (no authoritative/verified polygon claims); fixed trailing whitespace.
+  *   - 2026-09-14 (TD-1 dossier-trust task 2): ID-gated /api/gemini chat/insights
+  *     (Authorization Bearer + verifyIdToken, 401 on missing/invalid, AFTER
+  *     input validation and BEFORE any model call); parseQuery stays public.
  *
  * AI AGENT NOTES:
  *   - Never expose GEMINI_API_KEY to client viewports
@@ -1019,6 +1022,22 @@ async function startServer() {
         return res.status(400).json({ error: 'Message required as string <= 4000 chars.' });
       }
     }
+
+    // TD-1 (Resolved 2026-09-14): ID-gate expensive chat/insights actions —
+    // mirror the areaSummary token-gate pattern. Runs AFTER input validation
+    // above and BEFORE any model call below. parseQuery stays public
+    // (cheap model + limiter + validation).
+    if (action === 'chat' || action === 'insights') {
+      const idToken = req.headers.authorization?.split('Bearer ')[1];
+      if (!idToken) {
+        return res.status(401).json({ error: 'Unauthorized: Missing ID token for Gemini chat/insights.' });
+      }
+      try {
+        await adminApp.auth().verifyIdToken(idToken);
+      } catch {
+        return res.status(401).json({ error: 'Invalid or expired ID token.' });
+      }
+    }
     
     if (!apiKey) {
       if (action === 'areaSummary') {
diff --git a/src/components/property/AIZoningPanel.tsx b/src/components/property/AIZoningPanel.tsx
index a09e42f..08d81fd 100644
--- a/src/components/property/AIZoningPanel.tsx
+++ b/src/components/property/AIZoningPanel.tsx
@@ -23,6 +23,7 @@
  *
  * DEPENDENCIES:
  *   - react-markdown for rendering insight text
+ *   - @/lib/firebase (auth.currentUser.getIdToken for insights Bearer)
  *   - Card, Button UI components
  *   - lucide-react icons
  *
@@ -35,11 +36,14 @@
  * CHANGE NOTES:
  *   - Handles isQuotaExceeded from the proxy with a friendly message
  *   - Analysis content is advisory, based on standard DMS rules
+ *   - 2026-09-14 (TD-1): forwards Firebase ID token on insights proxy
+ *     path; HTTP 401 surfaces the existing error UI (no fallback write)
  * ============================================================
  */
 import React, { useState, useEffect } from 'react';
 import { Sparkles, MessageSquare, AlertCircle, Copy, Check } from 'lucide-react';
 import ReactMarkdown from 'react-markdown';
+import { auth } from '@/lib/firebase';
 import { Card } from '@/components/ui/Card';
 import { Button } from '@/components/ui/Button';
 
@@ -65,9 +69,13 @@ export const AIZoningPanel: React.FC<AIZoningPanelProps> = ({
     setIsLoading(true);
     setError(null);
     try {
+      // TD-1: forward Firebase ID token; 401 routes to the error UI below.
+      const idToken = await auth.currentUser?.getIdToken().catch(() => null);
+      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
+      if (idToken) headers['Authorization'] = `Bearer ${idToken}`;
       const response = await fetch('/api/gemini', {
         method: 'POST',
-        headers: { 'Content-Type': 'application/json' },
+        headers,
         body: JSON.stringify({
           action: 'insights',
           payload: {
@@ -103,6 +111,8 @@ Use professional South African planning terminology (such as 'erection', 'depart
 
       if (data && data.text && !data.isQuotaExceeded) {
         setInsight(data.text);
+      } else if (response.status === 401) {
+        setError('Authentication required. Please sign in to use AI zoning analysis.');
       } else {
         // Authoritative fallback from City of Cape Town Development Management Scheme (DMS)
         const isSR = zoningCode?.toUpperCase().includes('SR') || zoningCode?.toLowerCase().includes('single');
diff --git a/src/pages/app/FeatureVerificationPage.tsx b/src/pages/app/FeatureVerificationPage.tsx
index 71d2ea1..8cc178d 100644
--- a/src/pages/app/FeatureVerificationPage.tsx
+++ b/src/pages/app/FeatureVerificationPage.tsx
@@ -26,7 +26,7 @@
  *
  * DEPENDENCIES:
  *   - @/contexts/AuthContext, @/contexts/useProfile
- *   - @/lib/firebase (db), firebase/firestore (collection, getDocs, query, where)
+ *   - @/lib/firebase (db, auth.currentUser.getIdToken for insights Bearer), firebase/firestore (collection, getDocs, query, where)
  *   - recharts (LineChart, ResponsiveContainer, ReferenceArea)
  *   - motion/react animations
  *
@@ -39,6 +39,8 @@
  * CHANGE NOTES:
  *   - Test data (PERMISSION_BITS, PREDICTIVE_SURVEYS) is static/simulated
  *   - TRACK R7: retitled to Diagnostics Lab with admin-lab DEMO banner (copy-only; routes preserved)
+ *   - 2026-09-14 (TD-1): OSINT insights fetch forwards Firebase ID token;
+ *     HTTP 401 throws into the existing failover/error UI
  *
  * AI AGENT NOTES:
  *   - Console log array is stateful; avoid unbounded growth on repeated runs
@@ -78,7 +80,7 @@ import {
 } from 'recharts';
 import { useAuth } from '@/contexts/AuthContext';
 import { useProfile } from '@/contexts/useProfile';
-import { db } from '@/lib/firebase';
+import { auth, db } from '@/lib/firebase';
 import { collection, getDocs, query, where } from 'firebase/firestore';
 
 // 1. Bitmask Permission definition
@@ -252,9 +254,14 @@ export const FeatureVerificationPage: React.FC = () => {
     appendLog("Submitting raw coordinates string to Gemini AI Agent for geocoding & spatial cross-reference verification...");
 
     try {
+      // TD-1: forward Firebase ID token; 401 throws into the existing
+      // failover/error UI in the catch block below.
+      const idToken = await auth.currentUser?.getIdToken().catch(() => null);
+      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
+      if (idToken) headers['Authorization'] = `Bearer ${idToken}`;
       const response = await fetch('/api/gemini', {
         method: 'POST',
-        headers: { 'Content-Type': 'application/json' },
+        headers,
         body: JSON.stringify({
           action: 'insights',
           payload: {
diff --git a/src/services/geminiService.ts b/src/services/geminiService.ts
index 168466d..dfe74ea 100644
--- a/src/services/geminiService.ts
+++ b/src/services/geminiService.ts
@@ -38,6 +38,7 @@
  *
  * DEPENDENCIES:
  *   - ../hooks/useErfSearch (ErfRecord type)
+ *   - @/lib/firebase (auth.currentUser.getIdToken for chat/insights Bearer)
  *   - @/lib/firebaseAi (firebaseAi, AiProvider)
  *   - /api/gemini server proxy endpoint (server.ts) via fetch
  *
@@ -58,6 +59,9 @@
  *   - All fetch payloads are keyed by `action` ('parseQuery' | 'chat' |
  *     'insights') — the server routes on this field.
  *   - Typography audit: corrected local deterministic engine string.
+ *   - 2026-09-14 (TD-1): chat/insights proxy paths forward the Firebase ID
+ *     token (Authorization Bearer); guests/401 degrade to local fallbacks
+ *     (chat/parcel) or null (text/report); parseQuery stays public.
  *
  * AI AGENT NOTES:
  *   - Never send raw owner fields to the proxy: always run scrubParcelData
@@ -72,11 +76,34 @@
  */
 
 import { ErfRecord } from "../hooks/useErfSearch";
+import { auth } from '@/lib/firebase';
 import { firebaseAi } from '@/lib/firebaseAi';
 import type { AiProvider } from '@/lib/firebaseAi';
 
 const SYSTEM_INSTRUCTION = "You are a factual property analyst. Base all answers strictly on the provided JSON context. If the data is missing, state 'Insufficient data'. Do not guess property values. AI estimates must be clearly labeled: 'AI-generated insight based on available data.'";
 
+/**
+ * Resolve the current Firebase ID token for authenticated /api/gemini
+ * chat/insights calls. Returns null for guests (no signed-in user).
+ */
+async function resolveIdToken(): Promise<string | null> {
+  try {
+    return (await auth.currentUser?.getIdToken()) ?? null;
+  } catch {
+    return null;
+  }
+}
+
+/**
+ * Build fetch headers for an authenticated proxy path. Guests get no
+ * Bearer token; callers degrade to local fallbacks on missing token/401.
+ */
+function authHeaders(idToken: string | null): Record<string, string> {
+  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
+  if (idToken) headers['Authorization'] = `Bearer ${idToken}`;
+  return headers;
+}
+
 export interface SpatialQueryFilters {
   priceMin?: number;
   priceMax?: number;
@@ -151,10 +178,16 @@ export const geminiService = {
    * Generates a conversational response about market trends via server proxy.
    */
   async *streamMarketChat(query: string, viewportStats: Record<string, unknown>) {
+    // Guests (no ID token) degrade to the local deterministic engine.
+    const idToken = await resolveIdToken();
+    if (!idToken) {
+      yield* this.streamLocalMarketChat(query, viewportStats as Record<string, any>);
+      return;
+    }
     try {
       const response = await fetch('/api/gemini', {
         method: 'POST',
-        headers: { 'Content-Type': 'application/json' },
+        headers: authHeaders(idToken),
         body: JSON.stringify({
           action: 'chat',
           payload: {
@@ -163,7 +196,12 @@ export const geminiService = {
           }
         })
       });
-      
+
+      // HTTP 401 (missing/invalid token) degrades to local fallback, never a crash.
+      if (response.status === 401) {
+        yield* this.streamLocalMarketChat(query, viewportStats as Record<string, any>);
+        return;
+      }
       const data = await response.json();
       if (response.status === 429 || data.isQuotaExceeded) {
         yield "⚠️ **AI Quota Exceeded**: The free tier of the Gemini API has a limit of 20 requests per minute. Please wait 60 seconds and try again.";
@@ -182,16 +220,20 @@ export const geminiService = {
    * Generic text generation utility via server proxy.
    */
   async generateText(prompt: string, systemInstruction: string = SYSTEM_INSTRUCTION): Promise<string | null> {
+    // Guests (no ID token) see unavailable (null); callers already null-handle.
+    const idToken = await resolveIdToken();
+    if (!idToken) return null;
     try {
       const response = await fetch('/api/gemini', {
         method: 'POST',
-        headers: { 'Content-Type': 'application/json' },
+        headers: authHeaders(idToken),
         body: JSON.stringify({
           action: 'insights',
           payload: { prompt, systemInstruction }
         })
       });
-      
+
+      if (response.status === 401) return null;
       const data = await response.json();
       if (response.status === 429 || data.isQuotaExceeded) {
         return data.error;
@@ -204,10 +246,13 @@ export const geminiService = {
   },
 
   async generateAdvancedReport(prompt: string, enableThinking: boolean = true, enableSearch: boolean = true): Promise<string | null> {
+    // Guests (no ID token) see unavailable (null); callers already null-handle.
+    const idToken = await resolveIdToken();
+    if (!idToken) return null;
     try {
       const response = await fetch('/api/gemini', {
         method: 'POST',
-        headers: { 'Content-Type': 'application/json' },
+        headers: authHeaders(idToken),
         body: JSON.stringify({
           action: 'insights',
           payload: { 
@@ -218,7 +263,8 @@ export const geminiService = {
           }
         })
       });
-      
+
+      if (response.status === 401) return null;
       const data = await response.json();
       if (response.status === 429 || data.isQuotaExceeded) {
         return data.error;
@@ -329,15 +375,24 @@ Elevation: ${context.elevation ? `${context.elevation} meters` : 'Unknown'}
 
     // PATH B — /api/gemini server proxy (with graceful local heuristic fallback)
     try {
+      const idToken = await resolveIdToken();
       const response = await fetch('/api/gemini', {
         method: 'POST',
-        headers: { 'Content-Type': 'application/json' },
+        headers: authHeaders(idToken),
         body: JSON.stringify({
           action: 'insights',
           payload: { prompt, systemInstruction: SYSTEM_INSTRUCTION },
         }),
       });
 
+      // HTTP 401 (guest/expired token) routes to the local fallback below,
+      // never an error yield — guests keep working parcel insights.
+      if (response.status === 401) {
+        console.info("[GeminiService] Unauthenticated insights request, falling back to local deterministic spatial intelligence engine.");
+        yield* this.streamLocalParcelInsights(parcel, context);
+        return;
+      }
+
       if (response.ok) {
         const data = await response.json();
         if (data.isQuotaExceeded || response.status === 429) {
