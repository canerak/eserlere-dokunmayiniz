// The person mask keeps a real body in front of the clip. A portrait in a frame also looks like a person to the
// segmenter, so anything "person" that sits wholly inside one frame is treated as part of the artwork and dropped.
// Nothing is learned over time: the same image always gives the same mask.

/**
 * Paint each frame's area with its number (1, 2, …) on a w×h grid; 0 is wall.
 * `quads` are four [x, y] corners each, in 0..1 of the image. `margin` grows a frame about its centre.
 */
export function rasterizeQuads(quads, w, h, margin = 0.06) {
  const map = new Uint8Array(w * h);
  quads.forEach((quad, qi) => {
    const cx = quad.reduce((s, p) => s + p[0], 0) / 4, cy = quad.reduce((s, p) => s + p[1], 0) / 4;
    const q = quad.map((p) => [cx + (p[0] - cx) * (1 + margin), cy + (p[1] - cy) * (1 + margin)]);
    const x0 = Math.max(0, Math.floor(Math.min(...q.map((p) => p[0])) * w)), x1 = Math.min(w, Math.ceil(Math.max(...q.map((p) => p[0])) * w));
    const y0 = Math.max(0, Math.floor(Math.min(...q.map((p) => p[1])) * h)), y1 = Math.min(h, Math.ceil(Math.max(...q.map((p) => p[1])) * h));
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const px = (x + 0.5) / w, py = (y + 0.5) / h;
        let pos = 0, neg = 0;
        for (let i = 0; i < 4; i++) {
          const a = q[i], b = q[(i + 1) % 4];
          const c = (b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0]);
          if (c > 0) pos++; else if (c < 0) neg++;
        }
        if (pos === 0 || neg === 0) map[y * w + x] = qi + 1;
      }
    }
  });
  return map;
}

/**
 * A real person is a solid core (confidence ≥ `hi`) that is not wholly inside one frame, plus a thin soft rim.
 * Weak responses — a printed face usually is one — never count on their own, and a weak bridge between a hand
 * and a portrait does not drag the portrait in: the rim grows only `RIM` cells out from a solid core.
 *
 * @param conf     Float32Array w×h, the segmenter's "person" confidence (0..1)
 * @param frameMap from rasterizeQuads
 * @returns Uint8Array w×h, 0..255: how strongly a real person covers each cell
 */
const RIM = 2;
export function filterArtworkBlobs(conf, w, h, frameMap, lo = 0.35, hi = 0.6) {
  const n = w * h, out = new Uint8Array(n), seen = new Uint8Array(n), stack = new Int32Array(n), members = new Int32Array(n);
  // 1. solid cores, joined through their four neighbours; drop the ones that live inside a single frame
  for (let start = 0; start < n; start++) {
    if (seen[start] || conf[start] < hi) continue;
    let top = 0, count = 0;
    const first = frameMap[start];
    let artwork = first !== 0;
    stack[top++] = start; seen[start] = 1;
    while (top) {
      const i = stack[--top];
      members[count++] = i;
      if (frameMap[i] !== first) artwork = false;
      const x = i % w;
      if (x > 0 && !seen[i - 1] && conf[i - 1] >= hi) { seen[i - 1] = 1; stack[top++] = i - 1; }
      if (x < w - 1 && !seen[i + 1] && conf[i + 1] >= hi) { seen[i + 1] = 1; stack[top++] = i + 1; }
      if (i >= w && !seen[i - w] && conf[i - w] >= hi) { seen[i - w] = 1; stack[top++] = i - w; }
      if (i < n - w && !seen[i + w] && conf[i + w] >= hi) { seen[i + w] = 1; stack[top++] = i + w; }
    }
    if (!artwork) for (let k = 0; k < count; k++) out[members[k]] = 255;
  }
  // 2. a soft rim around what was kept
  let edge = [];
  for (let i = 0; i < n; i++) if (out[i] === 255) edge.push(i);
  for (let pass = 0; pass < RIM && edge.length; pass++) {
    const next = [];
    for (const i of edge) {
      const x = i % w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j < 0 || j >= n || out[j] || conf[j] < lo || conf[j] >= hi) continue;
        out[j] = Math.max(1, Math.round(((conf[j] - lo) / (hi - lo)) * 255));
        next.push(j);
      }
    }
    edge = next;
  }
  return out;
}
