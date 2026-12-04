// A pack is what one frame on the wall needs: a straight-on photo, and optionally a clip and settings.

const IMAGE = /\.(jpe?g|png|webp|heic)$/i, VIDEO = /\.(mp4|mov|m4v|webm)$/i, AUDIO = /\.(m4a|mp3|wav|aac)$/i, JSON_FILE = /\.json$/i;
const VOICES = ['string', 'bell', 'wood'];
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * Pair picked files by name: cici.jpg (+ cici.mp4, cici.m4a, cici.json) → one frame. Anything without its picture is left out,
 * and so is a start frame (cici.start.jpg, made for generating the clip), should it be picked along with the pack.
 */
export function groupFiles(files) {
  const groups = new Map();
  for (const f of files) {
    const stem = f.name.replace(/\.[^.]+$/, '').toLowerCase();
    if (stem.endsWith('.start')) continue;
    const g = groups.get(stem) || { name: stem };
    const type = f.type || '';
    if (type.startsWith('image/') || IMAGE.test(f.name)) g.img = f;
    else if (type.startsWith('audio/') || AUDIO.test(f.name)) g.aud = f;
    else if (type.startsWith('video/') || VIDEO.test(f.name)) g.vid = f;
    else if (/json$/i.test(type) || JSON_FILE.test(f.name)) g.json = f;
    groups.set(stem, g);
  }
  return [...groups.values()].filter((g) => g.img);
}

const isHttps = (u) => typeof u === 'string' && /^https:\/\//i.test(u);

/** Read a pack list from a link: #p=<base64url JSON>. Returns null for anything that is not one. */
export function parseHash(hash) {
  const m = /^#p=([A-Za-z0-9_-]+)$/.exec(hash || '');
  if (!m) return null;
  let data;
  try {
    const bytes = Uint8Array.from(atob(m[1].replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    data = JSON.parse(new TextDecoder().decode(bytes));
  } catch { return null; }
  if (!data || !Array.isArray(data.frames) || !data.frames.length) return null;
  const frames = [];
  for (const f of data.frames) {
    if (!f || !isHttps(f.image) || (f.clip !== undefined && !isHttps(f.clip)) || (f.audio !== undefined && !isHttps(f.audio))) return null;
    const name = typeof f.name === 'string' && f.name ? f.name.slice(0, 60) : 'cerceve';
    const frame = { name, image: f.image };
    if (f.clip) frame.clip = f.clip;
    if (f.audio) frame.audio = f.audio;
    if (f.settings && typeof f.settings === 'object') frame.settings = f.settings;
    frames.push(frame);
  }
  return { frames };
}

function decodeMask(m) {
  if (!m || typeof m !== 'object') return null;
  const w = num(m.w), h = num(m.h);
  if (!w || !h || w > 64 || h > 64 || !Number.isInteger(w) || !Number.isInteger(h) || typeof m.data !== 'string') return null;
  let bytes;
  try { bytes = Uint8Array.from(atob(m.data), (c) => c.charCodeAt(0)); } catch { return null; }
  return bytes.length === w * h ? { w, h, data: bytes } : null;
}

const SIDES = ['left', 'top', 'right', 'bottom'];

/**
 * How far the clip reaches past the picture on each side, in picture widths (left, right) and heights (top, bottom).
 * Null when it stays inside the picture.
 */
function decodeSpill(sp) {
  if (!sp || typeof sp !== 'object') return null;
  const out = {};
  for (const k of SIDES) out[k] = clamp(num(sp[k]) ?? 0, 0, 3);
  return SIDES.some((k) => out[k] > 0) ? out : null;
}

/**
 * Where a clip that reaches past its picture keeps its matte (what it puts on the wall, frame by frame): below the picture
 * in the same video. clip, top, height are shares of the video's height: the picture fills 0..clip, the matte top..top+height.
 */
function decodeMatte(m) {
  if (!m || typeof m !== 'object') return null;
  const clip = num(m.clip), top = num(m.top), height = num(m.height);
  if (clip === null || top === null || height === null) return null;
  if (!(clip > 0.2 && clip <= top && top < 1 && height > 0.05 && top + height <= 1.0001)) return null;
  return { clip, top, height: top + height > 1 ? 1 - top : height };
}

/** Turn whatever a settings file holds into values the app can rely on, fitted to the clip's length. */
export function normalizeSettings(cfg, duration) {
  const c = cfg && typeof cfg === 'object' ? cfg : {};
  const h = c.hotspot && typeof c.hotspot === 'object' ? c.hotspot : {};
  const dur = num(duration) && duration > 0 ? duration : 4;
  const r0 = clamp(num(h.r0) ?? 0.1, 0.01, 0.5);
  const r1 = clamp(num(h.r1) ?? r0, r0, 0.7);
  const reachIn = num(h.reach) ?? 0.6;
  const hs = { x: clamp(num(h.x) ?? 0.5, 0, 1), y: clamp(num(h.y) ?? 0.5, 0, 1), r0, r1, reach: reachIn > r1 ? reachIn : r1 + 0.2 };
  const inflateEnd = clamp(num(c.inflateEnd) ?? dur * 0.35, 0.1, Math.max(0.1, dur - 0.1));
  const popAt = clamp(num(c.popAt) ?? inflateEnd, 0, Math.max(0, dur - 0.05));
  // notes come from one scale for the whole wall (sound.js); a frame only picks the instrument
  const voice = VOICES.includes(c.voice) ? c.voice : 'string';
  // hits: how many pixel shots the frame fires at the other frames on the wall when it is touched
  const hits = Math.round(clamp(num(c.hits) ?? 0, 0, 12));
  const spill = decodeSpill(c.spill);
  return { hs, inflateEnd, popAt, voice, mask: decodeMask(c.mask), spill, matte: spill ? decodeMatte(c.matte) : null, hits };
}
