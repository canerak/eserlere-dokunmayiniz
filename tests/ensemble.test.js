import test from 'node:test';
import assert from 'node:assert/strict';
import { ENSEMBLE, eighth, sixteenthMs, nextEighth, wakeFor, answers, level, arrival } from '../src/ensemble.js';

test('a frame is fully awake under the finger and asleep beyond its reach', () => {
  assert.equal(wakeFor(0.5, 0.5, 1.3), 1);
  assert.equal(wakeFor(1, 0, 1), 1);
  assert.equal(wakeFor(1 + ENSEMBLE.reach, 0.5, 1), 0);
  const mid = wakeFor(1 + ENSEMBLE.reach / 2, 0.5, 1);
  assert.ok(mid > 0.4 && mid < 0.6, String(mid));
  // below a tall picture, distance counts in picture widths
  assert.ok(wakeFor(0.5, 1 + 0.1, 2) < wakeFor(0.5, 1 + 0.1, 1));
});

test('answers: nearer frames answer first, every answer on an eighth note, the farthest at the end of the wave', () => {
  const e = eighth();
  const c = [[100, 100], [140, 100], null, [100, 400], [700, 100]];
  const a = answers(c, 0, 10);
  assert.deepEqual(a.map((x) => x.index), [1, 3, 4]);
  for (const x of a) {
    const k = (x.at - 10) / e;
    assert.ok(Math.abs(k - Math.round(k)) < 1e-9 && k >= 1, String(k));
  }
  assert.ok(Math.abs(a[2].at - (10 + ENSEMBLE.wave * e)) < 1e-9);
});

test('answers: nothing when the popped frame is alone or not there', () => {
  assert.deepEqual(answers([[1, 1], null], 0, 0), []);
  assert.deepEqual(answers([null, [1, 1]], 0, 0), []);
});

test('level rises fast, fades, and is gone after its life', () => {
  assert.equal(level(-0.1, 1), 0);
  assert.equal(level(0, 1), 0);
  assert.equal(level(0.06, 1), 1);
  assert.ok(level(0.5, 1) < 0.3 && level(0.5, 1) > 0);
  assert.equal(level(1.01, 1), 0);
});

test('the wave arrives at the edge facing the frame that popped', () => {
  assert.deepEqual(arrival(-2, 0.4), { u: 0, v: 0.4 });
  assert.deepEqual(arrival(0.3, 5), { u: 0.3, v: 1 });
});

test('the grid: a sixteenth is at most an eighth of a second, and the next eighth is never in the past', () => {
  assert.ok(sixteenthMs() <= 125);
  const e = eighth();
  assert.equal(nextEighth(0), 0);
  assert.ok(Math.abs(nextEighth(e * 3) - e * 3) < 1e-9);
  assert.ok(Math.abs(nextEighth(e * 3 + 0.01) - e * 4) < 1e-9);
});
