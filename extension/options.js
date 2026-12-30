const $ = id => document.getElementById(id);
const form = $('prefs');
const meter = document.querySelector('meter');
let current;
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
    $('save').disabled = false;
  }
  current = settings;
  const total = rows.reduce((sum, row) => sum + row.bytes, 0);
  const limit = Math.max(0, settings.limitGB) * 2 ** 30;
  $('total').textContent = [size(total), limit ? '目标 ' + size(limit) : settings.limitGB === -1 ? '每集清理' : '手动清理', rows.length + ' 集'].join(' · ');
  meter.hidden = !limit;
  meter.max = limit || 1;
  meter.value = Math.min(limit, total);
  $('list').replaceChildren();
  if (!rows.length) $('list').textContent = '暂无缓存。打开支持的播放页后，剧集会显示在这里。';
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
    const settings = Object.fromEntries([...new FormData(form)].map(([key,value]) => [key, Number(value)]));
    if (settings.limitGB > 0 && settings.limitGB !== current.limitGB &&
        !confirm('保存后会自动删除超出目标的旧缓存。确认开启此容量目标？')) return;
    $('save').disabled = true;
    try {
      await request({ type: 'save-settings', settings });
      await refresh(true);
      $('notice').textContent = '设置已保存。';
    } finally {
      $('save').disabled = false;
    }
  });
};
$('refresh').onclick = () => run(refresh);
run(refresh);
