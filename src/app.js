// Eserlere Dokunmayınız! — the part that touches the browser: camera, models, WebGL, sound, recording.
// The decisions live in the small modules next to this file; this one wires them to the device.
import * as Hm from './homography.js';
import { fitGainOffset } from './light.js';
import { groupFiles, parseHash, normalizeSettings } from './pack.js';
import { expandZips, isZip } from './unzip.js';
import { createState, step, stepStill } from './interaction.js';
import { createScrub, scrubStep, createTension, tensionStep } from './sound.js';
import { createAudio } from './audio.js';
import { pickFrames, cycleAt } from './scan.js';
import { look, picturePattern } from './search.js';
import { describePicture, release, MATCH } from './finder.js';
import { nextLook, thumbSize } from './locate.js';
import { planHits, hitState, landed } from './hits.js';
import { traceOutlines } from './scanner.js';
import { flatten, outputSize, quadAspect } from './flatten.js';
import { rasterizeQuads, filterArtworkBlobs } from './personmask.js';
import { runBench, formatBench } from './bench.js';
import { pickBackCamera } from './camera.js';
import { ENSEMBLE, wakeFor, answers, level, arrival, sixteenthMs, nextEighth } from './ensemble.js';

const URLS = {
  vision: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/vision_bundle.mjs',
  wasm: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm',
  hand: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
  seg: 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite',
  opencv: 'https://cdn.jsdelivr.net/npm/@techstark/opencv-js@4.10.0-release.1/dist/opencv.js',
};
const $ = (id) => document.getElementById(id);
const log = (...a) => console.log('[EDN]', ...a);
const status = (t) => { $('status').textContent = t; log('status', t); };
addEventListener('error', (e) => status('Hata: ' + (e.message || e)));
addEventListener('unhandledrejection', (e) => status('Hata: ' + ((e.reason && e.reason.message) || e.reason)));

const S = {
  facing: 'user', res: 720, frames: [], hands: [], W: 0, H: 0, looks: 0, lookSince: 0, shots: [], shotClock: 0,
  showSkel: true, useSeg: true, useMotionMask: true, showHud: false, hudFull: false,
  tally: { seeks: 0, uploads: 0, finds: 0, findMs: 0, loopMax: 0 }, trace: null,
  force: { hand: true, seg: null },                 // "Ölç" overrides; seg null = decide by what is on screen
  t: { hand: 0, seg: 0, find: 0, light: 0, fps: 0, loop: 0 },
  ready: { models: false, cv: false, pack: false },
};
window.__edn = S;

// ---------- models ----------
let hand = null, seg = null, cv = null;
async function loadModels() {
  const { FilesetResolver, HandLandmarker, ImageSegmenter } = await import(URLS.vision);
  const vision = await FilesetResolver.forVisionTasks(URLS.wasm);
  const handOptions = (delegate) => ({
    baseOptions: { modelAssetPath: URLS.hand, delegate }, runningMode: 'VIDEO', numHands: 2,
    minHandDetectionConfidence: 0.4, minHandPresenceConfidence: 0.4, minTrackingConfidence: 0.4,
  });
  try { hand = await HandLandmarker.createFromOptions(vision, handOptions('GPU')); S.handDelegate = 'GPU'; }
  catch (e) { log('hand GPU failed', e); hand = await HandLandmarker.createFromOptions(vision, handOptions('CPU')); S.handDelegate = 'CPU'; }
  // the segmenter's GPU path is broken on iOS Safari, so it runs on the CPU
  seg = await ImageSegmenter.createFromOptions(vision, {
    baseOptions: { modelAssetPath: URLS.seg, delegate: 'CPU' }, runningMode: 'VIDEO', outputCategoryMask: false, outputConfidenceMasks: true,
  });
  S.ready.models = true;
}
function loadOpenCV() {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = URLS.opencv; s.async = true;
    s.onload = async () => {
      let c = window.cv;
      if (c instanceof Promise) c = await c;
      if (c && c.Mat) { cv = c; resolve(); } else { c.onRuntimeInitialized = () => { cv = c; resolve(); }; }
    };
    s.onerror = () => reject(new Error('OpenCV yüklenemedi'));
    document.head.appendChild(s);
  }).then(() => { S.ready.cv = true; });
}
Promise.all([loadModels(), loadOpenCV()]).then(updateSetup).catch((e) => status('Model hatası: ' + e.message));

// ---------- packs ----------
$('files').addEventListener('change', async (e) => {
  let picked = [...e.target.files];
  if (picked.some(isZip)) {
    status('Zip açılıyor…');
    try { picked = await expandZips(picked); } catch (err) { status('Zip açılamadı: ' + err.message); return; }
  }
  const groups = groupFiles(picked);
  for (const g of groups) {
    if (!g.json) continue;
    try { g.cfg = JSON.parse(await g.json.text()); } catch { status(g.json.name + ' okunamadı'); }
  }
  await loadGroups(groups);
});
async function loadFromHash() {
  if (!location.hash.startsWith('#p=')) return;
  const pack = parseHash(location.hash);
  if (!pack) { status('Paket bağlantısı okunamadı.'); return; }
  status('Paket bağlantıdan yükleniyor…');
  try {
    const get = (u) => fetch(u).then((r) => { if (!r.ok) throw new Error(r.status + ' ' + u); return r.blob(); });
    const groups = await Promise.all(pack.frames.map(async (f) => {
      const [img, vid, aud] = await Promise.all([get(f.image), f.clip ? get(f.clip) : null, f.audio ? get(f.audio) : null]);
      return { name: f.name, img, vid, aud, cfg: f.settings };
    }));
    await loadGroups(groups);
  } catch (e) { status('Paket indirilemedi: ' + e.message); }
}
async function loadGroups(groups) {
  S.frames.forEach((f) => release(f.pic));
  S.frames = [];
  for (const g of groups) {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(g.img); });
    // a frame without a clip keeps video null: the picture itself is drawn, stirred by the finger
    let video = null;
    if (g.vid) {
      video = document.createElement('video');
      video.muted = true; video.playsInline = true; video.setAttribute('playsinline', ''); video.preload = 'auto';
      video.src = URL.createObjectURL(g.vid);
      await new Promise((res) => { video.onloadedmetadata = res; video.onerror = res; });
    }
    const aspect = img.naturalHeight / img.naturalWidth;
    // what a picture without a clip draws from: a copy no larger than it needs to be, since a phone photo can exceed what the GPU takes
    let fill = null;
    if (!video) {
      const k = Math.min(1, 1024 / Math.max(img.naturalWidth, img.naturalHeight));
      fill = document.createElement('canvas');
      fill.width = Math.round(img.naturalWidth * k); fill.height = Math.round(img.naturalHeight * k);
      fill.getContext('2d').drawImage(img, 0, 0, fill.width, fill.height);
    }
    S.frames.push({
      name: g.name, img, video, fill, aspect, cfg: { ...normalizeSettings(g.cfg, video ? video.duration : undefined), aspect }, st: createState(), ripple: null,
      aud: g.aud || null, sound: null, soundBack: null, playing: null, tone: null, scrub: createScrub(), tension: createTension(),
      H: null, Hinv: null, quad: null, found: false, inliers: 0, finger: null, pic: null, pat: null, pending: null, looks: 0, via: null,
      gain: [1, 1, 1], off: [0, 0, 0], tex: null, maskTex: null, fresh: 1,
      wake: 0, popAt: -1e9, settleAt: -1e9, answer: null,
    });
    if (video) watchFrames(S.frames.at(-1));
  }
  const list = $('packs');
  list.textContent = '';
  const lines = S.frames.length ? S.frames.map((f) => (f.video ? `${f.name} · klip ${f.video.duration.toFixed(1)} sn` : `${f.name} · klipsiz`) + (f.aud ? ' · sesli' : '')) : ['Resim bulunamadı'];
  for (const text of lines) { const li = document.createElement('li'); li.textContent = text; list.appendChild(li); }
  S.ready.pack = S.frames.length > 0;
  updateSetup();
}
function updateSetup() {
  const r = S.ready;
  $('start').disabled = !(r.models && r.cv && r.pack);
  $('scan').disabled = !(r.models && r.cv);
  status(!(r.models && r.cv) ? 'Modeller yükleniyor…' : !r.pack ? 'Modeller hazır. Paket dosyalarını seç.' : 'Hazır.');
}
const choice = (ids, key) => ids.forEach(([id, value]) => { $(id).onclick = () => { S[key] = value; ids.forEach(([other, v]) => $(other).classList.toggle('on', v === value)); }; });
choice([['camUser', 'user'], ['camEnv', 'environment']], 'facing');
choice([['res720', 720], ['res1080', 1080]], 'res');
loadFromHash().catch((e) => { log('hash', e); status('Paket bağlantısı okunamadı.'); });

// ---------- sound ----------
// made on the start tap (browsers only allow sound after one); see audio.js
let A = null;

// ---------- camera ----------
const cam = document.createElement('video');
cam.muted = true; cam.playsInline = true; cam.setAttribute('playsinline', ''); cam.autoplay = true;
let stream = null;
async function startCamera() {
  if (stream) stream.getTracks().forEach((t) => t.stop());
  const full = S.res === 1080;
  const size = { width: { ideal: full ? 1920 : 1280 }, height: { ideal: full ? 1080 : 720 }, frameRate: { ideal: 30 } };
  const open = (which) => navigator.mediaDevices.getUserMedia({ audio: false, video: { ...which, ...size } });
  stream = await open({ facingMode: S.facing });
  // an iPhone Pro hands out a camera that hops between lenses; the plain back camera stays on one (see camera.js)
  if (S.facing === 'environment') {
    try {
      const list = await navigator.mediaDevices.enumerateDevices(), id = pickBackCamera(list);
      S.cameras = list.filter((d) => d.kind === 'videoinput').map((d) => d.label);
      if (id && id !== stream.getVideoTracks()[0].getSettings().deviceId) {
        stream.getTracks().forEach((t) => t.stop());
        stream = await open({ deviceId: { exact: id } });
      }
    } catch { if (!stream.active) stream = await open({ facingMode: S.facing }); }
  }
  S.camLabel = stream.getVideoTracks()[0].label || '';
  cam.srcObject = stream;
  await cam.play();
  $('view').classList.toggle('mirror', S.facing === 'user');   // the screen is a mirror; the recording is not
  S.W = 0;
  S.focus = { state: 'serbest', since: performance.now() };
  restartSearch();
}
// A hand reaching in close to the camera pulls the focus onto itself and the wall goes soft. Once frames are found and no hand
// has been in view for a while, the camera is focused on the wall, and the focus is held there.
async function holdFocus() {
  const track = stream?.getVideoTracks()[0];
  const caps = track?.getCapabilities?.() ?? {};
  const now = track?.getSettings?.() ?? {};
  const modes = caps.focusMode || [];
  const near = typeof now.focusDistance === 'number' ? now.focusDistance : null;
  try {
    if (modes.includes('manual')) {
      await track.applyConstraints({ advanced: [near !== null ? { focusMode: 'manual', focusDistance: near } : { focusMode: 'manual' }] });
      return 'kilitli' + (near !== null ? ` (${near.toFixed(2)} m)` : '');
    }
    if (caps.focusDistance) {
      // no way to hold the focus where it is: put it at the wall, a few metres off, or where the camera has it now.
      // An iPhone lists only the nearest distance its lens can focus at and takes the request without acting on it,
      // so the focus counts as held only if the camera then reports it there.
      const d = near !== null ? near : Math.min(caps.focusDistance.max || 3, Math.max(caps.focusDistance.min || 0, 3));
      await track.applyConstraints({ advanced: [{ focusDistance: d }] });
      const got = track.getSettings?.().focusDistance;
      return typeof got === 'number' && Math.abs(got - d) < 0.05 ? `sabit ${d.toFixed(2)} m` : 'telefon uygulamadı';
    }
  } catch (e) { return 'kilitlenemedi: ' + e.message; }
  return 'telefon izin vermiyor';
}
// A hand or an arm near the lens also swings the camera's exposure and colour: the wall turns bright and yellow, then
// white again, and the clips drawn in the room's light swing with it. Held with the focus, where the phone allows.
async function holdLight() {
  const track = stream?.getVideoTracks()[0];
  const caps = track?.getCapabilities?.() ?? {}, now = track?.getSettings?.() ?? {};
  const held = [];
  const tryHold = async (key, extra, name) => {
    if (!(caps[key] || []).includes('manual')) return;
    try { await track.applyConstraints({ advanced: [{ [key]: 'manual', ...extra }] }); held.push(name); } catch { /* left to the phone */ }
  };
  await tryHold('exposureMode', typeof now.exposureTime === 'number' ? { exposureTime: now.exposureTime } : {}, 'pozlama');
  await tryHold('whiteBalanceMode', typeof now.colorTemperature === 'number' ? { colorTemperature: now.colorTemperature } : {}, 'renk');
  return held.length ? held.join('+') + ' kilitli' : 'ışık telefonda';
}
async function freeFocus() {
  const track = stream?.getVideoTracks()[0];
  const caps = track?.getCapabilities?.() ?? {};
  for (const key of ['focusMode', 'exposureMode', 'whiteBalanceMode']) {
    if ((caps[key] || []).includes('continuous')) { try { await track.applyConstraints({ advanced: [{ [key]: 'continuous' }] }); } catch { /* keep as it is */ } }
  }
}
function watchFocus(now) {
  const f = S.focus;
  if (f?.state !== 'serbest') return;
  if (S.hands.length) { f.since = now; return; }
  if (now - f.since < 1500 || !S.frames.some((x) => x.found)) return;
  f.state = 'kilitleniyor…';
  holdFocus().then((st) => { f.state = st; }, (e) => { f.state = 'kilitlenemedi: ' + e.message; })
    .then(holdLight).then((st) => { f.light = st; }, () => { f.light = 'ışık telefonda'; });
}
// every frame is looked for afresh: quickly at first, then less often, and after a minute no more (see locate.js)
function restartSearch() {
  S.looks = 0; S.lookSince = performance.now();
  S.frames.forEach((f) => { f.found = false; f.pending = null; f.looks = 0; f.via = null; });
}

// ---------- WebGL ----------
const glc = $('gl'), ov = $('ov'), octx = ov.getContext('2d');
const gl = glc.getContext('webgl2', { preserveDrawingBuffer: false, premultipliedAlpha: false, antialias: false });
const VS = `#version 300 es
in vec2 p; out vec2 vUV; void main(){ vUV = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;
const FS_CAM = `#version 300 es
precision highp float; in vec2 vUV; out vec4 o; uniform sampler2D uCam;
void main(){ o = vec4(texture(uCam, vec2(vUV.x, 1.0 - vUV.y)).rgb, 1.0); }`;
// The clip is drawn only where it differs from the picture (uMask), in the room's light (uGain, uOff),
// and never over a real person or the hand (uSeg, uHand).
// A clip may reach past its picture onto the wall (uSpill: left, top, right, bottom, in picture sizes). Such a clip carries
// its matte below the picture in the same video (uMatte: the picture's share of the height, the matte's top and height):
// the whole picture is drawn, and on the wall only what the clip puts there, so the real wall shows everywhere else.
// An older pack without a matte is drawn only where it differs, right now, from its own first frame (uRest).
const FS_CLIP = `#version 300 es
precision highp float; in vec2 vUV; out vec4 o;
uniform sampler2D uClip, uSeg, uHand, uMask, uCam, uRest; uniform mat3 uHinv, uH; uniform vec2 uSize; uniform vec3 uGain, uOff;
uniform float uAlpha, uUseSeg, uUseMask, uAspect, uStill, uDiff; uniform vec4 uRipple, uSpill;   // ripple: centre xy, strength, phase
uniform vec3 uMatte;
float covered(vec2 t){ return max(uUseSeg * texture(uSeg, t).r, texture(uHand, t).r); }
vec2 toClip(vec2 f){ return vec2((f.x + uSpill.x) / (1.0 + uSpill.x + uSpill.z), (f.y + uSpill.y) / (1.0 + uSpill.y + uSpill.w)); }
void main(){
  vec2 t = vec2(vUV.x, 1.0 - vUV.y);
  vec3 p = uHinv * vec3(t * uSize, 1.0);
  if (p.z <= 0.0) discard;
  vec2 f = p.xy / p.z, c = toClip(f); float e = 0.004;
  float edge = smoothstep(0.0, e, c.x) * smoothstep(0.0, e, c.y) * smoothstep(0.0, e, 1.0 - c.x) * smoothstep(0.0, e, 1.0 - c.y);
  if (edge <= 0.0) discard;
  vec2 d = vec2(f.x - uRipple.x, (f.y - uRipple.y) * uAspect); float r = length(d);
  float wave = uRipple.z * sin(r * 34.0 - uRipple.w) * exp(-r * 2.4) * smoothstep(0.0, 0.04, r);
  vec2 g = f + vec2(d.x, d.y / uAspect) / max(r, 0.0001) * wave * 0.04, gc = toClip(g);
  vec3 c0 = clamp(texture(uClip, vec2(gc.x, gc.y * uMatte.x)).rgb * uGain + uOff, 0.0, 1.0);
  if (uStill > 0.5) {
    // a picture without a clip ripples in the camera's own pixels, so at rest nothing changes on screen;
    // the stored photo only fills in where the rippled pixel would come from behind a hand or a person
    vec3 q = uH * vec3(g, 1.0); vec2 s = q.xy / q.z / uSize;
    c0 = mix(texture(uCam, s).rgb, c0, covered(s));
  }
  c0 = clamp(c0 + wave * 0.1, 0.0, 1.0);
  float occ = covered(t);
  float motion = mix(1.0, texture(uMask, f).r, uUseMask);
  if (uMatte.z > 0.0) motion = mix(1.0, texture(uClip, vec2(c.x, uMatte.y + c.y * uMatte.z)).r, uDiff);
  else if (uDiff > 0.5) {
    // compared a little blurred, so the grain of the video does not count as movement
    vec3 k = abs(texture(uClip, gc, 2.0).rgb - texture(uRest, gc, 2.0).rgb);
    motion = smoothstep(0.045, 0.11, max(k.r, max(k.g, k.b)));
  }
  o = vec4(c0, uAlpha * edge * (1.0 - occ) * motion);
}`;
// Pixel shots from a frame that fires (see hits.js): each spot hit breaks into blocks of the camera's own picture,
// in fewer colours, like old game graphics; a shot in flight is a row of blocks, pink with a white head.
const FS_HIT = `#version 300 es
precision highp float; in vec2 vUV; out vec4 o;
uniform sampler2D uCam; uniform vec2 uSize; uniform vec4 uBlast[6], uBolt[6]; uniform float uBlock;
void main(){
  vec2 t = vec2(vUV.x, 1.0 - vUV.y), px = t * uSize;
  vec4 acc = vec4(0.0);
  for (int i = 0; i < 6; i++) {
    vec4 b = uBlast[i];
    if (b.w <= 0.0 || length(px - b.xy) > b.z) continue;
    float block = max(2.0, b.w * b.z * 0.22);
    vec2 cell = (floor(px / block) + 0.5) * block;
    float a = b.w * (1.0 - smoothstep(b.z * 0.55, b.z, length(cell - b.xy)));
    vec3 c = floor(texture(uCam, cell / uSize).rgb * 6.0 + 0.5) / 6.0;
    if (a > acc.a) acc = vec4(c, a);
  }
  vec2 cell = (floor(px / uBlock) + 0.5) * uBlock;
  for (int i = 0; i < 6; i++) {
    vec4 l = uBolt[i];
    if (l.x < 0.0) continue;
    vec2 ab = l.zw - l.xy;
    float h = clamp(dot(cell - l.xy, ab) / max(dot(ab, ab), 1.0), 0.0, 1.0);
    if (length(cell - l.xy - ab * h) < uBlock * 0.75) acc = vec4(mix(vec3(1.0, 0.31, 0.85), vec3(1.0), smoothstep(0.6, 1.0, h)), 1.0);
  }
  if (acc.a <= 0.0) discard;
  o = acc;
}`;
function program(fs) {
  const make = (type, src) => {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const p = gl.createProgram();
  gl.attachShader(p, make(gl.VERTEX_SHADER, VS)); gl.attachShader(p, make(gl.FRAGMENT_SHADER, fs));
  gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = {};
  for (const n of ['uCam', 'uClip', 'uSeg', 'uHand', 'uMask', 'uHinv', 'uSize', 'uGain', 'uOff', 'uAlpha', 'uUseSeg', 'uUseMask', 'uAspect', 'uRipple', 'uH', 'uStill', 'uRest', 'uSpill', 'uDiff', 'uBlast', 'uBolt', 'uBlock', 'uMatte']) u[n] = gl.getUniformLocation(p, n);
  return { p, u };
}
const P_CAM = program(FS_CAM), P_CLIP = program(FS_CLIP), P_HIT = program(FS_HIT);
// The skeleton and the frame outlines are drawn into the picture itself, as thin strips of triangles: a recording then takes
// the picture as it is, with no copy through a second canvas, which on a phone costs as much as all the rest.
const P_LINE = (() => {
  const make = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const p = gl.createProgram();
  gl.attachShader(p, make(gl.VERTEX_SHADER, `#version 300 es
in vec2 p; in vec4 c; out vec4 vC; uniform vec2 uSize;
void main(){ vC = c; gl_Position = vec4(p.x / uSize.x * 2.0 - 1.0, 1.0 - p.y / uSize.y * 2.0, 0.0, 1.0); }`));
  gl.attachShader(p, make(gl.FRAGMENT_SHADER, `#version 300 es
precision mediump float; in vec4 vC; out vec4 o; void main(){ o = vC; }`));
  gl.bindAttribLocation(p, 0, 'p'); gl.bindAttribLocation(p, 1, 'c'); gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  return { p, uSize: gl.getUniformLocation(p, 'uSize') };
})();
const lineVao = gl.createVertexArray(), lineBuf = gl.createBuffer();
gl.bindVertexArray(lineVao); gl.bindBuffer(gl.ARRAY_BUFFER, lineBuf);
gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 24, 0);
gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 24, 8);
gl.bindVertexArray(null);
gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
function texture() {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  return t;
}
function bytesTexture(w, h, data) {
  const t = texture();
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, data);
  return t;
}
const T_CAM = texture(), T_SEG = texture(), T_HAND = texture(), T_WHITE = bytesTexture(1, 1, new Uint8Array([255]));
const handCv = document.createElement('canvas'), hctx = handCv.getContext('2d');
const segCv = document.createElement('canvas'), segCtx = segCv.getContext('2d');   // the segmenter looks at a small copy

function fitView() {
  const s = Math.min(innerWidth / S.W, innerHeight / S.H);
  $('view').style.width = S.W * s + 'px'; $('view').style.height = S.H * s + 'px';
}
function resize() {
  S.W = cam.videoWidth; S.H = cam.videoHeight;
  glc.width = ov.width = S.W; glc.height = ov.height = S.H;
  handCv.width = 256; handCv.height = Math.round(256 * S.H / S.W);
  segCv.width = 192; segCv.height = Math.round(192 * S.H / S.W);
  frameMap = null;
  fitView();
  log('camera', S.W + 'x' + S.H);
}
addEventListener('resize', () => { if (S.W) fitView(); });

// ---------- find the frames: by their pictures, or on outlines traced on the wall (see search.js) ----------
const grab = document.createElement('canvas'), gctx = grab.getContext('2d', { willReadFrequently: true });
const small = document.createElement('canvas'), sctx = small.getContext('2d', { willReadFrequently: true });
function drawPicture(fr, w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const cx = c.getContext('2d', { willReadFrequently: true });
  cx.imageSmoothingQuality = 'high';
  cx.drawImage(fr.img, 0, 0, w, h);
  return cx.getImageData(0, 0, w, h);
}
function referenceFeatures(fr) {
  if (fr.pic) return;
  const px = drawPicture(fr, MATCH.pictureWidth, Math.round(MATCH.pictureWidth * fr.aspect));
  fr.refPx = px; fr.rw = px.width; fr.rh = px.height;   // the room's light is matched against these pixels
  fr.pic = describePicture(cv, px);
  const [tw, th] = thumbSize(fr.aspect);
  fr.pat = picturePattern(drawPicture(fr, tw * 4, th * 4).data, fr.aspect);
}
function findFrames() {
  if (!cv || !S.W) return;
  const t0 = performance.now();
  S.frames.forEach(referenceFeatures);
  grab.width = S.W; grab.height = S.H;
  gctx.drawImage(cam, 0, 0);
  const camPx = gctx.getImageData(0, 0, S.W, S.H), k = Math.min(1, 960 / Math.max(S.W, S.H));
  small.width = Math.round(S.W * k); small.height = Math.round(S.H * k);
  sctx.drawImage(cam, 0, 0, small.width, small.height);
  const locked = look(cv, S.frames, camPx, sctx.getImageData(0, 0, small.width, small.height));
  for (const fr of locked) { matchLight(fr, camPx, 1, 1); log('found', fr.name, 'by', fr.via, fr.inliers, fr.spread ? fr.spread.map((s) => s.toFixed(2)).join('x') : ''); }
  if (locked.length) frameMap = null;
  S.t.find = performance.now() - t0; S.tally.finds++; S.tally.findMs += S.t.find;
}

// ---------- the room's light ----------
function matchLight(fr, camPx, s, blend) {
  const xs = [[], [], []], ys = [[], [], []];
  for (let k = 0; k < 1200; k++) {
    const u = 0.04 + Math.random() * 0.92, v = 0.04 + Math.random() * 0.92, p = Hm.apply(fr.H, u, v);
    const cx = Math.round(p[0] * s), cy = Math.round(p[1] * s);
    if (cx < 0 || cy < 0 || cx >= camPx.width || cy >= camPx.height) continue;
    const ri = (Math.round(v * (fr.rh - 1)) * fr.rw + Math.round(u * (fr.rw - 1))) * 4, ci = (cy * camPx.width + cx) * 4;
    for (let c = 0; c < 3; c++) { xs[c].push(fr.refPx.data[ri + c] / 255); ys[c].push(camPx.data[ci + c] / 255); }
  }
  for (let c = 0; c < 3; c++) {
    const [gain, offset] = fitGainOffset(xs[c], ys[c]);
    fr.gain[c] += (gain - fr.gain[c]) * blend; fr.off[c] += (offset - fr.off[c]) * blend;
  }
}
// a phone keeps changing its exposure: refresh once a second, for frames no hand is over
const lightCv = document.createElement('canvas'), lctx = lightCv.getContext('2d', { willReadFrequently: true });
function refreshLight() {
  const handBoxes = S.hands.map((lm) => {
    const xs = lm.map((p) => p.x * S.W), ys = lm.map((p) => p.y * S.H), pad = 0.08 * S.W;
    return [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad];
  });
  const free = S.frames.filter((fr) => {
    if (!fr.found) return false;
    const xs = fr.quad.map((p) => p[0]), ys = fr.quad.map((p) => p[1]);
    return !handBoxes.some((b) => b[0] < Math.max(...xs) && b[2] > Math.min(...xs) && b[1] < Math.max(...ys) && b[3] > Math.min(...ys));
  });
  if (!free.length) return;
  const t0 = performance.now(), s = Math.min(1, 360 / Math.max(S.W, S.H));
  lightCv.width = Math.round(S.W * s); lightCv.height = Math.round(S.H * s);
  lctx.drawImage(cam, 0, 0, lightCv.width, lightCv.height);
  const px = lctx.getImageData(0, 0, lightCv.width, lightCv.height);
  for (const fr of free) matchLight(fr, px, s, 0.35);
  S.t.light = performance.now() - t0;
}

// ---------- who is in front: the hand (from its skeleton) and the body (from the segmenter) ----------
const CHAINS = [[0, 1, 2, 3, 4], [0, 5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [0, 17, 18, 19, 20], [5, 9, 13, 17]];
function drawHandMask() {
  const w = handCv.width, h = handCv.height;
  hctx.fillStyle = '#000'; hctx.fillRect(0, 0, w, h);
  hctx.fillStyle = hctx.strokeStyle = '#fff'; hctx.lineCap = hctx.lineJoin = 'round';
  for (const lm of S.hands) {
    const P = lm.map((p) => [p.x * w, p.y * h]), size = Math.hypot(P[0][0] - P[9][0], P[0][1] - P[9][1]);
    hctx.beginPath(); for (const i of [0, 1, 2, 5, 9, 13, 17]) hctx.lineTo(P[i][0], P[i][1]); hctx.closePath(); hctx.fill();
    hctx.lineWidth = Math.max(2, size * 0.26);
    for (const chain of CHAINS) { hctx.beginPath(); chain.forEach((i, k) => (k ? hctx.lineTo(...P[i]) : hctx.moveTo(...P[i]))); hctx.stroke(); }
  }
}
let frameMap = null, lastOcclusion = null;
function onSegmented(result) {
  const m = result.confidenceMasks && result.confidenceMasks[0];
  if (!m) return;
  const w = m.width, h = m.height;
  if (!frameMap || frameMap.length !== w * h) {
    frameMap = rasterizeQuads(S.frames.filter((f) => f.found).map((f) => f.quad.map((p) => [p[0] / S.W, p[1] / S.H])), w, h);
  }
  lastOcclusion = filterArtworkBlobs(m.getAsFloat32Array(), w, h, frameMap);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, T_SEG);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, lastOcclusion);
}

// ---------- pixel shots from a frame that fires at the others ----------
function fire(fr, now) {
  const q = fr.quad, from = [(q[0][0] + q[1][0]) / 2, (q[0][1] + q[1][1]) / 2];
  const targets = S.frames.filter((f) => f !== fr && f.found).map((f) => ({ quad: f.quad, id: S.frames.indexOf(f) }));
  S.shots = planHits(from, targets, fr.cfg.hits, now / 1000 + 0.35);
  S.shotClock = now / 1000;
}
// each shot that lands sounds a note on the frame it hit, in that frame's own voice
function hitSounds(now) {
  if (!S.shots.length) return;
  for (const s of landed(S.shots, S.shotClock, now / 1000)) {
    const f = S.frames[s.id];
    if (!f || !f.found) continue;
    const [u, v] = Hm.apply(f.Hinv, s.to[0], s.to[1]);
    A.pluck(s.id, { cx: Math.min(3, Math.max(0, Math.floor(u * 4))), cy: Math.min(3, Math.max(0, Math.floor(v * 4))) }, f.cfg.voice);
  }
  S.shotClock = now / 1000;
}

// ---------- fingers → frames ----------
// the other frames answer a pop: a wave across the wall, nearer frames first, each on the beat with a note (ensemble.js)
function answerPop(fr, nowS) {
  const from = S.frames.indexOf(fr);
  const centres = S.frames.map((f) => (f.found && (f === fr || (f.st.mode === 'idle' && f.st.alpha < 0.01)) ? Hm.apply(f.H, 0.5, 0.5) : null));
  for (const a of answers(centres, from, nowS)) {
    const g = S.frames[a.index];
    if (g.answer && nowS - g.answer.at < ENSEMBLE.life * 0.5) continue;   // still answering the last one
    const [u, v, w] = Hm.apply(g.Hinv, centres[from][0], centres[from][1]);
    const p = w > 0 ? arrival(u, v) : { u: 0.5, v: 0.5 };
    g.answer = { at: a.at, u: p.u, v: p.v };
    A.pluck(a.index, { cx: Math.min(3, Math.floor(p.u * 4)), cy: Math.min(3, Math.floor(p.v * 4)) }, g.cfg.voice, 0.2, a.at - nowS);
  }
}
// an answering frame ripples in the camera's own pixels, from the edge the wave came in by
function answerRipple(fr, nowS) {
  if (!fr.answer || fr.st.alpha > 0.01) return null;
  const t = nowS - fr.answer.at, k = level(t, ENSEMBLE.life);
  return k > 0.01 ? { u: fr.answer.u, v: fr.answer.v, strength: 0.8 * k, phase: t * 9 } : null;
}

function updateFrames(now, dt) {
  const tips = S.hands.map((lm) => [lm[8].x * S.W, lm[8].y * S.H]);
  for (const fr of S.frames) {
    if (!fr.found) continue;
    if (fr === S.benchClip) { fr.st.alpha = 1; continue; }
    let finger = null, best = Infinity, wake = 0;
    for (const [x, y] of tips) {
      const [u, v, w] = Hm.apply(fr.Hinv, x, y);
      if (w > 0) wake = Math.max(wake, wakeFor(u, v, fr.aspect));
      if (w <= 0 || u < -0.05 || u > 1.05 || v < -0.05 || v > 1.05) continue;
      const d = Math.hypot(u - fr.cfg.hs.x, (v - fr.cfg.hs.y) * fr.aspect);
      if (d < best) { best = d; finger = { u, v }; }
    }
    fr.finger = finger;
    fr.wake += (wake - fr.wake) * Math.min(1, dt * (wake > fr.wake ? 10 : 4));
    if (!fr.video) {
      const still = stepStill(fr.st, fr.cfg, finger, now, dt);
      if (still.pluck) A.pluck(S.frames.indexOf(fr), still.pluck, fr.cfg.voice);
      fr.ripple = still.ripple;
      continue;
    }
    const vid = fr.video;
    const act = step(fr.st, fr.cfg, finger, now, dt, { time: vid.currentTime, duration: vid.duration, ended: vid.ended, seeking: vid.seeking, grid: sixteenthMs() });
    if (act.seek !== null) { vid.currentTime = act.seek; S.tally.seeks++; }
    if (act.play) vid.play().catch(() => {});
    if (act.pause) vid.pause();
    if (act.pop) {
      if (fr.sound) A.playClip(fr, act.seek ?? fr.cfg.popAt); else A.pop();
      log('pop', fr.name); if (fr.cfg.hits) fire(fr, now);
      fr.popAt = now / 1000; answerPop(fr, now / 1000);
    }
    // the clip has come to rest: the frame glows a moment and signs off with its own note, quietly
    if (act.pause && fr.st.mode === 'idle') {
      fr.settleAt = nextEighth(now / 1000);
      A.pluck(S.frames.indexOf(fr), { cx: 0, cy: 3 }, fr.cfg.voice, 0.12, fr.settleAt - now / 1000);
    }
    if (act.pluck) A.pluck(S.frames.indexOf(fr), act.pluck, fr.cfg.voice);
    // while the finger pulls, the clip's own sound follows it; a clip without sound gets a stretched tone instead
    if (fr.st.mode === 'inflate') {
      if (fr.sound) { const g = scrubStep(fr.scrub, fr.st.t, now / 1000, fr.sound.duration); if (g) A.grain(fr, g); }
      else { const t = tensionStep(fr.tension, fr.st.t, fr.cfg.inflateEnd, dt); A.tone(fr, t.freq, t.gain * fr.st.alpha); }
    } else {
      A.tone(fr, 0, 0);
      fr.scrub = createScrub(); fr.tension = createTension();   // the next pull starts fresh
      if (fr.st.mode === 'idle') A.stopClip(fr);
    }
  }
}

// ---------- draw ----------
function render() {
  gl.viewport(0, 0, S.W, S.H); gl.disable(gl.BLEND);
  gl.useProgram(P_CAM.p); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, T_CAM);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cam);
  gl.uniform1i(P_CAM.u.uCam, 0); gl.drawArrays(gl.TRIANGLES, 0, 3);
  // a clip is drawn only once one of its frames has reached the GPU: while it is still seeking there is nothing to show
  for (const fr of S.frames) if (!fr.hasFrame || needsRest(fr)) uploadClip(fr);
  // an older clip that reaches onto the wall waits for its first frame to be kept, which tells its movement from the wall
  // (a picture without a clip ripples inside itself, whatever its settings say about reaching past it)
  const nowS = performance.now() / 1000;
  for (const f of S.frames) f.answerNow = f.found && f.hasFrame ? answerRipple(f, nowS) : null;
  const active = S.frames.filter((f) => f.found && f.hasFrame && (f.st.alpha > 0.01 || f.answerNow) && !needsRest(f));
  if (active.length) drawClips(active);
  drawHits();
}
// A clip goes to the GPU only when the video has a new frame for it: the app draws more often than a clip has frames,
// and on a phone copying a large frame, with its smaller copies for drawing it small, is what costs most.
function watchFrames(fr) {
  const v = fr.video;
  if (!v.requestVideoFrameCallback) { fr.fresh = null; return; }   // no way to tell: copy every time
  const seen = () => { fr.fresh = Math.max(fr.fresh, 1); v.requestVideoFrameCallback(seen); };
  v.requestVideoFrameCallback(seen);
  // after a jump the new frame may come a moment later than the event: copy a few times to be sure of it
  v.addEventListener('seeked', () => { fr.fresh = 2; });
}
// a clip that reaches onto the wall without a matte of its own tells what it adds there by its first frame
const needsRest = (fr) => !!(fr.video && fr.cfg.spill && !fr.cfg.matte && !fr.restTex);
function drawClips(active) {
  gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, T_HAND);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, handCv);
  gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.useProgram(P_CLIP.p);
  const u = P_CLIP.u;
  gl.uniform1i(u.uClip, 0); gl.uniform1i(u.uSeg, 1); gl.uniform1i(u.uHand, 2); gl.uniform1i(u.uMask, 3); gl.uniform1i(u.uCam, 4); gl.uniform1i(u.uRest, 5);
  gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, T_CAM);
  gl.uniform2f(u.uSize, S.W, S.H); gl.uniform1f(u.uUseSeg, S.useSeg ? 1 : 0);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, T_SEG);
  for (const fr of active) {
    const mask = fr.cfg.mask;
    gl.activeTexture(gl.TEXTURE3);
    if (mask && !fr.maskTex) fr.maskTex = bytesTexture(mask.w, mask.h, mask.data);
    gl.bindTexture(gl.TEXTURE_2D, fr.maskTex || T_WHITE);
    uploadClip(fr);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, fr.tex);
    const ans = fr.st.alpha > 0.01 ? null : fr.answerNow;
    gl.uniform1f(u.uUseMask, mask && S.useMotionMask && !ans ? 1 : 0);
    const sp = fr.video && !ans ? fr.cfg.spill : null;
    gl.uniform4f(u.uSpill, sp ? sp.left : 0, sp ? sp.top : 0, sp ? sp.right : 0, sp ? sp.bottom : 0);
    gl.uniform1f(u.uDiff, sp && S.useMotionMask ? 1 : 0);
    const mt = fr.video && sp ? fr.cfg.matte : null;
    gl.uniform3f(u.uMatte, mt ? mt.clip : 1, mt ? mt.top : 0, mt ? mt.height : 0);
    gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, fr.restTex || T_WHITE);
    const h = fr.Hinv;
    gl.uniformMatrix3fv(u.uHinv, false, [h[0], h[3], h[6], h[1], h[4], h[7], h[2], h[5], h[8]]);
    gl.uniform3fv(u.uGain, fr.gain); gl.uniform3fv(u.uOff, fr.off); gl.uniform1f(u.uAlpha, ans ? 1 : fr.st.alpha);
    const rp = ans || fr.ripple;
    const k = fr.H;
    gl.uniformMatrix3fv(u.uH, false, [k[0], k[3], k[6], k[1], k[4], k[7], k[2], k[5], k[8]]); gl.uniform1f(u.uStill, fr.video && !ans ? 0 : 1);
    gl.uniform1f(u.uAspect, fr.aspect); gl.uniform4f(u.uRipple, rp ? rp.u : 0.5, rp ? rp.v : 0.5, rp ? rp.strength : 0, rp ? rp.phase : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
// the pixel shots in flight and the spots they have hit
function drawHits() {
  if (!S.shots.length) return;
  const st = hitState(S.shots, performance.now() / 1000);
  if (st.done) { S.shots = []; return; }
  const blast = new Float32Array(24), bolt = new Float32Array(24).fill(-1);
  st.blasts.slice(0, 6).forEach((b, i) => blast.set([b.at[0], b.at[1], b.radius, b.k], i * 4));
  st.bolts.slice(0, 6).forEach((b, i) => bolt.set([b.a[0], b.a[1], b.b[0], b.b[1]], i * 4));
  gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.useProgram(P_HIT.p);
  gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, T_CAM);
  gl.uniform1i(P_HIT.u.uCam, 4); gl.uniform2f(P_HIT.u.uSize, S.W, S.H);
  gl.uniform4fv(P_HIT.u.uBlast, blast); gl.uniform4fv(P_HIT.u.uBolt, bolt); gl.uniform1f(P_HIT.u.uBlock, Math.max(3, S.W / 200));
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}
function uploadClip(fr) {
  if (fr.video ? fr.video.readyState < 2 : fr.hasFrame) return;   // a picture without a clip is uploaded once
  if (fr.video && fr.hasFrame && fr.fresh === 0 && !needsRest(fr)) return;   // the frame on the GPU is still the current one
  if (fr.fresh) fr.fresh -= 1;
  if (fr.video) S.tally.uploads++;
  gl.activeTexture(gl.TEXTURE0);
  if (!fr.tex) fr.tex = texture();
  gl.bindTexture(gl.TEXTURE_2D, fr.tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, fr.video || fr.fill);
  gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);   // no grain when drawn small
  fr.hasFrame = true;
  // a clip that reaches onto the wall keeps its first frame, the picture and wall at rest, to tell what moves
  if (needsRest(fr) && !fr.video.seeking && fr.video.currentTime < 0.001) {
    fr.restTex = texture();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, fr.video);
    gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  }
}
const BONES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17]];
let overlayDirty = false;
const BONE = [232 / 255, 226 / 255, 212 / 255, 0.9], JOINT = [232 / 255, 195 / 255, 122 / 255, 1];
const OUTLINE = [120 / 255, 220 / 255, 200 / 255, 0.9], POPPED = [1, 107 / 255, 91 / 255, 1];
// the show's own light, one warm colour for every frame: the frames' wood and the wall's white, lit
const LIGHT = [1, 228 / 255, 178 / 255];
const lit = (a) => [LIGHT[0], LIGHT[1], LIGHT[2], Math.min(1, a)];
const lines = [];
function strip(x0, y0, x1, y1, w, c) {
  const l = Math.hypot(x1 - x0, y1 - y0) || 1, nx = (-(y1 - y0) / l) * w / 2, ny = ((x1 - x0) / l) * w / 2;
  for (const [x, y] of [[x0 + nx, y0 + ny], [x0 - nx, y0 - ny], [x1 + nx, y1 + ny], [x1 + nx, y1 + ny], [x0 - nx, y0 - ny], [x1 - nx, y1 - ny]]) lines.push(x, y, c[0], c[1], c[2], c[3]);
}
function edges(fr, w, c) { fr.quad.forEach((p, i) => { const q = fr.quad[(i + 1) % fr.quad.length]; strip(p[0], p[1], q[0], q[1], w, c); }); }
function ring(fr, r, w, c) {
  const hs = fr.cfg.hs;
  let prev = null;
  for (let k = 0; k <= 48; k++) {
    const a = (k / 48) * Math.PI * 2, p = Hm.apply(fr.H, hs.x + Math.cos(a) * r, hs.y + (Math.sin(a) * r) / fr.aspect);
    if (prev) strip(prev[0], prev[1], p[0], p[1], w, c);
    prev = p;
  }
}
// With "Bilgi" open every frame shows its outline and target ring in test colours. Otherwise the wall stays a wall
// until a hand comes near: a frame wakes with a warm line round its edge and a ring at its target, all frames alike;
// a pop is marked by one ring going out; an answering frame and a clip coming to rest glow a moment.
function frameLights(lw, nowS) {
  for (const fr of S.frames) {
    if (!fr.found) continue;
    const hs = fr.cfg.hs, r = hs.r0 + (hs.r1 - hs.r0) * (fr.st.t / fr.cfg.inflateEnd);
    if (S.showHud) { const c = fr.st.mode === 'pop' ? POPPED : OUTLINE; edges(fr, lw, c); ring(fr, r, lw, c); continue; }
    const ans = fr.answer ? 0.8 * level(nowS - fr.answer.at, ENSEMBLE.life) : 0;
    const glow = Math.max(fr.st.mode === 'pop' || fr.st.mode === 'cool' ? 0 : 0.75 * fr.wake, 0.7 * level(nowS - fr.settleAt, ENSEMBLE.settle), ans);
    if (glow > 0.02) { edges(fr, lw * 6, lit(glow * 0.22)); edges(fr, lw * 1.5, lit(glow * 0.95)); }
    if ((fr.st.mode === 'idle' || fr.st.mode === 'inflate') && fr.wake > 0.02) ring(fr, r, lw, lit(fr.wake * 0.9));
    const t = (nowS - fr.popAt) / ENSEMBLE.flash, k = level(nowS - fr.popAt, ENSEMBLE.flash);
    if (k > 0.01) ring(fr, hs.r1 * (1 + 2.5 * t), lw * (1 + 1.5 * (1 - t)), lit(k));
  }
}
function overlay() {
  if (S.scan) { drawScan(); overlayDirty = true; return; }
  if (overlayDirty) { octx.clearRect(0, 0, S.W, S.H); overlayDirty = false; }
  lines.length = 0;
  const lw = Math.max(1.5, S.W / 600);
  if (S.showSkel) {
    for (const lm of S.hands) {
      for (const [a, b] of BONES) strip(lm[a].x * S.W, lm[a].y * S.H, lm[b].x * S.W, lm[b].y * S.H, lw, BONE);
      for (const p of lm) { const x = p.x * S.W, y = p.y * S.H, r = lw * 1.6; strip(x - r, y, x + r, y, 2 * r, JOINT); }
    }
  }
  frameLights(lw, performance.now() / 1000);
  if (!lines.length) return;
  gl.viewport(0, 0, S.W, S.H); gl.enable(gl.BLEND);
  gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
  gl.useProgram(P_LINE.p); gl.uniform2f(P_LINE.uSize, S.W, S.H);
  gl.bindVertexArray(lineVao); gl.bindBuffer(gl.ARRAY_BUFFER, lineBuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(lines), gl.STREAM_DRAW);
  gl.drawArrays(gl.TRIANGLES, 0, lines.length / 6);
  gl.bindVertexArray(null);
}

// ---------- what each second of a recording cost, kept beside it ----------
// A phone shows only what happens while someone plays; this log says where its time went, second by second.
let traceAt = 0, traceStats = null;   // made when a recording starts (fresh() is defined further down)
function traceSecond(now) {
  if (!S.trace) return;
  if (now - traceAt < 1000) return;
  const s = traceStats, el = (performance.now() - s.since) / 1000;
  S.trace.push({
    t: +((now - S.traceStart) / 1000).toFixed(1), fps: +(s.frames / el).toFixed(1), loop: +(s.loop / (s.loops || 1)).toFixed(1),
    loopMax: +S.tally.loopMax.toFixed(1), hand: +(s.hand / (s.hands || 1)).toFixed(1), seg: +(s.seg / (s.segs || 1)).toFixed(1),
    finds: S.tally.finds, findMs: +S.tally.findMs.toFixed(0), light: +S.t.light.toFixed(1), uploads: S.tally.uploads, seeks: S.tally.seeks,
    hands: S.hands.length, showing: S.frames.filter((f) => f.st.alpha > 0.01).map((f) => f.name + ':' + f.st.mode).join(' '),
    found: S.frames.filter((f) => f.found).length, focus: S.focus ? S.focus.state : '', lightLock: S.focus?.light || '',
  });
  S.tally = { seeks: 0, uploads: 0, finds: 0, findMs: 0, loopMax: 0 };
  traceStats = fresh(); traceAt = now;
}

// ---------- record ----------
const recCv = document.createElement('canvas'), rctx = recCv.getContext('2d');
let recorder = null, chunks = [];
const recorderFor = (st, bits) => {
  const mime = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'].find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || '';
  return new MediaRecorder(st, mime ? { mimeType: mime, videoBitsPerSecond: bits } : undefined);
};
function toggleRecording() {
  if (recorder) { recorder.stop(); return; }
  // the picture is taken straight from the drawing surface, skeleton and all; only the wall scan draws on a second canvas
  S.recWithOverlay = S.scan && S.showSkel;
  let st;
  if (S.recWithOverlay) { recCv.width = S.W; recCv.height = S.H; st = recCv.captureStream(30); } else st = glc.captureStream(30);
  A.stream.getAudioTracks().forEach((t) => st.addTrack(t));
  recorder = recorderFor(st, 12e6); chunks = [];
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  recorder.onstop = () => {
    S.lastBlob = new Blob(chunks, { type: recorder.mimeType || 'video/mp4' });
    const track = stream?.getVideoTracks()[0];
    S.lastTrace = new Blob([JSON.stringify({ device: navigator.userAgent, camera: S.camLabel, cameras: S.cameras,
      caps: track?.getCapabilities?.() ?? null, settings: track?.getSettings?.() ?? null, size: [S.W, S.H], frames: S.frames.map((f) => ({ name: f.name, found: f.found, via: f.via, inliers: f.inliers, spread: f.spread, quad: f.quad && f.quad.map((p) => [Math.round(p[0]), Math.round(p[1])]) })), seconds: S.trace }, null, 1)], { type: 'application/json' });
    S.trace = null; traceStats = null;
    recorder = null;
    $('rec').classList.remove('live'); $('rec').textContent = '● Kayıt'; $('saved').style.display = 'block'; $('savedLog').style.display = 'block';
    log('recorded', S.lastBlob.size, S.lastBlob.type);
  };
  recorder.start(1000);
  S.trace = []; S.traceStart = performance.now(); traceAt = S.traceStart; traceStats = fresh();
  S.tally = { seeks: 0, uploads: 0, finds: 0, findMs: 0, loopMax: 0 };
  $('rec').classList.add('live'); $('rec').textContent = '■ Durdur'; $('saved').style.display = 'none'; $('savedLog').style.display = 'none';
}
async function share(blob, name) {
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file] }); return; } catch { /* cancelled */ } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click();
}
$('saved').onclick = () => S.lastBlob && share(S.lastBlob, `eserlere-dokunmayiniz-${Date.now()}.${S.lastBlob.type.includes('mp4') ? 'mp4' : 'webm'}`);
// what each second of the recording cost on this phone, to find where it slows down
$('savedLog').onclick = () => S.lastTrace && share(S.lastTrace, `eserlere-dokunmayiniz-olcum-${Date.now()}.json`);


// ---------- measure ("Ölç") ----------
const fresh = () => ({ frames: 0, loops: 0, loop: 0, hand: 0, hands: 0, seg: 0, segs: 0, since: performance.now() });
let hudStats = fresh(), benchStats = fresh(), benchRecorder = null;
const count = (key, ms) => { for (const s of [hudStats, benchStats, traceStats]) if (s) { s[key] += ms; s[key + 's'] += 1; } };
function takeBenchSample() {
  const s = benchStats, now = performance.now();
  benchStats = fresh();
  return { frames: s.frames, elapsed: now - s.since, loopMs: s.loop / (s.loops || 1), handMs: s.hand / (s.hands || 1), segMs: s.seg / (s.segs || 1) };
}
// the clip phase plays the largest clip of a found frame over and over, as it would show when touched
function benchClip(on) {
  const was = S.benchClip;
  if (!on) {
    if (was) { was.video.loop = false; was.video.pause(); was.video.currentTime = 0; was.st = createState(); S.benchClip = null; }
    return;
  }
  if (was) return;
  const size = (f) => f.video.videoWidth * f.video.videoHeight;
  const fr = S.frames.filter((f) => f.found && f.video).sort((a, b) => size(b) - size(a))[0];
  if (!fr) return;
  S.benchClip = fr; S.benchClipInfo = `${fr.name} ${fr.video.videoWidth}x${fr.video.videoHeight}`;
  fr.video.loop = true; fr.st.mode = 'pop'; fr.st.alpha = 1;
  fr.video.currentTime = fr.cfg.popAt; fr.video.play().catch(() => {});
}
async function applyBenchPhase(phase) {
  if (benchRecorder) { benchRecorder.stop(); benchRecorder = null; }
  benchClip(!!phase?.clip);
  if (!phase) { S.force = { hand: true, seg: null }; return; }
  S.force = { hand: phase.hand, seg: phase.seg };
  if (phase.rec) { benchRecorder = recorderFor(glc.captureStream(30), 12e6); benchRecorder.ondataavailable = () => {}; benchRecorder.start(1000); }
}
$('bench').onclick = async () => {
  if (recorder) return;
  $('benchBox').style.display = 'flex'; $('benchClose').disabled = true;
  const ua = navigator.userAgent, os = (ua.match(/iPhone OS [\d_]+|Android [\d.]+|Mac OS X [\d_]+|Windows NT [\d.]+/) || [''])[0], br = (ua.match(/Version\/[\d.]+|Chrome\/[\d.]+|Firefox\/[\d.]+/) || [''])[0];
  const info = `${S.W}x${S.H} · el ${S.handDelegate} · ${os} ${br}`;
  S.benchClipInfo = '';
  try {
    const rows = await runBench({
      apply: applyBenchPhase, sample: takeBenchSample, wait: (ms) => new Promise((r) => setTimeout(r, ms)),
      onPhase: (name) => { $('benchOut').textContent = 'Ölçülüyor: ' + name + '…'; },
    });
    S.benchRows = rows;
    $('benchOut').textContent = formatBench(rows, info + `\nklip: ${S.benchClipInfo || 'bulunan çerçevede klip yok'} · ${S.camLabel || 'kamera'} · odak ${S.focus ? S.focus.state : '-'} · ${S.focus?.light || 'ışık serbest'}`);
  } catch (e) { $('benchOut').textContent = 'Ölçüm yarıda kaldı: ' + e.message; }
  $('benchClose').disabled = false;
};
$('benchClose').onclick = () => { $('benchBox').style.display = 'none'; };

// ---------- loop ----------
let lastCamTime = -1, frameNo = 0, lastNow = performance.now(), lastHud = 0, lastFind = 0, lastLight = 0;
function loop(now) {
  requestAnimationFrame(loop);
  if (cam.readyState < 2 || !cam.videoWidth) return;
  if (cam.videoWidth !== S.W || cam.videoHeight !== S.H) { resize(); restartSearch(); }
  const dt = Math.min(0.1, (now - lastNow) / 1000), t0 = performance.now();
  lastNow = now;
  if (cam.currentTime !== lastCamTime) {
    lastCamTime = cam.currentTime; frameNo++;
    const ts = performance.now();
    if (S.force.hand) { S.hands = hand.detectForVideo(cam, ts).landmarks || []; S.t.hand = performance.now() - ts; count('hand', S.t.hand); } else S.hands = [];
    const showing = S.frames.some((f) => f.st.alpha > 0.01 || f.st.mode !== 'idle');
    // the body mask costs the most, so it runs only while a clip is on screen
    const segOn = S.force.seg === null ? S.useSeg && showing : S.force.seg;
    if (segOn && frameNo % 2 === 0) {
      const t1 = performance.now();
      segCtx.drawImage(cam, 0, 0, segCv.width, segCv.height);
      seg.segmentForVideo(segCv, ts + 0.5, onSegmented);
      S.t.seg = performance.now() - t1; count('seg', S.t.seg);
    }
    if (showing) drawHandMask();
    hudStats.frames++; benchStats.frames++; if (traceStats) traceStats.frames++;
  }
  const wait = S.frames.some((f) => !f.found) ? nextLook(S.looks, now - S.lookSince) : null;
  // a look holds the phone for a good part of a second: frames still missing are looked for only while nobody plays
  const calm = !S.hands.length && !S.frames.some((f) => f.st.alpha > 0.01 || f.st.mode !== 'idle');
  if (wait !== null && now - lastFind > wait && (calm || !S.frames.some((f) => f.found))) { lastFind = now; S.looks++; findFrames(); }
  else if (now - lastLight > 1000) { lastLight = now; refreshLight(); }
  if (!S.scan) { updateFrames(now, dt); hitSounds(now); watchFocus(now); }
  render(); overlay();
  if (recorder && S.recWithOverlay) { rctx.drawImage(glc, 0, 0); if (S.showSkel) rctx.drawImage(ov, 0, 0); }
  count('loop', performance.now() - t0);
  S.tally.loopMax = Math.max(S.tally.loopMax, performance.now() - t0);
  traceSecond(now);
  if (now - lastHud > 500) {
    S.t.fps = hudStats.frames / ((performance.now() - hudStats.since) / 1000); S.t.loop = hudStats.loop / (hudStats.loops || 1);
    hudStats = fresh(); lastHud = now;
    // one short line on the phone's small screen; a tap on it shows everything
    const found = S.frames.filter((f) => f.found), missing = S.frames.filter((f) => !f.found).map((f) => f.name);
    $('hud').textContent = !S.hudFull
      ? `${S.t.fps.toFixed(0)} kare/sn · el ${S.hands.length} · ${found.length}/${S.frames.length} çerçeve · odak ${S.focus ? S.focus.state : '-'}`
        + (missing.length ? ` · ${wait === null ? 'yok' : 'aranıyor'}: ${missing.join(', ')}` : '') + (recorder ? ' · ● kayıt' : '')
      : `${S.W}x${S.H}  işlenen ${S.t.fps.toFixed(0)} kare/sn  döngü ${S.t.loop.toFixed(0)} ms\n`
      + `el ${S.t.hand.toFixed(0)} ms (${S.handDelegate})  maske ${S.useSeg ? S.t.seg.toFixed(0) + ' ms' : 'kapalı'}  ışık ${S.t.light.toFixed(0)} ms\n`
      + `odak ${S.focus ? S.focus.state : '-'} · ${S.focus?.light || 'ışık serbest'} · ${S.camLabel || 'kamera'}\n`
      + `bulma ${S.t.find.toFixed(0)} ms  eller ${S.hands.length}${recorder ? '  ● kayıt' : ''}\n`
      + S.frames.map((f) => `${f.name}: ${f.found ? 'bulundu (' + (f.via === 'resim' ? f.inliers : f.via) + ')' : wait === null ? 'bulunamadı, Yeniden bul' : 'aranıyor'}  ${f.st.mode} ${f.st.t.toFixed(2)}`).join('\n');
  }
}
// for tests: draw and read back within one task (the drawing surface is not kept between frames)
S.snap = () => { render(); overlay(); return glc.toDataURL('image/jpeg', 0.85); };
S.answerPop = answerPop;   // for the tests: the wall's answer to a pop, without a finger
S.occlusion = () => (lastOcclusion ? { w: segCv.width, h: segCv.height, data: Array.from(lastOcclusion) } : null);
S.fire = (name) => { const fr = S.frames.find((f) => f.name === name && f.found); if (fr) fire(fr, performance.now()); return !!fr; };

// ---------- without a pack: find the frames on the wall ----------
// the camera's own view of each frame becomes its picture, so the rest of the app works as with a photo
function scanWall() {
  const s = Math.min(1, 960 / Math.max(S.W, S.H));
  grab.width = Math.round(S.W * s); grab.height = Math.round(S.H * s);
  gctx.drawImage(cam, 0, 0, grab.width, grab.height);
  const cands = traceOutlines(cv, gctx.getImageData(0, 0, grab.width, grab.height))
    .map((c) => ({ ...c, quad: c.quad.map(([x, y]) => [x / s, y / s]), area: c.area / (s * s) }));
  S.scan = { cands, chosen: pickFrames(cands) };
  scanText();
}
function scanText() {
  const n = S.scan.chosen.length;
  $('scanText').textContent = n
    ? `${n} çerçeve bulundu. Yanlış olanın ya da bulunmamış bir çerçevenin üstüne dokun; her dokunuş bir sonraki çizgiye geçer.`
    : 'Çerçeve bulunamadı. Işığı artır ya da kamerayı duvara daha dik tut, sonra yeniden tara.';
  $('scanDone').disabled = n === 0;
}
function drawScan() {
  octx.clearRect(0, 0, S.W, S.H);
  const lw = Math.max(1.5, S.W / 500);
  const path = (q) => { octx.beginPath(); q.forEach(([x, y], i) => (i ? octx.lineTo(x, y) : octx.moveTo(x, y))); octx.closePath(); };
  // a dark line under each light one, so outlines read on a white wall as well as on a dark frame
  const stroke = (q, width, colour, dash) => {
    octx.setLineDash(dash); path(q);
    octx.lineWidth = width * 2.2; octx.strokeStyle = 'rgba(0,0,0,.55)'; octx.stroke();
    octx.lineWidth = width; octx.strokeStyle = colour; octx.stroke();
  };
  for (const c of S.scan.cands) if (!S.scan.chosen.includes(c)) stroke(c.quad, lw, 'rgba(232,226,212,.6)', [lw * 3, lw * 3]);
  for (const c of S.scan.chosen) stroke(c.quad, lw * 2.5, '#e8e2d4', []);
  octx.setLineDash([]);
}
ov.addEventListener('pointerdown', (e) => {
  if (!S.scan) return;
  const r = ov.getBoundingClientRect();
  let x = ((e.clientX - r.left) / r.width) * S.W;
  const y = ((e.clientY - r.top) / r.height) * S.H;
  if ($('view').classList.contains('mirror')) x = S.W - x;
  S.scan.chosen = cycleAt(S.scan.cands, S.scan.chosen, x, y);
  scanText();
});
$('rescan').onclick = () => scanWall();
$('scanDone').onclick = async () => {
  $('scanDone').disabled = true;
  grab.width = S.W; grab.height = S.H; gctx.drawImage(cam, 0, 0);
  const px = gctx.getImageData(0, 0, S.W, S.H), quads = S.scan.chosen.map((c) => c.quad);
  const groups = await Promise.all(quads.map(async (q, i) => {
    const [ow, oh] = outputSize(quadAspect(q), 768), c = document.createElement('canvas');
    c.width = ow; c.height = oh;
    c.getContext('2d').putImageData(new ImageData(flatten(px.data, S.W, S.H, q, ow, oh), ow, oh), 0, 0);
    return { name: `cerceve-${i + 1}`, img: await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.9)) };
  }));
  await loadGroups(groups);
  // the camera has not moved since the scan, so each frame is already where it was traced
  S.frames.forEach((fr, i) => { referenceFeatures(fr); fr.H = Hm.squareToQuad(quads[i]); fr.Hinv = Hm.inv(fr.H); fr.quad = quads[i]; fr.found = true; fr.inliers = 0; fr.via = 'tarama'; });
  frameMap = null;
  await Promise.all(S.frames.map((fr) => A.load(fr)));
  S.scan = null;
  $('scanBox').style.display = 'none'; $('bar').style.display = 'flex'; $('hud').style.display = S.showHud ? 'block' : 'none';
};
$('scan').onclick = async () => {
  $('scan').disabled = true; $('start').disabled = true; status('Kamera açılıyor…');
  try {
    A = S.audio = createAudio(); await A.ctx.resume();
    S.frames = [];
    await startCamera();
  } catch (e) { status('Kamera açılamadı: ' + e.message); updateSetup(); return; }
  $('setup').style.display = 'none'; $('scanBox').style.display = 'flex';
  S.scan = { cands: [], chosen: [] };
  requestAnimationFrame(loop);
  // give the camera a moment to settle its exposure before tracing
  const wait = () => (S.W ? setTimeout(scanWall, 900) : setTimeout(wait, 100));
  wait();
};

// ---------- start ----------
$('start').onclick = async () => {
  $('start').disabled = true; status('Kamera açılıyor…');
  try {
    A = S.audio = createAudio(); await A.ctx.resume();
    await Promise.all(S.frames.map((fr) => A.load(fr)));
    for (const fr of S.frames) { if (!fr.video) continue; try { await fr.video.play(); fr.video.pause(); fr.video.currentTime = 0; } catch (e) { log('clip unlock', e); } }
    await startCamera();
  } catch (e) { status('Kamera açılamadı: ' + e.message); $('start').disabled = false; return; }
  $('setup').style.display = 'none'; $('bar').style.display = 'flex'; $('hud').style.display = S.showHud ? 'block' : 'none';
  requestAnimationFrame(loop);
};
const toggle = (id, key) => { $(id).onclick = () => { S[key] = !S[key]; $(id).classList.toggle('on', S[key]); }; };
toggle('skel', 'showSkel'); toggle('mask', 'useSeg'); toggle('fark', 'useMotionMask');
$('rec').onclick = toggleRecording;
// the measurements are for finding what is wrong: hidden unless asked for, one short line, a tap shows everything
$('hud').onclick = () => { S.hudFull = !S.hudFull; lastHud = 0; };
$('info').onclick = () => { S.showHud = !S.showHud; $('info').classList.toggle('on', S.showHud); $('hud').style.display = S.showHud ? 'block' : 'none'; lastHud = 0; };
$('refind').onclick = async () => {
  S.frames.forEach((f) => { f.st = createState(); });
  await freeFocus(); S.focus = { state: 'serbest', since: performance.now() };
  restartSearch();
};
$('flip').onclick = async () => { S.facing = S.facing === 'user' ? 'environment' : 'user'; await startCamera(); };
