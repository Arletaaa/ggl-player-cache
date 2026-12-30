import { test } from 'node:test';
import assert from 'node:assert/strict';
import { preferences, evictionOrder, releaseAction, playbackPlan, retryDelay, spaceLow, resumeTime, cleanupOnStart } from '../extension/lib/preferences.js';

test('extension defaults and unsupported settings', () => {
  const defaults = { workers: 4, prefetchSeconds: 150, limitGB: -1, saver: 0, original: 0, resume: 1 };
  assert.deepEqual(preferences(), defaults);
  assert.deepEqual(preferences({workers:0, prefetchSeconds:-1, limitGB:'1'}), defaults);
  const custom = { ...defaults, workers: 8, prefetchSeconds: 30, limitGB: 5 };
  assert.deepEqual(preferences(custom), custom);
});

const rows = [
  { id:'new', used:30, bytes:2**30 },
  { id:'playing', used:10, bytes:2**30, active:true },
  { id:'old', used:20, bytes:2**30 },
];
test('capacity cleanup stops at the target', () => {
  assert.deepEqual(evictionOrder(rows, -1), []);
  assert.deepEqual(evictionOrder(rows, 0), []);
  assert.deepEqual(evictionOrder(rows, 3), []);
  assert.deepEqual(evictionOrder(rows, 2), ['old']);
});
test('playing videos remain protected even above the target', () => {
  assert.deepEqual(evictionOrder(rows, 1), ['old','new']);
  assert.deepEqual(evictionOrder([{...rows[1], bytes:2**31}], 1), []);
});

test('only the last viewer triggers episode cleanup, once', () => {
  const viewers = new Set([10, 20]);
  assert.equal(releaseAction(viewers, 30, preferences()), 'ignore');
  assert.equal(releaseAction(viewers, 10, preferences()), 'ignore');
  assert.equal(releaseAction(viewers, 20, preferences()), 'delete');
  assert.equal(releaseAction(viewers, 20, preferences()), 'ignore');
});

test('manual and size-based settings retain an episode on release', () => {
  for (const limitGB of [0, 2]) {
    assert.equal(releaseAction(new Set([1]), 1, preferences({limitGB})), 'retain');
  }
});

test('pause stops prefetch only when all viewers pause', () => {
  const paused = {paused:true};
  assert.equal(playbackPlan(preferences(), [], 8).seconds, 0);
  assert.equal(playbackPlan(preferences(), [paused], 8).seconds, 0);
  assert.equal(playbackPlan(preferences(), [paused, {paused:false}], 8).seconds, 150);
});

test('mobile saving honors lower user and congestion limits', () => {
  const mobile = [{mobile:true}];
  assert.deepEqual(playbackPlan(preferences(), mobile, 8), {workers:2,seconds:30});
  assert.equal(playbackPlan(preferences({workers:1}), mobile, 8).workers, 1);
  assert.equal(playbackPlan(preferences(), mobile, 1).workers, 1);
  assert.equal(playbackPlan(preferences({saver:2}), mobile, 8).seconds, 150);
  assert.equal(playbackPlan(preferences({saver:1}), [{}], 8).seconds, 30);
});

test('Retry-After respects server dates and delta seconds', () => {
  assert.equal(retryDelay('15', 0), 15000);
  assert.equal(retryDelay('Thu, 01 Jan 1970 00:00:12 GMT', 1000), 11000);
  assert.equal(retryDelay(null, 0), 5000);
  assert.equal(retryDelay('0', 0), 3000);
});

test('quota guard accounts for incoming bytes', () => {
  const quota = 128 * 2**20 + 4096;
  assert.equal(spaceLow({quota,usage:1},4096),true);
  assert.equal(spaceLow({quota,usage:0},4096),false);
  assert.equal(spaceLow(null,4096),false);
});

test('only meaningful playback positions are restored', () => {
  for (const time of [NaN, 1, 90, 101]) assert.equal(resumeTime(time,100),0);
  assert.equal(resumeTime(45.9,100),45);
});

test('clean only marked episodes once per browser session', async () => {
  const removed = [];
  const storage = {get:async()=>storage, set:async data=>Object.assign(storage,data)};
  const cache = {listMetas:async()=>[{id:'old'}, {id:'temp',ephemeral:true}],
    deleteStream:async id=>removed.push(id)};
  await cleanupOnStart(storage,cache,preferences());
  await cleanupOnStart(storage,cache,preferences());
  assert.deepEqual(removed,['temp']);
  storage.started=false;
  await cleanupOnStart(storage,cache,preferences({limitGB:0}));
  assert.deepEqual(removed,['temp']);
});
