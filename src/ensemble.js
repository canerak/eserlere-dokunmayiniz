// The wall as one instrument. Each frame has its own clip, its own colours and its own sound; what ties them together
// is shared here: one tempo, one way of waking up when a hand comes near, and an answer from the other frames when
// one of them pops: a wave runs across the wall, nearer frames ripple first, each on the beat, each with a note from
// the wall's scale.
// Pure: positions and times in, plans and levels out; app.js draws them and audio.js plays them.

export const ENSEMBLE = {
  bpm: 120,         // the wall's tempo: pops land on its sixteenth notes (an eighth of a second at most), answers on its eighths
  wave: 6,          // eighths for the wave to reach the farthest frame
  reach: 0.35,      // a frame starts to wake when a fingertip is this many picture widths from it
  life: 1.2,        // seconds an answer lasts
  settle: 0.9,      // seconds a frame glows as its clip comes to rest
  flash: 0.6,       // seconds of the ring that marks a pop
};

/** Seconds in one eighth note at `bpm`. */
export const eighth = (bpm = ENSEMBLE.bpm) => 60 / bpm / 2;
/** Milliseconds in one sixteenth note: the grid a pop waits for. */
export const sixteenthMs = (bpm = ENSEMBLE.bpm) => 15000 / bpm;
/** The next eighth note at or after `t` seconds. */
export const nextEighth = (t, bpm = ENSEMBLE.bpm) => (Math.ceil(t / eighth(bpm) - 1e-9) + 0) * eighth(bpm);

const smooth = (x) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };

/**
 * How awake a frame is for a fingertip at (u, v) in its picture's coordinates (0..1 over the picture, outside beyond
 * it): 1 over the picture, fading to 0 at `reach` picture widths from its edge. `aspect` is height over width.
 */
export function wakeFor(u, v, aspect, reach = ENSEMBLE.reach) {
  const dx = Math.max(0, -u, u - 1), dy = Math.max(0, -v, v - 1) * aspect;
  return 1 - smooth(Math.hypot(dx, dy) / reach);
}

/**
 * When the other frames answer a pop. `centres` are the frames' centres in camera pixels (null for a frame that is
 * not there or busy), `from` the index of the frame that popped, `now` seconds. Nearer frames answer sooner; every
 * answer lands on an eighth note, the farthest `wave` eighths after the pop. Returns [{index, at}] by time.
 */
export function answers(centres, from, now, opt = ENSEMBLE) {
  const o = centres[from];
  if (!o) return [];
  const dist = centres.map((c, i) => (c && i !== from ? Math.hypot(c[0] - o[0], c[1] - o[1]) : null));
  const far = Math.max(0, ...dist.filter((d) => d !== null));
  if (!far) return [];
  const e = eighth(opt.bpm);
  return dist
    .map((d, index) => (d === null ? null : { index, at: now + e * Math.max(1, Math.round((opt.wave * d) / far)) }))
    .filter(Boolean)
    .sort((a, b) => a.at - b.at || a.index - b.index);
}

/** How strong an answer, a settling glow or a pop ring is `t` seconds after it starts, lasting `life`: a quick rise, a long fade. */
export function level(t, life) {
  if (t < 0 || t > life) return 0;
  const rise = Math.min(0.06, life * 0.1);
  return t < rise ? t / rise : Math.exp((-3 * (t - rise)) / (life - rise));
}

/**
 * Where on an answering frame the wave arrives: the point of its picture (0..1) nearest the frame that popped,
 * given that frame's centre already carried into the answering frame's picture coordinates.
 */
export function arrival(u, v) {
  return { u: Math.min(1, Math.max(0, u)), v: Math.min(1, Math.max(0, v)) };
}
