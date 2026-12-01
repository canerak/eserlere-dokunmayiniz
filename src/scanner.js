// Traces frame-like outlines in a camera image with OpenCV.js. Two ways of tracing are combined, because each
// finds frames the other misses: straight polygon fits of the edges, and the hull of edges closed into shapes.
// What counts as a frame, and which outline wins, is decided in scan.js.

import { orderCorners, quadArea, isCandidate, outlineSupport } from './scan.js';

const SUPPORT = 0.85;

function points(mat) {
  const d = mat.data32S, out = [];
  for (let i = 0; i < mat.rows; i++) out.push([d[i * 2], d[i * 2 + 1]]);
  return out;
}

function perimeter(q) {
  let p = 0;
  for (let i = 0; i < 4; i++) p += Math.hypot(q[(i + 1) % 4][0] - q[i][0], q[(i + 1) % 4][1] - q[i][1]);
  return p;
}

/**
 * Outlines `{quad, area, support}` in an ImageData, in its pixels; keep the image under about 1000 px across.
 * `maxCos` is passed on to isCandidate: higher lets more steeply seen frames through.
 */
export function traceOutlines(cv, img, { maxCos = 0.4 } = {}) {
  const w = img.width, h = img.height, found = [];
  const rgba = cv.matFromImageData(img), gray = new cv.Mat(), blur = new cv.Mat();
  cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
  cv.GaussianBlur(gray, blur, new cv.Size(5, 5), 0);
  rgba.delete(); gray.delete();
  const k3 = cv.Mat.ones(3, 3, cv.CV_8U), k5 = cv.Mat.ones(5, 5, cv.CV_8U);

  const trace = (lo, hi, close) => {
    const e = new cv.Mat(), m = new cv.Mat(), contours = new cv.MatVector(), hier = new cv.Mat();
    cv.Canny(blur, e, lo, hi);
    if (close) cv.morphologyEx(e, m, cv.MORPH_CLOSE, k5); else cv.dilate(e, m, k3);
    cv.findContours(m, contours, hier, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
    for (let i = 0; i < contours.size(); i++) {
      const c = contours.get(i), shape = new cv.Mat(), ap = new cv.Mat();
      if (close) cv.convexHull(c, shape, false, true); else c.copyTo(shape);
      const peri = cv.arcLength(shape, true);
      for (const eps of close ? [0.015, 0.025, 0.04, 0.06] : [0.02]) {
        cv.approxPolyDP(shape, ap, eps * peri, true);
        if (ap.rows === 4) break;
      }
      if (ap.rows === 4 && cv.isContourConvex(ap)) {
        const quad = orderCorners(points(ap));
        // a hull spans the shape it came from; the shape itself must follow the sides, not just reach the corners
        const follows = !close || cv.contourArea(c) >= 0.6 * quadArea(quad) || cv.arcLength(c, true) >= 0.8 * perimeter(quad);
        if (follows && isCandidate(quad, w, h, maxCos)) found.push(quad);
      }
      c.delete(); shape.delete(); ap.delete();
    }
    e.delete(); m.delete(); contours.delete(); hier.delete();
  };
  trace(30, 90, false); trace(60, 160, false); trace(25, 75, true); trace(50, 150, true);

  const se = new cv.Mat(), sd = new cv.Mat();
  cv.Canny(blur, se, 25, 75); cv.dilate(se, sd, k5);
  const edges = sd.data.slice();
  se.delete(); sd.delete(); blur.delete(); k3.delete(); k5.delete();

  return found
    .map((quad) => ({ quad, area: quadArea(quad), support: outlineSupport(edges, w, h, quad) }))
    .filter((c) => c.support >= SUPPORT);
}
