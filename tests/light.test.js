import test from 'node:test';
import assert from 'node:assert/strict';
import { fitGainOffset } from '../src/light.js';

const lin = (n, a, b) => { const xs = [], ys = []; for (let i = 0; i < n; i++) { const x = i / (n - 1); xs.push(x); ys.push(a * x + b); } return [xs, ys]; };

test('recovers gain and offset from clean samples', () => {
  const [a, b] = fitGainOffset(...lin(200, 0.8, 0.1));
  assert.ok(Math.abs(a - 0.8) < 1e-6 && Math.abs(b - 0.1) < 1e-6);
});

test('ignores a tenth of the samples being a hand over the frame', () => {
  const [xs, ys] = lin(300, 0.7, 0.15);
  for (let i = 0; i < 30; i++) ys[i * 10] = 0.85;
  const [a, b] = fitGainOffset(xs, ys);
  assert.ok(Math.abs(a - 0.7) < 0.03, `gain ${a}`);
  assert.ok(Math.abs(b - 0.15) < 0.03, `offset ${b}`);
});

test('falls back to no change when there is too little to fit', () => {
  assert.deepEqual(fitGainOffset([0.5, 0.5], [0.2, 0.2]), [1, 0]);
  assert.deepEqual(fitGainOffset([], []), [1, 0]);
});

test('keeps the result within sane bounds', () => {
  const [a, b] = fitGainOffset(...lin(100, 9, -3));
  assert.ok(a <= 2 && a >= 0.3 && b >= -0.5 && b <= 0.5);
});
