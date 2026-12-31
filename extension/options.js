const $ = id => document.getElementById(id);
const form = $('prefs');
const meter = document.querySelector('meter');
let current;
let saving = false;

function values() {
  return Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, Number(value)]));
}

function updateForm() {
  if (!current) return;
  const next = values();
  $('save').disabled = saving || !Object.keys(current).some(key => next[key] !== current[key]);
  $('cleanupHint').textContent = next.limitGB === -1
    ? '切集或关闭最后一个播放页时清理。'
    : next.limitGB === 0 ? '保留缓存，直到手动删除。' : '优先清理最久未看的剧集，保留播放中的剧集。';
  $('saverHint').textContent = [
    '移动端默认开启。开启后最多同时下载 2 路，提前缓存 30 秒。',
    '最多同时下载 2 路，提前缓存 30 秒。',
    '按下方设置下载和缓存。',
  ][next.saver];
}

form.addEventListener('change', () => {
  updateForm();
  $('notice').textContent = values().original !== current.original ? '保存后请刷新播放页' : '';
});
const size = bytes => bytes >= 2 ** 30 ? (bytes / 2 ** 30).toFixed(2) + ' GB'
  : bytes ? Math.max(0.1, bytes / 2 ** 20).toFixed(1) + ' MB' : '0 B';

async function request(message) {
  const result = await chrome.runtime.sendMessage(message);
  if (!result?.ok) throw new Error(result?.error || '后台未响应');
  return result;
}

async function run(action) {
  $('notice').textContent = '';
  try {
    await action();
  } catch (error) {
    $('notice').textContent = error.message;
  }
}

async function refresh(reset = false) {
  const { settings, rows } = await request({ type: 'library' });
  if (!current || reset) {
    for (const [key, value] of Object.entries(settings)) form.elements[key].value = value;
    form.querySelector('fieldset').disabled = false;
  }
  current = settings;
  updateForm();
  const total = rows.reduce((sum, row) => sum + row.bytes, 0);
  const limit = Math.max(0, settings.limitGB) * 2 ** 30;
  $('total').textContent = rows.length ? rows.length + ' 集 · ' + size(total) + (limit ? ' / ' + size(limit) : '') : '暂无缓存';
  meter.hidden = !limit;
  meter.max = limit || 1;
  meter.value = Math.min(limit, total);
  $('list').replaceChildren();
  for (const row of rows) {
    const item = document.createElement('div');
    item.className = 'row';
    const title = document.createElement('span');
    title.textContent = row.title || '未命名视频';
    const detail = document.createElement('small');
    detail.textContent = size(row.bytes) + ' · ' + new Date(row.used).toLocaleString();
    title.append(detail);
    const remove = document.createElement('button');
    remove.textContent = row.active ? '使用中' : '删除';
    remove.disabled = row.active;
    remove.onclick = () => run(async () => {
      if (!confirm('删除缓存「' + row.title + '」？')) return;
      await request({ type: 'delete-stream', id: row.id });
      await refresh();
      $('notice').textContent = '已删除该集缓存。';
    });
    item.append(title, remove);
    $('list').append(item);
  }
}

form.onsubmit = event => {
  event.preventDefault();
  run(async () => {
    const settings = values();
    const switched = settings.original !== current.original;
    if (settings.limitGB > 0 && settings.limitGB !== current.limitGB &&
        !confirm('超出容量的旧缓存会被删除，确认保存？')) return;
    saving = true;
    form.querySelector('fieldset').disabled = true;
    $('save').disabled = true;
    try {
      await request({ type: 'save-settings', settings });
      await refresh(true);
      $('notice').textContent = switched ? '已保存，请刷新播放页' : '已保存';
    } finally {
      saving = false;
      form.querySelector('fieldset').disabled = false;
      updateForm();
    }
  });
};
$('refresh').onclick = () => run(refresh);
run(refresh);
