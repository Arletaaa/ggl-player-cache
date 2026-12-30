import { createHash, randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, open, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { AppError, errorMessage } from './errors.mjs';
import { rewriteMediaPlaylist } from './playlist.mjs';
import { safeFetch } from './upstream.mjs';

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

async function hasTsSyncByte(file) {
  let handle;
  try {
    handle = await open(file, 'r');
    const buffer = Buffer.alloc(1);
    const { bytesRead } = await handle.read(buffer, 0, 1, 0);
    return bytesRead === 1 && buffer[0] === 0x47;
  } catch {
    return false;
  } finally {
    await handle?.close().catch(() => {});
  }
}

export class StreamSession {
  constructor({ id, source, media, policy, config, fetchImpl = fetch }) {
    this.id = id || randomBytes(9).toString('base64url');
    this.source = source;
    this.media = media;
    this.policy = policy;
    this.config = config;
    this.fetchImpl = fetchImpl;

    this.streamUrl = source.streamUrl;
    this.cacheKey = createHash('sha256').update(this.streamUrl).digest('hex').slice(0, 20);
    this.dir = path.join(config.cacheDir, this.cacheKey);
    this.segmentsDir = path.join(this.dir, 'segments');
    this.metaFile = path.join(this.dir, 'meta.json');
    this.fingerprint = createHash('sha256')
      .update(`${this.streamUrl}\n${media.rawText}`)
      .digest('hex');

    this.segments = media.segments.map((segment, index) => ({
      index,
      url: segment.url,
      duration: segment.duration,
      ext: segment.ext,
      state: 'pending',
      attempts: 0,
      retryAfter: 0,
      error: null,
      size: 0,
      timings: null,
      file: path.join(this.segmentsDir, `${String(index).padStart(5, '0')}.${segment.ext}`),
    }));

    this.playheadIndex = 0;
    this.active = new Map();
    this.controllers = new Set();
    this.waiters = new Map();
    this.pumpTimer = null;
    this.closed = false;
    this.ready = false;
    this.localPlaylist = '';

    this.readyCount = 0;
    this.cacheBytes = 0;
    this.downloadedBytes = 0;
    this.downloadedDuration = 0;
    this.recent = [];
    this.createdAt = Date.now();
  }

  async init() {
    await mkdir(this.segmentsDir, { recursive: true });
    let cachedFingerprint = null;
    try {
      const meta = JSON.parse(await readFile(this.metaFile, 'utf8'));
      cachedFingerprint = meta.fingerprint || null;
    } catch {
      // First run for this stream, or an incomplete previous cache.
    }
    if (cachedFingerprint !== this.fingerprint) {
      await rm(this.dir, { recursive: true, force: true });
      await mkdir(this.segmentsDir, { recursive: true });
      await writeFile(
        this.metaFile,
        JSON.stringify(
          {
            fingerprint: this.fingerprint,
            source: this.streamUrl,
            title: this.source.title,
            createdAt: new Date().toISOString(),
          },
          null,
          2,
        ),
      );
    }

    for (const segment of this.segments) {
      try {
        const info = await stat(segment.file);
        if (!info.isFile() || info.size <= 0) continue;
        if (segment.ext === 'ts' && !(await hasTsSyncByte(segment.file))) {
          await rm(segment.file, { force: true });
          continue;
        }
        segment.state = 'ready';
        segment.size = info.size;
        this.readyCount += 1;
        this.cacheBytes += info.size;
      } catch {
        // Not cached yet.
      }
    }

    this.localPlaylist = rewriteMediaPlaylist(this.media.rawText, this.id, this.media.segments);
    this.ready = true;
    this.pump();
  }

  desiredWindow() {
    const out = [];
    let seconds = 0;
    let index = clamp(this.playheadIndex, 0, this.segments.length - 1);
    while (
      index < this.segments.length &&
      (out.length < this.config.minAheadSegments || seconds < this.config.prefetchSeconds)
    ) {
      out.push(index);
      seconds += this.segments[index].duration;
      index += 1;
    }
    return out;
  }

  pickNext(now) {
    for (const index of this.desiredWindow()) {
      const segment = this.segments[index];
      if (
        segment.state === 'pending' &&
        segment.retryAfter <= now &&
        !this.active.has(index)
      ) {
        return index;
      }
    }
    return null;
  }

  nextRetryAt(now) {
    let next = null;
    for (const index of this.desiredWindow()) {
      const segment = this.segments[index];
      if (segment.state !== 'pending' || this.active.has(index) || segment.attempts === 0) continue;
      if (segment.retryAfter > now && (next === null || segment.retryAfter < next)) {
        next = segment.retryAfter;
      }
    }
    return next;
  }

  pump() {
    if (!this.ready || this.closed) return;
    if (this.pumpTimer) {
      clearTimeout(this.pumpTimer);
      this.pumpTimer = null;
    }
    const now = Date.now();
    while (this.active.size < this.config.workers) {
      const index = this.pickNext(now);
      if (index === null) break;
      const segment = this.segments[index];
      const controller = new AbortController();
      segment.state = 'downloading';
      segment.error = null;
      this.controllers.add(controller);
      this.active.set(index, { index, startedAt: now, controller });
      this.download(index, controller)
        .catch((error) => this.markUnexpectedFailure(index, error))
        .finally(() => {
          this.controllers.delete(controller);
          this.active.delete(index);
          this.notifyWaiters(index);
          this.pump();
        });
    }
    if (this.active.size === 0) {
      const retryAt = this.nextRetryAt(now);
      if (retryAt !== null) {
        this.pumpTimer = setTimeout(
          () => {
            this.pumpTimer = null;
            this.pump();
          },
          Math.max(30, retryAt - now + 15),
        );
      }
    }
  }

  markUnexpectedFailure(index, error) {
    const segment = this.segments[index];
    if (this.closed) return;
    segment.error = errorMessage(error);
    if (segment.attempts >= this.config.maxRetries + 1) {
      segment.state = 'error';
    } else {
      segment.state = 'pending';
      segment.retryAfter = Date.now() + Math.min(1000 * Math.max(1, segment.attempts), 5000);
    }
  }

  async download(index, controller) {
    const segment = this.segments[index];
    const startedAt = performance.now();
    segment.attempts += 1;
    let tempFile = null;
    let response;
    try {
      response = await safeFetch(segment.url, {
        policy: this.policy,
        headers: this.config.headers,
        timeoutMs: this.config.segmentTimeoutMs,
        signal: controller.signal,
        fetchImpl: this.fetchImpl,
      });
      const ttfbMs = Math.round(performance.now() - startedAt);
      if (!response.ok) {
        try {
          await response.body?.cancel();
        } catch {
          // Ignore cleanup errors.
        }
        throw new AppError(`上游返回 HTTP ${response.status}。`, {
          status: 502,
          code: 'UPSTREAM_HTTP',
          details: { upstreamStatus: response.status },
        });
      }
      if (!response.body) {
        throw new AppError('上游返回了空响应。', { status: 502, code: 'EMPTY_SEGMENT' });
      }
      const expectedBytes = Number.parseInt(response.headers.get('content-length') || '0', 10) || 0;
      tempFile = `${segment.file}.part-${process.pid}-${Date.now()}-${randomBytes(3).toString('hex')}`;
      await pipeline(Readable.fromWeb(response.body), createWriteStream(tempFile, { flags: 'w' }));
      const info = await stat(tempFile);
      if (info.size <= 0) {
        throw new AppError('上游返回了空分片。', { status: 502, code: 'EMPTY_SEGMENT' });
      }
      if (expectedBytes > 0 && info.size !== expectedBytes) {
        throw new AppError('分片下载不完整，长度与上游声明不一致。', {
          status: 502,
          code: 'SHORT_SEGMENT',
        });
      }
      if (segment.ext === 'ts' && !(await hasTsSyncByte(tempFile))) {
        throw new AppError('上游返回的内容不是有效的 MPEG-TS 分片。', {
          status: 502,
          code: 'INVALID_SEGMENT',
        });
      }
      if (this.closed || controller.signal.aborted) {
        await unlink(tempFile).catch(() => {});
        return;
      }
      await rename(tempFile, segment.file);
      tempFile = null;
      const totalMs = Math.max(1, Math.round(performance.now() - startedAt));
      segment.state = 'ready';
      segment.size = info.size;
      segment.error = null;
      segment.timings = {
        ttfbMs,
        totalMs,
        speedMbps: Number(((info.size * 8) / 1000 / totalMs).toFixed(2)),
      };
      this.readyCount += 1;
      this.cacheBytes += info.size;
      this.downloadedBytes += info.size;
      this.downloadedDuration += segment.duration;
      this.recent.push({ index, bytes: info.size, endedAt: Date.now() });
      if (this.recent.length > 80) this.recent.splice(0, this.recent.length - 80);
    } catch (error) {
      if (tempFile) await unlink(tempFile).catch(() => {});
      if (this.closed || controller.signal.aborted) {
        if (!this.closed) segment.state = 'pending';
        return;
      }
      segment.error = errorMessage(error);
      if (segment.attempts >= this.config.maxRetries + 1) {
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
    if (segment.state === 'ready') {
      this.waiters.delete(index);
      for (const waiter of list) waiter.resolve(segment.file);
    } else if (segment.state === 'error') {
      this.waiters.delete(index);
      const error = new AppError(
        `分片 ${index} 连续下载失败：${segment.error || '上游不可用'}`,
        { status: 502, code: 'SEGMENT_UNAVAILABLE' },
      );
      for (const waiter of list) waiter.reject(error);
    }
  }

  waitForSegment(index, { signal, timeoutMs = this.config.segmentWaitMs } = {}) {
    return new Promise((resolve, reject) => {
      const segment = this.segments[index];
      if (!segment) {
        reject(new AppError('分片不存在。', { status: 404, code: 'NOT_FOUND' }));
        return;
      }
      if (segment.state === 'ready') {
        resolve(segment.file);
        return;
      }
      if (segment.state === 'error') {
        segment.attempts = 0;
        segment.retryAfter = 0;
        segment.error = null;
        segment.state = 'pending';
      }
      this.pump();

      let timer = null;
      let settled = false;
      const cleanup = () => {
        if (timer) clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      };
      const waiter = {
        resolve: (file) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(file);
        },
        reject: (error) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(error);
        },
      };
      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        const list = this.waiters.get(index);
        if (list) {
          const position = list.indexOf(waiter);
          if (position >= 0) list.splice(position, 1);
          if (list.length === 0) this.waiters.delete(index);
        }
        reject(new AppError('请求已取消。', { status: 499, code: 'ABORTED' }));
      };
      if (signal?.aborted) {
        onAbort();
        return;
      }
      signal?.addEventListener('abort', onAbort, { once: true });
      if (!this.waiters.has(index)) this.waiters.set(index, []);
      this.waiters.get(index).push(waiter);
      timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        const list = this.waiters.get(index);
        if (list) {
          const position = list.indexOf(waiter);
          if (position >= 0) list.splice(position, 1);
          if (list.length === 0) this.waiters.delete(index);
        }
        reject(
          new AppError(`等待分片 ${index} 超时，上游可能拥塞或暂时不可用。`, {
            status: 504,
            code: 'SEGMENT_TIMEOUT',
          }),
        );
      }, timeoutMs);
    });
  }

  notePlayhead(index) {
    const next = clamp(index, 0, this.segments.length - 1);
    if (next === this.playheadIndex) return;
    this.playheadIndex = next;
    this.pump();
  }

  /**
   * Anchor the prefetch window to the position actually being played (reported
   * by the page), not to the furthest segment the player happens to request.
   */
  notePosition(seconds) {
    const target = Math.max(0, Number(seconds) || 0);
    let remaining = target;
    let index = 0;
    for (; index < this.segments.length - 1; index += 1) {
      const duration = this.segments[index].duration;
      if (!(duration > 0) || remaining < duration) break;
      remaining -= duration;
    }
    this.notePlayhead(index);
  }

  status() {
    const now = Date.now();
    const window = this.desiredWindow();
    const windowSet = new Set(window);
    let playheadTime = 0;
    for (let i = 0; i < this.playheadIndex; i += 1) playheadTime += this.segments[i].duration;
    let bufferedAheadSeconds = 0;
    for (let i = this.playheadIndex; i < this.segments.length; i += 1) {
      if (this.segments[i].state !== 'ready') break;
      bufferedAheadSeconds += this.segments[i].duration;
    }
    const windowCachedSeconds = window.reduce(
      (sum, index) => sum + (this.segments[index].state === 'ready' ? this.segments[index].duration : 0),
      0,
    );
    const windowSeconds = window.reduce((sum, index) => sum + this.segments[index].duration, 0);
    const counts = { pending: 0, downloading: 0, ready: 0, error: 0 };
    for (const segment of this.segments) counts[segment.state] += 1;
    const recentBytes = this.recent
      .filter((item) => item.endedAt >= now - 6000)
      .reduce((sum, item) => sum + item.bytes, 0);
    const speedMbps = Number(((recentBytes * 8) / 6 / 1_000_000).toFixed(2));
    const avgSourceKbps =
      this.downloadedDuration > 0
        ? Math.round((this.downloadedBytes * 8) / 1000 / this.downloadedDuration)
        : null;
    const active = [...this.active.values()].map((item) => ({
      index: item.index,
      startedAt: item.startedAt,
      attempts: this.segments[item.index].attempts,
    }));
    return {
      id: this.id,
      title: this.source.title,
      kind: this.source.kind,
      sourcePage: this.source.pageUrl,
      streamUrl: this.streamUrl,
      createdAt: this.createdAt,
      duration: this.media.totalDuration,
      segmentCount: this.segments.length,
      playheadIndex: this.playheadIndex,
      playheadTime,
      bufferedAheadSeconds,
      windowSeconds,
      windowCachedSeconds,
      prefetchSeconds: this.config.prefetchSeconds,
      workers: this.config.workers,
      speedMbps,
      avgSourceKbps,
      cacheBytes: this.cacheBytes,
      downloadedBytes: this.downloadedBytes,
      readySegments: this.readyCount,
      counts,
      active,
      completed: counts.ready === this.segments.length,
      failed: counts.error > 0,
      segments: this.segments.map((segment) => ({
        i: segment.index,
        d: Number(segment.duration.toFixed(3)),
        st: segment.state,
        size: segment.size,
        error: segment.state === 'error' ? segment.error : undefined,
      })),
    };
  }

  close() {
    this.closed = true;
    if (this.pumpTimer) {
      clearTimeout(this.pumpTimer);
      this.pumpTimer = null;
    }
    for (const controller of this.controllers) controller.abort();
    this.controllers.clear();
    for (const list of this.waiters.values()) {
      for (const waiter of list) {
        waiter.reject(new AppError('本地服务正在关闭。', { status: 503, code: 'SHUTTING_DOWN' }));
      }
    }
    this.waiters.clear();
  }
}
