(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const clearBtn = $('clearBtn');
  const message = $('message');
  let clearArmed = false;
  let clearTimer = null;
  let busy = false;
  $('options').onclick = () => chrome.runtime.openOptionsPage();
  let revision = 0;
  $('version').textContent = 'BUFFER ROOM · v' + chrome.runtime.getManifest().version;
  let renderedTicks = 0;

  function send(messageToBg) {
    return new Promise((resolve, reject) => {
      try {
        chrome.runtime.sendMessage(messageToBg, (response) => {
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
    if (value >= 2 ** 30) return (value / 2 ** 30).toFixed(2) + " GB";
    if (value >= 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
    if (value >= 1024) return `${Math.round(value / 1024)} KB`;
    return `${Math.round(value)} B`;
  }

  function setMessage(text, kind = '') {
    message.textContent = text;
    if (kind) message.dataset.kind = kind;
    else delete message.dataset.kind;
  }

  function stateFor(stream) {
    if (!stream) return 'idle';
    if (stream.failed) return 'degraded';
    const armed = stream.completed || stream.bufferedAheadSeconds >= Math.min(stream.prefetchSeconds, stream.duration);
    return armed ? 'armed' : 'prefetch';
  }

  function renderTicks(segments, segmentCount) {
    const ticks = $('ticks');
    if (renderedTicks !== segmentCount) {
      const fragment = document.createDocumentFragment();
      for (let i = 0; i < segmentCount; i += 1) {
        const tick = document.createElement('i');
        tick.className = 'tick';
        fragment.appendChild(tick);
      }
      ticks.replaceChildren(fragment);
      renderedTicks = segmentCount;
    }
    for (let i = 0; i < segments.length; i += 1) {
      const tick = ticks.children[i];
      if (!tick) continue;
      const cls = `tick is-${segments[i].st}`;
      if (tick.className !== cls) tick.className = cls;
    }
  }

  function render(summary) {
    const active = Array.isArray(summary.active) ? summary.active : [];
    const stream = active.find(item => item.current) || active[0] || null;
    const ticket = $('ticket');
    const stateName = stateFor(stream);
    ticket.dataset.state = stateName;

    if (!stream) {
      $('eyebrow').textContent = 'BUFFER ROOM';
      $('stamp').textContent = '待机';
      $('streamTitle').textContent = '打开播放页即可自动缓存';
      $('ahead').textContent = '00:00';
      $('target').textContent = '目标 02:30';
      $('position').textContent = '播放位置 00:00';
      $('scaleEnd').textContent = '--:--';
      $('hint').textContent = '支持 bg.girigirilove.com 的 HLS 点播。安装后请刷新已打开的播放页。';
      renderedTicks = 0;
      $('ticks').replaceChildren();
      $('cacheMb').textContent = formatBytes(summary.cachedBytes || 0);
      $('cacheSub').textContent = summary.cachedBytes > 0 ? '刷新页面可继续使用' : '暂无缓存';
      $('speed').textContent = '0.0 Mbps';
      $('ready').textContent = '—';
      $('readySub').textContent = '等待开始';
      $('more').hidden = true;
      clearBtn.disabled = !(summary.cachedBytes > 0);
      return;
    }

    $('eyebrow').textContent = stream.current ? '当前标签页' : '其他标签页';
    $('stamp').textContent = stateName === 'armed' ? '可播放' : stateName === 'degraded' ? '分片异常' : '预取中';
    $('streamTitle').textContent = stream.title || '未命名视频';
    $('ahead').textContent = formatClock(stream.bufferedAheadSeconds);
    $('target').textContent = `目标 ${formatClock(stream.prefetchSeconds)}`;
    $('position').textContent = `播放位置 ${formatClock(stream.playheadTime)}`;
    $('scaleEnd').textContent = formatClock(stream.duration);
    const targetMet = stream.completed || stream.bufferedAheadSeconds >= Math.min(stream.prefetchSeconds, stream.duration);
    if (stream.completed) {
      $('hint').textContent = '整集已缓存到本机，画面只和本地缓存打交道。';
    } else if (stateName === 'degraded') {
      $('hint').textContent = '个别分片下载失败，预取队列会稍后重试；播放到该处前会先尝试补齐。';
    } else if (targetMet) {
      $('hint').textContent = '目标水位已就绪，预取队列会随着播放位置继续向前补片。';
    } else {
      $('hint').textContent = stream.workers + ' 路并发预取，优先缓存播放位置附近的分片。';
    }
    renderTicks(stream.segments || [], stream.segmentCount || 0);
    $('cacheMb').textContent = formatBytes(stream.cacheBytes);
    $('cacheSub').textContent = `${stream.readySegments} / ${stream.segmentCount} 段`;
    $('speed').textContent = `${Number(stream.speedMbps || 0).toFixed(1)} Mbps`;
    $('ready').textContent = Math.floor(100 * stream.readySegments / Math.max(1, stream.segmentCount)) + '%';
    $('readySub').textContent = stream.completed ? '整集已缓存' : targetMet ? '目标水位就绪' : '正在预取';
    if (active.length > 1) {
      $('more').hidden = false;
      $('more').textContent = `另有 ${active.length - 1} 个视频正在缓存。`;
    } else {
      $('more').hidden = true;
    }
    clearBtn.disabled = false;
  }

  async function load() {
    const request = ++revision;
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const summary = await send({ type: 'summary', tabId: tab?.id });
      if (request !== revision) return;
      if (!summary?.ok) throw new Error(summary?.error || '读取缓存状态失败。');
      if (message.dataset.kind === 'offline') setMessage('');
      render(summary);
    } catch (error) {
      if (request !== revision) return;
      setMessage(`暂时读不到扩展状态：${error?.message || '后台未响应'}`, 'offline');
    }
  }

  function disarmClear() {
    clearArmed = false;
    clearBtn.classList.remove('confirm');
    clearBtn.textContent = '清空本机缓存';
    if (clearTimer) {
      clearTimeout(clearTimer);
      clearTimer = null;
    }
  }

  clearBtn.addEventListener('click', async () => {
    if (busy) return;
    if (!clearArmed) {
      clearArmed = true;
      clearBtn.classList.add('confirm');
      clearBtn.textContent = '再点一次，确认清空';
      setMessage('只会删除本地预取缓存；正在播放的页面会重新开始预取。', '');
      clearTimer = setTimeout(() => { disarmClear(); setMessage(''); }, 4000);
      return;
    }
    revision++;
    busy = true;
    clearBtn.disabled = true;
    try {
      const result = await send({ type: 'clear-cache' });
      if (!result?.ok) throw new Error(result?.error || '清空失败。');
      disarmClear();
      setMessage('本地缓存已清空。页面还开着时，预取会在后台重新开始。', 'ok');

    } catch (error) {
      disarmClear();
      setMessage(`清空失败：${error?.message || '后台未响应'}。`, 'error');
    } finally {
      busy = false;
      await load();
    }
  });

  load();
  setInterval(() => {
    if (!document.hidden && !busy) load();
  }, 1500);
})();
