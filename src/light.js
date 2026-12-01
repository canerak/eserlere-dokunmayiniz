// How the room's light changes a picture: camera ≈ gain × reference + offset, per colour channel.

function leastSquares(xs, ys) {
  const n = xs.length;
  let mx = 0, my = 0;
  for (let i = 0; i < n; i++) { mx += xs[i]; my += ys[i]; }
  mx /= n; my /= n;
  let sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; }
  if (sxx < 1e-9) return null;
  const a = sxy / sxx;
  return [a, my - a * mx];
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * Fit gain and offset between reference values `xs` and camera values `ys` (both 0..1).
 * Samples far from the first fit (a hand, a glare) are dropped and the fit is repeated.
 * Returns [1, 0] when there is not enough to go on.
 */
export function fitGainOffset(xs, ys) {
  if (xs.length < 8) return [1, 0];
  let fit = leastSquares(xs, ys);
  if (!fit) return [1, 0];
  const res = xs.map((x, i) => ys[i] - (fit[0] * x + fit[1]));
  const sd = Math.sqrt(res.reduce((s, r) => s + r * r, 0) / res.length);
  if (sd > 1e-6) {
    const kx = [], ky = [];
    res.forEach((r, i) => { if (Math.abs(r) < 2 * sd) { kx.push(xs[i]); ky.push(ys[i]); } });
    if (kx.length >= 8) fit = leastSquares(kx, ky) || fit;
  }
  return [clamp(fit[0], 0.3, 2), clamp(fit[1], -0.5, 0.5)];
}
