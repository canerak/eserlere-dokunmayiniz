// Deciding where the frames are: when a sighting is trusted, how often to look again, and which outline traced on
// the wall holds which picture. Pure: the sightings and outlines themselves come from OpenCV (finder.js, scanner.js).

/** How the search runs: quick looks at first, slower ones after that, and none once it has had its chance. */
export const SEARCH = {
  early: 1500,        // ms between looks for the first few
  earlyLooks: 6,
  late: 4000,         // ms between looks after that
  giveUp: 60000,      // ms of looking before frames still missing are left to the "Yeniden bul" button
  outlineAfter: 3,    // looks by picture before a missing frame may also be placed on a traced outline
};

/** Milliseconds until the next look, or null to stop: `looks` taken so far, `elapsed` ms since looking began. */
export function nextLook(looks, elapsed, s = SEARCH) {
  if (elapsed > s.giveUp) return null;
  return looks < s.earlyLooks ? s.early : s.late;
}

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Two sightings of a frame agree when every corner is within `tol` of the frame's diagonal of the other's. */
export function sameQuad(a, b, tol = 0.05) {
  if (!a || !b) return false;
  const diag = Math.max(dist(a[0], a[2]), dist(a[1], a[3]));
  return a.every((p, i) => dist(p, b[i]) <= tol * diag);
}

/**
 * A frame is locked in place once two sightings agree, so a single stray match never sticks.
 * Returns whether to lock now and the sighting to remember for next time.
 */
export function confirm(pending, quad) {
  if (sameQuad(pending, quad)) return { lock: true, pending: null };
  return { lock: false, pending: quad };
}

// ---------- telling pictures apart by their pattern ----------
// Colour is left out on purpose: the camera's white balance and exposure shift it from one moment to the next,
// while the arrangement of light and dark, and of edges, stays put.

/** Thumbnail size for a picture `aspect` (height over width) tall: 24 by 32, turned for a landscape picture. */
export function thumbSize(aspect) {
  return aspect >= 1 ? [24, 32] : [32, 24];
}

function standardise(v) {
  let m = 0;
  for (const x of v) m += x;
  m /= v.length;
  let s = 0;
  for (let i = 0; i < v.length; i++) { v[i] -= m; s += v[i] * v[i]; }
  s = Math.sqrt(s / v.length) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= s;
  return v;
}

function shrink(src, w, h, tw, th) {
  const out = new Float32Array(tw * th), fx = w / tw, fy = h / th;
  for (let j = 0; j < th; j++) {
    for (let i = 0; i < tw; i++) {
      let s = 0, n = 0;
      for (let y = Math.floor(j * fy); y < Math.floor((j + 1) * fy); y++) {
        for (let x = Math.floor(i * fx); x < Math.floor((i + 1) * fx); x++) { s += src[y * w + x]; n++; }
      }
      out[j * tw + i] = n ? s / n : 0;
    }
  }
  return out;
}

/** Grey levels (0..255, length w*h) from RGBA pixels. */
export function toGray(rgba, w, h) {
  const g = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) g[i] = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
  return g;
}

/**
 * The pattern of a picture given as a grey image `w` by `h` (best four times the thumbnail size):
 * its tones and its edges, each shrunk to `tw` by `th` and evened out to mean 0, spread 1.
 */
export function pattern(gray, w, h, tw, th) {
  const edge = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const p = (dy, dx) => gray[(y + dy) * w + x + dx];
      const gx = p(-1, 1) + 2 * p(0, 1) + p(1, 1) - p(-1, -1) - 2 * p(0, -1) - p(1, -1);
      const gy = p(1, -1) + 2 * p(1, 0) + p(1, 1) - p(-1, -1) - 2 * p(-1, 0) - p(-1, 1);
      edge[y * w + x] = Math.hypot(gx, gy);
    }
  }
  return { tone: standardise(shrink(gray, w, h, tw, th)), edge: standardise(shrink(edge, w, h, tw, th)) };
}

const corr = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s / a.length; };

/** How alike two patterns of the same size are: 1 the same, around 0 unrelated. */
export function likeness(a, b) {
  return 0.5 * corr(a.tone, b.tone) + 0.5 * corr(a.edge, b.edge);
}

/**
 * Which outline holds which picture, from `scores[frame][outline]`. A frame takes an outline only when that outline
 * scores at least `min`, beats every other outline for that frame by `margin`, and fits no other frame nearly as well.
 * Returns, per frame, the outline's index or -1.
 */
export function assignOutlines(scores, { min = 0.5, margin = 0.2 } = {}) {
  return scores.map((row, f) => {
    if (!row.length) return -1;
    const order = row.map((s, o) => [s, o]).sort((a, b) => b[0] - a[0]);
    const [best, o] = order[0], second = order.length > 1 ? order[1][0] : -Infinity;
    if (best < min || best - second < margin) return -1;
    const rival = Math.max(-Infinity, ...scores.filter((_, g) => g !== f).map((r) => r[o]));
    return best - rival >= margin ? o : -1;
  });
}

/** Do two outlines cover the same spot, the middle of either lying inside the other? Keeps found frames out of the outlines. */
export function overlaps(a, b) {
  const inside = (q, [x, y]) => {
    let sign = 0;
    for (let i = 0; i < 4; i++) {
      const p = q[i], r = q[(i + 1) % 4], c = (r[0] - p[0]) * (y - p[1]) - (r[1] - p[1]) * (x - p[0]);
      if (c === 0) continue;
      if (!sign) sign = Math.sign(c); else if (Math.sign(c) !== sign) return false;
    }
    return true;
  };
  const mid = (q) => [q.reduce((s, p) => s + p[0], 0) / 4, q.reduce((s, p) => s + p[1], 0) / 4];
  return inside(a, mid(b)) || inside(b, mid(a));
}
