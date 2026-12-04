// Finding frames on a wall without photos of them: which outlines found in the camera image look like frames,
// which one to keep when outlines are nested (frame, mat, picture), and how a tap corrects the choice.
// Pure: the outlines themselves are traced with OpenCV in scanner.js.

const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

/** Four corners in the order the rest of the app uses: top left, top right, bottom right, bottom left. */
export function orderCorners(pts) {
  const by = (f) => pts.reduce((best, p) => (f(p) < f(best) ? p : best));
  return [by((p) => p[0] + p[1]), by((p) => p[1] - p[0]), by((p) => -(p[0] + p[1])), by((p) => p[0] - p[1])].map((p) => [p[0], p[1]]);
}

/** Every corner between about 66 and 114 degrees: a rectangle seen at an angle, not a diamond. */
export function cornerAnglesOk(q, maxCos = 0.4) {
  for (let i = 0; i < 4; i++) {
    const a = q[(i + 3) % 4], b = q[i], c = q[(i + 1) % 4];
    const v1 = [a[0] - b[0], a[1] - b[1]], v2 = [c[0] - b[0], c[1] - b[1]];
    const cos = (v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(...v1) * Math.hypot(...v2) || 1);
    if (Math.abs(cos) > maxCos) return false;
  }
  return true;
}

export function quadArea(q) {
  let s = 0;
  for (let i = 0; i < 4; i++) { const [x1, y1] = q[i], [x2, y2] = q[(i + 1) % 4]; s += x1 * y2 - x2 * y1; }
  return Math.abs(s) / 2;
}

/**
 * A shape worth considering: frame-like corners, not a strip, between 0.4% and half of the view.
 * `maxCos` 0.6 lets corners down to about 53 degrees through, for a frame on a side wall seen steeply.
 */
export function isCandidate(q, w, h, maxCos = 0.4) {
  const a = quadArea(q);
  if (a < 0.004 * w * h || a > 0.5 * w * h || !cornerAnglesOk(q, maxCos)) return false;
  const xs = q.map((p) => p[0]), ys = q.map((p) => p[1]);
  const bw = Math.max(...xs) - Math.min(...xs), bh = Math.max(...ys) - Math.min(...ys);
  return bw / bh <= 4 && bh / bw <= 4;
}

/** Share of the outline (inside the view) that runs along an edge in `edges` (w by h, nonzero = edge). */
export function outlineSupport(edges, w, h, q) {
  let on = 0, n = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], steps = Math.max(2, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2));
    for (let k = 0; k < steps; k++) {
      const x = Math.round(a[0] + ((b[0] - a[0]) * k) / steps), y = Math.round(a[1] + ((b[1] - a[1]) * k) / steps);
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      n++;
      if (edges[y * w + x]) on++;
    }
  }
  return n ? on / n : 0;
}

export function pointInQuad(q, x, y) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const c = cross(q[i], q[(i + 1) % 4], [x, y]);
    if (c === 0) continue;
    if (sign === 0) sign = Math.sign(c);
    else if (Math.sign(c) !== sign) return false;
  }
  return true;
}

// inner lies within outer, allowing a few percent of slack for outlines traced twice
function within(outer, inner) {
  const tol = 0.03 * Math.sqrt(outer.area), c = outer.quad;
  return inner.quad.every(([x, y]) => {
    for (let i = 0; i < 4; i++) {
      const a = c[i], b = c[(i + 1) % 4], len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      if (Math.sign(cross(a, b, c[(i + 2) % 4])) * cross(a, b, [x, y]) / len < -tol) return false;
    }
    return true;
  });
}

/**
 * From outlines `{quad, area, support}`, one per frame: nested outlines of similar size (frame, mat, picture) are
 * one frame, of which the one sitting best on its edges is kept, the inner one when they are equally good;
 * a much smaller outline inside a frame is part of its picture and is left out.
 */
export function pickFrames(cands) {
  const groups = [];
  for (const c of [...cands].sort((a, b) => b.area - a.area)) {
    const home = groups.find((g) => within(g[0], c));
    if (!home) groups.push([c]);
    else if (c.area >= 0.45 * home[0].area) home.push(c);
  }
  return groups.map((g) => {
    const best = Math.max(...g.map((c) => c.support));
    const strong = g.filter((c) => c.support >= best - 0.03);
    return strong.reduce((a, b) => (b.area < a.area ? b : a), strong[0]);
  });
}

/**
 * A tap at (x, y) corrects the choice: where nothing is chosen it adds the smallest outline around the finger;
 * on a chosen one it moves to the next outline out, and past the last one lets go.
 */
export function cycleAt(cands, chosen, x, y) {
  const around = cands.filter((c) => pointInQuad(c.quad, x, y)).sort((a, b) => a.area - b.area);
  if (!around.length) return chosen;
  const current = around.find((c) => chosen.includes(c));
  if (!current) return [...chosen, around[0]];
  // the next outline out is one that is clearly bigger: the same outline traced twice would look like no change
  const rest = chosen.filter((c) => c !== current), next = around.find((c) => c.area > current.area * 1.08);
  return !next || rest.includes(next) ? rest : [...rest, next];
}
