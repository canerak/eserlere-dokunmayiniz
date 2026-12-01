import test from 'node:test';
import assert from 'node:assert/strict';
import { rasterizeQuads, filterArtworkBlobs } from '../src/personmask.js';

const W = 40, H = 30;
const blank = () => new Float32Array(W * H);
const fill = (m, x0, y0, x1, y1, v = 1) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m[y * W + x] = v; return m; };
const frame = [[0.25, 0.2], [0.5, 0.2], [0.5, 0.6], [0.25, 0.6]];   // pixels x 10..20, y 6..18
const sum = (a) => a.reduce((s, v) => s + v, 0);

test('rasterizeQuads marks the inside of each frame with its number', () => {
  const map = rasterizeQuads([frame], W, H, 0);
  assert.equal(map[12 * W + 15], 1);
  assert.equal(map[2 * W + 2], 0);
  assert.equal(map[12 * W + 30], 0);
});

test('a person-shaped blob that sits wholly inside a frame is part of the artwork', () => {
  const out = filterArtworkBlobs(fill(blank(), 12, 8, 18, 16), W, H, rasterizeQuads([frame], W, H));
  assert.equal(sum(out), 0);
});

test('a person standing in front of a frame stays masked, inside the frame too', () => {
  const person = fill(blank(), 14, 10, 26, 30);          // overlaps the frame and runs out of it
  const out = filterArtworkBlobs(person, W, H, rasterizeQuads([frame], W, H));
  assert.equal(out[12 * W + 16], 255, 'inside the frame');
  assert.equal(out[25 * W + 22], 255, 'outside the frame');
});

test('the same still person is masked on every call: nothing is learned over time', () => {
  const person = fill(blank(), 14, 10, 26, 30), map = rasterizeQuads([frame], W, H);
  let out;
  for (let i = 0; i < 50; i++) out = filterArtworkBlobs(person, W, H, map);
  assert.equal(out[12 * W + 16], 255);
});

test('artwork and a real person are told apart in the same image', () => {
  const m = fill(fill(blank(), 12, 8, 18, 16), 28, 5, 38, 30);
  const out = filterArtworkBlobs(m, W, H, rasterizeQuads([frame], W, H));
  assert.equal(out[12 * W + 15], 0);
  assert.equal(out[20 * W + 33], 255);
});

test('the rim of a real person fades out instead of cutting hard', () => {
  const m = fill(fill(blank(), 27, 4, 39, 30, 0.5), 28, 5, 38, 30);      // solid body with a one-cell weak rim
  const out = filterArtworkBlobs(m, W, H, rasterizeQuads([frame], W, H));
  assert.equal(out[20 * W + 33], 255);
  assert.ok(out[20 * W + 27] > 60 && out[20 * W + 27] < 200, `rim ${out[20 * W + 27]}`);
});

test('a hand reaching to a portrait does not pull the weakly detected portrait into the mask', () => {
  const m = blank();
  fill(m, 11, 7, 19, 13, 0.45);        // the portrait's face: weak, inside the frame
  fill(m, 14, 13, 17, 30, 1);          // an arm coming up from below, touching it
  const out = filterArtworkBlobs(m, W, H, rasterizeQuads([frame], W, H));
  assert.equal(out[25 * W + 15], 255, 'the arm is masked');
  assert.equal(out[8 * W + 12], 0, 'the far side of the face is not');
});

test('a weak blob with no solid core is not a person', () => {
  const out = filterArtworkBlobs(fill(blank(), 28, 5, 38, 30, 0.5), W, H, rasterizeQuads([frame], W, H));
  assert.equal(sum(out), 0);
});
