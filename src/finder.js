// Finds a frame in the camera image by its own picture, with OpenCV.js: ORB features of the picture are matched to
// those of the camera image and a perspective is fitted to the matches (RANSAC). When to trust a sighting is decided
// in locate.js.
//
// Frames on a wall are often small in the camera image, a hundred pixels or so across. The camera image is therefore
// looked at enlarged, and the picture at a modest size, so that the two meet at a scale ORB can match. Matching costs
// in proportion to both feature counts, so the picture keeps few features: more did not find more frames.

import { mul } from './homography.js';

export const MATCH = {
  pictureWidth: 256, pictureFeatures: 800,
  cameraLong: 2560, cameraFeatures: 8000, cameraLevels: 12,   // more pyramid levels keep large, near frames in reach
  ratio: 0.75, minInliers: 15, ransac: 4,                     // ransac in camera pixels
};

function orb(cv, n, levels = 8) {
  return new cv.ORB(n, 1.2, levels);
}

function describe(cv, gray, n, levels) {
  const o = orb(cv, n, levels), none = new cv.Mat(), kp = new cv.KeyPointVector(), desc = new cv.Mat();
  o.detectAndCompute(gray, none, kp, desc);
  o.delete(); none.delete();
  return { kp, desc };
}

/** Features of a picture given as ImageData, best drawn `MATCH.pictureWidth` wide. */
export function describePicture(cv, img) {
  const m = cv.matFromImageData(img), g = new cv.Mat();
  cv.cvtColor(m, g, cv.COLOR_RGBA2GRAY); m.delete();
  const d = describe(cv, g, MATCH.pictureFeatures);
  g.delete();
  return { ...d, w: img.width, h: img.height };
}

/** Features of a camera image (ImageData), looked at `scale` times its size. */
export function describeCamera(cv, img, scale) {
  const m = cv.matFromImageData(img), g = new cv.Mat();
  cv.cvtColor(m, g, cv.COLOR_RGBA2GRAY); m.delete();
  let work = g;
  if (scale !== 1) {
    work = new cv.Mat();
    cv.resize(g, work, new cv.Size(Math.round(img.width * scale), Math.round(img.height * scale)), 0, 0, scale > 1 ? cv.INTER_LINEAR : cv.INTER_AREA);
    g.delete();
  }
  const n = Math.round(MATCH.cameraFeatures * Math.min(1, (work.cols * work.rows) / (1440 * 2560)));
  const d = describe(cv, work, Math.max(2000, n), MATCH.cameraLevels);
  work.delete();
  return { ...d, scale };
}

export function release(d) {
  if (!d) return;
  d.kp.delete(); d.desc.delete();
}

/**
 * Where the picture `pic` is in the camera image `cam`: the transform from the picture's unit square to camera pixels
 * (the image as given, before enlarging) and how many matches agree with it; null when it is not there.
 */
export function matchPicture(cv, pic, cam) {
  if (pic.desc.rows < 2 || cam.desc.rows < 2) return null;
  const bf = new cv.BFMatcher(cv.NORM_HAMMING, false), mm = new cv.DMatchVectorVector();
  bf.knnMatch(pic.desc, cam.desc, mm, 2);
  const src = [], dst = [];
  for (let i = 0; i < mm.size(); i++) {
    const pair = mm.get(i);
    if (pair.size() < 2) continue;
    const a = pair.get(0), b = pair.get(1);
    if (a.distance < MATCH.ratio * b.distance) {
      const q = pic.kp.get(a.queryIdx).pt, t = cam.kp.get(a.trainIdx).pt;
      src.push(q.x, q.y); dst.push(t.x, t.y);
    }
  }
  mm.delete(); bf.delete();
  if (src.length / 2 < MATCH.minInliers) return null;
  const sM = cv.matFromArray(src.length / 2, 1, cv.CV_32FC2, src), dM = cv.matFromArray(dst.length / 2, 1, cv.CV_32FC2, dst), mask = new cv.Mat();
  const Hmat = cv.findHomography(sM, dM, cv.RANSAC, MATCH.ransac * Math.max(1, cam.scale), mask);
  let inliers = 0, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < mask.rows; i++) {
    if (!mask.data[i]) continue;
    inliers++;
    const x = src[2 * i], y = src[2 * i + 1];
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  let out = null;
  if (!Hmat.empty() && inliers >= MATCH.minInliers) {
    const h = Array.from(Hmat.data64F), k = 1 / cam.scale;
    // picture (0..1) → picture pixels → enlarged camera pixels → camera pixels
    const unit = [pic.w - 1, 0, 0, 0, pic.h - 1, 0, 0, 0, 1];
    const toCam = [k, 0, 0, 0, k, 0, 0, 0, 1];
    out = { H: mul(toCam, mul(h, unit)), inliers, spread: [(x1 - x0) / (pic.w - 1), (y1 - y0) / (pic.h - 1)] };
  }
  sM.delete(); dM.delete(); mask.delete(); Hmat.delete();
  return out;
}
