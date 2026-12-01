// The sound of the wall as numbers: which note a touch plays, the instruments rendered ahead of time,
// how a dragged clip's own sound is cut into grains, the stand-in for a clip without sound, and the room echo.
// Nothing here touches Web Audio; audio.js plays what these return.

/** One scale for the whole wall, so frames touched together never clash: major pentatonic on G3. */
export const PENTATONIC = [0, 2, 4, 7, 9];
export const ROOT = 196.0;
const GRID = 4;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** The note for a cell of the picture's 4 by 4 grid: rising to the right and upwards; each frame starts a step higher. */
export function noteFor(frameIndex, { cx, cy }) {
  const k = cx + (GRID - 1 - cy) * 2 + (frameIndex % PENTATONIC.length);
  return ROOT * 2 ** (Math.floor(k / PENTATONIC.length) + PENTATONIC[k % PENTATONIC.length] / 12);
}

// a small repeatable noise source, so an instrument sounds the same in every recording
function noise(seed) {
  let x = (seed >>> 0) || 1;
  return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return (x / 4294967296) * 2 - 1; };
}

function finish(out, sr, peak = 0.8) {
  let max = 0;
  for (const v of out) max = Math.max(max, Math.abs(v));
  const k = max > 0 ? peak / max : 0, fadeIn = Math.round(sr * 0.003), fadeOut = Math.round(sr * 0.03);
  for (let i = 0; i < out.length; i++) {
    const e = Math.min(1, i / fadeIn, (out.length - 1 - i) / fadeOut);
    out[i] *= k * e;
  }
  return out;
}

// a plucked string: a burst of soft noise circulating in a tuned delay line (Karplus-Strong)
function string(freq, sr) {
  const ring = Math.min(2, 1.6 * Math.sqrt(220 / freq));
  const out = new Float32Array(Math.round(sr * (ring + 0.1)));
  const period = sr / freq;
  let N = Math.floor(period - 0.5), d = period - 0.5 - N;
  if (d < 0.1) { N -= 1; d += 1; }
  const C = (1 - d) / (1 + d), g = 0.001 ** (1 / (ring * freq));
  const line = new Float32Array(N), r = noise(Math.round(freq * 100));
  let lp = 0, mean = 0;
  for (let i = 0; i < N; i++) { lp += 0.5 * (r() - lp); line[i] = lp; mean += lp / N; }
  for (let i = 0; i < N; i++) line[i] -= mean;
  let idx = 0, prev = 0, apX = 0, apY = 0;
  for (let n = 0; n < out.length; n++) {
    const cur = line[idx];
    const avg = 0.5 * (cur + prev); prev = cur;
    const ap = C * avg + apX - C * apY; apX = avg; apY = ap;
    line[idx] = ap * g;
    out[n] = cur;
    idx = (idx + 1) % N;
  }
  return finish(out, sr);
}

// a sum of decaying sine partials: ratios to the note, loudness, and ring time in seconds
function partials(freq, sr, ratios, amps, rings) {
  const length = Math.max(...rings) + 0.1;
  const out = new Float32Array(Math.round(sr * length));
  ratios.forEach((ratio, j) => {
    const f = freq * ratio;
    if (f >= sr / 2) return;
    const w = (2 * Math.PI * f) / sr, fall = Math.log(1000) / (rings[j] * sr);
    for (let n = 0; n < out.length; n++) out[n] += amps[j] * Math.sin(w * n) * Math.exp(-fall * n);
  });
  return finish(out, sr);
}

export const VOICES = ['string', 'bell', 'wood'];

/** An instrument's note as samples, ready to play: 'string' (plucked), 'bell' or 'wood' (struck). */
export function renderVoice(voice, freq, sr) {
  const k = (440 / freq) ** 0.3;
  if (voice === 'bell') return partials(freq, sr, [1, 2, 3, 4.2, 5.4], [1, 0.55, 0.25, 0.2, 0.12], [1.8 * k, 1.2 * k, 0.8 * k, 0.6 * k, 0.4 * k]);
  if (voice === 'wood') return partials(freq, sr, [1, 3.93, 9.2], [1, 0.35, 0.1], [0.5 * k, 0.15 * k, 0.06 * k]);
  return string(freq, sr);
}

// ---- the clip's own sound, dragged by the finger ----
// a grain lasts GRAIN seconds, or longer when frames come slowly, so the sound has no gaps on a busy phone
const GRAIN = 0.09, LONGEST = 0.55, EVERY = 0.045, STILL = 0.08, BREAK = 1.0;

export const createScrub = () => ({ t: null, at: null, v: 0, next: 0 });

/**
 * Called every drawn frame with where the finger has put the clip. While the clip moves, returns a short grain
 * of its sound to play: `offset` and `duration` in clip seconds (always inside the clip, in forward time),
 * `rate` the playback speed, `reverse` when the clip is moving back, `gain`, and `when` (the `now` it was made at).
 */
export function scrubStep(s, clipT, now, duration) {
  if (s.at === null || now - s.at > BREAK) { s.t = clipT; s.at = now; s.v = 0; s.next = now; return null; }
  const dt = now - s.at;
  if (dt <= 0) return null;
  s.v += ((clipT - s.t) / dt - s.v) * Math.min(1, dt * 12);
  s.t = clipT; s.at = now;
  const speed = Math.abs(s.v);
  if (speed < STILL || now < s.next) return null;
  s.next = now + EVERY;
  const heard = clamp(dt * 1.6, GRAIN, LONGEST);
  const rate = clamp(speed, 0.5, 2), span = heard * rate, reverse = s.v < 0;
  const offset = clamp(reverse ? clipT - span : clipT, 0, Math.max(0, duration - span));
  return { offset, duration: Math.min(span, duration), rate, reverse, gain: Math.min(1, speed) ** 0.5, when: now };
}

// ---- the stand-in for a clip without sound: a stretched rubbery tone that only sounds while the finger pulls ----

export const createTension = () => ({ t: null, speed: 0 });

/** `t` is the clip time the finger has pulled to, `inflateEnd` where pulling stops. Returns the tone's pitch and loudness. */
export function tensionStep(s, t, inflateEnd, dt) {
  const end = Math.max(0.1, inflateEnd);
  if (s.t === null) s.t = t;
  const v = dt > 0 ? Math.abs(t - s.t) / dt : 0;
  s.t = t;
  s.speed += (v - s.speed) * Math.min(1, dt * 10);
  return { freq: 160 + 560 * clamp(t / end, 0, 1), gain: Math.min(1, (s.speed / end) * 1.5) };
}

// ---- the room ----

/** A stereo echo tail for a convolver: noise falling by 60 dB over `seconds`. */
export function impulseResponse(sr, seconds = 1.6) {
  const n = Math.round(sr * seconds), L = new Float32Array(n), R = new Float32Array(n), rl = noise(11), rr = noise(29);
  for (let i = 0; i < n; i++) { const e = Math.exp((-6.9 * i) / n); L[i] = rl() * e; R[i] = rr() * e; }
  return [L, R];
}
