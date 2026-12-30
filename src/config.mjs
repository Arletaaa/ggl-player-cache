import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SITE_ORIGIN = 'https://bg.girigirilove.com';
export const UPSTREAM_HEADERS = Object.freeze({
  'user-agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  referer: `${SITE_ORIGIN}/`,
  origin: SITE_ORIGIN,
  accept: '*/*',
});

function clampInt(value, fallback, min, max) {
  const parsed = Number.parseInt(value ?? '', 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function loadConfig(overrides = {}) {
  const env = process.env;
  return {
    host: env.HOST || '127.0.0.1',
    port: clampInt(env.PORT, 8787, 0, 65535),
    cacheDir: path.resolve(env.GGLOVE_CACHE || path.join(ROOT, 'cache')),
    publicDir: path.join(ROOT, 'public'),
    workers: clampInt(env.GGLOVE_WORKERS, 4, 1, 8),
    prefetchSeconds: clampInt(env.GGLOVE_PREFETCH_SECONDS, 150, 15, 900),
    minAheadSegments: 4,
    maxRetries: 3,
    segmentTimeoutMs: 60_000,
    segmentWaitMs: 90_000,
    pageTimeoutMs: 20_000,
    playlistTimeoutMs: 20_000,
    allowedHosts: ['girigirilove.com'],
    allowHttp: false,
    allowAnyPort: false,
    headers: UPSTREAM_HEADERS,
    ...overrides,
  };
}
