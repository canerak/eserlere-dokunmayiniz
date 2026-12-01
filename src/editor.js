// The frame preparation page: photo in, flat picture and settings out. Everything stays in the browser.

import { quadAspect, parseAspect, outputSize, flatten, hotspotSettings, safeName } from './flatten.js';

const $ = (id) => document.getElementById(id);
const MAX_SIDE = 2400, GRAB = 36, LOUPE = 132, ZOOM = 2.5;
const E = { photo: null, corners: null, drag: -1, flat: null, flatCanvas: null, spot: { x: 0.5, y: 0.5, r0: 0.1, r1: 0.2, reach: 0.6 } };
window.__editor = E;

async function decode(file) {
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* older browsers: fall through */ }
  const img = new Image();
  img.src = URL.createObjectURL(file);
  await img.decode();
  return img;
}

E.load = async (file) => {
  $('status').textContent = 'Açılıyor…';
  let bmp;
  try { bmp = await decode(file); } catch { $('status').textContent = 'Bu dosya açılamadı. JPEG ya da PNG dene.'; return; }
  const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  E.photo = { w: c.width, h: c.height, canvas: c, data: ctx.getImageData(0, 0, c.width, c.height).data };
  const mx = c.width * 0.15, my = c.height * 0.15;
  E.corners = [[mx, my], [c.width - mx, my], [c.width - mx, c.height - my], [mx, c.height - my]];
  $('name').value = safeName(file.name);
  $('status').textContent = '';
  for (const id of ['cornersStep', 'spotStep', 'saveStep']) $(id).hidden = false;
  E.refresh();
};

// ---- step 2: corners ----
function pickScale() {
  const c = $('pick');
  const cssW = Math.min(c.parentElement.clientWidth, (window.innerHeight * 0.72) * (E.photo.w / E.photo.h));
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  c.style.width = cssW + 'px';
  c.style.height = cssW * (E.photo.h / E.photo.w) + 'px';
  const w = Math.round(cssW * dpr), h = Math.round(w * (E.photo.h / E.photo.w));
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  return { k: w / E.photo.w, dpr };
}

function drawPick() {
  const c = $('pick'), g = c.getContext('2d'), { k, dpr } = pickScale();
  g.drawImage(E.photo.canvas, 0, 0, c.width, c.height);
  const P = E.corners.map(([x, y]) => [x * k, y * k]);
  g.fillStyle = 'rgba(0,0,0,.5)';
  g.beginPath(); g.rect(0, 0, c.width, c.height);
  g.moveTo(P[0][0], P[0][1]); for (let i = 1; i < 4; i++) g.lineTo(P[i][0], P[i][1]); g.closePath();
  g.fill('evenodd');
  g.strokeStyle = '#e8e2d4'; g.lineWidth = 1.5 * dpr;
  g.beginPath(); g.moveTo(P[0][0], P[0][1]); for (let i = 1; i < 4; i++) g.lineTo(P[i][0], P[i][1]); g.closePath(); g.stroke();
  g.font = `600 ${12 * dpr}px -apple-system, system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
  P.forEach(([x, y], i) => {
    g.beginPath(); g.arc(x, y, 11 * dpr, 0, Math.PI * 2);
    g.fillStyle = i === E.drag ? '#fff' : '#e8e2d4'; g.fill();
    g.fillStyle = '#111'; g.fillText(String(i + 1), x, y + 0.5 * dpr);
  });
  if (E.drag >= 0) drawLoupe(g, c, P[E.drag], dpr);
}

// a magnified view of what is under the finger, parked in the top corner away from it
function drawLoupe(g, c, [px, py], dpr) {
  const size = LOUPE * dpr, r = size / 2, pad = 10 * dpr;
  const cx = px < c.width / 2 ? c.width - pad - r : pad + r, cy = pad + r;
  const [sx, sy] = E.corners[E.drag];
  const half = (r / ZOOM) / (c.width / E.photo.w);
  g.save();
  g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.clip();
  g.fillStyle = '#000'; g.fillRect(cx - r, cy - r, size, size);
  g.drawImage(E.photo.canvas, sx - half, sy - half, half * 2, half * 2, cx - r, cy - r, size, size);
  g.strokeStyle = '#e8e2d4'; g.lineWidth = dpr;
  g.beginPath(); g.moveTo(cx - r, cy); g.lineTo(cx + r, cy); g.moveTo(cx, cy - r); g.lineTo(cx, cy + r); g.stroke();
  g.restore();
  g.strokeStyle = '#e8e2d4'; g.lineWidth = 2 * dpr; g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.stroke();
}

function toPhoto(ev) {
  const r = $('pick').getBoundingClientRect();
  return [(ev.clientX - r.left) / r.width * E.photo.w, (ev.clientY - r.top) / r.height * E.photo.h, E.photo.w / r.width];
}

$('pick').addEventListener('pointerdown', (ev) => {
  if (!E.photo) return;
  const [x, y, perCss] = toPhoto(ev);
  let best = -1, bestD = GRAB * perCss;
  E.corners.forEach(([cx, cy], i) => { const d = Math.hypot(cx - x, cy - y); if (d < bestD) { bestD = d; best = i; } });
  if (best < 0) return;
  E.drag = best;
  $('pick').setPointerCapture(ev.pointerId);
  drawPick();
});
$('pick').addEventListener('pointermove', (ev) => {
  if (E.drag < 0) return;
  const [x, y] = toPhoto(ev);
  E.corners[E.drag] = [Math.min(E.photo.w, Math.max(0, x)), Math.min(E.photo.h, Math.max(0, y))];
  drawPick();
});
const drop = () => { if (E.drag < 0) return; E.drag = -1; E.refresh(); };
$('pick').addEventListener('pointerup', drop);
$('pick').addEventListener('pointercancel', drop);

$('turn').addEventListener('click', () => { if (!E.corners) return; E.corners.push(E.corners.shift()); E.refresh(); });
$('size').addEventListener('input', () => E.photo && E.refresh());

// ---- step 3: the flat picture and the touch point ----
E.refresh = () => {
  drawPick();
  const typed = parseAspect($('size').value);
  const [ow, oh] = outputSize(typed ?? quadAspect(E.corners));
  E.flat = { w: ow, h: oh, data: flatten(E.photo.data, E.photo.w, E.photo.h, E.corners, ow, oh) };
  const off = E.flatCanvas || (E.flatCanvas = document.createElement('canvas'));
  off.width = ow; off.height = oh;
  off.getContext('2d').putImageData(new ImageData(E.flat.data, ow, oh), 0, 0);
  $('shape').textContent = `${ow} × ${oh} px` + (typed ? '' : ' · oran fotoğraftan tahmin edildi; ölçüyü yazarsan kesinleşir');
  drawSpot();
};

function drawSpot() {
  const c = $('flat'), g = c.getContext('2d'), { w, h } = E.flat, s = E.spot;
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  c.style.width = Math.min(c.parentElement.clientWidth, (window.innerHeight * 0.72) * (w / h)) + 'px';
  g.drawImage(E.flatCanvas, 0, 0);
  const x = s.x * w, y = s.y * h, line = Math.max(2, w / 300);
  const ring = (r, dash, alpha) => {
    g.setLineDash(dash); g.lineWidth = line;
    g.strokeStyle = `rgba(0,0,0,${alpha * 0.6})`; g.beginPath(); g.arc(x, y, r * w + line, 0, Math.PI * 2); g.stroke();
    g.strokeStyle = `rgba(232,226,212,${alpha})`; g.beginPath(); g.arc(x, y, r * w, 0, Math.PI * 2); g.stroke();
  };
  ring(s.reach, [line * 2, line * 5], 0.7);
  ring(s.r1, [line * 5, line * 4], 0.9);
  ring(s.r0, [], 1);
  g.setLineDash([]);
  g.fillStyle = '#e8e2d4'; g.beginPath(); g.arc(x, y, line * 2, 0, Math.PI * 2); g.fill();
  for (const id of ['r0', 'r1', 'reach']) { $(id).value = s[id]; $(id + 'v').textContent = s[id].toFixed(2); }
  $('names').textContent = `${fileName()}.jpg, ${fileName()}.json, ${fileName()}.mp4, ${fileName()}.m4a`;
}

E.settings = () => hotspotSettings(E.spot);
const adopt = () => { Object.assign(E.spot, E.settings().hotspot); drawSpot(); };

let placing = false;
const place = (ev) => {
  const r = $('flat').getBoundingClientRect();
  E.spot.x = (ev.clientX - r.left) / r.width; E.spot.y = (ev.clientY - r.top) / r.height;
  adopt();
};
$('flat').addEventListener('pointerdown', (ev) => { if (!E.flat) return; placing = true; $('flat').setPointerCapture(ev.pointerId); place(ev); });
$('flat').addEventListener('pointermove', (ev) => { if (placing) place(ev); });
$('flat').addEventListener('pointerup', () => { placing = false; });
$('flat').addEventListener('pointercancel', () => { placing = false; });
for (const id of ['r0', 'r1', 'reach']) $(id).addEventListener('input', () => { E.spot[id] = Number($(id).value); if (E.flat) adopt(); });

// ---- step 4: files ----
const fileName = () => safeName($('name').value);
E.exportJpeg = () => new Promise((resolve) => E.flatCanvas.toBlob(resolve, 'image/jpeg', 0.92));
E.exportJson = () => new Blob([JSON.stringify(E.settings(), null, 2) + '\n'], { type: 'application/json' });

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 20000);
}
$('saveJpg').addEventListener('click', async () => download(await E.exportJpeg(), fileName() + '.jpg'));
$('saveJson').addEventListener('click', () => download(E.exportJson(), fileName() + '.json'));
$('name').addEventListener('input', () => E.flat && drawSpot());
$('photo').addEventListener('change', (ev) => { const f = ev.target.files[0]; if (f) E.load(f); });
window.addEventListener('resize', () => { if (E.photo) { drawPick(); drawSpot(); } });
