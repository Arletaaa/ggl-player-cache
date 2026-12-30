// HLS playlist parsing for the browser extension. Only plain, finished VOD
// playlists are accepted; encrypted or fragmented-MP4 streams are rejected
// before any segment requests are made.

export class AppError extends Error {
  constructor(message, code = 'APP_ERROR') {
    super(message);
    this.name = 'AppError';
    this.code = code;
  }
}

export function hashString(text, seed = 0x9e3779b9) {
  let a = 0xdeadbeef ^ seed;
  let b = 0x41c6ce57 ^ seed;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    a = Math.imul(a ^ ch, 2654435761);
    b = Math.imul(b ^ ch, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(16).padStart(14, '0');
}

function parseAttributes(text) {
  const attributes = {};
  const re = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/g;
  for (const match of text.matchAll(re)) {
    let value = match[2].trim();
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    attributes[match[1]] = value;
  }
  return attributes;
}

function extensionFromUrl(url, fallback = 'ts') {
  try {
    const pathname = new URL(url).pathname;
    const match = pathname.match(/\.([A-Za-z0-9]{1,5})$/);
    return match ? match[1].toLowerCase() : fallback;
  } catch {
    return fallback;
  }
}

function resolutionScore(resolution) {
  const match = /^(\d+)x(\d+)$/i.exec(resolution || '');
  return match ? Number(match[1]) * Number(match[2]) : 0;
}

export function parsePlaylist(text, baseUrl) {
  if (typeof text !== 'string' || !/^\s*#EXTM3U/.test(text.replace(/^\uFEFF/, ''))) {
    throw new AppError('上游返回的内容不是 HLS 播放列表。', 'INVALID_PLAYLIST');
  }
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const variants = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (!lines[i].startsWith('#EXT-X-STREAM-INF:')) continue;
    const attributes = parseAttributes(lines[i].slice('#EXT-X-STREAM-INF:'.length));
    let j = i + 1;
    while (j < lines.length && lines[j].startsWith('#')) j += 1;
    if (j >= lines.length) break;
    let url;
    try {
      url = new URL(lines[j], baseUrl).href;
    } catch {
      throw new AppError('清晰度列表里的地址无效。', 'INVALID_PLAYLIST');
    }
    variants.push({
      url,
      bandwidth: Number.parseInt(attributes.BANDWIDTH || '0', 10) || 0,
      resolution: attributes.RESOLUTION || '',
    });
  }
  if (variants.length > 0) {
    return { type: 'master', variants, rawText: text };
  }

  for (const line of lines) {
    if (line.startsWith('#EXT-X-KEY:')) {
      const attributes = parseAttributes(line.slice('#EXT-X-KEY:'.length));
      if ((attributes.METHOD || '').toUpperCase() !== 'NONE') {
        throw new AppError('这个播放列表带加密或 DRM，插件只处理未加密的公开 HLS 流。', 'ENCRYPTED_STREAM');
      }
    }
    if (line.startsWith('#EXT-X-MAP:')) {
      throw new AppError('这个播放列表需要独立的初始化分片（EXT-X-MAP），当前版本暂不支持。', 'UNSUPPORTED_PLAYLIST');
    }
    if (line.startsWith('#EXT-X-BYTERANGE:')) {
      throw new AppError('这个播放列表使用字节范围分片（EXT-X-BYTERANGE），当前版本暂不支持。', 'UNSUPPORTED_PLAYLIST');
    }
  }
  if (!lines.some((line) => line === '#EXT-X-ENDLIST')) {
    throw new AppError('当前只支持已经完结的点播列表（缺少 EXT-X-ENDLIST）。', 'UNSUPPORTED_PLAYLIST');
  }

  let duration = null;
  const segments = [];
  for (const line of lines) {
    if (line.startsWith('#EXTINF:')) {
      duration = Number.parseFloat(line.slice('#EXTINF:'.length).split(',')[0]);
      if (!Number.isFinite(duration) || duration <= 0) {
        throw new AppError('播放列表里存在无效的分片时长。', 'INVALID_PLAYLIST');
      }
      continue;
    }
    if (line.startsWith('#')) continue;
    if (duration === null) continue;
    let url;
    try {
      url = new URL(line, baseUrl).href;
    } catch {
      throw new AppError('播放列表里存在无效的分片地址。', 'INVALID_PLAYLIST');
    }
    segments.push({
      index: segments.length,
      url,
      duration,
      ext: extensionFromUrl(url),
    });
    duration = null;
  }
  if (segments.length === 0) {
    throw new AppError('播放列表里没有任何可分片。', 'INVALID_PLAYLIST');
  }
  return {
    type: 'media',
    segments,
    totalDuration: segments.reduce((sum, segment) => sum + segment.duration, 0),
    rawText: text,
  };
}

export function pickVariant(variants) {
  return [...variants].sort(
    (a, b) => b.bandwidth - a.bandwidth || resolutionScore(b.resolution) - resolutionScore(a.resolution),
  )[0];
}

// The player page receives a playlist whose fragment URLs point at
// https://buffer.local. A custom hls.js loader intercepts those URLs and asks
// the service worker for the cached bytes; nothing ever resolves that host.
export function buildClientPlaylist(rawText, segments) {
  const output = [];
  let index = 0;
  for (const rawLine of rawText.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      output.push(line);
      continue;
    }
    const segment = segments[index];
    if (!segment) {
      throw new AppError('生成播放列表时发现分片数量不一致。', 'INVALID_PLAYLIST');
    }
    output.push(`${PLAYLIST_ORIGIN}/seg/${index}.${segment.ext}`);
    index += 1;
  }
  if (index !== segments.length) {
    throw new AppError('生成播放列表时发现分片数量不一致。', 'INVALID_PLAYLIST');
  }
  return `${output.join('\n')}\n`;
}

export const PLAYLIST_ORIGIN = 'https://buffer.local';
export const PLAYLIST_URL = `${PLAYLIST_ORIGIN}/playlist.m3u8`;
