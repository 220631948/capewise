/**
 * ============================================================
 * FILE: src/server/rateLimit/redisRateLimitClient.ts
 * PURPOSE:
 *   Zero-dependency Redis RESP2 client with connection pooling and strict
 *   bounded command/connect timeouts for distributed express-rate-limit state
 *   across horizontally scaled Express replicas.
 *
 * RESPONSIBILITIES:
 *   - Parse redis:// and rediss:// connection URLs (host, port, auth, db, TLS)
 *   - Maintain a bounded pool of persistent TCP/TLS connections with lazy
 *     initialization and automatic cleanup on socket failure
 *   - Execute atomic fixed-window increments via Lua EVAL (with INCR+PEXPIRE
 *     fallback for Redis-compatible proxies that disable EVAL)
 *   - Enforce strict per-command timeouts so slow or unreachable Redis never
 *     stalls API requests
 *
 * ARCHITECTURE ROLE:
 *   Provides the RateLimitBackend implementation consumed by
 *   DistributedRateLimitStore in src/server/rateLimit/distributedRateLimitStore.ts.
 *
 * KEY ELEMENTS:
 *   - RateLimitBackend, RateLimitIncrementResult
 *   - RedisClientOptions, parseRedisUrl
 *   - encodeRespCommand, RespParser
 *   - RedisRateLimitClient
 *
 * DEPENDENCIES:
 *   - node:net, node:tls, node:url (Node.js built-ins only)
 *
 * DATA FLOW:
 *   Input: Rate-limit key and windowMs from DistributedRateLimitStore
 *   Output: { totalHits, ttlMs } from Redis or timeout/connection error
 *
 * CHANGE NOTES:
 *   - Sockets are unref()'d when idle so tests and CLI scripts exit cleanly
 *     without dangling handles.
 *   - Uses a single shared pool across all DistributedRateLimitStore instances
 *     in the process rather than opening one connection per route limiter.
 *
 * AI AGENT NOTES:
 *   - Never log raw Redis URLs or passwords; only log sanitized host:port.
 *   - Keep command timeouts strictly bounded (default 150ms).
 * ============================================================
 */

import net from 'node:net';
import tls from 'node:tls';

export interface RateLimitIncrementResult {
  totalHits: number;
  ttlMs: number;
}

export interface RateLimitBackend {
  increment(key: string, windowMs: number): Promise<RateLimitIncrementResult>;
  decrement(key: string): Promise<void>;
  resetKey(key: string): Promise<void>;
  close(): Promise<void>;
}

export interface ParsedRedisConfig {
  host: string;
  port: number;
  useTls: boolean;
  username: string | null;
  password: string | null;
  db: number;
}

export interface RedisClientOptions {
  url: string;
  poolSize?: number;
  timeoutMs?: number;
  connectTimeoutMs?: number;
}

type RespValue = string | number | null | Error | RespValue[];

const ATOMIC_INCR_LUA = [
  "local current = redis.call('INCR', KEYS[1])",
  'if current == 1 then',
  "  redis.call('PEXPIRE', KEYS[1], ARGV[1])",
  '  return {current, tonumber(ARGV[1])}',
  'end',
  "local pttl = redis.call('PTTL', KEYS[1])",
  'if pttl < 0 then',
  "  redis.call('PEXPIRE', KEYS[1], ARGV[1])",
  '  pttl = tonumber(ARGV[1])',
  'end',
  'return {current, pttl}',
].join('\n');

export function parseRedisUrl(rawUrl: string): ParsedRedisConfig {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'redis:' && parsed.protocol !== 'rediss:') {
    throw new Error(`Unsupported Redis protocol "${parsed.protocol}" (expected redis: or rediss:)`);
  }
  const host = parsed.hostname || '127.0.0.1';
  const port = parsed.port ? Number.parseInt(parsed.port, 10) : 6379;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid Redis port "${parsed.port}"`);
  }
  const dbPath = parsed.pathname.replace(/^\//, '').trim();
  const db = dbPath ? Number.parseInt(dbPath, 10) : 0;
  if (!Number.isInteger(db) || db < 0) {
    throw new Error(`Invalid Redis database index "${dbPath}"`);
  }

  return {
    host,
    port,
    useTls: parsed.protocol === 'rediss:',
    username: parsed.username ? decodeURIComponent(parsed.username) : null,
    password: parsed.password ? decodeURIComponent(parsed.password) : null,
    db,
  };
}

export function encodeRespCommand(args: readonly string[]): Buffer {
  const chunks: Buffer[] = [Buffer.from(`*${args.length}\r\n`, 'utf8')];
  for (const arg of args) {
    const argBuf = Buffer.from(arg, 'utf8');
    chunks.push(Buffer.from(`$${argBuf.length}\r\n`, 'utf8'));
    chunks.push(argBuf);
    chunks.push(Buffer.from('\r\n', 'utf8'));
  }
  return Buffer.concat(chunks);
}

interface ParseAttempt {
  value: RespValue;
  nextOffset: number;
}

function tryParseRespAt(buf: Buffer, offset: number): ParseAttempt | null {
  if (offset >= buf.length) return null;
  const prefix = buf[offset];
  const lineEnd = buf.indexOf('\r\n', offset);
  if (lineEnd === -1) return null;

  const line = buf.subarray(offset + 1, lineEnd).toString('utf8');

  // + Simple String
  if (prefix === 0x2b) {
    return { value: line, nextOffset: lineEnd + 2 };
  }
  // - Error
  if (prefix === 0x2d) {
    return { value: new Error(line), nextOffset: lineEnd + 2 };
  }
  // : Integer
  if (prefix === 0x3a) {
    return { value: Number.parseInt(line, 10), nextOffset: lineEnd + 2 };
  }
  // $ Bulk String
  if (prefix === 0x24) {
    const len = Number.parseInt(line, 10);
    if (len === -1) {
      return { value: null, nextOffset: lineEnd + 2 };
    }
    const bodyStart = lineEnd + 2;
    const bodyEnd = bodyStart + len;
    if (bodyEnd + 2 > buf.length) return null;
    return {
      value: buf.subarray(bodyStart, bodyEnd).toString('utf8'),
      nextOffset: bodyEnd + 2,
    };
  }
  // * Array
  if (prefix === 0x2a) {
    const count = Number.parseInt(line, 10);
    if (count === -1) {
      return { value: null, nextOffset: lineEnd + 2 };
    }
    const items: RespValue[] = [];
    let cursor = lineEnd + 2;
    for (let i = 0; i < count; i += 1) {
      const parsedItem = tryParseRespAt(buf, cursor);
      if (!parsedItem) return null;
      items.push(parsedItem.value);
      cursor = parsedItem.nextOffset;
    }
    return { value: items, nextOffset: cursor };
  }

  throw new Error(`Unexpected RESP prefix byte 0x${prefix.toString(16)}`);
}

interface PendingCommand {
  resolve: (value: RespValue) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

class PooledRedisConnection {
  private readonly config: ParsedRedisConfig;
  private readonly connectTimeoutMs: number;
  private socket: net.Socket | tls.TLSSocket | null = null;
  private buffer: Buffer = Buffer.alloc(0);
  private pending: PendingCommand[] = [];
  private readyPromise: Promise<void> | null = null;
  private closed = false;

  constructor(config: ParsedRedisConfig, connectTimeoutMs: number) {
    this.config = config;
    this.connectTimeoutMs = connectTimeoutMs;
  }

  get inFlightCount(): number {
    return this.pending.length;
  }

  private ensureConnected(): Promise<void> {
    if (this.closed) {
      return Promise.reject(new Error('Redis connection pool is closed'));
    }
    if (this.socket && !this.socket.destroyed && this.readyPromise) {
      return this.readyPromise;
    }

    this.readyPromise = new Promise<void>((resolve, reject) => {
      let settled = false;
      const socket = this.config.useTls
        ? tls.connect({
            host: this.config.host,
            port: this.config.port,
            servername: this.config.host,
          })
        : net.createConnection({
            host: this.config.host,
            port: this.config.port,
          });

      this.socket = socket;
      this.buffer = Buffer.alloc(0);
      socket.setNoDelay(true);

      const connectTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        const err = new Error(`Redis connect timeout after ${this.connectTimeoutMs}ms`);
        this.resetSocket(err);
        reject(err);
      }, this.connectTimeoutMs);
      connectTimer.unref();

      const onConnect = async () => {
        clearTimeout(connectTimer);
        if (settled) return;
        try {
          if (this.config.password) {
            const authArgs = this.config.username
              ? ['AUTH', this.config.username, this.config.password]
              : ['AUTH', this.config.password];
            await this.sendRaw(authArgs, this.connectTimeoutMs);
          }
          if (this.config.db > 0) {
            await this.sendRaw(['SELECT', String(this.config.db)], this.connectTimeoutMs);
          }
          settled = true;
          if (this.pending.length === 0) {
            socket.unref();
          }
          resolve();
        } catch (err) {
          settled = true;
          const authErr = err instanceof Error ? err : new Error(String(err));
          this.resetSocket(authErr);
          reject(authErr);
        }
      };

      socket.once(this.config.useTls ? 'secureConnect' : 'connect', () => {
        void onConnect();
      });

      socket.on('data', (chunk: Buffer) => {
        this.handleData(chunk);
      });

      socket.on('error', (err: Error) => {
        clearTimeout(connectTimer);
        this.resetSocket(err);
        if (!settled) {
          settled = true;
          reject(err);
        }
      });

      socket.on('close', () => {
        clearTimeout(connectTimer);
        const closeErr = new Error('Redis socket closed');
        this.resetSocket(closeErr);
        if (!settled) {
          settled = true;
          reject(closeErr);
        }
      });
    });

    // Prevent unhandled rejection if caller doesn't await before error fires
    this.readyPromise.catch(() => {});
    return this.readyPromise;
  }

  private handleData(chunk: Buffer): void {
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length > 0 && this.pending.length > 0) {
      let parsed: ParseAttempt | null;
      try {
        parsed = tryParseRespAt(this.buffer, 0);
      } catch (err) {
        this.resetSocket(err instanceof Error ? err : new Error(String(err)));
        return;
      }
      if (!parsed) break;
      this.buffer = this.buffer.subarray(parsed.nextOffset);
      const item = this.pending.shift()!;
      clearTimeout(item.timer);
      if (parsed.value instanceof Error) {
        item.reject(parsed.value);
      } else {
        item.resolve(parsed.value);
      }
    }
    if (this.pending.length === 0 && this.socket && !this.socket.destroyed) {
      this.socket.unref();
    }
  }

  private resetSocket(err: Error): void {
    const activeSocket = this.socket;
    this.socket = null;
    this.readyPromise = null;
    this.buffer = Buffer.alloc(0);

    const queued = this.pending;
    this.pending = [];
    for (const item of queued) {
      clearTimeout(item.timer);
      item.reject(err);
    }

    if (activeSocket && !activeSocket.destroyed) {
      activeSocket.destroy();
    }
  }

  private sendRaw(args: readonly string[], timeoutMs: number): Promise<RespValue> {
    return new Promise<RespValue>((resolve, reject) => {
      if (!this.socket || this.socket.destroyed) {
        reject(new Error('Redis socket is not connected'));
        return;
      }
      this.socket.ref();
      const timer = setTimeout(() => {
        const timeoutErr = new Error(`Redis command timeout after ${timeoutMs}ms`);
        this.resetSocket(timeoutErr);
      }, timeoutMs);
      timer.unref();

      this.pending.push({ resolve, reject, timer });
      this.socket.write(encodeRespCommand(args));
    });
  }

  async command(args: readonly string[], timeoutMs: number): Promise<RespValue> {
    await this.ensureConnected();
    return this.sendRaw(args, timeoutMs);
  }

  async close(): Promise<void> {
    this.closed = true;
    this.resetSocket(new Error('Redis connection closed'));
  }
}

export class RedisRateLimitClient implements RateLimitBackend {
  private readonly config: ParsedRedisConfig;
  private readonly timeoutMs: number;
  private readonly pool: PooledRedisConnection[];
  private supportsEval = true;

  constructor(options: RedisClientOptions) {
    this.config = parseRedisUrl(options.url);
    this.timeoutMs = Math.max(20, options.timeoutMs ?? 150);
    const connectTimeoutMs = Math.max(50, options.connectTimeoutMs ?? Math.max(this.timeoutMs * 2, 300));
    const poolSize = Math.min(Math.max(Math.floor(options.poolSize ?? 2), 1), 16);

    this.pool = Array.from(
      { length: poolSize },
      () => new PooledRedisConnection(this.config, connectTimeoutMs),
    );
  }

  get sanitizedTarget(): string {
    return `${this.config.useTls ? 'rediss' : 'redis'}://${this.config.host}:${this.config.port}/${this.config.db}`;
  }

  private pickConnection(): PooledRedisConnection {
    let best = this.pool[0];
    for (let i = 1; i < this.pool.length; i += 1) {
      if (this.pool[i].inFlightCount < best.inFlightCount) {
        best = this.pool[i];
      }
    }
    return best;
  }

  async increment(key: string, windowMs: number): Promise<RateLimitIncrementResult> {
    const conn = this.pickConnection();
    const safeWindowMs = Math.max(1000, Math.floor(windowMs));

    if (this.supportsEval) {
      try {
        const result = await conn.command(
          ['EVAL', ATOMIC_INCR_LUA, '1', key, String(safeWindowMs)],
          this.timeoutMs,
        );
        if (Array.isArray(result) && result.length >= 2) {
          const totalHits = Number(result[0]);
          const ttlMs = Math.max(0, Number(result[1]));
          if (Number.isFinite(totalHits) && Number.isFinite(ttlMs)) {
            return { totalHits, ttlMs };
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/unknown command.*eval/i.test(msg) || /noscript/i.test(msg)) {
          this.supportsEval = false;
        } else {
          throw err;
        }
      }
    }

    const hitsRaw = await conn.command(['INCR', key], this.timeoutMs);
    const totalHits = Number(hitsRaw);
    if (!Number.isFinite(totalHits)) {
      throw new Error(`Unexpected Redis INCR response: ${String(hitsRaw)}`);
    }
    let ttlMs = safeWindowMs;
    if (totalHits === 1) {
      await conn.command(['PEXPIRE', key, String(safeWindowMs)], this.timeoutMs);
    } else {
      const pttlRaw = await conn.command(['PTTL', key], this.timeoutMs);
      const pttl = Number(pttlRaw);
      if (Number.isFinite(pttl) && pttl > 0) {
        ttlMs = pttl;
      } else {
        await conn.command(['PEXPIRE', key, String(safeWindowMs)], this.timeoutMs);
      }
    }
    return { totalHits, ttlMs };
  }

  async decrement(key: string): Promise<void> {
    const conn = this.pickConnection();
    await conn.command(['DECR', key], this.timeoutMs);
  }

  async resetKey(key: string): Promise<void> {
    const conn = this.pickConnection();
    await conn.command(['DEL', key], this.timeoutMs);
  }

  async close(): Promise<void> {
    await Promise.all(this.pool.map((conn) => conn.close()));
  }
}
