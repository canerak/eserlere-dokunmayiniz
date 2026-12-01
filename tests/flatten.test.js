import test from 'node:test';
import assert from 'node:assert/strict';
import { apply, squareToQuad } from '../src/homography.js';
import { quadAspect, parseAspect, outputSize, flatten, hotspotSettings, safeName, wallColour, spillArea } from '../src/flatten.js';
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

// a 40 by 40 photo: grey wall, a red 20 by 20 picture in the middle
function wallPhoto() {
  const w = 40, h = 40, px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, inside = x >= 10 && x < 30 && y >= 10 && y < 30;
    px.set(inside ? [220, 30, 30, 255] : [200, 200, 190, 255], i);
  }
  return px;
}
const quad20 = [[10, 10], [30, 10], [30, 30], [10, 30]];
const at = (px, w, x, y) => Array.from(px.slice((y * w + x) * 4, (y * w + x) * 4 + 3));

test('a wider area takes the wall around the picture too, with the picture where the margins say', () => {
  const out = flatten(wallPhoto(), 40, 40, quad20, 40, 20, { area: spillArea({ left: 0.5, right: 0.5 }) });
  assert.deepEqual(at(out, 40, 20, 10), [220, 30, 30], 'the middle is the picture');
  assert.deepEqual(at(out, 40, 2, 10), [200, 200, 190], 'the left margin is wall');
  assert.deepEqual(at(out, 40, 37, 10), [200, 200, 190], 'and so is the right one');
});

test('past the edge of the photo the wall colour fills in, instead of the edge being stretched', () => {
  const photo = wallPhoto();
  for (let y = 0; y < 40; y++) photo.set([0, 0, 255, 255], (y * 40 + 39) * 4);   // a blue line along the right edge
  const area = spillArea({ right: 2 }), fill = [200, 200, 190];
  const stretched = flatten(photo, 40, 40, quad20, 60, 20, { area });
  const filled = flatten(photo, 40, 40, quad20, 60, 20, { area, fill });
  assert.deepEqual(at(stretched, 60, 59, 10), [0, 0, 255]);
  assert.deepEqual(at(filled, 60, 59, 10), [200, 200, 190]);
});

test('the wall colour comes from the edge of the photo, not the picture in it', () => {
  assert.deepEqual(wallColour(wallPhoto(), 40, 40), [200, 200, 190]);
});

test('with the corners, the wall colour comes from around the frame, not from whatever is at the edge of the photo', () => {
  // 100 by 100: brown furniture along the photo's edge, white wall around a 40 by 40 picture with a dark frame
  const w = 100, px = new Uint8ClampedArray(w * w * 4);
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
    const edge = x < 12 || x >= 88 || y < 12 || y >= 88, frame = x >= 27 && x < 73 && y >= 27 && y < 73, pic = x >= 30 && x < 70 && y >= 30 && y < 70;
    px.set(pic ? [220, 30, 30, 255] : frame ? [40, 30, 20, 255] : edge ? [120, 70, 30, 255] : [235, 232, 225, 255], (y * w + x) * 4);
  }
  assert.deepEqual(wallColour(px, w, w, [[30, 30], [70, 30], [70, 70], [30, 70]]), [235, 232, 225]);
  assert.deepEqual(wallColour(px, w, w), [120, 70, 30], 'without the corners only the edge is known');
});

test('without a spill the area is the picture itself', () => {
  assert.deepEqual(spillArea(null), [0, 0, 1, 1]);
  assert.deepEqual(spillArea({ left: 0.2, top: 0, right: 0, bottom: 1 }), [-0.2, 0, 1, 2]);
});
