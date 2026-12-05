import test from 'node:test';
import assert from 'node:assert/strict';
import { createState, step } from '../src/interaction.js';
import { normalizeSettings } from '../src/pack.js';

const cfg = { ...normalizeSettings({ hotspot: { x: 0.3, y: 0.46, r0: 0.11, r1: 0.19, reach: 0.55 }, inflateEnd: 1.9, popAt: 1.96 }, 5.5), aspect: 4 / 3 };
const clip = (time = 0, extra = {}) => ({ time, duration: 5.5, ended: false, seeking: false, ...extra });
const far = { u: 0.9, v: 0.9 }, near = { u: 0.3, v: 0.62 }, onSpot = { u: 0.3, v: 0.46 };
const run = (s, finger, n, c = clip()) => { let last; for (let i = 0; i < n; i++) last = step(s, cfg, finger, 1000 + i * 33, 0.033, c); return last; };

test('nothing happens while no finger is near', () => {
  const s = createState();
  const a = run(s, null, 10);
  assert.equal(s.mode, 'idle');
  assert.equal(a.alphaTarget, 0);
  assert.equal(a.pop, false);
});

test('a finger inside reach starts inflating and drags the clip along', () => {
  const s = createState();
  const a = run(s, near, 30);
  assert.equal(s.mode, 'inflate');
  assert.ok(s.t > 0.5 && s.t < cfg.inflateEnd, `t ${s.t}`);
  assert.ok(Math.abs(a.seek - s.t) < 1e-9);
  assert.equal(a.alphaTarget, 1);
});

test('pulling the finger away deflates back to idle', () => {
  const s = createState();
  run(s, near, 30);
  run(s, null, 200);
  assert.equal(s.mode, 'idle');
  assert.ok(s.t < 0.03);
});

test('touching the hotspot pops once and plays from just before the pop', () => {
  const s = createState();
  run(s, near, 5);
  const a = step(s, cfg, onSpot, 2000, 0.033, clip());
  assert.equal(a.pop, true);
  assert.equal(a.play, true);
  assert.ok(Math.abs(a.seek - (cfg.popAt - 0.05)) < 1e-9);
  assert.equal(s.mode, 'pop');
  assert.equal(step(s, cfg, onSpot, 2033, 0.033, clip(2.0)).pop, false);
});

test('when the clip ends the frame rests, then goes idle once the finger has left', () => {
  const s = createState();
  run(s, near, 5); step(s, cfg, onSpot, 2000, 0.033, clip());
  step(s, cfg, onSpot, 3000, 0.033, clip(5.5, { ended: true }));
  assert.equal(s.mode, 'cool');
  step(s, cfg, onSpot, 3500, 0.033, clip(5.5, { ended: true }));
  assert.equal(s.mode, 'cool', 'still resting inside 900 ms');
  step(s, cfg, onSpot, 4500, 0.033, clip(5.5, { ended: true }));
  assert.equal(s.mode, 'cool', 'finger still on the frame');
  const a = step(s, cfg, far, 4600, 0.033, clip(5.5, { ended: true }));
  assert.equal(s.mode, 'idle');
  assert.equal(a.pause, true);
  assert.equal(a.seek, 0);
});

test('a clip shorter than its pop time still pops and finishes', () => {
  const short = { ...normalizeSettings({ hotspot: { x: 0.3, y: 0.46, r0: 0.11, r1: 0.19, reach: 0.55 }, inflateEnd: 1.9, popAt: 1.96 }, 1.0), aspect: 4 / 3 };
  const s = createState();
  const c = { time: 0, duration: 1.0, ended: false, seeking: false };
  step(s, short, near, 1000, 0.033, c);
  const a = step(s, short, onSpot, 1033, 0.033, c);
  assert.equal(a.pop, true);
  assert.ok(a.seek >= 0 && a.seek < 1.0);
  step(s, short, onSpot, 1100, 0.033, { ...c, time: 0.97 });
  assert.equal(s.mode, 'cool');
});

test('moving across the picture names the cell entered, but not on first entry', () => {
  const s = createState();
  const first = step(s, cfg, { u: 0.9, v: 0.1 }, 1000, 0.033, clip());
  assert.equal(first.pluck, null);
  const second = step(s, cfg, { u: 0.9, v: 0.9 }, 1033, 0.033, clip());
  assert.deepEqual(second.pluck, { cx: 3, cy: 3 });
  assert.equal(step(s, cfg, { u: 0.9, v: 0.9 }, 1066, 0.033, clip()).pluck, null);
});

test('a finger just outside the picture counts as its edge cell', () => {
  const s = createState();
  step(s, cfg, { u: 0.5, v: 0.5 }, 1000, 0.033, clip());
  assert.deepEqual(step(s, cfg, { u: -0.04, v: 1.04 }, 1033, 0.033, clip()).pluck, { cx: 0, cy: 3 });
});

// ---- pictures without a clip ----
import { stepStill } from '../src/interaction.js';

const still = { hs: { x: 0.5, y: 0.5, r0: 0.1, r1: 0.1, reach: 0.6 }, aspect: 4 / 3 };
const runStill = (s, finger, seconds, from = 0) => { let out; for (let t = 0; t < seconds; t += 1 / 30) out = stepStill(s, still, typeof finger === 'function' ? finger(t) : finger, (from + t) * 1000, 1 / 30); return out; };

test('a picture without a clip stays untouched while no finger is over it', () => {
  const s = createState();
  const out = runStill(s, null, 1);
  assert.equal(out.alphaTarget, 0);
  assert.equal(out.ripple.strength, 0);
  assert.equal(s.alpha, 0);
});

test('a finger arriving wakes the picture with a ripple under the finger', () => {
  const s = createState();
  const out = runStill(s, { u: 0.3, v: 0.7 }, 0.3);
  assert.equal(out.alphaTarget, 1);
  assert.ok(out.ripple.strength > 0.2, `strength ${out.ripple.strength}`);
  assert.ok(Math.abs(out.ripple.u - 0.3) < 0.02 && Math.abs(out.ripple.v - 0.7) < 0.02, JSON.stringify(out.ripple));
  assert.ok(s.alpha > 0.9);
});

test('moving the finger stirs the picture more than holding it still', () => {
  const held = createState(), stirred = createState();
  const a = runStill(held, { u: 0.5, v: 0.5 }, 2);
  const b = runStill(stirred, (t) => ({ u: 0.5 + 0.3 * Math.sin(t * 6), v: 0.5 }), 2);
  assert.ok(b.ripple.strength > a.ripple.strength + 0.2, `${b.ripple.strength} vs ${a.ripple.strength}`);
  assert.ok(b.ripple.strength <= 1);
});

test('a held finger keeps a quiet ripple going', () => {
  const s = createState();
  const out = runStill(s, { u: 0.5, v: 0.5 }, 6);
  assert.ok(out.ripple.strength > 0.1 && out.ripple.strength < 0.5, `strength ${out.ripple.strength}`);
  assert.equal(out.alphaTarget, 1);
});

test('the picture calms down and lets go after the finger leaves', () => {
  const s = createState();
  runStill(s, (t) => ({ u: 0.5 + 0.3 * Math.sin(t * 6), v: 0.5 }), 1);
  const soon = runStill(s, null, 0.3, 1);
  assert.ok(soon.ripple.strength > 0.1, 'still moving just after');
  const later = runStill(s, null, 4, 1.3);
  assert.ok(later.ripple.strength < 0.02, `strength ${later.ripple.strength}`);
  assert.equal(later.alphaTarget, 0);
  assert.ok(s.alpha < 0.05);
});

test('the ripple keeps travelling outwards', () => {
  const s = createState();
  const a = runStill(s, { u: 0.5, v: 0.5 }, 0.5).ripple.phase;
  const b = runStill(s, { u: 0.5, v: 0.5 }, 0.5, 0.5).ripple.phase;
  assert.ok(b > a);
});

test('a picture without a clip plays notes as the finger crosses it', () => {
  const s = createState();
  stepStill(s, still, { u: 0.1, v: 0.1 }, 0, 1 / 30);
  const out = stepStill(s, still, { u: 0.4, v: 0.1 }, 33, 1 / 30);
  assert.deepEqual(out.pluck, { cx: 1, cy: 0 });
});

test('with a beat grid, a pop waits for the next beat and then goes off even if the finger has moved on', () => {
  const s = createState(), c = clip(0, { grid: 125 });
  let out = step(s, cfg, onSpot, 1010, 0.033, c);   // the finger is on the target at 1010 ms: the beat is at 1125
  assert.equal(out.pop, false);
  assert.equal(s.popDue, 1125);
  out = step(s, cfg, null, 1100, 0.033, c);
  assert.equal(out.pop, false);
  assert.equal(s.mode, 'inflate');
  out = step(s, cfg, null, 1126, 0.033, c);
  assert.equal(out.pop, true);
  assert.equal(s.mode, 'pop');
});

test('without a grid a pop goes off at once, as before', () => {
  const s = createState();
  assert.equal(step(s, cfg, onSpot, 1010, 0.033, clip()).pop, true);
});
