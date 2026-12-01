import test from 'node:test';
import assert from 'node:assert/strict';
import { PENTATONIC, ROOT, noteFor, renderVoice, VOICES, createScrub, scrubStep, createTension, tensionStep, impulseResponse } from '../src/sound.js';

const SR = 48000;
const semis = (f) => 12 * Math.log2(f / ROOT);
const inScale = (f) => { const s = semis(f); const pc = ((Math.round(s) % 12) + 12) % 12; return Math.abs(s - Math.round(s)) < 1e-6 && PENTATONIC.includes(pc); };
const cells = []; for (let cy = 0; cy < 4; cy++) for (let cx = 0; cx < 4; cx++) cells.push({ cx, cy });

// ---- one scale for the whole wall ----

test('every note on every frame comes from the same scale', () => {
  for (let i = 0; i < 9; i++) for (const c of cells) assert.ok(inScale(noteFor(i, c)), `frame ${i} cell ${c.cx},${c.cy}: ${noteFor(i, c)}`);
});

test('notes stay in a range a phone speaker plays well', () => {
  for (let i = 0; i < 9; i++) for (const c of cells) { const f = noteFor(i, c); assert.ok(f >= 120 && f <= 1400, `${f}`); }
});

test('higher on the picture plays higher, further right plays higher', () => {
  assert.ok(noteFor(0, { cx: 1, cy: 0 }) > noteFor(0, { cx: 1, cy: 3 }));
  assert.ok(noteFor(0, { cx: 3, cy: 2 }) > noteFor(0, { cx: 0, cy: 2 }));
});

test('two frames play different notes from the same spot', () => {
  assert.notEqual(noteFor(0, { cx: 0, cy: 3 }), noteFor(1, { cx: 0, cy: 3 }));
});

test('on one frame every row rises to the right and every column rises upwards', () => {
  for (let cy = 0; cy < 4; cy++) for (let cx = 1; cx < 4; cx++) assert.ok(noteFor(2, { cx, cy }) > noteFor(2, { cx: cx - 1, cy }));
  for (let cx = 0; cx < 4; cx++) for (let cy = 1; cy < 4; cy++) assert.ok(noteFor(2, { cx, cy: cy - 1 }) > noteFor(2, { cx, cy }));
});

// ---- voices rendered ahead of time ----

const power = (x, f) => { // Goertzel over the first 0.25 s after the attack
  const start = Math.round(SR * 0.02), n = Math.round(SR * 0.25), w = 2 * Math.PI * f / SR, k = 2 * Math.cos(w);
  let s1 = 0, s2 = 0;
  for (let i = start; i < start + n; i++) { const s0 = x[i] + k * s1 - s2; s2 = s1; s1 = s0; }
  return s1 * s1 + s2 * s2 - k * s1 * s2;
};
const rms = (x, a, b) => { let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i]; return Math.sqrt(s / (b - a)); };

for (const voice of VOICES) {
  for (const f of [146.83, 440, 1174.66]) {
    test(`the ${voice} voice sounds its note (${f} Hz) and not the ones beside it`, () => {
      const x = renderVoice(voice, f, SR);
      const p = power(x, f), up = power(x, f * 2 ** (1 / 12)), down = power(x, f * 2 ** (-1 / 12));
      assert.ok(p > up * 8 && p > down * 8, `${p.toExponential(2)} vs ${up.toExponential(2)} / ${down.toExponential(2)}`);
    });
  }

  test(`the ${voice} voice starts and ends without a click and never clips`, () => {
    const x = renderVoice(voice, 330, SR);
    assert.ok(x.length >= SR * 0.4 && x.length <= SR * 2.5, `${x.length}`);
    let peak = 0; for (const v of x) { assert.ok(Number.isFinite(v)); peak = Math.max(peak, Math.abs(v)); }
    assert.ok(peak <= 1 && peak > 0.3, `peak ${peak}`);
    assert.ok(Math.abs(x[0]) < 0.02, `first ${x[0]}`);
    assert.ok(rms(x, x.length - 200, x.length) < 0.002, 'tail');
  });

  test(`the ${voice} voice dies away`, () => {
    const x = renderVoice(voice, 330, SR), tenth = Math.floor(x.length / 10);
    assert.ok(rms(x, x.length - tenth, x.length) < rms(x, 0, tenth) / 10);
  });
}

test('a voice renders the same every time, so a recording sounds like the room', () => {
  assert.deepEqual(renderVoice('string', 330, SR).slice(0, 500), renderVoice('string', 330, SR).slice(0, 500));
});

test('an unknown voice falls back to the string', () => {
  assert.deepEqual(renderVoice('kazoo', 330, SR).slice(0, 500), renderVoice('string', 330, SR).slice(0, 500));
});

// ---- the clip's own sound, dragged by the finger ----

const drag = (s, from, to, seconds, start = 0, fps = 30) => {
  const grains = [];
  for (let i = 0; i <= seconds * fps; i++) {
    const g = scrubStep(s, from + (to - from) * (i / (seconds * fps)), start + i / fps, 6);
    if (g) grains.push(g);
  }
  return grains;
};

test('a clip held still makes no sound', () => {
  const s = createScrub();
  assert.equal(drag(s, 1.2, 1.2, 1).length, 0);
});

test('dragging the clip forward at its own speed plays it at its own speed', () => {
  const grains = drag(createScrub(), 0, 1, 1);
  assert.ok(grains.length >= 14 && grains.length <= 30, `${grains.length} grains`);
  const steady = grains.slice(3);
  for (const g of steady) { assert.equal(g.reverse, false); assert.ok(Math.abs(g.rate - 1) < 0.1, `rate ${g.rate}`); }
  for (let i = 1; i < grains.length; i++) assert.ok(grains[i].offset > grains[i - 1].offset);
});

test('dragging the clip back plays it backwards', () => {
  const grains = drag(createScrub(), 2, 1, 1).slice(3);
  assert.ok(grains.length > 5);
  for (const g of grains) assert.equal(g.reverse, true);
});

test('a fast drag is sped up only so far, a slow one slowed down only so far', () => {
  for (const g of drag(createScrub(), 0, 5, 1).slice(3)) assert.ok(g.rate <= 2 && g.rate > 1.5, `fast ${g.rate}`);
  for (const g of drag(createScrub(), 1, 1.2, 1).slice(3)) assert.ok(g.rate >= 0.5 && g.rate < 0.6, `slow ${g.rate}`);
});

test('a slow drag is quieter than one at the clip\'s own speed', () => {
  const slow = drag(createScrub(), 1, 1.2, 1).slice(3), normal = drag(createScrub(), 1, 2, 1).slice(3);
  assert.ok(slow[0].gain < normal[0].gain);
  for (const g of [...slow, ...normal]) assert.ok(g.gain > 0 && g.gain <= 1);
});

test('grains overlap so the sound does not stutter', () => {
  const grains = drag(createScrub(), 0, 1, 1);
  const heard = (g) => g.duration / g.rate; // seconds a grain lasts once played at its rate
  for (const g of grains) assert.ok(heard(g) > 0.05 && heard(g) < 0.2, `${heard(g)}`);
  const gap = (grains.at(-1).when - grains[0].when) / (grains.length - 1);
  assert.ok(gap < heard(grains[0]), `gap ${gap}`);
});

test('on a slow phone the sound still follows the finger without gaps', () => {
  for (const fps of [5, 2]) {
    const grains = drag(createScrub(), 0, 1, 2, 0, fps);
    assert.ok(grains.length >= fps, `${fps} fps: ${grains.length} grains`);
    const heard = (g) => g.duration / g.rate;
    const gap = (grains.at(-1).when - grains[0].when) / (grains.length - 1);
    for (const g of grains.slice(2)) assert.ok(heard(g) >= gap && heard(g) <= 0.6, `${fps} fps: lasts ${heard(g)}, gap ${gap}`);
  }
});

test('a grain never reads outside the clip', () => {
  for (const g of [...drag(createScrub(), 0, 6, 1), ...drag(createScrub(), 6, 0, 1)]) {
    assert.ok(g.offset >= 0 && g.offset + g.duration <= 6 + 1e-9, JSON.stringify(g));
  }
});

test('after a pause the drag starts fresh instead of leaping', () => {
  const s = createScrub();
  drag(s, 0, 1, 1);
  const g = scrubStep(s, 1.05, 10, 6);
  assert.equal(g, null);
});

// ---- the stand-in for a clip without sound ----

const pull = (s, from, to, seconds, fps = 30) => {
  let out;
  for (let i = 0; i <= seconds * fps; i++) out = tensionStep(s, from + (to - from) * (i / (seconds * fps)), 2, 1 / fps);
  return out;
};

test('without clip sound, a still finger makes no stretching sound', () => {
  assert.ok(pull(createTension(), 1, 1, 1).gain < 0.01);
});

test('without clip sound, pulling stretches a sound that rises as it goes', () => {
  const s = createTension();
  const early = pull(s, 0, 0.5, 0.5), late = pull(s, 0.5, 1.8, 0.5);
  assert.ok(early.gain > 0.1 && late.gain > 0.1, `${early.gain} ${late.gain}`);
  assert.ok(late.freq > early.freq);
  assert.ok(late.gain <= 1);
});

test('the stretching sound fades when the finger stops', () => {
  const s = createTension();
  pull(s, 0, 1, 0.5);
  assert.ok(pull(s, 1, 1, 0.4).gain < 0.05);
});

test('the stretching sound survives a clip that reacts at once', () => {
  const out = tensionStep(createTension(), 0.05, 0, 1 / 30);
  assert.ok(Number.isFinite(out.gain) && Number.isFinite(out.freq));
});

// ---- the room ----

test('the room echo is stereo and dies away', () => {
  const [l, r] = impulseResponse(SR, 1.6);
  assert.equal(l.length, Math.round(SR * 1.6));
  assert.equal(r.length, l.length);
  assert.notDeepEqual(l.slice(0, 100), r.slice(0, 100));
  const tenth = Math.floor(l.length / 10);
  assert.ok(rms(l, l.length - tenth, l.length) < rms(l, 0, tenth) / 100);
});
