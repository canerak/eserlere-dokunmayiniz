// One look at the wall: the frames not yet found are looked for by their pictures, and those the pictures cannot find
// are placed on outlines traced on the wall, by which outline looks most like them. A frame is locked in place only
// once two looks agree on where it is. Works on plain ImageData, so the app and the tests run the same steps.

import * as Hm from './homography.js';
import { describeCamera, matchPicture, release, MATCH } from './finder.js';
import { traceOutlines } from './scanner.js';
import { pickFrames } from './scan.js';
import { flatten } from './flatten.js';
import { SEARCH, confirm, assignOutlines, overlaps, pattern, likeness, toGray, thumbSize } from './locate.js';

/** The pattern of a picture, from RGBA pixels drawn at four times the thumbnail size for its `aspect` (see thumbSize). */
export function picturePattern(rgba, aspect) {
  const [tw, th] = thumbSize(aspect);
  return pattern(toGray(rgba, tw * 4, th * 4), tw * 4, th * 4, tw, th);
}

function lock(fr, H, quad, via) {
  fr.H = H; fr.Hinv = Hm.inv(H); fr.quad = quad; fr.found = true; fr.via = via; fr.pending = null;
}

/**
 * Takes one look. `frames` carry `pic` (describePicture), `pat` (picturePattern), `aspect`, and the search state
 * `found`, `pending`, `looks`; `cam` is the camera image at full size and `small` the same image at most about
 * 1000 px across, for tracing outlines. Returns the frames locked by this look.
 */
export function look(cv, frames, cam, small) {
  const open = frames.filter((f) => !f.found), locked = [];
  if (!open.length) return locked;
  const W = cam.width, H = cam.height;
  const seen = describeCamera(cv, cam, MATCH.cameraLong / Math.max(W, H));
  try {
    for (const fr of open) {
      fr.looks = (fr.looks || 0) + 1;
      const hit = matchPicture(cv, fr.pic, seen);
      if (!hit) continue;
      const corners = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => Hm.apply(hit.H, x, y));
      if (!Hm.isValidQuad(corners, W, H)) continue;
      const quad = corners.map((p) => [p[0], p[1]]), c = confirm(fr.pending, quad);
      fr.pending = c.pending; fr.inliers = hit.inliers; fr.spread = hit.spread;
      if (c.lock) { lock(fr, hit.H, quad, 'resim'); locked.push(fr); }
    }
  } finally { release(seen); }
  const late = frames.filter((f) => !f.found && f.looks >= SEARCH.outlineAfter);
  if (late.length) placeOnOutlines(cv, frames, late, cam, small, locked);
  return locked;
}

function placeOnOutlines(cv, frames, late, cam, small, locked) {
  const k = cam.width / small.width, taken = frames.filter((f) => f.found).map((f) => f.quad);
  const traced = traceOutlines(cv, small, { maxCos: 0.6 })
    .map((c) => ({ ...c, quad: c.quad.map(([x, y]) => [x * k, y * k]), area: c.area * k * k }))
    .filter((c) => !taken.some((q) => overlaps(q, c.quad)));
  const outlines = pickFrames(traced);
  if (!outlines.length) return;
  const cache = new Map();
  const patternAt = (o, aspect) => {
    const [tw, th] = thumbSize(aspect), key = o + ':' + tw;
    if (!cache.has(key)) {
      const px = flatten(cam.data, cam.width, cam.height, outlines[o].quad, tw * 4, th * 4);
      cache.set(key, pattern(toGray(px, tw * 4, th * 4), tw * 4, th * 4, tw, th));
    }
    return cache.get(key);
  };
  const scores = late.map((fr) => outlines.map((_, o) => likeness(fr.pat, patternAt(o, fr.aspect))));
  assignOutlines(scores).forEach((o, i) => {
    const fr = late[i];
    fr.outlineScore = o < 0 ? null : scores[i][o];
    if (o < 0) return;
    const quad = outlines[o].quad, c = confirm(fr.pending, quad);
    fr.pending = c.pending;
    if (c.lock) { lock(fr, Hm.squareToQuad(quad), quad, 'çizgi'); fr.inliers = 0; locked.push(fr); }
  });
}
