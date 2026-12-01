import test from 'node:test';
import assert from 'node:assert/strict';
import { HIT, pointOn, planHits, hitState, landed } from '../src/hits.js';

const rect = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const seq = (...v) => { let i = 0; return () => v[i++ % v.length]; };
const targets = [{ id: 1, quad: rect(100, 100, 100, 140) }, { id: 2, quad: rect(400, 120, 80, 80) }, { id: 3, quad: rect(250, 400, 120, 90) }];

test('a point on a quad runs from its top left corner to its bottom right one', () => {
  assert.deepEqual(pointOn(rect(10, 20, 100, 50), 0, 0), [10, 20]);
  assert.deepEqual(pointOn(rect(10, 20, 100, 50), 1, 1), [110, 70]);
  assert.deepEqual(pointOn(rect(10, 20, 100, 50), 0.5, 0.5), [60, 45]);
});

test('every frame is hit before any is hit twice, always well inside it', () => {
  const shots = planHits([300, 600], targets, 5, 10, seq(0.13, 0.71, 0.42, 0.95, 0.05));
  assert.equal(shots.length, 5);
  assert.deepEqual(new Set(shots.slice(0, 3).map((s) => s.id)), new Set([1, 2, 3]));
  for (const s of shots) {
    const q = targets.find((t) => t.id === s.id).quad;
    const xs = q.map((p) => p[0]), ys = q.map((p) => p[1]), w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
    assert.ok(s.to[0] >= Math.min(...xs) + 0.19 * w && s.to[0] <= Math.max(...xs) - 0.19 * w, 'away from the left and right edges');
    assert.ok(s.to[1] >= Math.min(...ys) + 0.19 * h && s.to[1] <= Math.max(...ys) - 0.19 * h, 'away from the top and bottom edges');
  }
});

test('shots leave one after another, starting when asked', () => {
  const shots = planHits([0, 0], targets, 4, 10, () => 0);
  assert.deepEqual(shots.map((s) => s.t0), [10, 10 + HIT.spread / 4, 10 + HIT.spread / 2, 10 + (3 * HIT.spread) / 4]);
});

test('no targets or no shots asked for: nothing is fired', () => {
  assert.deepEqual(planHits([0, 0], [], 4, 0), []);
  assert.deepEqual(planHits([0, 0], targets, 0, 0), []);
});

test('a shot flies, lands, breaks the spot up, and the spot comes back together', () => {
  const [s] = planHits([0, 0], [targets[0]], 1, 0, () => 0.5);
  const at = (t) => hitState([s], s.t0 + t);   // times from the moment it leaves
  assert.deepEqual(at(-0.05), { bolts: [], blasts: [], done: false }, 'before it leaves');
  const mid = at(HIT.travel / 2);
  assert.equal(mid.bolts.length, 1);
  assert.ok(Math.hypot(mid.bolts[0].b[0] - s.to[0] / 2, mid.bolts[0].b[1] - s.to[1] / 2) < 1e-9, 'halfway along at half its flight');
  assert.equal(mid.blasts.length, 0);
  const land = HIT.travel;
  assert.ok(Math.abs(at(land + HIT.rise / 2).blasts[0].k - 0.5) < 1e-9, 'breaking up');
  assert.equal(at(land + HIT.rise + HIT.hold / 2).blasts[0].k, 1, 'broken');
  assert.ok(Math.abs(at(land + HIT.rise + HIT.hold + HIT.fall / 2).blasts[0].k - 0.5) < 1e-9, 'coming back');
  assert.deepEqual(at(land + HIT.rise + HIT.hold + HIT.fall + 0.01), { bolts: [], blasts: [], done: true });
});

test('each landing is reported once, between one moment and the next', () => {
  const shots = planHits([0, 0], targets, 3, 0, () => 0);
  const first = shots[0].t0 + HIT.travel;
  assert.deepEqual(landed(shots, first - 0.01, first).map((s) => s.t0), [shots[0].t0]);
  assert.deepEqual(landed(shots, first, first + 0.01), []);
});
