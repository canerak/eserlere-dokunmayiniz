// Turning a photo of a frame on the wall into the flat picture and settings a pack needs.

import { apply, squareToQuad } from './homography.js';
import { normalizeSettings } from './pack.js';

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const round3 = (v) => Math.round(v * 1000) / 1000;

/** Width over height of the picked shape, judged from its sides. Good enough for a photo taken roughly head on. */
export function quadAspect(quad) {
  const [a, b, c, d] = quad;
  return (dist(a, b) + dist(d, c)) / (dist(a, d) + dist(b, c));
}

/** Read a size as typed: "30x40", "3:4", "50 × 70 cm", "29,7x42" or a plain ratio. Null when it is not one. */
export function parseAspect(text) {
  if (typeof text !== 'string' || text.includes('-')) return null;
  const s = text.replace(/,/g, '.');
  const pair = /(\d+(?:\.\d+)?)\s*[x×:/*]\s*(\d+(?:\.\d+)?)/i.exec(s);
  const single = /^\s*(\d+(?:\.\d+)?)\s*$/.exec(s);
  const value = pair ? Number(pair[1]) / Number(pair[2]) : single ? Number(single[1]) : NaN;
  return Number.isFinite(value) && value >= 0.2 && value <= 5 ? value : null;
}

/** Pixel size for the flat picture: the given width-over-height shape, long side `long`. */
export function outputSize(aspect, long = 1024) {
  if (!Number.isFinite(aspect) || aspect <= 0) return [long, long];
  const a = Math.min(5, Math.max(0.2, aspect));
  return a < 1 ? [Math.round(long * a), long] : [long, Math.round(long / a)];
}

/**
 * Pull the area inside four corners (top left, top right, bottom right, bottom left, in photo pixels)
 * out of an RGBA photo as an upright `ow` by `oh` RGBA picture.
 * `area` [u0, v0, u1, v1] takes a wider (or narrower) piece than the picture itself, in picture sizes: [-0.5, 0, 1.5, 1]
 * adds half a picture width of wall on either side. Where that runs past the edge of the photo, `fill` [r, g, b]
 * is used if given, blended in over a few pixels; without it the photo's edge is stretched.
 */
export function flatten(src, sw, sh, quad, ow, oh, { area = [0, 0, 1, 1], fill = null } = {}) {
  const h = squareToQuad(quad), [u0, v0, u1, v1] = area, FEATHER = Math.max(24, 0.04 * Math.min(sw, sh));
  const out = new Uint8ClampedArray(ow * oh * 4);
  for (let j = 0; j < oh; j++) {
    for (let i = 0; i < ow; i++) {
      const [x, y] = apply(h, u0 + ((u1 - u0) * (i + 0.5)) / ow, v0 + ((v1 - v0) * (j + 0.5)) / oh);
      const fx = Math.min(sw - 1, Math.max(0, x - 0.5)), fy = Math.min(sh - 1, Math.max(0, y - 0.5));
      const x0 = Math.floor(fx), y0 = Math.floor(fy);
      const x1 = Math.min(sw - 1, x0 + 1), y1 = Math.min(sh - 1, y0 + 1);
      const tx = fx - x0, ty = fy - y0;
      const p00 = (y0 * sw + x0) * 4, p10 = (y0 * sw + x1) * 4, p01 = (y1 * sw + x0) * 4, p11 = (y1 * sw + x1) * 4;
      const o = (j * ow + i) * 4;
      // how far past the photo's edge this pixel falls, in photo pixels (0 inside)
      const past = fill ? Math.max(0, -x, x - sw, -y, y - sh) : 0;
      const k = Math.min(1, past / FEATHER);
      for (let c = 0; c < 4; c++) {
        const top = src[p00 + c] + (src[p10 + c] - src[p00 + c]) * tx;
        const bottom = src[p01 + c] + (src[p11 + c] - src[p01 + c]) * tx;
        const v = top + (bottom - top) * ty;
        out[o + c] = c < 3 && k > 0 ? v + (fill[c] - v) * k : v;
      }
    }
  }
  return out;
}

/**
 * The wall's colour, from a ring around the picture past its frame (15% to 35% of the picture's size beyond each edge).
 * A wall is usually the palest, greyest thing there, while the ring may also catch a neighbouring frame or furniture:
 * so of the near-grey samples the paler half is kept, and its middle value is the colour. Without the corners, or when
 * the photo shows too little of the ring, a thin strip around the edge of the photo is used instead.
 */
export function wallColour(src, sw, sh, quad = null) {
  let px = [];
  const take = (x, y) => { const i = (y * sw + x) * 4; px.push([src[i], src[i + 1], src[i + 2]]); };
  if (quad) {
    const h = squareToQuad(quad), N = 60;
    for (let j = 0; j <= N; j++) {
      for (let i = 0; i <= N; i++) {
        const u = -0.35 + (1.7 * i) / N, v = -0.35 + (1.7 * j) / N;
        const out = Math.max(-u, u - 1, -v, v - 1);
        if (out < 0.15 || out > 0.35) continue;
        const [x, y] = apply(h, u, v);
        if (x >= 0 && y >= 0 && x < sw && y < sh) take(Math.floor(x), Math.floor(y));
      }
    }
  }
  if (px.length < 40) {
    px = [];
    const band = Math.max(2, Math.round(Math.min(sw, sh) * 0.04));
    for (let y = 0; y < sh; y += 2) {
      for (let x = 0; x < sw; x += 2) if (x < band || x >= sw - band || y < band || y >= sh - band) take(x, y);
    }
  }
  const lum = (p) => 0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2];
  const grey = px.filter((p) => Math.max(...p) - Math.min(...p) <= 0.22 * Math.max(...p, 1));
  let keep = grey.length >= 20 ? grey : px;
  keep = keep.sort((a, b) => lum(a) - lum(b)).slice(Math.floor(keep.length / 2));
  return [0, 1, 2].map((c) => { const v = keep.map((p) => p[c]).sort((a, b) => a - b); return v[v.length >> 1] ?? 0; });
}

/** Picture sizes of wall to take around the picture: `spill` {left, top, right, bottom} as the area flatten() takes. */
export function spillArea(spill) {
  const s = spill || {};
  return [0 - (s.left || 0), 0 - (s.top || 0), 1 + (s.right || 0), 1 + (s.bottom || 0)];
}

/** The settings file for a touch point picked on the flat picture. Radii are in picture widths. */
export function hotspotSettings({ x, y, r0, r1, reach }) {
  const { hs } = normalizeSettings({ hotspot: { x: round3(x), y: round3(y), r0: round3(r0), r1: round3(r1), reach: round3(reach) } }, 1);
  return { hotspot: { x: round3(hs.x), y: round3(hs.y), r0: round3(hs.r0), r1: round3(hs.r1), reach: round3(hs.reach) } };
}

/** A plain lowercase file name from whatever the photo was called, so the picture, clip and settings pair up. */
export function safeName(text) {
  const stem = String(text ?? '').replace(/\.[A-Za-z0-9]{2,5}$/, '');
  const plain = stem.replace(/İ/g, 'i').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ı/g, 'i');
  return plain.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'cerceve';
}
