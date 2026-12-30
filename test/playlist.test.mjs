import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePlaylist, pickVariant, buildClientPlaylist } from '../extension/lib/playlist.js';

const MEDIA = `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-PLAYLIST-TYPE:VOD
#EXT-X-TARGETDURATION:6
#EXT-X-MEDIA-SEQUENCE:0
#EXTINF:5.0,
seg-a.ts?token=1
#EXTINF:5.5,
sub/seg-b.ts
#EXTINF:4.5,
seg-c.ts
#EXT-X-ENDLIST
`;

test('parsePlaylist reads media segments relative to the playlist URL', () => {
  const parsed = parsePlaylist(MEDIA, 'https://cdn.example/a/b/playlist.m3u8');
  assert.equal(parsed.type, 'media');
  assert.equal(parsed.segments.length, 3);
  assert.equal(parsed.totalDuration, 15);
  assert.equal(parsed.segments[0].url, 'https://cdn.example/a/b/seg-a.ts?token=1');
  assert.equal(parsed.segments[1].url, 'https://cdn.example/a/b/sub/seg-b.ts');
  assert.equal(parsed.segments[0].ext, 'ts');
  assert.match(buildClientPlaylist(parsed.rawText, parsed.segments), /#EXT-X-TARGETDURATION:6/);
});

test('buildClientPlaylist points every segment at the extension loader', () => {
  const parsed = parsePlaylist(MEDIA, 'https://cdn.example/a/b/playlist.m3u8');
  const local = buildClientPlaylist(parsed.rawText, parsed.segments);
  assert.match(local, /#EXT-X-ENDLIST/);
  assert.match(local, /buffer\.local\/seg\/0\.ts/);
  assert.match(local, /buffer\.local\/seg\/2\.ts/);
  assert.doesNotMatch(local, /cdn\.example/);
  assert.equal(local.split('\n').filter((line) => line && !line.startsWith('#')).length, 3);
});

test('parsePlaylist selects the highest-bandwidth master variant', () => {
  const master = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360
low/playlist.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=3500000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2"
high/playlist.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=1500000,RESOLUTION=1280x720
mid/playlist.m3u8
`;
  const parsed = parsePlaylist(master, 'https://cdn.example/video/master.m3u8');
  assert.equal(parsed.type, 'master');
  assert.equal(parsed.variants.length, 3);
  const variant = pickVariant(parsed.variants);
  assert.equal(variant.url, 'https://cdn.example/video/high/playlist.m3u8');
  assert.equal(variant.resolution, '1920x1080');
});

test('parsePlaylist refuses encrypted, fMP4-init and byte-range playlists', () => {
  const cases = [
    ['#EXT-X-KEY:METHOD=AES-128,URI="key.bin"', 'ENCRYPTED_STREAM'],
    ['#EXT-X-MAP:URI="init.mp4"', 'UNSUPPORTED_PLAYLIST'],
    ['#EXT-X-BYTERANGE:1000@0', 'UNSUPPORTED_PLAYLIST'],
  ];
  for (const [extra, code] of cases) {
    const playlist = `#EXTM3U\n${extra}\n#EXTINF:5,\nseg.ts\n#EXT-X-ENDLIST\n`;
    assert.throws(() => parsePlaylist(playlist, 'https://cdn.example/v.m3u8'), (error) => {
      assert.equal(error.code, code);
      return true;
    });
  }
});

test('parsePlaylist rejects live playlists without ENDLIST', () => {
  const playlist = '#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXTINF:5,\nseg.ts\n';
  assert.throws(() => parsePlaylist(playlist, 'https://cdn.example/live.m3u8'), (error) => {
    assert.equal(error.code, 'UNSUPPORTED_PLAYLIST');
    return true;
  });
});
