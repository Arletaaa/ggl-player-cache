import { test } from 'node:test';
import assert from 'node:assert/strict';
import { preferences, evictionOrder } from '../extension/lib/preferences.js';

test('extension defaults and unsupported settings', () => {
  const defaults = { workers: 4, prefetchSeconds: 150, limitGB: 0 };
  assert.deepEqual(preferences(), defaults);
  assert.deepEqual(preferences({workers:0, prefetchSeconds:-1, limitGB:'1'}), defaults);
  const custom = { workers: 8, prefetchSeconds: 30, limitGB: 5 };
  assert.deepEqual(preferences(custom), custom);
});

const rows = [
  { id:'new', used:30, bytes:2**30 },
  { id:'playing', used:10, bytes:2**30, active:true },
  { id:'old', used:20, bytes:2**30 },
];
test('automatic deletion is opt-in and stops at the target', () => {
  assert.deepEqual(evictionOrder(rows, 0), []);
  assert.deepEqual(evictionOrder(rows, 3), []);
  assert.deepEqual(evictionOrder(rows, 2), ['old']);
});
test('playing videos remain protected even above the target', () => {
  assert.deepEqual(evictionOrder(rows, 1), ['old','new']);
  assert.deepEqual(evictionOrder([{...rows[1], bytes:2**31}], 1), []);
});
