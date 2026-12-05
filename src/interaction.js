// What one frame does with a fingertip.
// With a clip: idle → inflate (the finger drags the clip) → pop (the clip plays out) → cool → idle.
// Without one: the finger stirs ripples in the picture itself.
// Pure: it changes the state it is given and says what should happen; the caller moves the clip, draws and makes the sound.

export const createState = () => ({ mode: 'idle', t: 0, alpha: 0, lastCell: null, coolUntil: 0, energy: 0, phase: 0, cu: 0.5, cv: 0.5, lastFinger: null, popDue: null });

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const GRID = 4;

// the cell of the picture the finger has just crossed into, for a note; null on first entry and while it stays
function note(s, finger) {
  const cx = Math.min(GRID - 1, Math.max(0, Math.floor(finger.u * GRID)));
  const cy = Math.min(GRID - 1, Math.max(0, Math.floor(finger.v * GRID)));
  const cell = cx + ',' + cy;
  const crossed = s.lastCell !== null && cell !== s.lastCell;
  s.lastCell = cell;
  return crossed ? { cx, cy } : null;
}

/**
 * @param s      state from createState()
 * @param cfg    normalized settings plus `aspect` (picture height / width)
 * @param finger {u, v} on the picture (0..1), or null when no fingertip is over it
 * @param now    milliseconds
 * @param dt     seconds since the last step
 * @param clip   {time, duration, ended, seeking, grid}: with `grid` (ms), a pop waits for the next multiple of it, so
 *               pops across the wall keep one beat; once due it goes off even if the finger has moved on
 * @returns {{seek: number|null, play: boolean, pause: boolean, pop: boolean, pluck: {cx: number, cy: number}|null, alphaTarget: number}}
 */
export function step(s, cfg, finger, now, dt, clip) {
  const { hs, inflateEnd, popAt } = cfg;
  const out = { seek: null, play: false, pause: false, pop: false, pluck: null, alphaTarget: 0 };
  const d = finger ? Math.hypot(finger.u - hs.x, (finger.v - hs.y) * cfg.aspect) : Infinity;

  if (finger && s.mode !== 'pop') out.pluck = note(s, finger);
  else if (!finger) s.lastCell = null;

  if (s.mode === 'idle' && d < hs.reach) s.mode = 'inflate';

  if (s.mode === 'inflate') {
    const target = finger ? inflateEnd * clamp01(1 - (d - hs.r0) / (hs.reach - hs.r0)) : 0;
    s.t += (target - s.t) * Math.min(1, dt * 6);
    if (!clip.seeking && Math.abs(clip.time - s.t) > 1 / 30) out.seek = s.t;
    const radius = hs.r0 + (hs.r1 - hs.r0) * (s.t / inflateEnd);
    out.alphaTarget = s.t > 0.03 || d < hs.reach ? 1 : 0;
    if (d < radius && s.popDue === null) s.popDue = clip.grid ? Math.ceil(now / clip.grid) * clip.grid : now;
    if (s.popDue !== null && now >= s.popDue) {
      s.mode = 'pop'; s.popDue = null;
      out.pop = true; out.play = true; out.seek = Math.max(0, popAt - 0.05);
    } else if (!finger && s.t < 0.03 && s.popDue === null) {
      s.mode = 'idle';
    }
  } else if (s.mode === 'pop') {
    out.alphaTarget = 1;
    if (clip.ended || clip.time >= clip.duration - 0.06) { s.mode = 'cool'; s.coolUntil = now + 900; }
  } else if (s.mode === 'cool') {
    if (now > s.coolUntil && d > hs.reach) { s.mode = 'idle'; s.t = 0; out.pause = true; out.seek = 0; }
  }

  // quick fade: half-transparent in-between frames read as a double image
  s.alpha += (out.alphaTarget - s.alpha) * Math.min(1, dt * 22);
  return out;
}

const HELD = 0.25, ARRIVE = 0.35, FEED = 2.2, SETTLE = 0.7, TRAVEL = 9;

/**
 * A picture without a clip. A finger over it starts a ripple under the fingertip; moving feeds it,
 * holding still lets it settle to a quiet one, and it dies away after the finger leaves.
 * @returns {{pluck: number|null, alphaTarget: number, ripple: {u: number, v: number, strength: number, phase: number}}}
 */
export function stepStill(s, cfg, finger, now, dt) {
  let pluck = null;
  if (finger) {
    pluck = note(s, finger);
    if (s.lastFinger) {
      s.energy += FEED * Math.hypot(finger.u - s.lastFinger.u, (finger.v - s.lastFinger.v) * cfg.aspect);
      const k = Math.min(1, dt * 12);
      s.cu += (finger.u - s.cu) * k; s.cv += (finger.v - s.cv) * k;
    } else {
      s.energy = Math.max(s.energy, ARRIVE);
      s.cu = finger.u; s.cv = finger.v;
    }
    s.lastFinger = { u: finger.u, v: finger.v };
  } else {
    s.lastCell = null; s.lastFinger = null;
  }
  const rest = finger ? HELD : 0;
  s.energy = Math.min(1, rest + (s.energy - rest) * Math.exp(-dt / SETTLE));
  if (s.energy < 0.005) s.energy = 0;
  s.phase += dt * TRAVEL;
  const alphaTarget = s.energy > 0.02 ? 1 : 0;
  s.alpha += (alphaTarget - s.alpha) * Math.min(1, dt * (alphaTarget ? 22 : 6));
  return { pluck, alphaTarget, ripple: { u: s.cu, v: s.cv, strength: s.energy, phase: s.phase } };
}
