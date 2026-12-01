import test from 'node:test';
import assert from 'node:assert/strict';
import { orderCorners, cornerAnglesOk, quadArea, isCandidate, outlineSupport, pickFrames, cycleAt } from '../src/scan.js';

const rect = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const cand = (q, support = 0.95) => ({ quad: q, area: quadArea(q), support });

test('corners come out top left, top right, bottom right, bottom left whatever order they were found in', () => {
  const q = [[310, 40], [100, 60], [120, 300], [330, 280]];
  assert.deepEqual(orderCorners(q), [[100, 60], [310, 40], [330, 280], [120, 300]]);
  assert.deepEqual(orderCorners([[0, 10], [10, 10], [0, 0], [10, 0]]), [[0, 0], [10, 0], [10, 10], [0, 10]]);
});

test('a picture seen at an angle passes, a squashed diamond does not', () => {
  assert.ok(cornerAnglesOk(rect(0, 0, 100, 80)));
  assert.ok(cornerAnglesOk([[0, 0], [100, 8], [100, 92], [0, 100]]));
  assert.ok(!cornerAnglesOk([[0, 0], [100, 0], [160, 80], [60, 80]]));
});

test('quadArea of a 30 by 40 rectangle is 1200, whichever way round', () => {
  assert.equal(quadArea(rect(5, 5, 30, 40)), 1200);
  assert.equal(quadArea(rect(5, 5, 30, 40).reverse()), 1200);
});

test('a frame on a side wall, seen steeply, is a candidate only with the wider corner limit', () => {
  const deer = [[25, 156], [112, 208], [105, 350], [18, 322]];   // traced from a test video, 540 by 960
  assert.ok(!isCandidate(deer, 540, 960), 'its top left corner is about 64 degrees');
  assert.ok(isCandidate(deer, 540, 960, 0.6));
  assert.ok(!isCandidate([[0, 0], [300, 0], [500, 150], [200, 150]], 960, 720, 0.6), 'still not a diamond (37 degree corners)');
});

test('only frame-like shapes of a sensible size are candidates', () => {
  assert.ok(isCandidate(rect(100, 100, 120, 160), 960, 720));
  assert.ok(!isCandidate(rect(100, 100, 20, 20), 960, 720), 'too small');
  assert.ok(!isCandidate(rect(0, 0, 900, 700), 960, 720), 'most of the view');
  assert.ok(!isCandidate(rect(100, 100, 400, 40), 960, 720), 'a strip, not a frame');
  assert.ok(!isCandidate([[0, 0], [300, 0], [480, 240], [180, 240]], 960, 720), 'a diamond');
});

// an edge map with outlines drawn into it, two pixels thick like a dilated edge image
function edges(w, h, quads, sides = 4) {
  const e = new Uint8Array(w * h);
  for (const q of quads) for (let i = 0; i < sides; i++) {
    const [a, b] = [q[i], q[(i + 1) % 4]], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]));
    for (let k = 0; k <= n; k++) {
      const x = Math.round(a[0] + (b[0] - a[0]) * k / n), y = Math.round(a[1] + (b[1] - a[1]) * k / n);
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < w && Y < h) e[Y * w + X] = 255; }
    }
  }
  return e;
}

test('an outline that runs along real edges is fully supported', () => {
  const q = rect(50, 40, 120, 90);
  assert.ok(outlineSupport(edges(300, 200, [q]), 300, 200, q) > 0.97);
});

test('an outline off the edges is not supported', () => {
  assert.ok(outlineSupport(edges(300, 200, [rect(50, 40, 120, 90)]), 300, 200, rect(70, 60, 120, 90)) < 0.3);
});

test('an outline with only two of its sides on edges is half supported', () => {
  const q = rect(50, 40, 120, 90), s = outlineSupport(edges(300, 200, [q], 2), 300, 200, q);
  assert.ok(s > 0.4 && s < 0.65, `${s}`);
});

test('an outline partly outside the view counts only what can be seen', () => {
  const q = rect(250, 40, 120, 90);
  assert.ok(outlineSupport(edges(300, 200, [q]), 300, 200, q) > 0.97);
});

test('of a frame and the picture inside it, the picture is chosen', () => {
  const outer = cand(rect(100, 100, 200, 260)), inner = cand(rect(115, 115, 170, 230));
  assert.deepEqual(pickFrames([outer, inner]), [inner]);
});

test('two frames side by side are both chosen', () => {
  const a = cand(rect(100, 100, 200, 260)), b = cand(rect(350, 100, 180, 140));
  assert.equal(pickFrames([a, b]).length, 2);
});

test('a small square inside a picture is part of it, not a frame of its own', () => {
  const map = cand(rect(100, 100, 300, 200)), cell = cand(rect(150, 150, 60, 50));
  assert.deepEqual(pickFrames([map, cell]), [map]);
});

test('the same frame found twice a few pixels apart is chosen once', () => {
  assert.equal(pickFrames([cand(rect(100, 100, 200, 260)), cand(rect(102, 99, 199, 262)), cand(rect(99, 101, 201, 259), 0.9)]).length, 1);
});

test('of nested outlines the one sitting better on its edges wins', () => {
  const crisp = cand(rect(100, 100, 200, 260), 0.99), loose = cand(rect(110, 112, 180, 236), 0.86);
  assert.deepEqual(pickFrames([crisp, loose]), [crisp]);
});

test('a tap on a missed frame adds the smallest outline around the finger', () => {
  const big = cand(rect(100, 100, 300, 300)), small = cand(rect(150, 150, 100, 120));
  assert.deepEqual(cycleAt([big, small], [], 200, 200), [small]);
});

test('a tap on a chosen frame moves to the next outline out, then to none', () => {
  const big = cand(rect(100, 100, 300, 300)), small = cand(rect(150, 150, 100, 120)), other = cand(rect(500, 100, 80, 80));
  let chosen = [small, other];
  chosen = cycleAt([big, small, other], chosen, 200, 200);
  assert.deepEqual(chosen, [other, big]);
  chosen = cycleAt([big, small, other], chosen, 200, 200);
  assert.deepEqual(chosen, [other]);
});

test('a tap where no outline was found changes nothing', () => {
  const a = cand(rect(100, 100, 100, 100));
  assert.deepEqual(cycleAt([a], [a], 600, 600), [a]);
});

test('moving out to an outline that is already chosen just lets go of the inner one', () => {
  const map = cand(rect(100, 100, 300, 200)), left = cand(rect(110, 110, 100, 100)), right = cand(rect(250, 110, 100, 100));
  assert.deepEqual(cycleAt([map, left, right], [left, map], 150, 150), [map]);
});

test('an outline traced twice is stepped over, so every tap shows a change', () => {
  const small = cand(rect(150, 150, 100, 120)), twin = cand(rect(150, 150, 100, 120)), near = cand(rect(149, 151, 101, 119)), big = cand(rect(100, 100, 300, 300));
  const cands = [small, twin, near, big];
  assert.deepEqual(cycleAt(cands, [small], 200, 200), [big]);
  assert.deepEqual(cycleAt(cands, [twin], 200, 200), [big]);
});
