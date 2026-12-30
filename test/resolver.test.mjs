import test from 'node:test';
import assert from 'node:assert/strict';
import { HostPolicy } from '../src/upstream.mjs';
import { decodePlayerUrl, parsePagePlayer, resolveSource } from '../src/resolver.mjs';

test('decodePlayerUrl decodes the encrypted girigiri player URL', () => {
  const stream =
    'https://akua.girigirilove.com/zijian/oldanime/2026/10/cht/SeitokainimoAnawaAruCHT/11/playlist.m3u8';
  const raw = Buffer.from(encodeURIComponent(stream), 'utf8').toString('base64');
  assert.equal(decodePlayerUrl(raw), stream);
  assert.equal(decodePlayerUrl(encodeURIComponent(stream)), stream);
  assert.equal(decodePlayerUrl(stream), stream);
});

test('parsePagePlayer reads the play configuration and title', () => {
  const stream = 'https://akua.girigirilove.com/demo/playlist.m3u8';
  const player = {
    flag: 'play',
    encrypt: 2,
    url: Buffer.from(encodeURIComponent(stream)).toString('base64'),
    from: 'akua',
    vod_data: { vod_name: '学生会也有洞！' },
  };
  const html = `<html><head><title>fallback</title></head><body>
    <script type="text/javascript">var player_aaaa=${JSON.stringify(player)}</script>
  </body></html>`;
  const parsed = parsePagePlayer(html);
  assert.equal(parsed.streamUrl, stream);
  assert.equal(parsed.title, '学生会也有洞！');
  assert.equal(parsed.from, 'akua');
});

test('parsePagePlayer reports a useful error when configuration is missing', () => {
  assert.throws(() => parsePagePlayer('<html>nothing here</html>'), (error) => {
    assert.equal(error.code, 'PAGE_PARSE_FAILED');
    assert.equal(error.status, 422);
    return true;
  });
});

test('HostPolicy only permits the configured site and HTTPS', () => {
  const policy = new HostPolicy();
  assert.equal(
    policy.check('https://akua.girigirilove.com/a/playlist.m3u8').hostname,
    'akua.girigirilove.com',
  );
  assert.equal(policy.check('https://girigirilove.com/a').hostname, 'girigirilove.com');
  for (const candidate of [
    'http://bg.girigirilove.com/a',
    'https://girigirilove.com.evil.example/a',
    'https://evil.example/girigirilove.com',
    'https://user:pass@bg.girigirilove.com/a',
    'https://bg.girigirilove.com:8443/a',
  ]) {
    assert.throws(() => policy.check(candidate), (error) => {
      assert.equal(error.code, 'HOST_NOT_ALLOWED');
      return true;
    });
  }
  assert.throws(() => policy.check('not a url'), (error) => {
    assert.equal(error.code, 'INVALID_URL');
    return true;
  });
});

test('resolveSource accepts a direct m3u8 URL without fetching the page', async () => {
  const policy = new HostPolicy();
  let fetchCalled = false;
  const resolved = await resolveSource('https://akua.girigirilove.com/a/playlist.m3u8', {
    policy,
    fetchImpl: async () => {
      fetchCalled = true;
      throw new Error('should not fetch');
    },
  });
  assert.equal(resolved.kind, 'direct');
  assert.equal(resolved.title, 'playlist');
  assert.equal(fetchCalled, false);
});

test('resolveSource resolves a play page through fetchImpl', async () => {
  const policy = new HostPolicy({ allowedHosts: ['test.local'], allowHttp: true });
  const stream = 'https://cdn.test.local/show/playlist.m3u8';
  const html = `<script>var player_aaaa=${JSON.stringify({
    url: Buffer.from(encodeURIComponent(stream)).toString('base64'),
    vod_data: { vod_name: '测试片' },
  })}</script>`;
  const resolved = await resolveSource('https://page.test.local/play/1', {
    policy,
    fetchImpl: async () => new Response(html, { status: 200, headers: { 'content-type': 'text/html' } }),
  });
  assert.equal(resolved.kind, 'page');
  assert.equal(resolved.streamUrl, stream);
  assert.equal(resolved.title, '测试片');
  assert.equal(resolved.pageUrl, 'https://page.test.local/play/1');
});
