import test from 'node:test';
import assert from 'node:assert/strict';
import { apply, mul, inv, isValidQuad } from '../src/homography.js';

const H = [1.2, 0.1, 30, -0.05, 0.9, 12, 0.0004, -0.0002, 1];
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('apply maps a point through the matrix and returns the divisor', () => {
  const [x, y, w] = apply([2, 0, 5, 0, 3, 7, 0, 0, 1], 10, 20);
  assert.deepEqual([x, y, w], [25, 67, 1]);
});

test('inv undoes apply', () => {
  const [x, y] = apply(H, 40, 55);
  const [u, v] = apply(inv(H), x, y);
  near(u, 40); near(v, 55);
});

test('mul composes so that mul(a, b) applies b first', () => {
  const S = [2, 0, 0, 0, 2, 0, 0, 0, 1], T = [1, 0, 5, 0, 1, 0, 0, 0, 1];
  assert.deepEqual(apply(mul(T, S), 1, 1).slice(0, 2), [7, 2]);
});

const sq = (x0, y0, s) => [[x0, y0, 1], [x0 + s, y0, 1], [x0 + s, y0 + s, 1], [x0, y0 + s, 1]];

test('a plain square inside the image is a valid quad', () => {
  assert.equal(isValidQuad(sq(100, 100, 200), 1280, 720), true);
});

test('a self-crossing quad is rejected', () => {
  const q = sq(100, 100, 200); [q[1], q[2]] = [q[2], q[1]];
  assert.equal(isValidQuad(q, 1280, 720), false);
});

test('a quad smaller than 0.2% of the image is rejected', () => {
  assert.equal(isValidQuad(sq(10, 10, 20), 1280, 720), false);
});

test('a corner behind the camera or not finite is rejected', () => {
  const behind = sq(100, 100, 200); behind[2][2] = -1;
  const nan = sq(100, 100, 200); nan[0][0] = NaN;
  assert.equal(isValidQuad(behind, 1280, 720), false);
  assert.equal(isValidQuad(nan, 1280, 720), false);
});
