import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.mjs';

function tsSegment(index) {
  const buffer = Buffer.alloc(188 * 2);
  buffer[0] = 0x47;
  buffer[188] = 0x47;
  buffer[5] = index;
  return buffer;
}

async function startMockUpstream({ segmentCount = 5, delayMs = 40, failOnce = new Set(), alwaysFail = new Set() } = {}) {
  const segmentBuffers = Array.from({ length: segmentCount }, (_, index) => tsSegment(index));
  const stats = { page: 0, playlist: 0, segmentRequests: Array(segmentCount).fill(0), active: 0, maxActive: 0 };
  let baseUrl = '';
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/page') {
      stats.page += 1;
      const stream = `${baseUrl}/show/playlist.m3u8`;
      const player = {
        encrypt: 2,
        from: 'mock',
        url: Buffer.from(encodeURIComponent(stream)).toString('base64'),
        vod_data: { vod_name: '测试动画 第一话' },
      };
      const html = `<html><body><script>var player_aaaa=${JSON.stringify(player)}</script></body></html>`;
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(html);
      return;
    }
    if (url.pathname === '/show/playlist.m3u8') {
      stats.playlist += 1;
      const lines = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-TARGETDURATION:4'];
      for (let i = 0; i < segmentCount; i += 1) {
        lines.push('#EXTINF:2.0,');
        lines.push(`seg-${i}.ts`);
      }
      lines.push('#EXT-X-ENDLIST');
      res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
      res.end(`${lines.join('\n')}\n`);
      return;
    }
    const match = url.pathname.match(/^\/show\/seg-(\d+)\.ts$/);
    if (match) {
      const index = Number(match[1]);
      stats.segmentRequests[index] += 1;
      stats.active += 1;
      stats.maxActive = Math.max(stats.maxActive, stats.active);
      try {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        if (alwaysFail.has(index)) {
          res.writeHead(404, { 'content-type': 'text/plain' });
          res.end('gone');
          return;
        }
        if (failOnce.has(index)) {
          failOnce.delete(index);
          res.writeHead(503, { 'content-type': 'text/plain' });
          res.end('try again');
          return;
        }
        const body = segmentBuffers[index];
        res.writeHead(200, { 'content-type': 'video/mp2t', 'content-length': body.length });
        res.end(body);
      } finally {
        stats.active -= 1;
      }
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    baseUrl,
    stats,
    segmentBuffers,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function testConfig(cacheDir, overrides = {}) {
  return {
    cacheDir,
    workers: 2,
    prefetchSeconds: 30,
    minAheadSegments: 4,
    maxRetries: 2,
    segmentTimeoutMs: 3000,
    segmentWaitMs: 2500,
    allowedHosts: ['127.0.0.1'],
    allowHttp: true,
    allowAnyPort: true,
    headers: {},
    ...overrides,
  };
}

async function waitFor(predicate, { timeoutMs = 5000, intervalMs = 25 } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const result = await predicate();
    if (result) return result;
    if (Date.now() > deadline) throw new Error('Timed out waiting for condition');
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

async function postStream(baseUrl, input, headers = {}) {
  const response = await fetch(`${baseUrl}/api/streams`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ input }),
  });
  const body = await response.json();
  return { response, body };
}

test('end-to-end: resolve the page, prefetch concurrently, proxy segments and reuse disk cache', async (t) => {
  const cacheDir = await mkdtemp(path.join(os.tmpdir(), 'gglove-cache-'));
  const upstream = await startMockUpstream({ failOnce: new Set([2]) });
  t.after(async () => {
    await upstream.close();
    await rm(cacheDir, { recursive: true, force: true });
  });

  let app = await createApp({ config: testConfig(cacheDir), logger: { error() {} } });
  let address = await app.listen(0, '127.0.0.1');
  let baseUrl = `http://127.0.0.1:${address.port}`;
  t.after(async () => app.close());

  const { response, body } = await postStream(baseUrl, `${upstream.baseUrl}/page`);
  assert.equal(response.status, 200, JSON.stringify(body));
  const stream = body.stream;
  assert.equal(stream.title, '测试动画 第一话');
  assert.equal(stream.segmentCount, 5);
  assert.equal(stream.duration, 10);
  assert.equal(body.reused, false);

  const completed = await waitFor(() => {
    const status = app.sessions.get(stream.id)?.status();
    return status?.completed ? status : null;
  });
  assert.equal(completed.counts.ready, 5);
  assert.equal(completed.failed, false);
  assert.ok(completed.cacheBytes > 0);
  assert.ok(upstream.stats.maxActive >= 2, 'segments should be fetched concurrently');
  assert.equal(upstream.stats.segmentRequests[2], 2, 'the once-failing segment should be retried once');
  assert.equal(upstream.stats.page, 1);
  assert.equal(upstream.stats.playlist, 1);

  const playlistResponse = await fetch(`${baseUrl}/hls/${stream.id}/playlist.m3u8`);
  assert.equal(playlistResponse.status, 200);
  const playlistText = await playlistResponse.text();
  assert.match(playlistText, new RegExp(`/hls/${stream.id}/seg/0\\.ts`));
  assert.match(playlistText, new RegExp(`/hls/${stream.id}/seg/4\\.ts`));
  assert.doesNotMatch(playlistText, /127\.0\.0\.1/);

  const segmentResponse = await fetch(`${baseUrl}/hls/${stream.id}/seg/2.ts`);
  assert.equal(segmentResponse.status, 200);
  assert.equal(segmentResponse.headers.get('content-type'), 'video/mp2t');
  const bytes = Buffer.from(await segmentResponse.arrayBuffer());
  assert.deepEqual(bytes, upstream.segmentBuffers[2]);

  const headResponse = await fetch(`${baseUrl}/hls/${stream.id}/seg/2.ts`, { method: 'HEAD' });
  assert.equal(headResponse.status, 200);
  assert.equal(Number(headResponse.headers.get('content-length')), upstream.segmentBuffers[2].length);

  // The page reports where it is actually playing; segment requests for the
  // player's read-ahead buffer must not drag the prefetch anchor forward.
  const positionResponse = await fetch(`${baseUrl}/api/streams/${stream.id}/position`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ time: 4.2 }),
  });
  const positionBody = await positionResponse.json();
  assert.equal(positionResponse.status, 200, JSON.stringify(positionBody));
  assert.equal(positionBody.stream.playheadIndex, 2);
  assert.equal(positionBody.stream.playheadTime, 4);
  await fetch(`${baseUrl}/hls/${stream.id}/seg/4.ts`);
  const anchored = (await (await fetch(`${baseUrl}/api/streams/${stream.id}`)).json()).stream;
  assert.equal(anchored.playheadIndex, 2, 'read-ahead requests should not move the anchor');

  const repeat = await postStream(baseUrl, `${upstream.baseUrl}/page`);
  assert.equal(repeat.response.status, 200);
  assert.equal(repeat.body.reused, true);
  assert.equal(repeat.body.stream.id, stream.id);
  assert.equal(upstream.stats.page, 1);

  const forbidden = await postStream(baseUrl, `${upstream.baseUrl}/page`, { origin: 'https://evil.example' });
  assert.equal(forbidden.response.status, 403);
  assert.equal(forbidden.body.error.code, 'ORIGIN_FORBIDDEN');

  const segmentRequestsBeforeRestart = [...upstream.stats.segmentRequests];
  await app.close();
  app = await createApp({ config: testConfig(cacheDir), logger: { error() {} } });
  address = await app.listen(0, '127.0.0.1');
  baseUrl = `http://127.0.0.1:${address.port}`;

  const restarted = await postStream(baseUrl, `${upstream.baseUrl}/page`);
  assert.equal(restarted.response.status, 200, JSON.stringify(restarted.body));
  assert.equal(restarted.body.stream.readySegments, 5, 'disk cache should be discovered on startup');
  assert.equal(restarted.body.stream.completed, true);
  assert.deepEqual(upstream.stats.segmentRequests, segmentRequestsBeforeRestart, 'cached segments must not be downloaded again');

  const cachedSegment = await fetch(`${baseUrl}/hls/${restarted.body.stream.id}/seg/0.ts`);
  assert.equal(cachedSegment.status, 200);
  assert.deepEqual(Buffer.from(await cachedSegment.arrayBuffer()), upstream.segmentBuffers[0]);
});

test('a permanently failing segment becomes a clear error and requesting it passes 502', async (t) => {
  const cacheDir = await mkdtemp(path.join(os.tmpdir(), 'gglove-cache-fail-'));
  const upstream = await startMockUpstream({ segmentCount: 1, delayMs: 5, alwaysFail: new Set([0]) });
  const app = await createApp({
    config: testConfig(cacheDir, { maxRetries: 0, segmentWaitMs: 1000 }),
    logger: { error() {} },
  });
  const address = await app.listen(0, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  t.after(async () => {
    await app.close();
    await upstream.close();
    await rm(cacheDir, { recursive: true, force: true });
  });

  const { response, body } = await postStream(baseUrl, `${upstream.baseUrl}/page`);
  assert.equal(response.status, 200, JSON.stringify(body));
  const streamId = body.stream.id;
  const failed = await waitFor(() => {
    const status = app.sessions.get(streamId)?.status();
    return status?.failed ? status : null;
  });
  assert.equal(failed.counts.error, 1);
  assert.match(failed.segments[0].error, /HTTP 404/);

  const segmentResponse = await fetch(`${baseUrl}/hls/${streamId}/seg/0.ts`);
  assert.equal(segmentResponse.status, 502);
  const payload = await segmentResponse.json();
  assert.equal(payload.error.code, 'SEGMENT_UNAVAILABLE');
  assert.match(payload.error.message, /分片 0 连续下载失败/);
});

test('API rejects invalid input and unknown streams', async (t) => {
  const app = await createApp({
    config: testConfig(path.join(os.tmpdir(), 'gglove-cache-unused')),
    logger: { error() {} },
  });
  const address = await app.listen(0, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  t.after(async () => app.close());

  const health = await fetch(`${baseUrl}/api/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { ok: true, sessions: 0 });

  const empty = await postStream(baseUrl, '   ');
  assert.equal(empty.response.status, 400);
  assert.equal(empty.body.error.code, 'INVALID_URL');

  const disallowed = await postStream(baseUrl, 'https://evil.example/play/1');
  assert.equal(disallowed.response.status, 400);
  assert.equal(disallowed.body.error.code, 'HOST_NOT_ALLOWED');

  const missing = await fetch(`${baseUrl}/api/streams/does-not-exist`);
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).error.code, 'STREAM_NOT_FOUND');

  const invalidPosition = await fetch(`${baseUrl}/api/streams/does-not-exist/position`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ time: 1 }),
  });
  assert.equal(invalidPosition.status, 404);
  assert.equal((await invalidPosition.json()).error.code, 'STREAM_NOT_FOUND');

  const traversal = await fetch(`${baseUrl}/..%2f..%2fpackage.json`);
  assert.equal(traversal.status, 404);
});
