diff --git a/package-lock.json b/package-lock.json
index 37e8e6c..bd13515 100644
--- a/package-lock.json
+++ b/package-lock.json
@@ -44,6 +44,7 @@
         "algoliasearch": "^5.57.0",
         "class-variance-authority": "^0.7.1",
         "clsx": "^2.1.1",
+        "compression": "^1.8.2",
         "cors": "^2.8.6",
         "d3": "^7.9.0",
         "date-fns": "^4.4.0",
@@ -97,6 +98,7 @@
         "@eslint/js": "^10.0.1",
         "@firebase/eslint-plugin-security-rules": "^0.0.2",
         "@playwright/test": "^1.63.0",
+        "@types/compression": "^1.8.1",
         "@types/cors": "^2.8.19",
         "@types/d3": "^7.4.3",
         "@types/eslint": "^9.6.1",
@@ -7446,6 +7448,17 @@
         "@types/node": "*"
       }
     },
+    "node_modules/@types/compression": {
+      "version": "1.8.1",
+      "resolved": "https://registry.npmjs.org/@types/compression/-/compression-1.8.1.tgz",
+      "integrity": "sha512-kCFuWS0ebDbmxs0AXYn6e2r2nrGAb5KwQhknjSPSPgJcGd8+HVSILlUyFhGqML2gk39HcG7D1ydW9/qpYkN00Q==",
+      "dev": true,
+      "license": "MIT",
+      "dependencies": {
+        "@types/express": "*",
+        "@types/node": "*"
+      }
+    },
     "node_modules/@types/connect": {
       "version": "3.4.38",
       "resolved": "https://registry.npmjs.org/@types/connect/-/connect-3.4.38.tgz",
@@ -9334,6 +9347,65 @@
       "integrity": "sha512-GpVkmM8vF2vQUkj2LvZmD35JxeJOLCwJ9cUkugyk2nuhbv3+mJvpLYYt+0+USMxE+oj+ey/lJEnhZw75x/OMcQ==",
       "license": "MIT"
     },
+    "node_modules/compressible": {
+      "version": "2.0.18",
+      "resolved": "https://registry.npmjs.org/compressible/-/compressible-2.0.18.tgz",
+      "integrity": "sha512-AF3r7P5dWxL8MxyITRMlORQNaOA2IkAFaTr4k7BUumjPtRpGDTZpl0Pb1XCO6JeDCBdp126Cgs9sMxqSjgYyRg==",
+      "license": "MIT",
+      "dependencies": {
+        "mime-db": ">= 1.43.0 < 2"
+      },
+      "engines": {
+        "node": ">= 0.6"
+      }
+    },
+    "node_modules/compression": {
+      "version": "1.8.2",
+      "resolved": "https://registry.npmjs.org/compression/-/compression-1.8.2.tgz",
+      "integrity": "sha512-o8vI5RE5A6EVVOd9o41jKp41aJom+QTEO/Bx8MYNjexMo/Bv2WOjUfZr+aL0WnYSgymUy6zeguqLTsIhV0gMvQ==",
+      "license": "MIT",
+      "dependencies": {
+        "bytes": "3.1.2",
+        "compressible": "~2.0.18",
+        "debug": "2.6.9",
+        "destroy": "1.2.0",
+        "negotiator": "~0.6.4",
+        "on-headers": "~1.1.0",
+        "safe-buffer": "5.2.1",
+        "vary": "~1.1.2"
+      },
+      "engines": {
+        "node": ">= 0.8.0"
+      },
+      "funding": {
+        "type": "opencollective",
+        "url": "https://opencollective.com/express"
+      }
+    },
+    "node_modules/compression/node_modules/debug": {
+      "version": "2.6.9",
+      "resolved": "https://registry.npmjs.org/debug/-/debug-2.6.9.tgz",
+      "integrity": "sha512-bC7ElrdJaJnPbAP+1EotYvqZsb3ecl5wi6Bfi6BJTUcNowp6cvspg0jXznRTKDjm/E7AdgFBVeAPVMNcKGsHMA==",
+      "license": "MIT",
+      "dependencies": {
+        "ms": "2.0.0"
+      }
+    },
+    "node_modules/compression/node_modules/ms": {
+      "version": "2.0.0",
+      "resolved": "https://registry.npmjs.org/ms/-/ms-2.0.0.tgz",
+      "integrity": "sha512-Tpp60P6IUJDTuOq/5Z8cdskzJujfwqfOTkrwIwj7IRISpnkJnT6SyJ4PCPnGMoFjC9ddhal5KVIYtAt97ix05A==",
+      "license": "MIT"
+    },
+    "node_modules/compression/node_modules/negotiator": {
+      "version": "0.6.4",
+      "resolved": "https://registry.npmjs.org/negotiator/-/negotiator-0.6.4.tgz",
+      "integrity": "sha512-myRT3DiWPHqho5PrJaIRyaMv2kgYf0mUVgBNOYMuCH5Ki1yEiQaf/ZJuQ62nvpc44wL5WDbTX7yGJi1Neevw8w==",
+      "license": "MIT",
+      "engines": {
+        "node": ">= 0.6"
+      }
+    },
     "node_modules/concaveman": {
       "version": "1.2.1",
       "resolved": "https://registry.npmjs.org/concaveman/-/concaveman-1.2.1.tgz",
@@ -10075,6 +10147,16 @@
         "node": ">=6"
       }
     },
+    "node_modules/destroy": {
+      "version": "1.2.0",
+      "resolved": "https://registry.npmjs.org/destroy/-/destroy-1.2.0.tgz",
+      "integrity": "sha512-2sJGJTaXIIaR1w4iJSNoN0hnMY7Gpc/n8D4qSCJw8QqFWXf7cuAgnEHxBpweaVcPevC2l3KpjYCx3NypQQgaJg==",
+      "license": "MIT",
+      "engines": {
+        "node": ">= 0.8",
+        "npm": "1.2.8000 || >= 1.4.16"
+      }
+    },
     "node_modules/detect-libc": {
       "version": "2.1.2",
       "resolved": "https://registry.npmjs.org/detect-libc/-/detect-libc-2.1.2.tgz",
@@ -14006,6 +14088,15 @@
         "node": ">= 0.8"
       }
     },
+    "node_modules/on-headers": {
+      "version": "1.1.0",
+      "resolved": "https://registry.npmjs.org/on-headers/-/on-headers-1.1.0.tgz",
+      "integrity": "sha512-737ZY3yNnXy37FHkQxPzt4UZ2UWPWiCZWLvFZ4fu5cueciegX0zGPnrlY6bwRg4FdQOe9YU8MkmJwGhoMybl8A==",
+      "license": "MIT",
+      "engines": {
+        "node": ">= 0.8"
+      }
+    },
     "node_modules/once": {
       "version": "1.4.0",
       "resolved": "https://registry.npmjs.org/once/-/once-1.4.0.tgz",
diff --git a/package.json b/package.json
index 9f8b6a2..de98635 100644
--- a/package.json
+++ b/package.json
@@ -53,6 +53,7 @@
     "algoliasearch": "^5.57.0",
     "class-variance-authority": "^0.7.1",
     "clsx": "^2.1.1",
+    "compression": "^1.8.2",
     "cors": "^2.8.6",
     "d3": "^7.9.0",
     "date-fns": "^4.4.0",
@@ -128,6 +129,7 @@
     "@eslint/js": "^10.0.1",
     "@firebase/eslint-plugin-security-rules": "^0.0.2",
     "@playwright/test": "^1.63.0",
+    "@types/compression": "^1.8.1",
     "@types/cors": "^2.8.19",
     "@types/d3": "^7.4.3",
     "@types/eslint": "^9.6.1",
diff --git a/server.ts b/server.ts
index 41a6702..ee48c95 100644
--- a/server.ts
+++ b/server.ts
@@ -35,6 +35,7 @@ if (typeof __filename !== 'undefined' && String(__filename).endsWith('.cjs')) {
  * DEPENDENCIES:
  *   - express, @google/genai, firebase-admin, @google-cloud/bigquery
  *   - geojson-vt, vt-pbf, drizzle-orm, express-rate-limit
+ *   - compression (+ @types/compression dev): gzip/deflate response middleware
  *   - @azure/storage-blob (lazy dynamic import; SAS mint/delete only)
  *   - cors (scoped to /api/storage/ for the Firebase-hosted SPA)
  *
@@ -114,6 +115,12 @@ if (typeof __filename !== 'undefined' && String(__filename).endsWith('.cjs')) {
  *     and GET /api/places/details/:placeId with auth/tenant context, radius allowlist
  *     {800, 1500, 3000}, budget limiter (<=9 requests), tenant-scoped 30-day cache,
  *     and header/env fixture mode. Purged legacy mock fallback in /api/maps/placesNearby.
+  *   - 2026-09-14 (map-perf Task 1): Mounted compression() FIRST among
+  *     response middleware with a binary-skip filter (MVT protobuf, images,
+  *     video, audio, woff2/fonts, pre-encoded bodies, .pbf/binary paths);
+  *     default 1KB threshold kept (header overhead outweighs sub-KB wins).
+  *     Transparent encoding + Vary, no API contract change. Security note:
+  *     CRIME/BREACH n/a — compressed bodies carry no per-user secrets.
   *   - 2026-09-14 (UDZ Tax Evolution): Mounted /api/layers/udz returning indicative
   *     CoCT Urban Development Zone GeoJSON, fallback in vector layer resolution for
   *     cct-udz-boundary, and added geminiLimiter rate limiting on /api/gemini.
@@ -146,6 +153,7 @@ import geojsonvt from 'geojson-vt';
 import vtpbf from 'vt-pbf';
 import { rateLimit } from 'express-rate-limit';
 import cors from 'cors';
+import compression from 'compression';
 import { 
   syncUser, 
   getPropertyNotes, 
@@ -222,6 +230,24 @@ async function startServer() {
   const app = express();
   const httpServer = http.createServer(app);
   app.set('trust proxy', 1);
+  // HTTP compression FIRST among response middleware (before static + API
+  // routes) so the ~4.5MB uncompressed /app/map transfer collapses over the
+  // wire. Filter SKIPS already-compressed/binary bodies: MVT vector tiles
+  // (application/x-protobuf / .pbf), images, video, audio, woff2 fonts, and
+  // any response that already sets Content-Encoding. Default 1KB threshold
+  // kept: below that gzip headers outweigh savings; vendor JS/CSS/JSON/HTML
+  // chunks are orders of magnitude larger so all clear it.
+  const shouldCompress = (req: express.Request, res: express.Response): boolean => {
+    if (res.getHeader('Content-Encoding')) return false;
+    const contentType = String(res.getHeader('Content-Type') || '').toLowerCase();
+    if (/^(image|video|audio)\//.test(contentType)) return false;
+    if (contentType.includes('application/x-protobuf')) return false;
+    if (contentType.includes('woff2') || contentType.includes('font')) return false;
+    if (/\.pbf(\?|$)/i.test(req.path)) return false;
+    if (/\.(png|jpe?g|gif|webp|avif|ico|svgz|mp4|webm|ogg|mp3|woff2?)$/i.test(req.path)) return false;
+    return compression.filter(req, res);
+  };
+  app.use(compression({ filter: shouldCompress }));
   const PORT = Number(process.env.PORT) || 3000;
 
   console.log(`[INIT] Starting server initialization...`);
