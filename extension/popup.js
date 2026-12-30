const $ = id => document.getElementById(id);
const clearButton = $('clear');
let busy = false;
let timer;
let revision = 0;
$('options').onclick = () => chrome.runtime.openOptionsPage();

function clock(seconds) {
  const value = Math.floor(seconds);
  return [Math.floor(value / 60), value % 60].map(n => String(n).padStart(2,'0')).join(':');
}

async function refresh() {
  const request = ++revision;
  try {
    const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
    const data = await chrome.runtime.sendMessage({type:'summary',tabId:tab?.id});
    if (request !== revision) return;
    if (!data?.ok) throw Error();
    const stream = data.active.find(item => item.current) || data.active[0];
    $('title').textContent = stream ? (stream.current ? '' : '其他标签页 · ') + stream.title : '暂无播放';
    $('active').hidden = !stream;
    if (stream) {
      const percent = Math.floor(100 * stream.readySegments / Math.max(1,stream.segmentCount));
      $('ahead').textContent = clock(stream.bufferedAheadSeconds);
      $('speed').textContent = (stream.speedMbps / 8).toFixed(2) + ' MB/s';
      $('percent').textContent = percent + '%';
      $('bar').value = percent;
    }
    const bytes = stream?.cacheBytes ?? data.cachedBytes;
    $('label').textContent = stream ? '本集缓存' : '缓存总量';
    $('size').textContent = bytes >= 2**30 ? (bytes / 2**30).toFixed(2) + ' GB' : (bytes / 2**20).toFixed(1) + ' MB';
    clearButton.disabled = !(data.cachedBytes || bytes);
  } catch {
    if (request === revision) $('title').textContent = '缓存状态暂不可用';
  }
}

function reset() {
  clearTimeout(timer);
  timer = null;
  clearButton.textContent = '清空全部缓存';
}
clearButton.onclick = async () => {
  if (busy) return;
  $('notice').textContent = '';
  if (!timer) {
    clearButton.textContent = '再次点击确认清空';
    timer = setTimeout(reset,4000);
    return;
  }
  reset();
  revision++;
  busy = clearButton.disabled = true;
  try {
    const result = await chrome.runtime.sendMessage({type:'clear-cache'});
    if (!result?.ok) throw Error();
  } catch { $('notice').textContent = '清理失败，请重试'; }
  finally { busy = false; await refresh(); }
};
refresh();
setInterval(() => { if (!busy && !document.hidden) refresh(); },1500);
