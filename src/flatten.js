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
 */
export function flatten(src, sw, sh, quad, ow, oh) {
  const h = squareToQuad(quad);
  const out = new Uint8ClampedArray(ow * oh * 4);
  for (let j = 0; j < oh; j++) {
    for (let i = 0; i < ow; i++) {
      const [x, y] = apply(h, (i + 0.5) / ow, (j + 0.5) / oh);
      const fx = Math.min(sw - 1, Math.max(0, x - 0.5)), fy = Math.min(sh - 1, Math.max(0, y - 0.5));
      const x0 = Math.floor(fx), y0 = Math.floor(fy);
      const x1 = Math.min(sw - 1, x0 + 1), y1 = Math.min(sh - 1, y0 + 1);
      const tx = fx - x0, ty = fy - y0;
      const p00 = (y0 * sw + x0) * 4, p10 = (y0 * sw + x1) * 4, p01 = (y1 * sw + x0) * 4, p11 = (y1 * sw + x1) * 4;
      const o = (j * ow + i) * 4;
      for (let c = 0; c < 4; c++) {
        const top = src[p00 + c] + (src[p10 + c] - src[p00 + c]) * tx;
        const bottom = src[p01 + c] + (src[p11 + c] - src[p01 + c]) * tx;
        out[o + c] = top + (bottom - top) * ty;
      }
    }
  }
  return out;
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
