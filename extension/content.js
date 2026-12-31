(() => {
  'use strict';

  const mobile = () => !!(navigator.userAgentData?.mobile || navigator.connection?.saveData ||
    navigator.connection?.type === 'cellular' || matchMedia('(pointer: coarse) and (hover: none)').matches);
  const Hls = globalThis.Hls;
  const CSS = globalThis.__GGL_PLAYER_CACHE_CSS || '';
  const LOCAL_PLAYLIST_URL = 'https://buffer.local/playlist.m3u8';
  const FALLBACK_KEY = 'ggl-player-cache-fallback-url';

  if (!Hls || !CSS) {
    console.warn('[GGL 播放缓存] hls.js 或样式没有加载，跳过本次接管。');
    return;
  }

  let fallbackDisabled = false;
  try {
    fallbackDisabled = sessionStorage.getItem(FALLBACK_KEY) === location.href;
  } catch {
    // sessionStorage may be blocked by browser privacy settings.
  }
  if (fallbackDisabled) {
    sessionStorage.removeItem(FALLBACK_KEY);
    return;
  }

  const state = {
    source: null,
    streamId: '',
    clientPlaylist: '',
    container: null,
    mountEl: null,
    video: null,
    hls: null,
    observer: null,
    pollTimer: null,
    fatal: false,
    recovering: false,
    networkRetries: 0,
    mediaRetries: 0,
    destroyed: false,
  };

  function sendMessage(message) {
    return new Promise((resolve, reject) => {
      try {
        chrome.runtime.sendMessage(message, (response) => {
          const error = chrome.runtime.lastError;
          if (error) {
            reject(new Error(error.message || '扩展后台没有响应。'));
            return;
          }
          resolve(response);
        });
      } catch (error) {
        reject(error);
      }
    });
  }

  function waitFor(fn, timeoutMs, intervalMs = 150) {
    const started = Date.now();
    return new Promise((resolve) => {
      const check = () => {
        let value = null;
        try {
          value = fn();
        } catch {
          value = null;
        }
        if (value) {
          resolve(value);
          return;
        }
        if (Date.now() - started >= timeoutMs) {
          resolve(null);
          return;
        }
        setTimeout(check, intervalMs);
      };
      check();
    });
  }

  function decodePlayerUrl(raw) {
    if (typeof raw !== 'string' || !raw.trim()) return '';
    let text = raw.trim();
    if (!/^https?:\/\//i.test(text)) {
      if (/^[A-Za-z0-9+/]+={0,2}$/.test(text)) {
        try {
          const decoded = atob(text);
          if (decoded) text = decoded;
        } catch {
          // Keep the original text and let the percent-decoding loop try.
        }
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
    return /^https?:\/\//i.test(text) ? text : '';
  }

  function parsePageSource() {
    let info = null;
    for (const script of document.querySelectorAll('script:not([src])')) {
      const text = script.textContent || '';
      if (!text.includes('player_aaaa')) continue;
      const match = /var\s+player_aaaa\s*=\s*(\{[\s\S]*?\})\s*;?\s*(?:<\/script>|$)/.exec(text);
      if (!match) continue;
      try {
        info = JSON.parse(match[1]);
        break;
      } catch {
        // Try the next inline script.
      }
    }
    if (!info || !info.url) return null;
    const streamUrl = decodePlayerUrl(info.url);
    if (!streamUrl) return null;
    let title = info?.vod_data?.vod_name || '';
    if (!title) {
      const metaTitle = document.querySelector('meta[property="og:title"]')?.content || '';
      title = metaTitle || document.title.split('_')[0] || '未命名视频';
    }
    return {
      streamUrl,
      title: String(title).trim() || '未命名视频',
      pageUrl: location.href,
    };
  }

  function removeForeignChildren(container) {
    for (const child of [...container.children]) {
      if (child !== state.mountEl) child.remove();
    }
  }

  function attachGuard(container) {
    if (state.observer) state.observer.disconnect();
    state.observer = new MutationObserver(() => {
      if (!state.mountEl || !state.container) return;
      if (state.mountEl.parentElement !== state.container) {
        state.container.prepend(state.mountEl);
      }
      removeForeignChildren(state.container);
    });
    state.observer.observe(container, { childList: true });
  }

  function ensureMounted() {
    if (!state.mountEl) return false;
    const container = document.querySelector('.player-left');
    if (!container) return false;
    if (container !== state.container) {
      state.container = container;
      attachGuard(container);
    }
    if (state.mountEl.parentElement !== container) container.prepend(state.mountEl);
    removeForeignChildren(container);
    return true;
  }

  function mount(container) {
    const host = state.mountEl = document.createElement('div');
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = CSS;
    const video = state.video = document.createElement('video');
    video.controls = true;
    video.playsInline = true;
    video.setAttribute('aria-label', state.source.title);
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="M3 9h18"/></svg>';
    shadow.append(style, video, toggle);
    let previous;
    function wide(enabled) {
      if (enabled) {
        previous = document.documentElement.style.overflow;
        document.documentElement.style.overflow = 'hidden';
        host.popover = 'manual';
        host.showPopover();
      } else if (host.hasAttribute('popover')) {
        host.hidePopover();
        host.removeAttribute('popover');
        document.documentElement.style.overflow = previous;
      }
      toggle.title = enabled ? '退出网页全屏 (Esc)' : '网页全屏';
      toggle.setAttribute('aria-label', toggle.title);
      toggle.setAttribute('aria-pressed', String(enabled));
    }
    wide(false);
    toggle.onclick = () => wide(!host.matches(':popover-open'));
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !document.fullscreenElement && host.matches(':popover-open')) wide(false);
    });
    state.container = container;
    if (getComputedStyle(container).position === 'static') container.style.position = 'relative';
    removeForeignChildren(container);
    container.prepend(host);
    attachGuard(container);
  }

  function makeLoaderStats() {
    return {
      aborted: false,
      loaded: 0,
      total: 0,
      retry: 0,
      chunkCount: 0,
      bwEstimate: 0,
      loading: { start: 0, first: 0, end: 0 },
      parsing: { start: 0, end: 0 },
      buffering: { start: 0, first: 0, end: 0 },
    };
  }

  function base64ToArrayBuffer(base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes.buffer;
  }

  function createGglPlayerCacheLoader() {
    return class GglPlayerCacheLoader {
      constructor() {
        this.context = null;
        this.stats = makeLoaderStats();
        this.callbacks = null;
        this.aborted = false;
      }

      load(context, config, callbacks) {
        this.context = context;
        this.callbacks = callbacks;
        this.aborted = false;
        this.stats = makeLoaderStats();
        this.stats.loading.start = performance.now();

        let promise;
        const manifest = context.type === 'manifest' || context.url === LOCAL_PLAYLIST_URL;
        const segmentMatch = /\/seg\/(\d+)(?:\.[a-z0-9]+)?(?:\?.*)?$/i.exec(context.url);
        if (manifest) {
          promise = Promise.resolve(state.clientPlaylist);
        } else if (segmentMatch) {
          promise = sendMessage({
            type: 'segment',
            id: state.streamId,
            index: Number(segmentMatch[1]),
          }).then((response) => {
            if (!response?.ok) throw new Error(response?.error || '读取缓存分片失败。');
            return base64ToArrayBuffer(response.data);
          });
        } else {
          promise = Promise.reject(new Error(`不支持的播放资源：${context.url}`));
        }

        promise.then((data) => {
          if (this.aborted) {
            if (typeof callbacks.onAbort === 'function') callbacks.onAbort(this.stats, context, null);
            return;
          }
          const end = performance.now();
          const size = typeof data === 'string' ? data.length : data.byteLength;
          this.stats.loading.first = end;
          this.stats.loading.end = end;
          this.stats.loaded = size;
          this.stats.total = size;
          this.stats.chunkCount = 1;
          callbacks.onSuccess({ url: context.url, data, code: 200 }, this.stats, context, null);
        }).catch((error) => {
          if (this.aborted) {
            if (typeof callbacks.onAbort === 'function') callbacks.onAbort(this.stats, context, null);
            return;
          }
          const end = performance.now();
          this.stats.loading.first = end;
          this.stats.loading.end = end;
          callbacks.onError(
            { code: 0, text: error?.message || '本地缓存读取失败。' },
            context,
            null,
            this.stats,
          );
        });
      }

      abort() {
        this.aborted = true;
      }

      destroy() {
        this.aborted = true;
        this.callbacks = null;
        this.context = null;
      }

      getCacheAge() {
        return 0;
      }

      getResponseHeader() {
        return null;
      }
    };
  }

  function showFatal(message) {
    if (state.fatal || state.destroyed) return;
    state.fatal = true;
    console.warn(message);
    try {
      sessionStorage.setItem(FALLBACK_KEY, location.href);
      location.reload();
    } catch { onPageHide(); }
  }

  function setupHls({ saving, position }) {
    const Loader = createGglPlayerCacheLoader();
    const hls = new Hls({
      loader: Loader,
      enableWorker: false,
      lowLatencyMode: false,
      backBufferLength: saving ? 15 : 60,
      maxBufferLength: saving ? 12 : 30,
      maxMaxBufferLength: saving ? 30 : 90,
      manifestLoadingTimeOut: 20_000,
      manifestLoadingMaxRetry: 1,
      levelLoadingMaxRetry: 1,
      fragLoadingMaxRetry: 6,
      fragLoadingRetryDelay: 500,
      fragLoadingMaxRetryTimeout: 9_000,
      startPosition: position || 0,
    });
    state.hls = hls;
    hls.on(Hls.Events.MEDIA_ATTACHED, () => {
      if (!state.fatal) hls.loadSource(LOCAL_PLAYLIST_URL);
    });
    hls.on(Hls.Events.ERROR, (event, data) => {
      if (!data?.fatal || state.fatal) return;
      if (data.type === Hls.ErrorTypes.NETWORK_ERROR && state.networkRetries < 2) {
        state.networkRetries += 1;
        setTimeout(() => {
          if (state.hls && !state.fatal) {
            try {
              state.hls.startLoad();
            } catch {
              showFatal('无法继续读取本地缓存。');
            }
          }
        }, 900);
        return;
      }
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && state.mediaRetries < 2) {
        state.mediaRetries += 1;
        try {
          state.hls.recoverMediaError();
          return;
        } catch {
          // Fall through to the fatal screen.
        }
      }
      const labels = {
        0: '清单加载失败',
        1: '播放解析失败',
        2: '媒体解码失败',
        3: '分片读取失败',
        4: '媒体切换失败',
      };
      showFatal(`播放流加载失败：${labels[data.type] || '未知错误'}（${data.details || '无详情'}）。`);
    });
    const video = state.video;
    video.addEventListener('loadeddata', () => {
      if (video.paused && !video.seeking) hls.pauseBuffering();
    }, {once:true});
    video.addEventListener('play', () => {
      hls.resumeBuffering();
      poll();
    });
    video.addEventListener('pause', () => {
      if (!video.seeking) hls.pauseBuffering();
      poll();
    });
    video.addEventListener('seeking', () => hls.resumeBuffering());
    video.addEventListener('seeked', () => {
      if (video.paused) hls.pauseBuffering();
      poll();
    });
    hls.attachMedia(video);
  }

  async function recoverSession() {
    if (state.recovering || state.fatal || !state.source) return;
    state.recovering = true;
    try {
      const response = await sendMessage({ type: 'resolve', mobile: mobile(), ...state.source });
      if (response?.ok) {
        state.streamId = response.stream.id;
        state.clientPlaylist = response.playlist;
      }
    } catch {
      // The next poll will try again.
    } finally {
      state.recovering = false;
    }
  }

  async function poll() {
    if (state.fatal || state.destroyed || !state.streamId) return;
    if (location.pathname !== new URL(state.source.pageUrl).pathname) {
      onPageHide();
      location.reload();
      return;
    }
    ensureMounted();
    try {
      const time = state.video && Number.isFinite(state.video.currentTime) ? state.video.currentTime : 0;
      const response = await sendMessage({ type: 'status', id: state.streamId, time,
        mobile: mobile(), paused: state.video.paused, played: state.video.played.length > 0 });
      if (response?.lowSpace) return showFatal('缓存空间不足，切换到原播放器');
      if (response?.code === 'STREAM_NOT_FOUND') await recoverSession();
    } catch { /* Retry on the next poll. */ }
  }

  function startPolling() {
    if (state.pollTimer) clearInterval(state.pollTimer);
    state.pollTimer = setInterval(poll, 1000);
    poll();
  }

  function onPageHide() {
    if (state.destroyed) return;
    state.destroyed = true;
    state.observer?.disconnect();
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
    if (state.streamId) {
      try {
        chrome.runtime.sendMessage({ type: 'release', id: state.streamId }, () => void chrome.runtime.lastError);
      } catch {
        // The background worker may already be gone.
      }
    }
    if (state.hls) {
      try {
        state.hls.destroy();
      } catch {
        // Ignore teardown errors during navigation.
      }
      state.hls = null;
    }
  }

  async function boot() {
    const source = parsePageSource();
    if (!source) return;
    const options = await sendMessage({ type: 'player-settings' }).catch(() => null);
    if (!options?.ok || options.original) return;
    if (!Hls.isSupported()) {
      console.warn('浏览器不支持当前 HLS 播放方式，已保留原播放器。');
      return;
    }
    state.source = source;
    const containerPromise = waitFor(() => document.querySelector('.player-left'), 9000);

    let response;
    try {
      response = await sendMessage({ type: 'resolve', mobile: mobile(), ...source });
    } catch (error) {
      console.warn(`预取没有启动：${error?.message || '扩展后台没有响应'}。已保留原播放器。`);
      return;
    }
    if (!response?.ok) {
      console.warn(`预取没有启动：${response?.error || '上游暂时不可用'}。已保留原播放器。`);
      return;
    }

    const container = await containerPromise;
    if (!container) {
      await sendMessage({ type: 'release', id: response.stream.id }).catch(() => {});
      console.warn('没有找到播放器容器，已保留原播放器。');
      return;
    }
    state.streamId = response.stream.id;
    state.clientPlaylist = response.playlist;
    mount(container);
    window.addEventListener('pagehide', onPageHide, { once: true });
    try { setupHls(response); } catch (error) { showFatal(error.message); return; }
    window.addEventListener('pageshow', e => { if (e.persisted) location.reload(); });
    startPolling();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
