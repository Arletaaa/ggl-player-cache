export function preferences(input) {
  const result = { workers: 4, prefetchSeconds: 150, limitGB: 0 };
  for (const [key, choices] of Object.entries({
    workers: [1, 2, 4, 6, 8],
    prefetchSeconds: [30, 60, 150, 300, 600],
    limitGB: [0, 1, 2, 5, 10, 20],
  })) {
    if (choices.includes(input?.[key])) result[key] = input[key];
  }
  return result;
}

export function evictionOrder(rows, limitGB) {
  if (!limitGB) return [];
  let excess = rows.reduce((sum, row) => sum + row.bytes, 0) - limitGB * 2 ** 30;
  const ids = [];
  for (const row of rows.filter(row => !row.active && row.bytes > 0).sort((a,b) => a.used - b.used)) {
    if (excess <= 0) break;
    ids.push(row.id);
    excess -= row.bytes;
  }
  return ids;
}
