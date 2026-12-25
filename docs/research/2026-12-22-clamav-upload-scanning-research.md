<!-- FILE: docs/research/2026-12-22-clamav-upload-scanning-research.md
PURPOSE: Research on server-side malware scanning of file uploads with ClamAV in Docker for a Node.js/Express app (CapeWise). Reference only — no production code changes.
LAST-VERIFIED: 2026-12-22 (web research; Cisco-Talos docs, Docker Hub, ClamAV manual, community integrations)
-->

# Research: ClamAV malware scanning for file uploads (Node.js/Express)

**Status:** Reference document. No production code modified.  
**Scope:** Recommended ClamAV Docker images, clamdscan vs clamscan, scanStream vs scanFile, fail-closed behavior, multer/Express integration, Docker Compose / `docker run` examples, health checks, resource requirements.  
**Relevance to CapeWise:** Existing upload surface is `POST /api/storage/azure/sas` (`server.ts`, ~line 5854), which mints short-lived SAS URLs for direct client-to-Azure Blob upload. The server never touches the file bytes today, so no scanning exists. This research supports a future decision point: scan at the SAS-mint gateway (proxy the bytes through the server) or scan on upload completion (event/trigger). Nothing here changes `server.ts`.

---

## 1. Recommendation (short version)

| Decision | Recommendation |
|---|---|
| Docker image | `clamav/clamav:stable` (Alpine, Cisco Talos official), or `clamav/clamav-debian:stable` if glibc/Debian userland is needed. Pin by digest in production (tags are rebuilt upstream under the same name). |
| Daemon mode | `clamd` (long-lived daemon), NOT `clamscan` per request. |
| Scan API from Node | `scanStream` over the clamd `INSTREAM` command (Unix socket same-host, or TCP 3310 only over a private network). |
| Fail-closed | Any scan that cannot produce a definitive clean/infected verdict (`null`, timeout, connection refused, `Heuristics.Limits.Exceeded`) → reject the upload (4xx/503), never allow through on uncertainty. |
| Node client | `clamscan` (npm, last release 2.4.0, Oct 2024; supports unix socket, TCP, local binaries) — avoid `clamdjs` (TCP only, last release 2019). |
| Compose | `clamav` service + app service on a private user-defined network; do NOT publish 3310 to the host; persist `/var/lib/clamav` in a named volume; `depends_on: condition: service_healthy`. |
| Health check | `clamdcheck` (ships in the official image) or `echo 'PING' | nc -w 5 localhost 3310` → expect `PONG`; generous `start_period` (first start downloads ~100–150 MB of CVDs and can take minutes). |
| Resources | Budget ≥3 GiB RAM for the clamd container (≈1 GiB steady-state after loading signatures; ≈2 GiB briefly during a database reload), 1+ CPU at 2 GHz+. A 2 GiB limit survives boot but may die at the first signature reload. |

---

## 2. Recommended ClamAV Docker images

Official images are published by Cisco Systems/Talos on Docker Hub:

- **`clamav/clamav`** — Alpine-based official image (recommended default).
- **`clamav/clamav-debian`** — Debian-based variant.

Tag conventions:

| Tag | Meaning | When to use |
|---|---|---|
| `clamav/clamav:<version>` (e.g. `1.4.7`) | Release with signature databases included | Production, pinned by digest |
| `clamav/clamav:stable` | Latest stable release | Convenience; do not pin untagged `stable` in prod without digest |
| `clamav/clamav:latest` | Latest pushed image (may be unstable dev build) | Avoid in production |
| `clamav/clamav:unstable` | Latest from development branch | Testing only |
| `clamav/clamav:<version>_base` | Release with NO signature databases | Only if you mount an existing `/var/lib/clamav` volume; otherwise freshclam downloads the full set on every start |

Key operational notes from the official `README.Docker.md`:

- The database-less `_base` image is ~16 MiB; the image with databases is ~240 MiB.
- Mount a volume at `/var/lib/clamav` so virus definitions persist across restarts and freshclam only downloads CDIFF deltas.
- Official images expose `clamd` on TCP **3310** and `clamav-milter` on **7357** inside the container; Docker does not publish these by default.
- `clamd` has **no authentication and no encryption** — never publish 3310 to an untrusted network; bind to loopback or use a private Docker network + Unix socket.
- Multiple containers sharing one database volume: their freshclam instances compete; one updates and reloads, others keep stale signatures until their next self-check.

Example `docker run` (daemon, socket shared with the app container):

```bash
docker volume create clamav_db
docker run -d --name clamav \
  --network capewise-backend \
  -v clamav_db:/var/lib/clamav \
  --healthcheck 'test=["CMD", "clamdcheck"],interval=30s,timeout=10s,retries=5,start_period=120s' \
  clamav/clamav:stable
```

Example `docker run` (one-shot `clamscan` of a host directory — useful for CI/cron, not for per-upload scanning):

```bash
docker run --rm \
  --mount type=bind,source=/path/to/uploads,target=/scandir,readonly \
  clamav/clamav:stable \
  clamscan --recursive --infected /scandir
```

`clamdscan` against a remote dockerized clamd (shared socket mount):

```bash
docker run --rm \
  --mount type=bind,source=/path/to/scan,target=/scandir \
  --mount type=bind,source=/run/clamav,target=/run/clamav \
  clamav/clamav:stable_base \
  clamdscan /scandir
```

---

## 3. clamdscan vs clamscan

| | `clamscan` | `clamd` + `clamdscan` |
|---|---|---|
| What it is | Standalone scanner binary using libclamav directly | Long-lived daemon (`clamd`) + client (`clamdscan`) |
| Database loading | Loads the entire virus database **every run** | Loads once at startup; kept in memory |
| Startup cost | Seconds per scan (dominated by DB load) | Milliseconds per scan after warm start |
| Best for | Cron jobs, one-off directory scans, CI | Per-request upload scanning |
| Needs a running daemon? | No | Yes — `clamd` must already be running |
| Configuration | CLI flags per invocation | Tied to `clamd.conf`; client cannot change engine settings |
| Socket/TCP | n/a | Unix socket or TCP port 3310 |
| CapeWise fit | Not suitable for /upload path (would add seconds latency to every upload) | **Recommended** |

Measured point of reference (community testing, clamd 1.5.5): cold `clamscan` ≈ 7 s (mostly DB load); same scan through `clamd` ≈ milliseconds; small upload over socket ≈ 19 ms median from a running app.

---

## 4. scanStream vs scanFile

**`scanFile` / path-based `SCAN`**: the client sends a filesystem path; `clamd` resolves and opens that path **on the daemon host**. Requires the daemon to have filesystem access to the app's upload directory (same host or shared mount). Couples app layout to scanner host.

**`scanStream` / `INSTREAM`**: the client streams file bytes over the socket; `clamd` scans the stream without ever touching the app's filesystem. Works across a network boundary (app container → clamd container) and never exposes upload directories to the daemon. **This is the pattern to use for containerized deployments.**

Node client behavior (`clamscan` package): `scanStream(readableStream)` resolves `{ isInfected: boolean, viruses: string[] }` or `isInfected: null` when the scan could not be completed (timeout, protocol error, limits exceeded).

---

## 5. Fail-closed behavior (scanner unavailable)

ClamAV results are not a safety proof: a clean scan only means "no known signature matched." Unsupported formats, encrypted archives, brand-new threats, and format-specific limits can all evade detection. The integration must therefore fail **closed**:

| Situation | Action |
|---|---|
| Clamd unreachable / connection refused | Reject upload, 503, do not cache or bypass |
| `scanStream` timeout | Reject (scan inconclusive); destroy the stream |
| `isInfected === null` | Could not scan → reject as precaution |
| `viruses` non-empty / detection | Reject, 403/422, delete the staged file immediately |
| `Heuristics.Limits.Exceeded` or inconsistent result (`isInfected` ≠ `viruses.length > 0`) | Inconclusive → reject |
| Clean scan | Proceed; still keep file-type validation and safe downstream handling as separate controls |

Never treat "scanner down" as "allow upload for convenience." The app should degrade to 503 on the upload endpoint rather than accept unscanned files.

---

## 6. Node.js client library options

| Package | Status | Transports | Notes |
|---|---|---|---|
| `clamscan` (npm `clamscan`) | Active; 2.4.0, Oct 2024 | Unix socket, TCP, local `clamscan`/`clamdscan` binaries | Most complete; `scanStream()` / `scanFile()`; `localFallback: false` to force daemon-only mode |
| `clamdjs` (npm `clamdjs`) | Unmaintained; 1.0.2, Mar 2019 | TCP only | `scanStream()`/`scanBuffer()` return raw clamd replies; not recommended for new work |
| `pompelmi` (npm `pompelmi`) | Actively maintained; zero deps; typed `Verdict` (Clean / Malicious / ScanError) | Local or Docker/clamd (TCP) | Convenient wrapper; good for Express + Multer examples |
| Raw clamd protocol | n/a | Unix socket (`zPING\0` / `zINSTREAM...`) | ~25 lines; viable if you want zero dependencies |

Sample client init (clamscan package, fail-closed, daemon-only):

```ts
import NodeClam from 'clamscan';

const clam = await new NodeClam().init({
  clamscan: { active: false },             // never fall back to local clamscan binary
  preference: 'clamdscan',
  clamdscan: {
    socket: process.env.CLAMD_SOCKET,      // e.g. /run/clamav/clamd.ctl
    // or: { host: 'clamav', port: 3310 }   // private network only
    timeout: 10_000,
    localFallback: false,
  },
});
```

---

## 7. Express + Multer integration pattern

Multer stages the upload to a temp file; the handler scans that path (or streams it) and **always removes the temp file** afterwards — infected or clean. Malware must never persist on disk.

Skeleton (adapted from community patterns; not CapeWise code):

```ts
import express from 'express';
import multer from 'multer';
import fs from 'node:fs/promises';
import NodeClam from 'clamscan';

const app = express();
const clam = await new NodeClam().init({ /* daemon-only config */ });

// 25 MiB cap, single file, no extra fields/parts
const upload = multer({
  dest: await fs.mkdtemp('uploads/request-'),
  limits: { fileSize: 25 * 1024 * 1024, files: 1, fields: 0, parts: 2 },
});

app.post('/upload', upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file provided' });

  let verdict;
  try {
    const result = await clam.scanStream(fs.createReadStream(req.file.path));
    if (result.isInfected === null) throw new Error('Scan inconclusive');
    verdict = result.isInfected ? 'MALICIOUS' : 'CLEAN';
  } catch {
    verdict = 'SCAN_ERROR'; // fail closed
  } finally {
    await fs.rm(req.file.path, { force: true }).catch(() => {});
  }

  if (verdict === 'MALICIOUS') return res.status(403).json({ error: 'Malware detected' });
  if (verdict === 'SCAN_ERROR') return res.status(503).json({ error: 'Scan unavailable' });
  return res.json({ ok: true });
});
```

Batch uploads: scan with a concurrency limiter (e.g. `p-limit`) — `clamd` is single-threaded for signature matching; concurrent scans queue rather than parallelize. Fail-fast (reject whole request on first detection) is the safer default; report-all is only for operator dashboards.

---

## 8. Docker Compose example

```yaml
services:
  app:
    build: .
    networks:
      - capewise-backend
    environment:
      CLAMD_SOCKET: /run/clamav/clamd.ctl   # or CLAMD_HOST=clamav, CLAMD_PORT=3310
      MAX_UPLOAD_BYTES: '26214400'
    depends_on:
      clamav:
        condition: service_healthy
    restart: unless-stopped

  clamav:
    image: clamav/clamav:stable@sha256:<digest>   # pin digest in prod
    networks:
      - capewise-backend
    # NOTE: do NOT publish 3310 — clamd has no auth/encryption
    volumes:
      - clamav_db:/var/lib/clamav
      - clamav_socket:/run/clamav   # tmpfs-backed; avoids stale socket on network fs
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "clamdcheck"]
      interval: 30s
      timeout: 10s
      retries: 5
      start_period: 120s   # first start downloads signatures; clamd not ready immediately

volumes:
  clamav_db:
  clamav_socket:
    driver: local
    driver_opts:
      type: tmpfs
      device: tmpfs

networks:
  capewise-backend:
    driver: bridge
```

Notes:

- The official image already ships a `HEALTHCHECK`; you may omit the compose `healthcheck` and inherit it. If overriding, `clamdcheck` sends `PING` to the local clamd socket and validates `PONG`.
- `start_period` must be long enough for freshclam + initial database load (cold start can take minutes; ~100–150 MB of CVDs, growing ~40 MB/month).
- Put the socket on `tmpfs` (not the persistent DB volume): a stale socket inode left on a network filesystem after an ungraceful stop makes `clamd` refuse to bind.
- Do not publish port 3310 to the host. If TCP is required (separate hosts), bind `TCPAddr 127.0.0.1` and reach it over a private network/VPN; never `0.0.0.0` without firewalling.

`docker run` alternative for the daemon:

```bash
docker run -d \
  --network capewise-backend \
  -v clamav_db:/var/lib/clamav \
  --mount type=tmpfs,destination=/run/clamav \
  clamav/clamav:stable
```

---

## 9. Health-check patterns

`clamd` responds to `PING` with `PONG` (NUL- or newline-terminated per framing):

```bash
# Over TCP (same host/private network)
printf 'zPING\0' | nc -w 5 127.0.0.1 3310 | tr '\0' '\n'
# expected: PONG

# Or legacy form
echo 'PING' | nc -w 5 localhost 3310
# expected: PONG
```

Docker healthcheck options:

1. Inherit the image's own `HEALTHCHECK` (recommended — no compose change needed).
2. Compose override: `test: ["CMD", "clamdcheck"]` — the image bundles a `clamdcheck` shell script that does the local socket PING.
3. From outside the container (another container on the same network): `nc -w 5 clamav 3310` with `PING` → `PONG` (TCP only, unencrypted).

Timing guidance: `interval: 30s`, `timeout: 10s`, `retries: 5`, `start_period: 120s` (extend to 300s on slow networks where the initial CVD download dominates).

App-side: the Node client should also treat `ECONNREFUSED`/timeout as a hard failure (fail closed), not rely solely on Docker health state.

---

## 10. Resource requirements

| Resource | Guidance |
|---|---|
| RAM (steady state) | ≈1 GiB after loading `main.cvd` + `daily.cld` + `bytecode.cvd` (~8.7M signatures) |
| RAM (reload peak) | ≈2 GiB briefly while `ConcurrentDatabaseReload` builds the new set beside the old one |
| Recommended container limit | 3 GiB minimum, 4 GiB preferred (per official ClamAV docs) |
| CPU | 1 vCPU at 2 GHz+ |
| Disk (DB volume) | ≈1.4 GB, growing ~40 MB/month |
| Network | Outbound HTTPS to `database.clamav.net` for freshclam updates (12×/day default); shared cloud IPs may be rate-limited (HTTP 429) — consider a private `cvdupdate` mirror at scale |
| Concurrency | `clamd` handles one scan at a time effectively; queue extra scans rather than over-subscribing |

A 2 GiB container limit survives boot but risks OOM-kill at the first signature reload. Set `ConcurrentDatabaseReload no` to trade a pause (scans wait during reload) for a lower peak (~1 GiB).

---

## 11. Security considerations

- **clamd TCP is unauthenticated and unencrypted.** Never expose 3310 beyond loopback/private network. Prefer Unix socket for same-host; private Docker network for app→clamd across containers.
- **Temp-file hygiene:** scan the staged file, then `unlink` it in all branches (infected, clean, error). Never move an infected file into persistent storage "for review" without a separate quarantine path.
- **No filename-as-path:** never pass the client-supplied filename into filesystem operations or clamd path-based scans.
- **Size limits:** enforce at Multer level (`limits.fileSize`) and clamd level (`StreamMaxLength` in `clamd.conf`) as defense in depth; archive bombs/decompression bombs are structural, not size-based — set `MaxArchiveScan` limits if needed.
- **EICAR test:** verify the pipeline with the EICAR test file (should be detected as `Eicar-Test-Signature`) before relying on the integration.
- **PII:** scan results may contain filenames; do not send upload contents to an LLM without `scrubParcelData` (CapeWise rule: `src/services/geminiService.ts`) — unrelated to ClamAV but applies if scan metadata ever reaches an AI pipeline.

---

## 12. Sources

- Cisco-Talos ClamAV, `README.Docker.md`: https://github.com/Cisco-Talos/clamav/blob/main/README.Docker.md
- ClamAV Docker Hub: https://hub.docker.com/r/clamav/clamav (tags page: 1.4.7 pushed ~2 days ago; `latest` ~9 days ago, as of research date)
- ClamAV docs — Installing / Docker: https://docs.clamav.net/manual/Installing/Docker.html
- ClamAV docs — Scanning (`clamscan` vs `clamdscan`): https://docs.clamav.net/manual/Usage/Scanning.html
- ClamAV docs — Clamd protocol (`PING`, `VERSION`, `INSTREAM`, no TCP auth): https://docs.clamav.net/manual/Usage/ClamdProtocol.html
- ClamAV docs — System requirements (3 GiB RAM min, 4 GiB preferred; 1 CPU 2 GHz+): https://docs.clamav.net/Introduction.html
- ClamAV blog — CVD/CDIFF memory (≈850 MB daily + 330 MB main; reload doubles memory briefly): https://blog.clamav.net/2021/03/clamav-cvds-cdiffs-and-magic-behind.html
- ClamAV blog — 1.5.5/1.4.7 security patch (Nov 2026): https://blog.clamav.net/2026/11/clamav-155-147-security-patch-release.html
- Canner — "Scan uploaded files for viruses with ClamAV" (clamscan npm package pattern, `scanStream`, `isInfected === null`): https://canner.ca/hosting/scan-uploads-clamav
- Transloadit — "Implementing server-side malware scanning with ClamAV in Node.js" (multer + temp dir + scanStream + cleanup): https://transloadit.com/devtips/implementing-server-side-malware-scanning-with-clamav-in-node-js
- pompelmi — Docker Compose production example + healthcheck (`clamdcheck`, `start_period: 120s`): https://github.com/pompelmi/pompelmi/wiki/Docker-Compose-Production
- Stack Overflow — ClamAV Docker healthcheck (`echo 'PING' | nc -w 5 localhost 3310`): https://stackoverflow.com/questions/74840211/
- Mailu issue #3823 — clamd has no auth; image ships HEALTHCHECK: https://github.com/Mailu/Mailu/issues/3823
- tport.cloud — measured clamd numbers (990 MB idle, 1.1–1.2 GB scanning, 1.96 GB reload peak with concurrent reload; 19 ms/small scan): https://tport.cloud/articles/clamav-upload-scanning-ubuntu-24-04
- kylefarris/clamscan (npm client): https://github.com/kylefarris/clamscan
- pompelmi (zero-dep typed scanner): https://github.com/pompelmi/pompelmi

---

## 13. Suggested next steps for CapeWise (research only)

1. Decide scan topology: proxy upload bytes through the API at SAS-mint time (server sees bytes → stream to clamd) vs. post-upload trigger (Azure Blob → scan function). Direct client-to-Azure via SAS means the server currently never sees bytes; scanning requires changing that flow.
2. If scanning at the API: add `CLAMD_SOCKET`/`CLAMD_HOST` env, a `ClamAVScanner` service (fail-closed), and a Multer stage before Azure upload; add `clamav` service to Compose/Azure container app with 3–4 GiB RAM.
3. Validate with EICAR; then add to `npm run test:quality`-style contract tests (clean file passes, EICAR rejected, scanner-down → 503).
4. No changes to `server.ts`, package.json, or Docker files in this research cycle.
