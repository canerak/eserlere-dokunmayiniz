// Pixel shots from one frame onto the others: when a frame that fires is touched, a few shots fly from it across the
// wall, and where each lands on another frame that spot breaks into blocks for a moment and then comes back together.
// Pure: plans the shots and says, for any moment, where they are; app.js draws them.

export const HIT = {
  spread: 2.2,     // seconds over which the shots leave
  travel: 0.45,    // seconds a shot is in the air
  rise: 0.08,      // a hit spot breaks up this fast
  hold: 0.35,      // stays broken this long
  fall: 0.6,       // and comes back together over this long
  tail: 0.35,      // length of a shot's trail, as a share of its path
};

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** A point on a quad (corners in order: top left, top right, bottom right, bottom left) at u, v between 0 and 1. */
export function pointOn(q, u, v) {
  return lerp(lerp(q[0], q[1], u), lerp(q[3], q[2], u), v);
}

/**
 * `count` shots from `from` (camera pixels) at `targets` ({quad, id}), leaving one after another over HIT.spread seconds
 * from `start` (seconds). Every target is hit before any is hit twice, each somewhere well inside it.
 */
export function planHits(from, targets, count, start, rand = Math.random, h = HIT) {
  if (!targets.length || count <= 0) return [];
  const order = [...targets];
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  const shots = [];
  for (let i = 0; i < count; i++) {
    const t = order[i % order.length], q = t.quad;
    const to = pointOn(q, 0.2 + rand() * 0.6, 0.2 + rand() * 0.6);
    const size = Math.max(dist(q[0], q[2]), dist(q[1], q[3]));
    shots.push({ id: t.id, from: [from[0], from[1]], to, radius: 0.18 * size, t0: start + (h.spread * i) / count + rand() * 0.15 });
  }
  return shots;
}

/**
 * What the shots look like at `now` (seconds): `bolts` in flight as line pieces {a, b} with b the head, and `blasts`
 * {at, radius, k} where k (0..1) is how broken up the spot is. `done` once every shot has landed and healed.
 */
export function hitState(shots, now, h = HIT) {
  const bolts = [], blasts = [];
  let done = true;
  for (const s of shots) {
    const fly = (now - s.t0) / h.travel, land = s.t0 + h.travel;
    if (fly < 1) done = false;
    if (fly > 0 && fly < 1) bolts.push({ a: lerp(s.from, s.to, Math.max(0, fly - h.tail)), b: lerp(s.from, s.to, fly) });
    const after = now - land;
    if (after >= 0 && after < h.rise + h.hold + h.fall) {
      done = false;
      const k = after < h.rise ? after / h.rise : after < h.rise + h.hold ? 1 : 1 - (after - h.rise - h.hold) / h.fall;
      blasts.push({ at: s.to, radius: s.radius, k, id: s.id });
    }
  }
  return { bolts, blasts, done };
}

/** The shots that land after `before` and by `now`, for their sound. */
export function landed(shots, before, now, h = HIT) {
  return shots.filter((s) => s.t0 + h.travel > before && s.t0 + h.travel <= now);
}
