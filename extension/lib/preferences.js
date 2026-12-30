export function preferences(input) {
  const result = { workers: 4, prefetchSeconds: 150, limitGB: -1, saver: 0, original: 0, resume: 1 };
  for (const [key, choices] of Object.entries({
    saver: [0, 1, 2], original: [0, 1], resume: [0, 1],
    workers: [1, 2, 4, 6, 8],
    prefetchSeconds: [30, 60, 150, 300, 600],
    limitGB: [-1, 0, 1, 2, 5, 10, 20],
  })) {
    if (choices.includes(input?.[key])) result[key] = input[key];
  }
  return result;
}

export function evictionOrder(rows, limitGB) {
  if (limitGB <= 0) return [];
  let excess = rows.reduce((sum, row) => sum + row.bytes, 0) - limitGB * 2 ** 30;
  const ids = [];
  for (const row of rows.filter(row => !row.active && row.bytes > 0).sort((a,b) => a.used - b.used)) {
    if (excess <= 0) break;
    ids.push(row.id);
    excess -= row.bytes;
  }
  return ids;
}

// -1 removes the episode on last release. Zero keeps it until manual removal.
export function releaseAction(viewers, tabId, settings) {
  if (!viewers?.delete(tabId) || viewers.size) return 'ignore';
  return settings.limitGB === -1 ? 'delete' : 'retain';
}

export function playbackPlan(settings, viewers, ceiling) {
  const saving = settings.saver === 1 || (settings.saver === 0 && viewers.some(v => v.mobile));
  const paused = !viewers.length || viewers.every(v => v.paused);
  return {
    workers: Math.min(settings.workers, ceiling, saving ? 2 : 8),
    seconds: paused ? 0 : Math.min(settings.prefetchSeconds, saving ? 30 : Infinity),
  };
}

export function retryDelay(header, now) {
  const ms = header && /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - now;
  return Math.max(3000, Number.isFinite(ms) ? ms : 5000);
}

export function spaceLow(estimate, incoming) {
  return estimate?.quota > 0 && estimate.quota - (estimate.usage || 0) < incoming + 128 * 2**20;
}

export function resumeTime(time, duration) {
  return Number.isFinite(time) && time >= 5 && time < duration - 10 ? Math.floor(time) : 0;
}

export async function cleanupOnStart(storage, cache, settings) {
  if ((await storage.get('started')).started) return;
  if (settings.limitGB === -1) {
    for (const meta of await cache.listMetas()) {
      if (meta.ephemeral) await cache.deleteStream(meta.id);
    }
  }
  await storage.set({ started: true });
}
