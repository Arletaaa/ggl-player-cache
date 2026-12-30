import { AppError } from './errors.mjs';
import { fetchText } from './upstream.mjs';

const PLAYER_RE = /var\s+player_aaaa\s*=\s*(\{[\s\S]*?\})\s*<\/script>/;

export function decodePlayerUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new AppError('页面播放配置缺少 url 字段。', { status: 422, code: 'PAGE_PARSE_FAILED' });
  }
  let text = raw.trim();
  if (!/^https?:\/\//i.test(text)) {
    if (/^[A-Za-z0-9+/]+={0,2}$/.test(text)) {
      const decoded = Buffer.from(text, 'base64').toString('utf8');
      if (decoded) text = decoded;
    }
    for (let round = 0; round < 4; round += 1) {
      try {
        const next = decodeURIComponent(text);
        if (next === text) break;
        text = next;
      } catch {
        break;
      }
    }
  }
  if (!/^https?:\/\//i.test(text)) {
    throw new AppError('页面中的播放地址无法解码。', { status: 422, code: 'PAGE_PARSE_FAILED' });
  }
  return text;
}

function decodeEntities(text) {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function fallbackTitle(html) {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!match) return '';
  return decodeEntities(match[1]).replace(/\s+/g, ' ').trim().split('_')[0].trim();
}

export function parsePagePlayer(html) {
  const match = html.match(PLAYER_RE);
  if (!match) {
    throw new AppError('页面里没有找到播放配置，页面结构可能已经变化。', {
      status: 422,
      code: 'PAGE_PARSE_FAILED',
    });
  }
  let info;
  try {
    info = JSON.parse(match[1]);
  } catch {
    throw new AppError('页面里的播放配置不是有效的 JSON。', {
      status: 422,
      code: 'PAGE_PARSE_FAILED',
    });
  }
  const title = (info?.vod_data?.vod_name || fallbackTitle(html) || '').trim();
  return {
    streamUrl: decodePlayerUrl(info.url),
    title,
    from: info.from || '',
  };
}

export async function resolveSource(input, { policy, headers, timeoutMs = 20_000, fetchImpl } = {}) {
  if (typeof input !== 'string' || !input.trim()) {
    throw new AppError('请输入播放页地址或 m3u8 地址。', { status: 400, code: 'INVALID_URL' });
  }
  const url = policy.check(input.trim());
  if (/\.m3u8$/i.test(url.pathname)) {
    return {
      kind: 'direct',
      streamUrl: url.href,
      title: decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() || '未命名视频').replace(/\.m3u8$/i, ''),
      pageUrl: null,
    };
  }

  const page = await fetchText(url.href, { policy, headers, timeoutMs, fetchImpl });
  if (/^\s*#EXTM3U/.test(page.text)) {
    return {
      kind: 'direct',
      streamUrl: url.href,
      title: decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() || '未命名视频'),
      pageUrl: null,
    };
  }
  const player = parsePagePlayer(page.text);
  return {
    kind: 'page',
    streamUrl: player.streamUrl,
    title: player.title || '未命名视频',
    pageUrl: url.href,
    from: player.from,
  };
}
