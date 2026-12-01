import test from 'node:test';
import assert from 'node:assert/strict';
import { SEARCH, nextLook, sameQuad, confirm, thumbSize, toGray, pattern, likeness, assignOutlines, overlaps } from '../src/locate.js';

const rect = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];

test('looks come quickly at first, then less often, and stop after the give-up time', () => {
  assert.equal(nextLook(0, 0), SEARCH.early);
  assert.equal(nextLook(SEARCH.earlyLooks - 1, 5000), SEARCH.early);
  assert.equal(nextLook(SEARCH.earlyLooks, 9000), SEARCH.late);
  assert.equal(nextLook(30, SEARCH.giveUp + 1), null);
});

test('two sightings agree when every corner is within a few percent of the frame size', () => {
  const a = rect(100, 100, 120, 160);
  assert.ok(sameQuad(a, a.map(([x, y]) => [x + 4, y - 3])));
  assert.ok(!sameQuad(a, a.map(([x, y]) => [x + 30, y])), 'moved by a quarter of its width');
  assert.ok(!sameQuad(a, [a[0], a[1], [a[2][0] + 40, a[2][1]], a[3]]), 'one corner far off');
  assert.ok(!sameQuad(null, a));
});

test('a frame locks only on the second agreeing sighting; a different one starts over', () => {
  const a = rect(50, 60, 100, 140), b = rect(300, 60, 100, 140);
  let s = confirm(null, a);
  assert.deepEqual([s.lock, s.pending], [false, a]);
  s = confirm(s.pending, b);
  assert.deepEqual([s.lock, s.pending], [false, b], 'a stray sighting replaces the first, it does not lock');
  s = confirm(s.pending, b.map(([x, y]) => [x + 2, y + 1]));
  assert.deepEqual([s.lock, s.pending], [true, null]);
});

test('thumbnails are upright for a tall picture and turned for a wide one', () => {
  assert.deepEqual(thumbSize(1.45), [24, 32]);
  assert.deepEqual(thumbSize(1), [24, 32]);
  assert.deepEqual(thumbSize(0.73), [32, 24]);
});

// a grey test picture: a bright figure on a dark ground, with some texture
function picture(w, h, { gain = 1, offset = 0, shift = 0 } = {}) {
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const X = x - shift, figure = (X - w * 0.45) ** 2 / (w * 0.18) ** 2 + (y - h * 0.4) ** 2 / (h * 0.3) ** 2 < 1;
      const v = (figure ? 190 : 30) + 25 * Math.sin(X * 0.7) * Math.sin(y * 0.5);
      const i = (y * w + x) * 4;
      rgba[i] = rgba[i + 1] = rgba[i + 2] = v * gain + offset; rgba[i + 3] = 255;
    }
  }
  return rgba;
}
const patternOf = (rgba, w, h) => pattern(toGray(rgba, w, h), w, h, w / 4, h / 4);

test('a picture is alike to itself under other light, and not to a different arrangement', () => {
  const w = 96, h = 128, base = patternOf(picture(w, h), w, h);
  assert.ok(likeness(base, base) > 0.99);
  assert.ok(likeness(base, patternOf(picture(w, h, { gain: 0.6, offset: 40 }), w, h)) > 0.95, 'darker, flatter exposure');
  assert.ok(likeness(base, patternOf(picture(w, h, { shift: 40 }), w, h)) < 0.5, 'figure moved across');
});

test('an outline goes to the picture it clearly looks like', () => {
  // two missing frames, three outlines on the wall
  const scores = [[0.82, 0.25, 0.30], [0.20, 0.31, 0.76]];
  assert.deepEqual(assignOutlines(scores), [0, 2]);
});

test('no outline is given when the best is weak, not clearly ahead, or fits another picture as well', () => {
  assert.deepEqual(assignOutlines([[0.45, 0.10]]), [-1], 'below the minimum');
  assert.deepEqual(assignOutlines([[0.70, 0.60]]), [-1], 'a second outline nearly as good');
  assert.deepEqual(assignOutlines([[0.75, 0.20], [0.70, 0.10]]), [-1, -1], 'two pictures want the same outline');
  assert.deepEqual(assignOutlines([[]]), [-1], 'no outlines at all');
});

test('two pictures are never given the same outline', () => {
  const scores = [[0.9, 0.1], [0.65, 0.1]];
  const pick = assignOutlines(scores).filter((o) => o >= 0);
  assert.equal(new Set(pick).size, pick.length);
});

test('outlines over a frame already found are recognised as the same spot', () => {
  const frame = rect(100, 100, 100, 140);
  assert.ok(overlaps(frame, rect(110, 110, 80, 120)), 'the picture inside the frame');
  assert.ok(overlaps(frame, rect(90, 90, 120, 160)), 'the moulding around it');
  assert.ok(!overlaps(frame, rect(300, 100, 100, 140)), 'the next frame along');
});
