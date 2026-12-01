import test from 'node:test';
import assert from 'node:assert/strict';
import { createTally, observe, reportLines, duration } from '../src/report.js';

const TZ = { timeZone: 'Europe/Istanbul' };

test('a finger arriving on a frame is one touch, however long it stays', () => {
  const t = createTally();
  for (let i = 0; i < 30; i++) observe(t, 'cici', { finger: true });
  observe(t, 'cici', { finger: false });
  observe(t, 'cici', { finger: true });
  assert.equal(t.frames.cici.touches, 2);
});

test('a finger already there when recording starts counts as a touch', () => {
  const t = createTally();
  observe(t, 'cici', { finger: true });
  assert.equal(t.frames.cici.touches, 1);
});

test('pops and notes are counted per frame', () => {
  const t = createTally();
  observe(t, 'cici', { finger: true, pop: true, note: true });
  observe(t, 'cici', { finger: true, note: true });
  observe(t, 'harita', { finger: true, note: true });
  assert.deepEqual(t.frames.cici, { touches: 1, pops: 1, notes: 2 });
  assert.deepEqual(t.frames.harita, { touches: 1, pops: 0, notes: 1 });
});

test('a frame nobody went near is not listed', () => {
  const t = createTally();
  observe(t, 'cici', { finger: false });
  assert.deepEqual(Object.keys(t.frames), []);
});

test('durations read the way people say them', () => {
  assert.equal(duration(38_400), '38 sn');
  assert.equal(duration(104_000), '1 dk 44 sn');
  assert.equal(duration(120_000), '2 dk');
  assert.equal(duration(400), '1 sn');
});

test('the report names the day, the length and what happened to each frame', () => {
  const t = createTally();
  observe(t, 'cici', { finger: true, pop: true, note: true });
  observe(t, 'cici', { finger: false });
  observe(t, 'cici', { finger: true, note: true });
  observe(t, 'harita', { finger: true });
  const r = reportLines(t, { started: new Date('2026-12-01T08:02:10Z'), ended: new Date('2026-12-01T08:03:54Z'), ...TZ });
  assert.equal(r.title, 'TUTANAK');
  const text = r.lines.join('\n');
  assert.match(text, /1 Aralık 2026/);
  assert.match(text, /11:02/);
  assert.match(text, /1 dk 44 sn/);
  assert.match(text, /cici: 2 dokunuş, 1 patlama, 2 nota/);
  assert.match(text, /harita: 1 dokunuş/);
  assert.doesNotMatch(text, /harita: 1 dokunuş,/);
  assert.match(r.closing, /toplam 3 kez/);
});

test('frames are listed by how much they were touched', () => {
  const t = createTally();
  observe(t, 'az', { finger: true });
  for (let i = 0; i < 3; i++) { observe(t, 'cok', { finger: true }); observe(t, 'cok', { finger: false }); }
  const r = reportLines(t, { started: new Date(0), ended: new Date(5000), ...TZ });
  const lines = r.lines.filter((l) => l.includes('dokunuş'));
  assert.ok(lines[0].startsWith('cok'), lines.join(' | '));
});

test('a recording in which nothing was touched says so', () => {
  const r = reportLines(createTally(), { started: new Date(0), ended: new Date(5000), ...TZ });
  assert.match(r.closing, /dokunulmamıştır/);
});
