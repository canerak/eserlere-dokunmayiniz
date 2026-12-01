import test from 'node:test';
import assert from 'node:assert/strict';
import { apply, squareToQuad } from '../src/homography.js';
import { quadAspect, parseAspect, outputSize, flatten, hotspotSettings, safeName } from '../src/flatten.js';
import { normalizeSettings } from '../src/pack.js';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('squareToQuad sends the corners of the unit square to the four picked corners', () => {
  const quad = [[120, 80], [610, 130], [570, 720], [90, 660]];
  const h = squareToQuad(quad);
  const unit = [[0, 0], [1, 0], [1, 1], [0, 1]];
  unit.forEach(([u, v], i) => {
    const [x, y] = apply(h, u, v);
    near(x, quad[i][0]); near(y, quad[i][1]);
  });
});

test('squareToQuad of an upright rectangle maps the middle to the middle', () => {
  const [x, y] = apply(squareToQuad([[100, 50], [400, 50], [400, 450], [100, 450]]), 0.5, 0.5);
  near(x, 250); near(y, 250);
});

test('quadAspect of a 300 by 400 rectangle is 0.75', () => {
  near(quadAspect([[0, 0], [300, 0], [300, 400], [0, 400]]), 0.75);
});

test('quadAspect averages opposite sides when the picture was shot at an angle', () => {
  near(quadAspect([[20, 0], [300, 0], [320, 400], [0, 400]]), 300 / ((Math.hypot(20, 400) + Math.hypot(20, 400)) / 2));
});

test('parseAspect reads the forms people type for a size', () => {
  near(parseAspect('30x40'), 0.75);
  near(parseAspect('3:4'), 0.75);
  near(parseAspect(' 50 × 70 cm'), 50 / 70);
  near(parseAspect('29,7x42'), 29.7 / 42);
  near(parseAspect('0.8'), 0.8);
});

test('parseAspect returns null for anything that is not a usable size', () => {
  for (const v of ['', 'abc', '0x40', '30x0', '-3:4', '900', null, undefined]) assert.equal(parseAspect(v), null, String(v));
});

test('outputSize keeps the shape with the long side at 1024', () => {
  assert.deepEqual(outputSize(0.75), [768, 1024]);
  assert.deepEqual(outputSize(1.5), [1024, 683]);
  assert.deepEqual(outputSize(1), [1024, 1024]);
});

test('outputSize falls back to a square for a shape that makes no sense', () => {
  assert.deepEqual(outputSize(NaN), [1024, 1024]);
  assert.deepEqual(outputSize(0), [1024, 1024]);
});

// an 8x8 picture: left half red, right half blue, top row brightened in green so "up" can be told apart
function source() {
  const w = 8, h = 8, d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    d[i] = x < 4 ? 255 : 0; d[i + 1] = y < 4 ? 200 : 0; d[i + 2] = x < 4 ? 0 : 255; d[i + 3] = 255;
  }
  return { w, h, d };
}
const px = (out, ow, x, y) => [...out.slice((y * ow + x) * 4, (y * ow + x) * 4 + 4)];

test('flatten pulls the picked area out as an upright picture', () => {
  const s = source();
  const out = flatten(s.d, s.w, s.h, [[0, 0], [8, 0], [8, 8], [0, 8]], 4, 4);
  assert.equal(out.length, 4 * 4 * 4);
  assert.deepEqual(px(out, 4, 0, 0), [255, 200, 0, 255]);
  assert.deepEqual(px(out, 4, 3, 0), [0, 200, 255, 255]);
  assert.deepEqual(px(out, 4, 0, 3), [255, 0, 0, 255]);
  assert.deepEqual(px(out, 4, 3, 3), [0, 0, 255, 255]);
});

test('flatten keeps only what is inside the picked corners', () => {
  const s = source();
  const out = flatten(s.d, s.w, s.h, [[4, 0], [8, 0], [8, 4], [4, 4]], 2, 2);
  for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) assert.deepEqual(px(out, 2, x, y), [0, 200, 255, 255]);
});

test('flatten turns a picture that hangs sideways the right way up', () => {
  const s = source();
  // corners picked starting from the source's top right: the output's top edge runs down the source's right side
  const out = flatten(s.d, s.w, s.h, [[8, 0], [8, 8], [0, 8], [0, 0]], 4, 4);
  assert.deepEqual(px(out, 4, 0, 0), [0, 200, 255, 255]);
  assert.deepEqual(px(out, 4, 3, 0), [0, 0, 255, 255]);
  assert.deepEqual(px(out, 4, 0, 3), [255, 200, 0, 255]);
});

test('flatten does not read outside the photo when a corner sits on its edge', () => {
  const s = source();
  const out = flatten(s.d, s.w, s.h, [[-2, -2], [10, -2], [10, 10], [-2, 10]], 3, 3);
  for (let i = 0; i < out.length; i++) assert.ok(Number.isFinite(out[i]));
  assert.deepEqual(px(out, 3, 0, 0), [255, 200, 0, 255]);
});

test('hotspotSettings writes values the app reads back unchanged', () => {
  const file = hotspotSettings({ x: 0.31234567, y: 0.6654321, r0: 0.08, r1: 0.21, reach: 0.55 });
  assert.deepEqual(file, { hotspot: { x: 0.312, y: 0.665, r0: 0.08, r1: 0.21, reach: 0.55 } });
  const { hs } = normalizeSettings(file, 5);
  assert.deepEqual(hs, file.hotspot);
});

test('hotspotSettings keeps the three circles in order', () => {
  const { hotspot } = hotspotSettings({ x: 2, y: -1, r0: 0.2, r1: 0.1, reach: 0.15 });
  assert.equal(hotspot.x, 1); assert.equal(hotspot.y, 0);
  assert.ok(hotspot.r1 >= hotspot.r0);
  assert.ok(hotspot.reach > hotspot.r1);
});

test('safeName makes a file name that pairs with the clip', () => {
  assert.equal(safeName('Çiçi Balon (son).JPG'), 'cici-balon-son');
  assert.equal(safeName('IMG_4821.heic'), 'img-4821');
  assert.equal(safeName('  '), 'cerceve');
  assert.equal(safeName('İstanbul Haritası'), 'istanbul-haritasi');
});
