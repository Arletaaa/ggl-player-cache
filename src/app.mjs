import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { AppError, errorPayload } from './errors.mjs';
import { loadConfig } from './config.mjs';
import { HostPolicy, fetchText } from './upstream.mjs';
import { resolveSource } from './resolver.mjs';
import { parsePlaylist, pickVariant } from './playlist.mjs';
import { StreamSession } from './stream-session.mjs';

const STATIC_FILES = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/vendor/hls.min.js', ['vendor/hls.min.js', 'text/javascript; charset=utf-8']],
  ['/vendor/hls.js.LICENSE', ['vendor/hls.js.LICENSE', 'text/plain; charset=utf-8']],
  ['/favicon.svg', ['favicon.svg', 'image/svg+xml']],
]);

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "media-src 'self' blob:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ');

const SEGMENT_TYPES = {
  ts: 'video/mp2t',
  m4s: 'video/iso.segment',
  mp4: 'video/mp4',
  aac: 'audio/aac',
  mp3: 'audio/mpeg',
};

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(body);
}

function sendText(res, status, text, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(text);
}

function baseSecurityHeaders() {
  return {
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'Cross-Origin-Resource-Policy': 'same-origin',
  };
}

async function readJsonBody(req, limit = 16_384) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) {
      throw new AppError('请求内容过大。', { status: 413, code: 'PAYLOAD_TOO_LARGE' });
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new AppError('请求内容不是有效的 JSON。', { status: 400, code: 'INVALID_JSON' });
  }
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    return parsed.protocol === 'http:' && parsed.host === req.headers.host;
  } catch {
    return false;
  }
}

export async function createApp(options = {}) {
  const config = loadConfig(options.config || {});
  const policy = options.policy || new HostPolicy(config);
  const fetchImpl = options.fetchImpl || fetch;
  const logger = options.logger || console;
  const sessions = new Map();
  const pendingInputs = new Map();

  async function loadMediaPlaylist(streamUrl) {
    let current = streamUrl;
    for (let depth = 0; depth < 3; depth += 1) {
      const page = await fetchText(current, {
        policy,
        headers: config.headers,
        timeoutMs: config.playlistTimeoutMs,
        fetchImpl,
      });
      const parsed = parsePlaylist(page.text, page.url);
      if (parsed.type === 'master') {
        const variant = pickVariant(parsed.variants);
        policy.check(variant.url);
        current = variant.url;
        continue;
      }
      return parsed;
    }
    throw new AppError('清晰度索引嵌套过深，已停止解析。', {
      status: 422,
      code: 'INVALID_PLAYLIST',
    });
  }

  async function createSessionForInput(input) {
    const key = typeof input === 'string' ? input.trim() : '';
    if (pendingInputs.has(key)) return pendingInputs.get(key);
    const directMatch = [...sessions.values()].find(
      (session) => !session.closed && (session.source.pageUrl === key || session.streamUrl === key),
    );
    if (directMatch) {
      sessions.delete(directMatch.id);
      sessions.set(directMatch.id, directMatch);
      return { session: directMatch, reused: true };
    }
    const pending = (async () => {
      const resolved = await resolveSource(input, {
        policy,
        headers: config.headers,
        timeoutMs: config.pageTimeoutMs,
        fetchImpl,
      });
      policy.check(resolved.streamUrl);
      const existing = [...sessions.values()].find(
        (session) => session.streamUrl === resolved.streamUrl && !session.closed,
      );
      if (existing) {
        sessions.delete(existing.id);
        sessions.set(existing.id, existing);
        return { session: existing, reused: true };
      }
      const media = await loadMediaPlaylist(resolved.streamUrl);
      const session = new StreamSession({
        id: undefined,
        source: resolved,
        media,
        policy,
        config,
        fetchImpl,
      });
      await session.init();
      sessions.set(session.id, session);
      while (sessions.size > 24) {
        const oldestId = sessions.keys().next().value;
        sessions.get(oldestId)?.close();
        sessions.delete(oldestId);
      }
      return { session, reused: false };
    })();
    pendingInputs.set(key, pending);
    try {
      return await pending;
    } finally {
      pendingInputs.delete(key);
    }
  }

  async function handleApi(req, res, url) {
    const pathname = url.pathname;
    if (pathname === '/api/health' && req.method === 'GET') {
      sendJson(res, 200, { ok: true, sessions: sessions.size });
      return true;
    }
    if (pathname === '/api/streams' && req.method === 'POST') {
      if (!sameOrigin(req)) {
        throw new AppError('不接受来自其他网站的请求。', { status: 403, code: 'ORIGIN_FORBIDDEN' });
      }
      const body = await readJsonBody(req);
      if (typeof body.input !== 'string' || !body.input.trim() || body.input.length > 2048) {
        throw new AppError('请输入 1–2048 个字符的播放页地址或 m3u8 地址。', {
          status: 400,
          code: 'INVALID_URL',
        });
      }
      const { session, reused } = await createSessionForInput(body.input);
      sendJson(res, 200, { stream: session.status(), reused });
      return true;
    }
    const streamMatch = pathname.match(/^\/api\/streams\/([A-Za-z0-9_-]+)$/);
    if (streamMatch && req.method === 'GET') {
      const session = sessions.get(streamMatch[1]);
      if (!session) throw new AppError('这个播放会话不存在或本地服务已重启。', { status: 404, code: 'STREAM_NOT_FOUND' });
      sendJson(res, 200, { stream: session.status() });
      return true;
    }
    const positionMatch = pathname.match(/^\/api\/streams\/([A-Za-z0-9_-]+)\/position$/);
    if (positionMatch && req.method === 'POST') {
      if (!sameOrigin(req)) {
        throw new AppError('不接受来自其他网站的请求。', { status: 403, code: 'ORIGIN_FORBIDDEN' });
      }
      const session = sessions.get(positionMatch[1]);
      if (!session) throw new AppError('这个播放会话不存在或本地服务已重启。', { status: 404, code: 'STREAM_NOT_FOUND' });
      const body = await readJsonBody(req);
      if (!Number.isFinite(body.time) || body.time < 0) {
        throw new AppError('播放位置无效。', { status: 400, code: 'INVALID_POSITION' });
      }
      session.notePosition(body.time);
      sendJson(res, 200, { stream: session.status() });
      return true;
    }
    if (pathname.startsWith('/api/')) {
      throw new AppError('接口不存在。', { status: 404, code: 'NOT_FOUND' });
    }
    return false;
  }

  async function handleStatic(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    const entry = STATIC_FILES.get(url.pathname);
    if (!entry) return false;
    const [relative, contentType] = entry;
    const file = path.join(config.publicDir, relative);
    let info;
    try {
      info = await stat(file);
    } catch {
      return false;
    }
    if (!info.isFile()) return false;
    const headers = {
      ...baseSecurityHeaders(),
      'Content-Type': contentType,
      'Content-Length': info.size,
      'Cache-Control': relative === 'index.html' ? 'no-cache' : 'no-cache',
    };
    if (contentType.startsWith('text/html')) headers['Content-Security-Policy'] = CSP;
    res.writeHead(200, headers);
    if (req.method === 'HEAD') {
      res.end();
      return true;
    }
    const stream = createReadStream(file);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
    return true;
  }

  async function handlePlaylist(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    const match = url.pathname.match(/^\/hls\/([A-Za-z0-9_-]+)\/playlist\.m3u8$/);
    if (!match) return false;
    const session = sessions.get(match[1]);
    if (!session) {
      sendText(res, 404, 'stream not found');
      return true;
    }
    const body = Buffer.from(session.localPlaylist, 'utf8');
    res.writeHead(200, {
      ...baseSecurityHeaders(),
      'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
    return true;
  }

  async function handleSegment(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    const match = url.pathname.match(/^\/hls\/([A-Za-z0-9_-]+)\/seg\/(\d+)\.([A-Za-z0-9]{1,5})$/);
    if (!match) return false;
    const session = sessions.get(match[1]);
    if (!session) {
      sendText(res, 404, 'stream not found');
      return true;
    }
    const index = Number.parseInt(match[2], 10);
    if (!Number.isInteger(index) || index < 0 || index >= session.segments.length) {
      sendText(res, 404, 'segment not found');
      return true;
    }
    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });
    let file;
    try {
      file = await session.waitForSegment(index, { signal: controller.signal });
    } catch (error) {
      if (res.destroyed || res.writableEnded) return true;
      if (error instanceof AppError) {
        sendJson(res, error.status, errorPayload(error).body);
        return true;
      }
      throw error;
    }
    if (controller.signal.aborted || res.destroyed) return true;
    let info;
    try {
      info = await stat(file);
    } catch {
      sendText(res, 404, 'segment not found');
      return true;
    }
    const ext = session.segments[index].ext;
    res.writeHead(200, {
      ...baseSecurityHeaders(),
      'Content-Type': SEGMENT_TYPES[ext] || 'application/octet-stream',
      'Content-Length': info.size,
      'Cache-Control': 'private, max-age=3600',
      'Accept-Ranges': 'none',
      'X-Content-Type-Options': 'nosniff',
    });
    if (req.method === 'HEAD') {
      res.end();
      return true;
    }
    const stream = createReadStream(file);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
    return true;
  }

  async function route(req, res) {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (await handleApi(req, res, url)) return;
    if (await handlePlaylist(req, res, url)) return;
    if (await handleSegment(req, res, url)) return;
    if (await handleStatic(req, res, url)) return;
    if (url.pathname.startsWith('/api/')) {
      throw new AppError('接口不存在。', { status: 404, code: 'NOT_FOUND' });
    }
    sendText(res, 404, 'not found');
  }

  const server = createServer((req, res) => {
    route(req, res).catch((error) => {
      const { status, body } = errorPayload(error);
      if (status >= 500 && !(error instanceof AppError)) {
        logger.error?.(error);
      }
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (new URL(req.url || '/', 'http://127.0.0.1').pathname.startsWith('/hls/')) {
        sendText(res, status, body.error.message);
      } else {
        sendJson(res, status, body);
      }
    });
  });

  async function listen(port = config.port, host = config.host) {
    await new Promise((resolve, reject) => {
      const onError = (error) => reject(error);
      server.once('error', onError);
      server.listen(port, host, () => {
        server.off('error', onError);
        resolve();
      });
    });
    return server.address();
  }

  async function close() {
    for (const session of sessions.values()) session.close();
    if (!server.listening) return;
    await new Promise((resolve) => {
      server.close(() => resolve());
      server.closeIdleConnections?.();
      const timer = setTimeout(() => server.closeAllConnections?.(), 1500);
      timer.unref?.();
    });
  }

  return {
    server,
    config,
    policy,
    sessions,
    listen,
    close,
    createSessionForInput,
  };
}
