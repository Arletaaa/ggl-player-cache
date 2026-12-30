(() => {
  'use strict';

  const Hls = globalThis.Hls;
  const CSS = globalThis.__BUFFER_ROOM_CSS || '';
  const LOCAL_PLAYLIST_URL = 'https://buffer.local/playlist.m3u8';
  const FALLBACK_KEY = 'buffer-room-fallback-url';
  const TOAST_TIME_MS = 9000;

  if (!Hls || !CSS) {
    console.warn('[缓存放映室] hls.js 或样式没有加载，跳过本次接管。');
    return;
  }

  let fallbackDisabled = false;
  try {
    fallbackDisabled = sessionStorage.getItem(FALLBACK_KEY) === location.href;
  } catch {
    // sessionStorage may be blocked by browser privacy settings.
  }
  if (fallbackDisabled) return;

  const state = {
    source: null,
    streamId: '',
    clientPlaylist: '',
    host: null,
    container: null,
    mountEl: null,
    shadow: null,
    els: {},
    video: null,
    hls: null,
    observer: null,
    pollTimer: null,
    lastStatus: null,
    lastError: '',
    hlsReady: false,
    fatal: false,
    recovering: false,
    startedPlayback: false,
    ended: false,
    stall: false,
    stallSince: 0,
    stallCount: 0,
    stallMs: 0,
    networkRetries: 0,
    mediaRetries: 0,
    renderedTicks: 0,
    lastGateHint: '',
    lastNote: '',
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

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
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

  function formatClock(seconds) {
    const total = Math.max(0, Math.floor(Number(seconds) || 0));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    const mm = String(minutes).padStart(2, '0');
    const ss = String(secs).padStart(2, '0');
    return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
  }

  function formatBytes(bytes) {
    const value = Number(bytes) || 0;
    if (value >= 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
    if (value >= 1024) return `${Math.round(value / 1024)} KB`;
    return `${Math.round(value)} B`;
  }

  function formatRate(kbps) {
    if (!Number.isFinite(kbps) || kbps <= 0) return null;
    return kbps >= 1000 ? `${(kbps / 1000).toFixed(1)} Mbps` : `${Math.round(kbps)} Kbps`;
  }

  function template() {
    return `
<div class="br-app" id="app" data-state="prefetch" role="region" aria-label="缓存放映室播放器">
  <header class="br-top">
    <div class="br-brand">
      <span class="br-mark" aria-hidden="true"></span>
      <div class="br-brand-copy"><strong>缓存放映室</strong><small>BUFFER ROOM · EXTENSION</small></div>
    </div>
    <div class="br-title" id="title">正在载入</div>
    <button type="button" class="br-toggle" id="toggle" aria-controls="console" aria-expanded="true">收起面板</button>
    <span class="br-pill"><i aria-hidden="true"></i><span id="stateText">PREFETCH</span></span>
  </header>
  <main class="br-main">
    <section class="br-stage">
      <div class="br-screen">
        <video id="video" controls playsinline preload="metadata" aria-label="缓存放映播放器"></video>
        <div class="br-badges" aria-hidden="true"><span>LOCAL CACHE</span></div>
        <div class="br-gate" id="gate" data-mode="waiting">
          <button class="br-gate-btn" id="gateBtn" type="button" disabled>
            <span class="br-gate-play" id="gateIcon" aria-hidden="true">▶</span>
            <span class="br-gate-copy"><strong id="gateTitle">正在准备播放流</strong><small id="gateHint">后台已开始预取分片…</small></span>
          </button>
        </div>
        <div class="br-error" id="errorBox" hidden>
          <strong>播放流加载失败</strong>
          <p id="errorText"></p>
          <div class="br-error-actions">
            <button type="button" class="br-btn primary" id="retryBtn">重试</button>
            <button type="button" class="br-btn" id="fallbackBtn">改用原播放器</button>
          </div>
        </div>
      </div>
      <div class="br-foot"><span>本机缓存</span><span id="footRight">—</span></div>
    </section>
    <aside id="console" class="br-console" aria-label="缓冲监测">
      <div class="br-console-head"><span>缓冲详情</span><span class="br-console-state"><i aria-hidden="true"></i><span id="consoleStateText">ARMED</span></span></div>
      <div class="br-ahead-label">可连续播放</div>
      <div class="br-ahead" id="ahead">00:00</div>
      <div class="br-ahead-meta"><span id="target">目标 02:30</span><span id="pos">播放位置 00:00</span></div>
      <div class="br-track"><div class="br-ticks" id="ticks"></div><div class="br-pointer" id="mark"></div></div>
      <div class="br-scale"><span>00:00</span><span id="scaleEnd">--:--</span></div>
      <div class="br-legend" aria-label="图例"><span><i class="ready"></i>已缓存</span><span><i class="downloading"></i>下载中</span><span><i class="pending"></i>队列中</span><span><i class="error"></i>失败</span></div>
      <div class="br-stats">
        <div><span>已缓存</span><strong id="cacheMb">0.0 MB</strong><small id="cacheSub">0 / 0 段</small></div>
        <div><span>下载速度</span><strong id="speed">0.0 Mbps</strong><small>最近 6 秒</small></div>
        <div><span>就绪分片</span><strong id="readyCount">0</strong><small id="readySub">正在预取</small></div>
        <div><span>本次卡顿</span><strong id="stalls">0 次</strong><small id="stallSub">累计 0.0 秒</small></div>
      </div>
      <div class="br-queue"><div class="br-queue-head"><span>正在拉取</span><span id="activeCount">0 / 4 路</span></div><div class="br-chips" id="activeChips"><span class="br-wait">等待第一个分片</span></div></div>
      <p class="br-note" id="note" role="status" aria-live="polite">正在从源站预取分片…</p>
    </aside>
  </main>
</div>`;
  }

  function collectElements(shadow) {
    const ids = [
      'app', 'toggle', 'title', 'stateText', 'video', 'gate', 'gateBtn', 'gateIcon', 'gateTitle', 'gateHint',
      'errorBox', 'errorText', 'retryBtn', 'fallbackBtn', 'footRight', 'consoleStateText', 'ahead',
      'target', 'pos', 'ticks', 'mark', 'scaleEnd', 'cacheMb', 'cacheSub', 'speed', 'readyCount',
      'readySub', 'stalls', 'stallSub', 'activeCount', 'activeChips', 'note',
    ];
    const els = {};
    for (const id of ids) els[id] = shadow.getElementById(id);
    return els;
  }

  function showToast(message) {
    const host = document.createElement('div');
    host.setAttribute('data-buffer-room-toast', '');
    host.style.cssText = 'position:fixed;top:18px;left:50%;transform:translateX(-50%);z-index:2147483647;max-width:min(620px,calc(100vw - 28px));';
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
      .toast { display:flex; align-items:flex-start; gap:10px; padding:11px 14px; border:1px solid rgba(241,231,214,.26); border-left:3px solid #ff5b2c; background:#17120f; color:#f1e7d6; box-shadow:0 14px 34px rgba(0,0,0,.45); font:12px/1.6 "Noto Sans SC","Microsoft YaHei",system-ui,sans-serif; }
      .toast b { color:#ff8a63; font-weight:700; white-space:nowrap; }
    `;
    const box = document.createElement('div');
    box.className = 'toast';
    box.setAttribute('role', 'status');
    const brand = document.createElement('b');
    brand.textContent = '缓存放映室';
    const copy = document.createElement('span');
    copy.textContent = message;
    box.append(brand, copy);
    shadow.append(style, box);
    document.documentElement.appendChild(host);
    setTimeout(() => host.remove(), TOAST_TIME_MS);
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
      if (state.container?.classList) state.container.classList.remove('br-taken');
      state.container = container;
      attachGuard(container);
    }
    container.classList.add('br-taken');
    if (state.mountEl.parentElement !== container) container.prepend(state.mountEl);
    removeForeignChildren(container);
    return true;
  }

  function buildUi() {
    const mountEl = document.createElement('div');
    mountEl.className = 'br-mount';
    mountEl.style.cssText = 'position:absolute;inset:0;display:block;';
    const shadow = mountEl.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = CSS;
    shadow.appendChild(style);
    const holder = document.createElement('div');
    holder.innerHTML = template();
    while (holder.firstChild) shadow.appendChild(holder.firstChild);
    const els = collectElements(shadow);
    const setCompact = compact => {
      els.app.classList.toggle('compact', compact);
      els.toggle.setAttribute('aria-expanded', String(!compact));
      els.toggle.textContent = compact ? '展开面板' : '收起面板';
    };
    let compact = false;
    try { compact = sessionStorage.getItem('br-compact') === '1'; } catch {}
    setCompact(compact);
    els.toggle.onclick = () => {
      compact = !compact;
      setCompact(compact);
      try { sessionStorage.setItem('br-compact', compact ? '1' : '0'); } catch {}
    };
    state.mountEl = mountEl;
    state.shadow = shadow;
    state.els = els;
    state.video = els.video;
    state.lastGateHint = els.gateHint.textContent;
    state.lastNote = els.note.textContent;
  }

  function setGate(mode, title, hint) {
    const { gate, gateBtn, gateIcon, gateTitle, gateHint } = state.els;
    if (!gate) return;
    gate.dataset.mode = mode;
    gate.setAttribute('aria-hidden', mode === 'hidden' ? 'true' : 'false');
    const clickable = mode === 'ready' || mode === 'ended';
    gateBtn.disabled = !clickable;
    gateBtn.setAttribute('aria-label', mode === 'ended' ? '重新播放' : mode === 'ready' ? '开始播放' : '正在准备播放流');
    gateIcon.textContent = mode === 'ended' ? '↻' : mode === 'ready' ? '▶' : '◌';
    if (title) gateTitle.textContent = title;
    if (hint && hint !== state.lastGateHint) {
      gateHint.textContent = hint;
      state.lastGateHint = hint;
    }
  }

  function setNote(text) {
    if (!state.els.note || text === state.lastNote) return;
    state.els.note.textContent = text;
    state.lastNote = text;
  }

  function endStall() {
    if (!state.stall) return;
    state.stallMs += performance.now() - state.stallSince;
    state.stall = false;
  }

  function currentStallMs() {
    return state.stallMs + (state.stall ? performance.now() - state.stallSince : 0);
  }

  function bindVideoEvents() {
    const video = state.video;
    const { gate, retryBtn, fallbackBtn } = state.els;

    gate.addEventListener('click', () => {
      if (gate.dataset.mode !== 'ready' && gate.dataset.mode !== 'ended') return;
      if (state.fatal) return;
      if (gate.dataset.mode === 'ended' || video.ended) {
        try {
          video.currentTime = 0;
        } catch {
          // Ignore seek errors on an unloaded video.
        }
      }
      video.play().catch(() => {
        state.lastGateHint = '';
        if (state.els.gate) state.els.gateHint.textContent = '点击后仍无法播放，请再点一次，或刷新页面重试。';
      });
    });

    video.addEventListener('playing', () => {
      state.startedPlayback = true;
      state.ended = false;
      endStall();
      setGate('hidden');
    });
    video.addEventListener('waiting', () => {
      if (!state.startedPlayback || video.paused || state.fatal) return;
      if (!state.stall) {
        state.stall = true;
        state.stallSince = performance.now();
        state.stallCount += 1;
      }
    });
    video.addEventListener('pause', () => {
      if (!video.ended) endStall();
    });
    video.addEventListener('ended', () => {
      endStall();
      state.ended = true;
      setGate('ended', '重新播放', '本集播放完毕 · 缓冲仍保留在本机');
    });
    video.addEventListener('error', () => {
      if (state.fatal || !state.startedPlayback) return;
      showFatal('浏览器播放器报错，媒体流可能已经中断。');
    });

    retryBtn.addEventListener('click', () => location.reload());
    fallbackBtn.addEventListener('click', () => {
      try {
        sessionStorage.setItem(FALLBACK_KEY, location.href);
      } catch {
        // Reload still gives the original player another chance.
      }
      location.reload();
    });
  }

  function mount(container) {
    buildUi();
    state.container = container;
    container.classList.add('br-taken');
    removeForeignChildren(container);
    container.prepend(state.mountEl);
    attachGuard(container);
    bindVideoEvents();
    state.els.title.textContent = state.source.title;
    state.els.title.title = state.source.title;
    return true;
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

  function createBufferRoomLoader() {
    return class BufferRoomLoader {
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
    if (state.fatal) return;
    state.fatal = true;
    state.lastError = message;
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
    if (!state.els.errorBox) return;
    setGate('hidden');
    state.els.errorText.textContent = message;
    state.els.errorBox.hidden = false;
    const note = '播放遇到问题，请重试或改用原播放器。';
    setNote(note);
  }

  function setupHls() {
    const Loader = createBufferRoomLoader();
    const hls = new Hls({
      loader: Loader,
      enableWorker: false,
      lowLatencyMode: false,
      backBufferLength: 60,
      maxBufferLength: 30,
      maxMaxBufferLength: 90,
      manifestLoadingTimeOut: 20_000,
      manifestLoadingMaxRetry: 1,
      levelLoadingMaxRetry: 1,
      fragLoadingMaxRetry: 6,
      fragLoadingRetryDelay: 500,
      fragLoadingMaxRetryTimeout: 9_000,
      startPosition: 0,
    });
    state.hls = hls;
    hls.on(Hls.Events.MEDIA_ATTACHED, () => {
      if (!state.fatal) hls.loadSource(LOCAL_PLAYLIST_URL);
    });
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      state.hlsReady = true;
      if (!state.fatal) {
        setGate('ready', state.source.title, '预取已在后台进行 · 点击开演');
      }
    });
    hls.on(Hls.Events.ERROR, (event, data) => {
      if (!data?.fatal || state.fatal) return;
      if (data.type === Hls.ErrorTypes.NETWORK_ERROR && state.networkRetries < 2) {
        state.networkRetries += 1;
        state.lastGateHint = '';
        setGate('ready', '缓存连接波动', '正在重新连接本地缓存，请稍候…');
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
    hls.attachMedia(state.video);
  }

  function renderTicks(segments, segmentCount) {
    const ticks = state.els.ticks;
    if (!ticks) return;
    if (state.renderedTicks !== segmentCount) {
      const fragment = document.createDocumentFragment();
      for (let i = 0; i < segmentCount; i += 1) {
        const tick = document.createElement('i');
        tick.className = 'br-tick';
        fragment.appendChild(tick);
      }
      ticks.replaceChildren(fragment);
      state.renderedTicks = segmentCount;
    }
    for (let i = 0; i < segments.length; i += 1) {
      const tick = ticks.children[i];
      if (!tick) continue;
      const cls = `br-tick is-${segments[i].st}`;
      if (tick.className !== cls) tick.className = cls;
    }
  }

  function render(status) {
    state.lastStatus = status;
    const els = state.els;
    if (!els.ahead) return;
    const duration = status.duration || 0;
    const position = state.video && Number.isFinite(state.video.currentTime)
      ? state.video.currentTime
      : status.playheadTime;
    const stateName = status.failed
      ? 'degraded'
      : (status.completed || status.bufferedAheadSeconds >= Math.min(status.prefetchSeconds, duration))
        ? 'armed'
        : 'prefetch';
    els.app.dataset.state = stateName;
    els.stateText.textContent = stateName === 'armed' ? '已就绪' : stateName === 'degraded' ? '分片异常' : '预取中';
    els.consoleStateText.textContent = Math.floor(100 * status.readySegments / Math.max(1, status.segmentCount)) + '% 已缓存';
    els.ahead.textContent = formatClock(status.bufferedAheadSeconds);
    els.target.textContent = `目标 ${formatClock(status.prefetchSeconds)}`;
    els.pos.textContent = `播放位置 ${formatClock(position)}`;
    els.scaleEnd.textContent = formatClock(duration);
    els.mark.style.left = duration > 0 ? `${Math.min(100, Math.max(0, (position / duration) * 100))}%` : '0%';
    els.cacheMb.textContent = formatBytes(status.cacheBytes);
    els.cacheSub.textContent = `${status.readySegments} / ${status.segmentCount} 段`;
    els.speed.textContent = `${Number(status.speedMbps || 0).toFixed(1)} Mbps`;
    els.readyCount.textContent = String(status.readySegments);
    els.readySub.textContent = status.completed
      ? '整集已缓存'
      : stateName === 'armed'
        ? '目标水位已就绪'
        : '正在预取';
    els.stalls.textContent = `${state.stallCount} 次`;
    els.stallSub.textContent = `累计 ${(currentStallMs() / 1000).toFixed(1)} 秒`;
    els.activeCount.textContent = `${status.active.length} / ${status.workers} 路`;
    if (status.active.length > 0) {
      const fragment = document.createDocumentFragment();
      for (const index of status.active) {
        const chip = document.createElement('span');
        chip.className = 'br-chip';
        chip.textContent = `#${String(index + 1).padStart(3, '0')} 拉取中`;
        fragment.appendChild(chip);
      }
      els.activeChips.replaceChildren(fragment);
    } else {
      const wait = document.createElement('span');
      wait.className = 'br-wait';
      wait.textContent = status.completed
        ? '整集就绪，随时可拖到任意位置'
        : stateName === 'armed'
          ? '已到目标水位，随播放继续预取'
          : status.failed
            ? '个别分片稍后重试'
            : '等待下一批分片';
      els.activeChips.replaceChildren(wait);
    }
    renderTicks(status.segments, status.segmentCount);
    const rate = formatRate(status.avgSourceKbps);
    els.footRight.textContent = `${formatClock(duration)} · ${status.segmentCount} 段${rate ? ` · 源码率 ${rate}` : ''}`;
    if (!state.fatal) {
      let note;
      if (status.completed) note = '整集已缓存到本机，画面只和本地缓存打交道。';
      else if (stateName === 'armed' && status.active.length === 0) note = '目标缓冲已就绪，预取队列随播放继续向前铺路。';
      else if (status.failed) note = '部分分片下载失败，播放到该处时会重试。';
      else note = '正在优先缓存播放位置附近的分片。';
      setNote(note);
    }
    if (state.hlsReady && !state.fatal && els.gate.dataset.mode === 'ready') {
      const nextHint = `已预取 ${formatClock(status.bufferedAheadSeconds)} · 点击开演`;
      if (els.gateHint.textContent !== nextHint) {
        els.gateHint.textContent = nextHint;
        state.lastGateHint = nextHint;
      }
    }
    if (state.hlsReady && !state.fatal && els.gate.dataset.mode === 'waiting') {
      setGate('ready', state.source.title, `已预取 ${formatClock(status.bufferedAheadSeconds)} · 点击开演`);
    }
  }

  async function recoverSession() {
    if (state.recovering || state.fatal || !state.source) return;
    state.recovering = true;
    try {
      const response = await sendMessage({ type: 'resolve', ...state.source });
      if (response?.ok) {
        state.streamId = response.stream.id;
        state.clientPlaylist = response.playlist;
        render(response.stream);
      }
    } catch {
      // The next poll will try again.
    } finally {
      state.recovering = false;
    }
  }

  async function poll() {
    if (state.fatal || state.destroyed || !state.streamId) return;
    ensureMounted();
    try {
      const time = state.video && Number.isFinite(state.video.currentTime) ? state.video.currentTime : 0;
      const response = await sendMessage({ type: 'status', id: state.streamId, time });
      if (response?.ok) {
        render(response.stream);
      } else if (response?.code === 'STREAM_NOT_FOUND') {
        await recoverSession();
      } else {
        setNote('扩展后台暂时没有返回缓冲状态，正在重试…');
      }
    } catch {
      if (!state.fatal) setNote('扩展后台正在重新连接，画面不受影响，请稍候…');
    }
  }

  function startPolling() {
    if (state.pollTimer) clearInterval(state.pollTimer);
    state.pollTimer = setInterval(poll, 1000);
    poll();
  }

  function onPageHide() {
    state.destroyed = true;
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
    if (!Hls.isSupported()) {
      showToast('浏览器不支持当前 HLS 播放方式，已保留原播放器。');
      return;
    }
    state.source = source;
    const containerPromise = waitFor(() => document.querySelector('.player-left'), 9000);

    let response;
    try {
      response = await sendMessage({ type: 'resolve', ...source });
    } catch (error) {
      showToast(`预取没有启动：${error?.message || '扩展后台没有响应'}。已保留原播放器。`);
      return;
    }
    if (!response?.ok) {
      showToast(`预取没有启动：${response?.error || '上游暂时不可用'}。已保留原播放器。`);
      return;
    }

    const container = await containerPromise;
    if (!container) {
      await sendMessage({ type: 'release', id: response.stream.id }).catch(() => {});
      showToast('没有找到播放器容器，已保留原播放器。');
      return;
    }
    state.streamId = response.stream.id;
    state.clientPlaylist = response.playlist;
    mount(container);
    render(response.stream);
    setupHls();
    window.addEventListener('pagehide', onPageHide, { once: true });
    startPolling();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
