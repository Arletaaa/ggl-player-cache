import {
  AppError,
  buildClientPlaylist,
  hashString,
  parsePlaylist,
  pickVariant,
} from './lib/playlist.js';
import * as cache from './lib/cache.js';

import { preferences, evictionOrder, releaseAction, playbackPlan, retryDelay, spaceLow, resumeTime, cleanupOnStart } from './lib/preferences.js';

let settings;
const initialized = chrome.storage.local.get('preferences').then(async result => {
  settings = preferences(result.preferences);
  // storage.session survives worker suspension, but clears on browser restart.
  if (chrome.storage.session) await cleanupOnStart(chrome.storage.session, cache, settings).catch(console.warn);
});

const CONFIG = Object.freeze({
  allowedRoot: 'girigirilove.com',
  maxRetries: 3,
  playlistTimeoutMs: 20_000,
  segmentTimeoutMs: 60_000,
  segmentWaitMs: 90_000,
  maxRedirects: 4,
});

const sessions = new Map();
const loadingSessions = new Map();

function errorMessage(error) {
  return error?.message || String(error || '未知错误');
}

function checkUrl(input) {
  let url;
  try {
    url = new URL(input);
  } catch {
    throw new AppError('播放地址不是有效的网址。', 'INVALID_URL');
  }
  if (url.protocol !== 'https:') {
    throw new AppError('只支持 HTTPS 播放地址。', 'HOST_NOT_ALLOWED');
  }
  if (url.username || url.password) {
    throw new AppError('播放地址不能包含用户名或密码。', 'HOST_NOT_ALLOWED');
  }
  const hostname = url.hostname.toLowerCase();
  if (hostname !== CONFIG.allowedRoot && !hostname.endsWith(`.${CONFIG.allowedRoot}`)) {
    throw new AppError('这个域名不在扩展允许的范围内。', 'HOST_NOT_ALLOWED');
  }
  return url;
}

async function fetchUpstream(input, { timeoutMs = 30_000, signal } = {}) {
  let current = checkUrl(input).href;
  for (let hop = 0; hop <= CONFIG.maxRedirects; hop += 1) {
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
    let response;
    try {
      response = await fetch(current, {
        method: 'GET',
        redirect: 'manual',
        credentials: 'omit',
        cache: 'no-store',
        headers: { accept: '*/*' },
        signal: combined,
      });
    } catch (error) {
      if (signal?.aborted) {
        throw new AppError('请求已取消。', 'ABORTED');
      }
      if (error?.name === 'TimeoutError') {
        throw new AppError('上游响应超时，请稍后重试。', 'UPSTREAM_TIMEOUT');
      }
      throw new AppError('无法连接上游服务器，请检查网络或稍后重试。', 'UPSTREAM_UNREACHABLE');
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (!location) throw new AppError('上游返回了没有目标地址的跳转。', 'UPSTREAM_REDIRECT');
      let next;
      try {
        next = new URL(location, current).href;
      } catch {
        throw new AppError('上游返回了无效的跳转地址。', 'UPSTREAM_REDIRECT');
      }
      checkUrl(next);
      try {
        await response.body?.cancel();
      } catch {
        // Nothing to clean up.
      }
      current = next;
      continue;
    }
    return response;
  }
  throw new AppError('上游重定向次数过多。', 'UPSTREAM_REDIRECT');
}

async function readResponseText(response) {
  try {
    return await response.text();
  } catch (error) {
    if (error?.name === 'TimeoutError') {
      throw new AppError('读取上游播放列表超时，请稍后重试。', 'UPSTREAM_TIMEOUT');
    }
    throw new AppError('读取上游播放列表失败，请检查网络或稍后重试。', 'UPSTREAM_UNREACHABLE');
  }
}

async function ensureOk(response) {
  if (response.ok) return;
  try {
    await response.body?.cancel();
  } catch {
    // Ignore cleanup errors.
  }
  throw new AppError(`上游返回 HTTP ${response.status}。`, 'UPSTREAM_HTTP');
}

async function fetchMediaPlaylist(streamUrl) {
  const firstResponse = await fetchUpstream(streamUrl, { timeoutMs: CONFIG.playlistTimeoutMs });
  await ensureOk(firstResponse);
  const firstText = await readResponseText(firstResponse);
  const firstBase = firstResponse.url || streamUrl;
  const first = parsePlaylist(firstText, firstBase);
  if (first.type === 'media') {
    return { media: first, playlistUrl: firstBase };
  }
  const variant = pickVariant(first.variants);
  const secondResponse = await fetchUpstream(variant.url, { timeoutMs: CONFIG.playlistTimeoutMs });
  await ensureOk(secondResponse);
  const secondText = await readResponseText(secondResponse);
  const secondBase = secondResponse.url || variant.url;
  const media = parsePlaylist(secondText, secondBase);
  if (media.type !== 'media') {
    throw new AppError('清晰度列表没有指向媒体播放列表。', 'INVALID_PLAYLIST');
  }
  return { media, playlistUrl: secondBase };
}

class StreamSession {
  constructor(meta, media, cachedSizes) {
    this.meta = meta;
    meta.lastUsed = Date.now();
    this.id = meta.id;
    this.media = media;
    this.segments = media.segments.map((segment, index) => {
      const cached = cachedSizes.get(index);
      return {
        index,
        url: segment.url,
        duration: segment.duration,
        ext: segment.ext,
        state: cached ? 'ready' : 'pending',
        size: cached || 0,
        attempts: 0,
        retryAfter: 0,
        error: null,
      };
    });
    this.playheadIndex = 0;
    this.active = new Map();
    this.waiters = new Map();
    this.viewers = new Set();
    this.clients = new Map();
    this.ceiling = 8;
    this.successes = 0;
    this.cooldown = 0;
    this.lowSpace = false;
    meta.ephemeral = settings.limitGB === -1;
    this.pumpTimer = null;
    this.closed = false;

    this.readyCount = 0;
    this.cacheBytes = 0;
    this.downloadedBytes = 0;
    this.downloadedDuration = 0;
    this.recent = [];
    for (const segment of this.segments) {
      if (segment.state === 'ready') {
        this.readyCount += 1;
        this.cacheBytes += segment.size;
      }
    }
    this.meta.cacheBytes = this.cacheBytes;
    cache.putMeta(this.meta).catch(() => {});
  }

  plan() {
    return playbackPlan(settings, [...this.clients.values()], this.ceiling);
  }

  desiredWindow() {
    const { seconds: target } = this.plan();
    if (!target || this.lowSpace) return [];
    const out = [];
    let seconds = 0;
    let index = Math.min(Math.max(this.playheadIndex, 0), this.segments.length - 1);
    while (
      index < this.segments.length &&
      seconds < target
    ) {
      out.push(index);
      seconds += this.segments[index].duration;
      index += 1;
    }
    return out;
  }

  pickNext(now) {
    for (const index of [...this.waiters.keys(), ...this.desiredWindow()]) {
      const segment = this.segments[index];
      if (segment.state === 'pending' && segment.retryAfter <= now && !this.active.has(index)) {
        return index;
      }
    }
    return null;
  }

  nextRetryAt(now) {
    let next = null;
    for (const index of [...this.waiters.keys(), ...this.desiredWindow()]) {
      const segment = this.segments[index];
      if (segment.state !== 'pending' || this.active.has(index) || segment.attempts === 0) continue;
      if (segment.retryAfter > now && (next === null || segment.retryAfter < next)) {
        next = segment.retryAfter;
      }
    }
    return next;
  }

  pump() {
    if (this.closed) return;
    if (this.pumpTimer) {
      clearTimeout(this.pumpTimer);
      this.pumpTimer = null;
    }
    const now = Date.now();
    if (this.cooldown > now) {
      this.pumpTimer = setTimeout(() => this.pump(), Math.min(60000, this.cooldown - now));
      return;
    }
    while (this.active.size < this.plan().workers) {
      const index = this.pickNext(now);
      if (index === null) break;
      const segment = this.segments[index];
      const controller = new AbortController();
      segment.state = 'downloading';
      segment.error = null;
      this.active.set(index, { index, startedAt: now, controller });
      this.downloadSegment(index, controller)
        .catch((error) => this.markUnexpectedFailure(index, error))
        .finally(() => {
          this.active.delete(index);
          this.notifyWaiters(index);
          this.pump();
        });
    }
    if (this.active.size === 0) {
      const retryAt = this.nextRetryAt(now);
      if (retryAt !== null) {
        this.pumpTimer = setTimeout(() => {
          this.pumpTimer = null;
          this.pump();
        }, Math.max(30, retryAt - now + 15));
      }
    }
  }

  markUnexpectedFailure(index, error) {
    const segment = this.segments[index];
    if (this.closed) return;
    segment.error = errorMessage(error);
    if (segment.attempts >= CONFIG.maxRetries + 1) {
      segment.state = 'error';
    } else {
      segment.state = 'pending';
      segment.retryAfter = Date.now() + Math.min(1000 * Math.max(1, segment.attempts), 5000);
    }
  }

  async downloadSegment(index, controller) {
    const segment = this.segments[index];
    const startedAt = performance.now();
    segment.attempts += 1;
    try {
      const response = await fetchUpstream(segment.url, {
        timeoutMs: CONFIG.segmentTimeoutMs,
        signal: controller.signal,
      });
      if (!response.ok) {
        if ([429, 503].includes(response.status)) {
          this.cooldown = Math.max(this.cooldown, Date.now() + retryDelay(response.headers.get('Retry-After'), Date.now()));
        }
        try {
          await response.body?.cancel();
        } catch {
          // Ignore cleanup errors.
        }
        throw new AppError(`上游返回 HTTP ${response.status}。`, 'UPSTREAM_HTTP');
      }
      let buffer;
      try {
        buffer = await response.arrayBuffer();
      } catch (error) {
        if (controller.signal.aborted) throw error;
        throw new AppError('分片下载中断，稍后会重试。', 'SHORT_SEGMENT');
      }
      if (!buffer || buffer.byteLength === 0) {
        throw new AppError('上游返回了空分片。', 'EMPTY_SEGMENT');
      }
      if (segment.ext === 'ts' && new Uint8Array(buffer, 0, 1)[0] !== 0x47) {
        throw new AppError('上游返回的内容不是有效的 MPEG-TS 分片。', 'INVALID_SEGMENT');
      }
      if (this.closed || controller.signal.aborted) return;
      const totalMs = Math.max(1, Math.round(performance.now() - startedAt));
      const estimate = await navigator.storage?.estimate?.().catch(() => null);
      if (this.closed || controller.signal.aborted) return;
      if (spaceLow(estimate, buffer.byteLength)) {
        throw new DOMException('缓存空间不足', 'QuotaExceededError');
      }
      await cache.putSegment(this.id, index, buffer);
      this.lowSpace = false;
      if (++this.successes >= 8 && Date.now() >= this.cooldown) {
        this.ceiling = Math.min(settings.workers, this.ceiling + 1);
        this.successes = 0;
      }
      if (this.closed) return;
      segment.state = 'ready';
      segment.size = buffer.byteLength;
      segment.error = null;
      segment.retryAfter = 0;
      this.readyCount += 1;
      this.cacheBytes += buffer.byteLength;
      this.downloadedBytes += buffer.byteLength;
      this.downloadedDuration += segment.duration;
      this.meta.cacheBytes = this.cacheBytes;
      await cache.putMeta(this.meta).catch(() => {});
      if (settings.limitGB > 0 && Date.now() - lastTrim > 15000) scheduleTrim();
      this.recent.push({ index, bytes: buffer.byteLength, endedAt: Date.now(), totalMs });
      if (this.recent.length > 80) this.recent.splice(0, this.recent.length - 80);
    } catch (error) {
      if (this.closed || controller.signal.aborted) {
        if (!this.closed) {
          segment.state = 'pending';
          segment.retryAfter = Date.now() + 300;
        }
        return;
      }
      segment.error = errorMessage(error);
      if (error.name === 'QuotaExceededError') {
        this.lowSpace = true;
        segment.state = 'error';
        return;
      }
      this.ceiling = Math.max(1, Math.floor(this.plan().workers / 2));
      this.successes = 0;
      if (segment.attempts >= CONFIG.maxRetries + 1) {
        segment.state = 'error';
      } else {
        segment.state = 'pending';
        segment.retryAfter = Date.now() + Math.min(1000 * segment.attempts, 5000);
      }
    }
  }

  notifyWaiters(index) {
    const list = this.waiters.get(index);
    if (!list || list.length === 0) return;
    const segment = this.segments[index];
    if (segment.state === 'ready' || segment.state === 'error') {
      this.waiters.delete(index);
      for (const waiter of [...list]) {
        if (segment.state === 'ready') waiter.resolve();
        else waiter.reject(new AppError(`分片 ${index + 1} 下载失败：${segment.error || '上游不可用'}`, 'SEGMENT_UNAVAILABLE'));
      }
    }
  }

  async getSegment(index) {
    if (!Number.isInteger(index) || index < 0 || index >= this.segments.length) {
      throw new AppError('请求的分片不存在。', 'NOT_FOUND');
    }
    const segment = this.segments[index];
    if (segment.state === 'ready') {
      const data = await cache.getSegmentData(this.id, index);
      if (data) return data;
      // IndexedDB may have been evicted or cleared: rebuild this segment.
      segment.state = 'pending';
      this.readyCount = Math.max(0, this.readyCount - 1);
      this.cacheBytes = Math.max(0, this.cacheBytes - segment.size);
      segment.size = 0;
      this.meta.cacheBytes = this.cacheBytes;
      cache.putMeta(this.meta).catch(() => {});
    }
    if (segment.state === 'error') {
      segment.attempts = 0;
      segment.retryAfter = 0;
      segment.error = null;
      segment.state = 'pending';
    }
    return new Promise((resolve, reject) => {
      let timer = null;
      let settled = false;
      const waiter = {
        resolve: () => {
          if (settled) return;
          cache.getSegmentData(this.id, index).then((data) => {
            if (settled) return;
            settled = true;
            if (timer) clearTimeout(timer);
            if (data) resolve(data);
            else reject(new AppError('分片已下载完成，但无法从缓存读取。', 'CACHE_READ_FAILED'));
          }).catch((error) => {
            if (settled) return;
            settled = true;
            if (timer) clearTimeout(timer);
            reject(error);
          });
        },
        reject: (error) => {
          if (settled) return;
          settled = true;
          if (timer) clearTimeout(timer);
          reject(error);
        },
      };
      if (!this.waiters.has(index)) this.waiters.set(index, []);
      this.waiters.get(index).push(waiter);
      this.pump();
      timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        const list = this.waiters.get(index);
        if (list) {
          const position = list.indexOf(waiter);
          if (position >= 0) list.splice(position, 1);
          if (list.length === 0) this.waiters.delete(index);
        }
        reject(new AppError(`等待分片 ${index + 1} 超时，上游可能拥塞或暂时不可用。`, 'SEGMENT_TIMEOUT'));
      }, CONFIG.segmentWaitMs);
      this.notifyWaiters(index);
    });
  }

  notePosition(seconds) {
    const target = Math.max(0, Number(seconds) || 0);
    let remaining = target;
    let index = 0;
    for (; index < this.segments.length - 1; index += 1) {
      const duration = this.segments[index].duration;
      if (!(duration > 0) || remaining < duration) break;
      remaining -= duration;
    }
    if (index === this.playheadIndex) return;
    this.playheadIndex = index;
    this.pump();
  }

  status() {
    const now = Date.now();

    let playheadTime = 0;
    for (let i = 0; i < this.playheadIndex; i += 1) playheadTime += this.segments[i].duration;
    let bufferedAheadSeconds = 0;
    for (let i = this.playheadIndex; i < this.segments.length; i += 1) {
      if (this.segments[i].state !== 'ready') break;
      bufferedAheadSeconds += this.segments[i].duration;
    }
    const counts = { pending: 0, downloading: 0, ready: 0, error: 0 };
    for (const segment of this.segments) counts[segment.state] += 1;
    const recentBytes = this.recent
      .filter((item) => item.endedAt >= now - 6000)
      .reduce((sum, item) => sum + item.bytes, 0);
    const speedMbps = Number(((recentBytes * 8) / 6 / 1_000_000).toFixed(2));
    const avgSourceKbps = this.downloadedDuration > 0
      ? Math.round((this.downloadedBytes * 8) / 1000 / this.downloadedDuration)
      : null;
    const active = [...this.active.values()].map((item) => item.index);
    return {
      id: this.id,
      title: this.meta.title || '未命名视频',
      streamUrl: this.meta.streamUrl,
      pageUrl: this.meta.pageUrl || '',
      duration: this.media.totalDuration,
      segmentCount: this.segments.length,
      playheadIndex: this.playheadIndex,
      playheadTime,
      bufferedAheadSeconds,
      prefetchSeconds: settings.prefetchSeconds,
      workers: this.plan().workers,
      lowSpace: this.lowSpace,
      speedMbps,
      avgSourceKbps,
      cacheBytes: this.cacheBytes,
      downloadedBytes: this.downloadedBytes,
      readySegments: this.readyCount,
      counts,
      active,
      completed: counts.ready === this.segments.length,
      failed: counts.error > 0,
    };
  }

  close() {
    this.closed = true;
    if (this.pumpTimer) {
      clearTimeout(this.pumpTimer);
      this.pumpTimer = null;
    }
    for (const item of this.active.values()) item.controller.abort();
    this.active.clear();
    for (const list of this.waiters.values()) {
      for (const waiter of list) waiter.reject(new AppError('预取会话已停止。', 'SESSION_CLOSED'));
    }
    this.waiters.clear();
  }
}

async function createSession(meta, { reset = false } = {}) {
  const media = parsePlaylist(meta.rawText, meta.playlistUrl);
  if (media.type !== 'media') {
    throw new AppError('缓存里的播放列表不是媒体列表。', 'INVALID_PLAYLIST');
  }
  if (reset) await cache.deleteSegments(meta.id);
  const sizes = reset ? new Map() : await cache.segmentSizes(meta.id);
  const session = new StreamSession(meta, media, sizes);
  sessions.set(meta.id, session);
  session.pump();
  return session;
}

async function getSession(id) {
  if (typeof id !== 'string' || !id) return null;
  if (sessions.has(id)) return sessions.get(id);
  if (loadingSessions.has(id)) return loadingSessions.get(id);
  const promise = (async () => {
    const meta = await cache.getMeta(id);
    if (!meta) return null;
    if (sessions.has(id)) return sessions.get(id);
    return createSession(meta);
  })().finally(() => loadingSessions.delete(id));
  loadingSessions.set(id, promise);
  return promise;
}

async function resolveStream(message) {
  const streamUrl = checkUrl(message.streamUrl).href;
  const { media, playlistUrl } = await fetchMediaPlaylist(streamUrl);
  const fingerprint = hashString(`${streamUrl}\n${media.rawText}`, 0x51ed270b);
  const id = hashString(streamUrl).slice(0, 16);
  const existing = await getSession(id);
  if (existing) {
    if (existing.meta.fingerprint === fingerprint) {
      existing.pump();
      return {
        ok: true,
        reused: true,
        stream: existing.status(),
        playlist: buildClientPlaylist(media.rawText, media.segments),
      };
    }
    existing.close();
    sessions.delete(id);
  }
  const oldMeta = await cache.getMeta(id);
  let meta;
  if (oldMeta && oldMeta.fingerprint === fingerprint) {
    meta = oldMeta;
  } else {
    await cache.deleteSegments(id);
    meta = {
      id,
      streamUrl,
      playlistUrl,
      pageUrl: message.pageUrl || '',
      title: message.title || '未命名视频',
      rawText: media.rawText,
      fingerprint,
      createdAt: Date.now(),
    };
    await cache.putMeta(meta);
  }
  const session = await createSession(meta);
  return {
    ok: true,
    reused: Boolean(oldMeta && oldMeta.fingerprint === fingerprint),
    stream: session.status(),
    playlist: buildClientPlaylist(media.rawText, media.segments),
  };
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunk = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function clearEverything() {
  for (const pending of loadingSessions.values()) {
    try {
      const session = await pending;
      session?.close();
    } catch {
      // Ignore sessions that failed to load.
    }
  }
  for (const session of sessions.values()) session.close();
  sessions.clear();
  loadingSessions.clear();
  await cache.clearAll();
}

function inUse(id) {
  return sessions.has(id) || loadingSessions.has(id);
}

async function library() {
  return (await cache.listMetas()).map(meta => ({
    id: meta.id, title: meta.title, bytes: Number(meta.cacheBytes) || 0,
    used: meta.lastUsed || meta.createdAt || 0, active: inUse(meta.id),
  })).sort((a,b) => b.used - a.used);
}

let lastTrim = 0;
let maintenance = Promise.resolve();
function scheduleTrim() {
  if (settings.limitGB <= 0) return Promise.resolve();
  lastTrim = Date.now();
  const task = maintenance.then(async () => {
    const limit = settings.limitGB;
    for (const id of evictionOrder(await library(), limit)) {
      if (settings.limitGB !== limit) break;
      if (!inUse(id)) await cache.deleteStream(id);
    }
  });
  maintenance = task.catch(error => console.warn('缓存清理失败', error));
  return task;
}

function releaseViewer(id, session, tabId) {
  session?.clients.delete(tabId);
  const action = releaseAction(session?.viewers, tabId, settings);
  if (action === 'ignore') return;
  session.close();
  sessions.delete(id);
  if (action === 'delete') return cache.deleteStream(id);
  session.meta.lastUsed = Date.now();
  return cache.putMeta(session.meta).then(scheduleTrim);
}

async function handleMessage(message, sender = {}) {
  await initialized;
  const tabId = sender?.tab?.id;
  switch (message?.type) {
    case 'player-settings':
      return { ok: true, original: settings.original };
    case 'ping':
      return { ok: true };
    case 'resolve': {
      const result = await resolveStream(message);
      if (Number.isInteger(tabId)) {
        for (const [id, session] of sessions) {
          if (id !== result.stream.id) await releaseViewer(id, session, tabId);
        }
      }
      const session = sessions.get(result.stream.id);
      if (session && Number.isInteger(tabId)) {
        session.viewers.add(tabId);
        session.clients.set(tabId, {paused:true, mobile:!!message.mobile});
      }
      const key = 'position:' + result.stream.id;
      result.position = settings.resume && chrome.storage.session ? resumeTime((await chrome.storage.session.get(key))[key], result.stream.duration) : 0;
      result.saving = settings.saver === 1 || (!settings.saver && message.mobile);
      return result;
    }
    case 'status': {
      const session = await getSession(message.id);
      if (!session) return { ok: false, code: 'STREAM_NOT_FOUND', error: '预取会话不存在。' };
      if (Number.isInteger(tabId)) session.viewers.add(tabId);
      const previous = session.clients.get(tabId);
      const client = { paused: !!message.paused, mobile: !!message.mobile };
      session.clients.set(tabId, client);
      if ((!client.paused || session.clients.size === 1) && Number.isFinite(message.time)) session.notePosition(message.time);
      if (previous?.paused !== client.paused || previous?.mobile !== client.mobile) session.pump();
      if (settings.resume && chrome.storage.session && message.played && Number.isFinite(message.time)) {
        const position = resumeTime(message.time, session.media.totalDuration);
        if (session.position !== position) {
          session.position = position;
          await chrome.storage.session.set({ ['position:' + session.id]: position });
        }
      }
      return { ok: true, lowSpace: session.lowSpace };
    }
    case 'segment': {
      const session = await getSession(message.id);
      if (!session) return { ok: false, code: 'STREAM_NOT_FOUND', error: '预取会话不存在。' };
      if (Number.isInteger(tabId)) session.viewers.add(tabId);
      const data = await session.getSegment(message.index);
      return { ok: true, data: arrayBufferToBase64(data), size: data.byteLength };
    }
    case 'release':
      await releaseViewer(message.id, sessions.get(message.id), tabId);
      return { ok: true };
    case 'library':
      return { ok: true, settings, rows: await library() };
    case 'save-settings': {
      const next = preferences(message.settings);
      await chrome.storage.local.set({ preferences: next });
      settings = next;
      if (!settings.resume && chrome.storage.session) {
        for (const session of sessions.values()) session.position = undefined;
        const keys = Object.keys(await chrome.storage.session.get(null));
        await chrome.storage.session.remove(keys.filter(key => key.startsWith('position:')));
      }
      for (const session of sessions.values()) {
        session.meta.ephemeral = settings.limitGB === -1;
        await cache.putMeta(session.meta);
        session.ceiling = 8;
        session.pump();
      }
      await scheduleTrim();
      return { ok: true };
    }
    case 'delete-stream':
      if (typeof message.id !== 'string' || !message.id || inUse(message.id)) {
        return { ok: false, error: '请先关闭该集播放页。' };
      }
      await cache.deleteStream(message.id);
      return { ok: true };
    case 'clear-cache':
      await clearEverything();
      return { ok: true };
    case 'summary': {
      const active = [];
      for (const session of sessions.values()) {
        const current = Number.isInteger(message.tabId) && session.viewers.has(message.tabId);
        active.push({ ...session.status(), current });
      }
      let cachedBytes = 0;
      try {
        const metas = await cache.listMetas();
        cachedBytes = metas.reduce((sum, meta) => sum + (Number(meta.cacheBytes) || 0), 0);
      } catch {
        cachedBytes = 0;
      }
      return { ok: true, active, cachedBytes };
    }
    default:
      return { ok: false, code: 'UNKNOWN_MESSAGE', error: '未知的扩展消息。' };
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then((result) => sendResponse(result))
    .catch((error) => {
      sendResponse({
        ok: false,
        code: error?.code || 'UNKNOWN',
        error: errorMessage(error),
      });
    });
  return true;
});

chrome.tabs.onRemoved.addListener((tabId) => {
  for (const [id, session] of sessions) {
    releaseViewer(id, session, tabId)?.catch(console.warn);
  }
});

chrome.runtime.onStartup.addListener(() => {
  initialized.then(scheduleTrim).catch(console.warn);
});

chrome.runtime.onInstalled.addListener(() => {
  navigator.storage?.persist?.().catch(() => {});
});
