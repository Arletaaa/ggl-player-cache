(() => {
  'use strict';

  const DEFAULT_SOURCE = 'https://bg.girigirilove.com/playGV27203-1-11/';
  const STORAGE_KEY = 'gglove.buffer-room.lastSource';
  const POLL_INTERVAL_MS = 1000;
  const DEFAULT_NOTE = '载入一个播放源，这里会实时显示预取速度与缓冲水位。';
  const LOADING_MESSAGE = '已载入，正在后台预取分片…';
  const READY_MESSAGE = '目标缓冲已就绪，点击播放器开始放映。';

  const $ = (id) => document.getElementById(id);
  const els = {
    clock: $('clock'),
    sourceForm: $('sourceForm'),
    sourceUrl: $('sourceUrl'),
    loadBtn: $('loadBtn'),
    loadBtnLabel: $('loadBtnLabel'),
    formMsg: $('formMsg'),
    sourceHint: $('sourceHint'),
    playerShell: document.querySelector('.player-shell'),
    feedLabel: $('feedLabel'),
    stageTitle: $('stageTitle'),
    video: $('video'),
    playGate: $('playGate'),
    gatePlay: $('gatePlay'),
    gateIcon: $('gateIcon'),
    gateTitle: $('gateTitle'),
    gateHint: $('gateHint'),
    footSource: $('footSource'),
    footDuration: $('footDuration'),
    console: $('console'),
    consoleStateText: $('consoleStateText'),
    consoleNote: $('consoleNote'),
    aheadTime: $('aheadTime'),
    aheadCaption: $('aheadCaption'),
    posTime: $('posTime'),
    bufferTrack: $('bufferTrack'),
    bufferMark: $('bufferMark'),
    scaleEnd: $('scaleEnd'),
    statCache: $('statCache'),
    statCacheSub: $('statCacheSub'),
    statSpeed: $('statSpeed'),
    statReady: $('statReady'),
    statReadySub: $('statReadySub'),
    statStalls: $('statStalls'),
    statStallsSub: $('statStallsSub'),
    activeCount: $('activeCount'),
    activeList: $('activeList'),
  };

  function newPlayState() {
    return {
      everPlayed: false,
      stalled: false,
      stallStart: 0,
      stalls: 0,
      stallMs: 0,
    };
  }

  const state = {
    stream: null,
    hls: null,
    attachedId: null,
    usingNativeHls: false,
    loadController: null,
    pollTimer: null,
    pollController: null,
    pollGeneration: 0,
    netRetryTimer: null,
    tickKey: '',
    ticks: [],
    lastReportedSecond: -1,
    play: newPlayState(),
  };

  /* ---------- Formatting helpers ---------- */

  function pad2(value) {
    return String(value).padStart(2, '0');
  }

  function formatTime(totalSeconds) {
    const safe = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    const hours = Math.floor(safe / 3600);
    const minutes = Math.floor((safe % 3600) / 60);
    const seconds = safe % 60;
    if (hours > 0) return `${hours}:${pad2(minutes)}:${pad2(seconds)}`;
    return `${pad2(minutes)}:${pad2(seconds)}`;
  }

  function formatMB(bytes) {
    const value = Number(bytes) || 0;
    if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(2)} GB`;
    if (value >= 1024 ** 2) return `${(value / 1024 ** 2).toFixed(1)} MB`;
    if (value >= 1024) return `${Math.round(value / 1024)} KB`;
    return `${value} B`;
  }

  function setValueWithUnit(element, value, unit) {
    element.textContent = value;
    if (unit) {
      const span = document.createElement('span');
      span.textContent = ` ${unit}`;
      element.append(span);
    }
  }

  function setMessage(text, kind = 'info') {
    els.formMsg.textContent = text || '';
    if (text) {
      els.formMsg.dataset.kind = kind;
    } else {
      delete els.formMsg.dataset.kind;
    }
  }

  function setBusy(busy) {
    els.loadBtn.disabled = busy;
    els.loadBtn.classList.toggle('is-busy', busy);
    els.loadBtnLabel.textContent = busy ? '正在解析…' : '载入并预取';
  }

  function readSavedSource() {
    try {
      return window.localStorage.getItem(STORAGE_KEY) || '';
    } catch {
      return '';
    }
  }

  function saveSource(input) {
    try {
      window.localStorage.setItem(STORAGE_KEY, input);
    } catch {
      // Private mode or storage disabled: the app still works for this visit.
    }
  }

  /* ---------- Gate and feed labels ---------- */

  function setFeedLabel(text) {
    els.feedLabel.textContent = text;
  }

  function setGate(mode) {
    const stream = state.stream;
    let icon = '▶';
    let title = '把地址交给我';
    let hint = '在上方粘贴播放页或 m3u8 地址，本地就开始提前缓冲。';
    let disabled = true;

    if (mode === 'loading') {
      icon = '···';
      title = stream?.title || '正在载入视频…';
      hint = '正在接通本地播放列表，缓冲已经在后台排队。';
    } else if (mode === 'ready') {
      title = stream?.title || '点击播放';
      hint = '缓冲已在后台进行 · 点击任意处开演';
      disabled = false;
    } else if (mode === 'error') {
      icon = '!';
      title = '播放没有成功';
      hint = '看看上方的提示；也可以重新点一次「载入并预取」。';
    } else if (mode === 'ended') {
      icon = '↻';
      title = '本集已播放完毕';
      hint = '点击重播，或在上方换一个播放源。';
      disabled = false;
    } else if (mode === 'playing') {
      disabled = true;
    }

    els.playGate.dataset.mode = mode;
    els.playGate.setAttribute('aria-hidden', mode === 'playing' ? 'true' : 'false');
    els.gateIcon.textContent = icon;
    els.gateTitle.textContent = title;
    els.gateHint.textContent = hint;
    els.gatePlay.disabled = disabled;
    els.gatePlay.setAttribute('aria-label', mode === 'ended' ? '重播' : '开始播放');
  }

  /* ---------- Stream rendering ---------- */

  function rebuildTimeline(count) {
    const fragment = document.createDocumentFragment();
    state.ticks = [];
    for (let index = 0; index < count; index += 1) {
      const tick = document.createElement('i');
      tick.className = 'tick';
      fragment.append(tick);
      state.ticks.push(tick);
    }
    els.bufferTrack.replaceChildren(fragment);
  }

  function updateStallsUI() {
    const play = state.play;
    const liveMs = play.stalled ? performance.now() - play.stallStart : 0;
    const totalSeconds = (play.stallMs + liveMs) / 1000;
    setValueWithUnit(els.statStalls, String(play.stalls), '次');
    els.statStallsSub.textContent = `累计 ${totalSeconds.toFixed(1)} 秒`;
  }

  function refreshConsoleState() {
    const stream = state.stream;
    const play = state.play;
    let key = 'idle';
    let label = 'STANDBY';
    let note = DEFAULT_NOTE;

    if (stream) {
      const effectiveTarget = Math.min(stream.prefetchSeconds, stream.duration);
      if (play.stalled) {
        key = 'catching';
        label = 'CATCHING';
        note = '播放器正在等下一块分片，本地队列会优先补齐当前位置。';
      } else if (stream.failed) {
        key = 'error';
        label = 'ERROR';
        note = '有分片连续失败。播放器请求到这些分片时会自动再试一次。';
      } else if (stream.completed) {
        key = 'complete';
        label = 'COMPLETE';
        note = '全片已经写进本机缓存，接下来的播放不再依赖上游网络。';
      } else if (stream.bufferedAheadSeconds >= effectiveTarget * 0.9) {
        key = 'armed';
        label = 'ARMED';
        note = '目标缓冲已经就位，预取队列继续向前铺路。';
      } else if (stream.active.length > 0) {
        key = 'loading';
        label = 'BUFFERING';
        note = '正在多连接并行预取，右边的缓冲条会一格格亮起来。';
      } else if (stream.counts.pending > 0) {
        key = 'loading';
        label = 'RETRYING';
        note = '预取队列稍等片刻就会继续重试。';
      } else {
        key = 'idle';
        label = 'IDLE';
      }
    }

    els.console.dataset.state = key;
    els.consoleStateText.textContent = label;
    if (els.consoleNote.textContent !== note) els.consoleNote.textContent = note;
    if (
      els.formMsg.dataset.kind === 'ok' &&
      els.formMsg.textContent === LOADING_MESSAGE &&
      (key === 'armed' || key === 'complete')
    ) {
      setMessage(READY_MESSAGE, 'ok');
    }
  }

  function renderStream(stream) {
    if (!stream) return;

    els.stageTitle.textContent = stream.title || '未命名视频';
    els.footSource.textContent =
      stream.kind === 'page' ? '解析自播放页 · 已绕过原站播放器 iframe' : '公开 HLS 直链';
    const bitrateText = stream.avgSourceKbps
      ? ` · 源码率 ${(stream.avgSourceKbps / 1000).toFixed(1)} Mbps`
      : '';
    els.footDuration.textContent = `${formatTime(stream.duration)} · ${stream.segmentCount} 段${bitrateText}`;

    const tickKey = `${stream.id}:${stream.segmentCount}`;
    if (state.tickKey !== tickKey) {
      state.tickKey = tickKey;
      rebuildTimeline(stream.segmentCount);
    }
    for (let index = 0; index < state.ticks.length; index += 1) {
      const segment = stream.segments[index];
      const className = `tick is-${segment ? segment.st : 'pending'}`;
      if (state.ticks[index].className !== className) state.ticks[index].className = className;
    }

    const markerPercent =
      (stream.playheadIndex / Math.max(1, stream.segmentCount)) * 100;
    els.bufferMark.style.left = `${Math.min(100, Math.max(0, markerPercent))}%`;

    els.aheadTime.textContent = formatTime(stream.bufferedAheadSeconds);
    els.aheadCaption.textContent = `目标 ${formatTime(stream.prefetchSeconds)}`;
    els.posTime.textContent = `播放位置 ${formatTime(stream.playheadTime)}`;
    els.scaleEnd.textContent = formatTime(stream.duration);

    els.statCache.textContent = formatMB(stream.cacheBytes);
    els.statCacheSub.textContent = `${stream.readySegments} / ${stream.segmentCount} 段`;
    setValueWithUnit(els.statSpeed, (Number(stream.speedMbps) || 0).toFixed(1), 'Mbps');
    setValueWithUnit(els.statReady, String(stream.readySegments), `/ ${stream.segmentCount}`);
    const effectiveTarget = Math.min(stream.prefetchSeconds, stream.duration);
    const targetMet = stream.bufferedAheadSeconds >= effectiveTarget * 0.9;
    if (stream.completed) {
      els.statReadySub.textContent = '全片已缓存';
    } else if (stream.failed) {
      els.statReadySub.textContent = `${stream.counts.error} 段失败`;
    } else if (stream.active.length > 0) {
      els.statReadySub.textContent = '正在预取';
    } else if (targetMet) {
      els.statReadySub.textContent = '目标水位已就绪';
    } else if (stream.counts.pending > 0) {
      els.statReadySub.textContent = '等待继续';
    } else {
      els.statReadySub.textContent = '队列空闲';
    }
    updateStallsUI();

    els.activeCount.textContent = `${stream.active.length} / ${stream.workers} 路`;
    if (stream.active.length > 0) {
      const fragment = document.createDocumentFragment();
      for (const item of stream.active) {
        const chip = document.createElement('span');
        chip.className = 'queue-chip';
        const label =
          item.index === stream.playheadIndex
            ? '当前'
            : item.index < stream.playheadIndex
              ? '回补'
              : '预取';
        if (item.index === stream.playheadIndex) chip.classList.add('is-current');
        const code = document.createElement('b');
        code.textContent = `#${String(item.index + 1).padStart(3, '0')}`;
        const small = document.createElement('small');
        small.textContent = label;
        chip.append(code, small);
        fragment.append(chip);
      }
      els.activeList.replaceChildren(fragment);
    } else {
      const idle = document.createElement('span');
      idle.className = 'queue-idle';
      idle.textContent = stream.completed
        ? '全部就绪，队列清空'
        : stream.failed
          ? '有分片失败，播放器请求到时会自动重试'
          : targetMet
            ? '已到目标水位，随播放继续预取'
            : stream.counts.pending > 0
              ? '等待稍后重试'
              : '队列空闲';
      els.activeList.replaceChildren(idle);
    }

    refreshConsoleState();
  }

  /* ---------- Player lifecycle ---------- */

  function stopPolling() {
    state.pollGeneration += 1;
    if (state.pollTimer) {
      clearTimeout(state.pollTimer);
      state.pollTimer = null;
    }
    if (state.pollController) {
      state.pollController.abort();
      state.pollController = null;
    }
  }

  function startPolling(streamId) {
    stopPolling();
    const generation = state.pollGeneration;

    const loop = async () => {
      if (generation !== state.pollGeneration || state.stream?.id !== streamId) return;
      const controller = new AbortController();
      state.pollController = controller;
      let keepGoing = true;
      try {
        const response = await fetch(`/api/streams/${streamId}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (response.status === 404) {
          keepGoing = false;
          if (state.stream?.id === streamId) {
            setMessage('本地服务重启过，这次放映会话已经失效。请重新点击「载入并预取」。', 'error');
            setGate('error');
          }
        } else if (response.ok) {
          const data = await response.json();
          if (state.stream?.id === streamId) {
            state.stream = data.stream;
            renderStream(data.stream);
          }
        }
      } catch {
        // A transient local fetch failure should not stop the player; try again next tick.
      } finally {
        if (state.pollController === controller) state.pollController = null;
      }
      if (keepGoing && generation === state.pollGeneration && state.stream?.id === streamId) {
        state.pollTimer = setTimeout(loop, POLL_INTERVAL_MS);
      }
    };

    loop();
  }

  function destroyPlayer() {
    if (state.netRetryTimer) {
      clearTimeout(state.netRetryTimer);
      state.netRetryTimer = null;
    }
    if (state.hls) {
      try {
        state.hls.destroy();
      } catch {
        // Ignore teardown errors from a half-initialised player.
      }
      state.hls = null;
    }
    const video = els.video;
    try {
      video.pause();
    } catch {
      // Ignore if the video is not ready.
    }
    video.removeAttribute('src');
    try {
      video.load();
    } catch {
      // Ignore.
    }
    state.usingNativeHls = false;
    state.attachedId = null;
    els.playerShell.classList.remove('is-live');
  }

  function tryAutoplay(streamId) {
    if (state.attachedId !== streamId) return;
    const promise = els.video.play();
    if (promise && typeof promise.catch === 'function') {
      promise.catch(() => {
        if (state.attachedId === streamId && !state.play.everPlayed) {
          setGate('ready');
          setFeedLabel('LOCAL FEED / READY');
        }
      });
    }
  }

  function failPlayback(message) {
    setGate('error');
    setFeedLabel('LOCAL FEED / ERROR');
    els.playerShell.classList.remove('is-live');
    if (message) setMessage(message, 'error');
  }

  function handleHlsError(hls, data) {
    const HlsCtor = window.Hls;
    const status = data.response?.code;
    if (data.type === HlsCtor.ErrorTypes.NETWORK_ERROR && status !== 404) {
      if (!state.netRetryTimer) {
        setMessage('本地分片暂时没跟上，播放器正在自动重试…', 'info');
        state.netRetryTimer = setTimeout(() => {
          state.netRetryTimer = null;
          if (state.hls !== hls) return;
          try {
            hls.startLoad();
          } catch {
            // The player may have been destroyed meanwhile.
          }
        }, 1000);
      }
      return;
    }
    if (data.type === HlsCtor.ErrorTypes.MEDIA_ERROR) {
      try {
        hls.recoverMediaError();
      } catch {
        failPlayback('播放器解码出错，请重新载入。');
      }
      return;
    }
    failPlayback(
      status === 404
        ? '找不到这个本地播放会话，服务可能刚重启过。请重新点击「载入并预取」。'
        : '播放器遇到无法恢复的错误，请重新载入播放源。',
    );
    try {
      hls.destroy();
    } catch {
      // Ignore.
    }
    if (state.hls === hls) state.hls = null;
  }

  function attachPlayback(stream) {
    destroyPlayer();
    state.attachedId = stream.id;
    state.play = newPlayState();
    state.lastReportedSecond = -1;
    updateStallsUI();
    setGate('loading');
    setFeedLabel('LOCAL FEED / BUFFERING');

    const HlsCtor = window.Hls;
    if (HlsCtor && HlsCtor.isSupported()) {
      const hls = new HlsCtor({
        enableWorker: true,
        lowLatencyMode: false,
        backBufferLength: 60,
        maxBufferLength: 90,
        maxMaxBufferLength: 180,
        maxBufferSize: 120 * 1000 * 1000,
        startFragPrefetch: true,
        manifestLoadingTimeOut: 30_000,
        levelLoadingTimeOut: 30_000,
        fragLoadingTimeOut: 120_000,
      });
      state.hls = hls;
      state.usingNativeHls = false;
      const isCurrent = () => state.hls === hls && state.attachedId === stream.id;

      hls.on(HlsCtor.Events.MEDIA_ATTACHED, () => {
        if (!isCurrent()) return;
        hls.loadSource(`/hls/${stream.id}/playlist.m3u8`);
      });
      hls.on(HlsCtor.Events.MANIFEST_PARSED, () => {
        if (!isCurrent()) return;
        if (els.playGate.dataset.mode === 'loading') {
          setGate('ready');
          setFeedLabel('LOCAL FEED / READY');
          tryAutoplay(stream.id);
        }
      });
      hls.on(HlsCtor.Events.ERROR, (_event, data) => {
        if (!isCurrent() || !data.fatal) return;
        handleHlsError(hls, data);
      });
      hls.attachMedia(els.video);
      return;
    }

    if (els.video.canPlayType('application/vnd.apple.mpegurl')) {
      state.usingNativeHls = true;
      els.video.addEventListener(
        'loadedmetadata',
        () => {
          if (state.attachedId !== stream.id) return;
          if (els.playGate.dataset.mode === 'loading') {
            setGate('ready');
            setFeedLabel('LOCAL FEED / READY');
            tryAutoplay(stream.id);
          }
        },
        { once: true },
      );
      els.video.src = `/hls/${stream.id}/playlist.m3u8`;
      els.video.load();
      return;
    }

    failPlayback('当前浏览器不支持 HLS 播放，请换用较新的 Chrome、Edge 或 Safari。');
  }

  /* ---------- Loading a source ---------- */

  async function loadFromInput(rawInput, { persist = true, auto = false } = {}) {
    const input = String(rawInput || '').trim();
    if (!input) {
      setMessage('先输入播放页地址或 m3u8 地址。', 'error');
      return;
    }
    if (!/^https?:\/\//i.test(input)) {
      setMessage('地址需要以 https:// 开头。', 'error');
      return;
    }
    if (state.loadController) state.loadController.abort();
    const controller = new AbortController();
    state.loadController = controller;
    setBusy(true);
    setMessage(auto ? '正在解析播放源，准备预取…' : '正在解析播放源…', 'info');

    try {
      const response = await fetch('/api/streams', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input }),
        signal: controller.signal,
      });
      let data = null;
      try {
        data = await response.json();
      } catch {
        // Non-JSON error page from a proxy or a stopped local service.
      }
      if (!response.ok) {
        throw new Error(data?.error?.message || `本地服务返回 HTTP ${response.status}。`);
      }
      if (!data?.stream) throw new Error('本地服务返回了无法识别的数据。');
      if (controller.signal.aborted) return;

      const streamChanged = !state.stream || state.stream.id !== data.stream.id;
      const gateMode = els.playGate.dataset.mode;
      const needsAttach =
        streamChanged ||
        state.attachedId !== data.stream.id ||
        gateMode === 'error' ||
        gateMode === 'idle';

      state.stream = data.stream;
      if (persist) saveSource(input);
      if (streamChanged) stopPolling();
      renderStream(data.stream);
      if (needsAttach) attachPlayback(data.stream);
      setMessage(
        data.reused ? '已经接上这次放映，缓冲继续。' : LOADING_MESSAGE,
        'ok',
      );
      startPolling(data.stream.id);
    } catch (error) {
      if (error.name === 'AbortError') return;
      const message =
        error instanceof TypeError
          ? '本地服务没有响应，请确认终端里的 npm start 仍在运行。'
          : error.message || '播放源载入失败。';
      setMessage(message, 'error');
      if (!state.stream) setGate('idle');
    } finally {
      if (state.loadController === controller) {
        state.loadController = null;
        setBusy(false);
      }
    }
  }

  /* ---------- Playback metrics and events ---------- */

  function beginStall() {
    const play = state.play;
    if (!play.everPlayed || play.stalled || els.video.paused || els.video.ended) return;
    play.stalled = true;
    play.stallStart = performance.now();
    play.stalls += 1;
    updateStallsUI();
    refreshConsoleState();
  }

  function endStall() {
    const play = state.play;
    if (!play.stalled) return;
    play.stallMs += performance.now() - play.stallStart;
    play.stalled = false;
    play.stallStart = 0;
    updateStallsUI();
    refreshConsoleState();
  }

  function playFromGate() {
    const mode = els.playGate.dataset.mode;
    if (!state.stream || (mode !== 'ready' && mode !== 'ended')) return;
    if (els.video.ended || mode === 'ended') {
      try {
        els.video.currentTime = 0;
      } catch {
        // Ignore seeks before metadata is ready.
      }
    }
    const promise = els.video.play();
    if (promise && typeof promise.catch === 'function') {
      promise.catch(() => {
        setMessage('浏览器没有开始播放，请再点一次播放按钮。', 'error');
      });
    }
  }

  function reportPosition(force = false) {
    const stream = state.stream;
    if (!stream || state.attachedId !== stream.id) return;
    const time = Number(els.video.currentTime);
    if (!Number.isFinite(time) || time < 0) return;
    const second = Math.floor(time);
    if (!force && second === state.lastReportedSecond) return;
    state.lastReportedSecond = second;
    fetch(`/api/streams/${encodeURIComponent(stream.id)}/position`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ time }),
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (!data?.stream || state.stream?.id !== data.stream.id || state.attachedId !== data.stream.id) return;
        state.stream = data.stream;
        renderStream(data.stream);
      })
      .catch(() => {
        // A dropped position update is harmless; polling still refreshes state.
      });
  }

  function bindPlayerEvents() {
    const video = els.video;
    video.addEventListener('timeupdate', () => reportPosition());
    video.addEventListener('seeked', () => reportPosition(true));

    video.addEventListener('playing', () => {
      if (!state.stream) return;
      endStall();
      state.play.everPlayed = true;
      reportPosition(true);
      if (
        els.formMsg.dataset.kind === 'ok' &&
        (els.formMsg.textContent === LOADING_MESSAGE || els.formMsg.textContent === READY_MESSAGE)
      ) {
        setMessage('已经接上这次放映，缓冲继续。', 'ok');
      }
      setGate('playing');
      setFeedLabel('NOW PLAYING / LOCAL CACHE');
      els.playerShell.classList.add('is-live');
    });

    video.addEventListener('pause', () => {
      endStall();
      if (state.stream && state.play.everPlayed && !video.ended) {
        setFeedLabel('PAUSED / LOCAL CACHE');
      }
    });

    video.addEventListener('ended', () => {
      endStall();
      if (!state.stream) return;
      setGate('ended');
      setFeedLabel('ENDED / LOCAL CACHE');
      els.playerShell.classList.remove('is-live');
    });

    video.addEventListener('waiting', beginStall);
    video.addEventListener('stalled', beginStall);

    video.addEventListener('error', () => {
      if (state.usingNativeHls && state.stream) {
        failPlayback('浏览器自带播放器没能读取本地流，请重新载入或换用 Chrome / Edge。');
      }
    });

    els.gatePlay.addEventListener('click', (event) => {
      event.stopPropagation();
      playFromGate();
    });
    els.playGate.addEventListener('click', (event) => {
      if (els.gatePlay.contains(event.target)) return;
      playFromGate();
    });
  }

  function startClock() {
    const render = () => {
      const now = new Date();
      els.clock.textContent = `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;
    };
    render();
    window.setInterval(render, 1000);
  }

  function init() {
    startClock();
    bindPlayerEvents();
    setGate('idle');
    setFeedLabel('LOCAL FEED / STANDBY');
    updateStallsUI();

    els.sourceForm.addEventListener('submit', (event) => {
      event.preventDefault();
      loadFromInput(els.sourceUrl.value, { persist: true });
    });

    const initial = readSavedSource() || DEFAULT_SOURCE;
    els.sourceUrl.value = initial;
    loadFromInput(initial, { persist: false, auto: true });

    window.addEventListener('beforeunload', () => {
      stopPolling();
      if (state.loadController) state.loadController.abort();
      if (state.hls) {
        try {
          state.hls.destroy();
        } catch {
          // Ignore teardown errors while unloading.
        }
      }
    });
  }

  init();
})();
