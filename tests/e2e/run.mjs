// End-to-end check in headless Chrome with a fake camera.
//   EDN_CAM   a .y4m video of someone pointing at a framed picture (the fake camera)
//   EDN_PACK  folder holding that picture's pack: <name>.jpg, <name>.mp4, <name>.json, and <name>.m4a to check the clip's sound
//   EDN_CDN   optional folder with local copies of the libraries and models (see MAP below)
//   CHROME    path to Chrome (default /usr/bin/google-chrome)
// Needs `npm i --no-save playwright-core`.
import { chromium } from 'playwright-core';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const { EDN_CAM, EDN_PACK, EDN_CDN, CHROME = '/usr/bin/google-chrome' } = process.env;
if (!EDN_CAM || !EDN_PACK) { console.error('EDN_CAM and EDN_PACK are required'); process.exit(2); }
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm' };
const server = http.createServer((req, res) => {
  const file = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/\/$/, '/index.html'));
  if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' }); res.end(fs.readFileSync(file));
}).listen(0);
const base = `http://127.0.0.1:${server.address().port}/`;
const MAP = [
  [/tasks-vision@[\d.]+\/vision_bundle\.mjs/, 'vision_bundle.mjs'], [/tasks-vision@[\d.]+\/wasm\/(.+)$/, 'wasm/$1'], [/opencv\.js$/, 'opencv.js'],
  [/hand_landmarker\.task$/, 'hand_landmarker.task'], [/selfie_segmenter\.tflite$/, 'selfie_segmenter.tflite'],
];
let failed = 0;
const check = (name, ok, detail = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : '')); if (!ok) failed++; };

const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
  `--use-file-for-fake-video-capture=${EDN_CAM}`, '--autoplay-policy=no-user-gesture-required', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] });
async function open(hash = '') {
  const page = await browser.newPage({ viewport: { width: 430, height: 860 } });
  page.on('pageerror', (e) => check('no page error', false, e.message));
  if (EDN_CDN) {
    await page.route(/^https:\/\/(cdn\.jsdelivr\.net|storage\.googleapis\.com)\//, (route) => {
      const url = route.request().url();
      for (const [re, to] of MAP) { const m = url.match(re); if (m) { const f = path.join(EDN_CDN, to.replace('$1', m[1] || ''));
        return route.fulfill({ status: 200, body: fs.readFileSync(f), headers: { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'access-control-allow-origin': '*' } }); } }
      return route.abort();
    });
  }
  await page.goto(base + hash);
  return page;
}
const frame0 = (page) => page.evaluate(() => { const f = window.__edn.frames[0]; return f && { found: f.found, mode: f.st.mode, t: f.st.t, alpha: f.st.alpha, finger: f.finger, mask: !!f.cfg.mask }; });
const until = async (page, fn, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await page.waitForTimeout(150); } return null; };

// 1. a crafted pack link must not put HTML on the page
{
  const evil = Buffer.from(JSON.stringify({ frames: [{ name: '<img src=x onerror="window.__pwned=1">', image: 'https://127.0.0.1:1/a.jpg', clip: 'https://127.0.0.1:1/a.mp4' }] })).toString('base64url');
  const page = await open('#p=' + evil);
  await page.waitForTimeout(1500);
  const r = await page.evaluate(() => ({ pwned: !!window.__pwned, imgs: document.querySelectorAll('#packs img, #status img').length }));
  check('a pack name with HTML stays text', !r.pwned && r.imgs === 0);
  await page.close();
}

// 2. the whole flow
const page = await open();
await page.waitForFunction(() => document.getElementById('status').textContent.includes('Modeller hazır'), null, { timeout: 120000 });
const withSound = fs.readdirSync(EDN_PACK).some((f) => /\.m4a$/i.test(f));
await page.setInputFiles('#files', fs.readdirSync(EDN_PACK).filter((f) => /\.(jpe?g|png|mp4|m4a|json)$/i.test(f)).map((f) => path.join(EDN_PACK, f)));
await page.waitForFunction(() => !document.getElementById('start').disabled, null, { timeout: 30000 });
if (withSound) check('a pack with a sound file is listed as having sound', (await page.textContent('#packs')).includes('sesli'), await page.textContent('#packs'));
await page.click('#start');
if (withSound) check("the clip's sound is decoded", !!(await until(page, () => page.evaluate(() => window.__edn.frames[0].sound && window.__edn.frames[0].sound.duration))));
check('the frame is found from its own picture', !!(await until(page, async () => (await frame0(page))?.found)));
check('a hand is tracked', !!(await until(page, () => page.evaluate(() => window.__edn.hands.length > 0))));
const inflating = await until(page, async () => { const f = await frame0(page); return f && f.mode === 'inflate' && f.t > 0.2 && f; });
check('a finger near the hotspot drags the clip forward', !!inflating, inflating ? `t=${inflating.t.toFixed(2)}` : '');
// the finger in the fake camera holds still, so the pull is moved instead: the hotspot slides away from the finger
// in steps, which lets the clip back down the way a finger drawing away would
{
  const before = await page.evaluate(() => ({ ...window.__edn.audio.stats }));
  const start = await page.evaluate(() => { const f = window.__edn.frames[0]; return { x: f.cfg.hs.x, y: f.cfg.hs.y }; });
  for (let k = 1; k <= 10; k++) {
    await page.evaluate(({ k, start }) => {
      const f = window.__edn.frames[0], h = f.cfg.hs, u = f.finger ? f.finger.u : start.x, v = f.finger ? f.finger.v : start.y;
      const d0 = Math.hypot(start.x - u, (start.y - v) * f.aspect) || 0.01, d = d0 + (h.reach * 0.92 - d0) * (k / 10);
      h.x = u + ((start.x - u) / d0) * d; h.y = v + ((start.y - v) / d0) * d;
    }, { k, start });
    await page.waitForTimeout(450);
  }
  const after = await page.evaluate(() => ({ ...window.__edn.audio.stats, mode: window.__edn.frames[0].st.mode, t: window.__edn.frames[0].st.t }));
  if (withSound) check("dragging the clip plays its own sound along", after.grains - before.grains >= 3, `${after.grains - before.grains} grains, t=${after.t.toFixed(2)}`);
  else check('dragging a clip without sound stretches a tone', after.toneMax > 0.05, `loudest ${after.toneMax.toFixed(2)}`);
  await page.evaluate((start) => { const h = window.__edn.frames[0].cfg.hs; h.x = start.x; h.y = start.y; }, start);
}
{
  const notes = await page.evaluate(() => { const A = window.__edn.audio; A.pluck(1, { cx: 2, cy: 1 }, 'bell'); A.pluck(0, { cx: 0, cy: 3 }, 'wood'); return A.stats.plucks.slice(-2); });
  const ok = notes.length === 2 && notes.every((f) => { const s = 12 * Math.log2(f / 196); return Math.abs(s - Math.round(s)) < 1e-6 && [0, 2, 4, 7, 9].includes(((Math.round(s) % 12) + 12) % 12); });
  check('notes are played from the wall\'s scale', ok, notes.map((f) => f.toFixed(1)).join(', '));
}

// the clip must show its picture from the first drawn frame, never a blank rectangle
{
  const spread = await page.evaluate(async () => {
    const S = window.__edn, f = S.frames[0];
    S.useMotionMask = false; const img = new Image(); img.src = S.snap(); await img.decode(); S.useMotionMask = true;
    const c = document.createElement('canvas'); c.width = S.W; c.height = S.H; const x = c.getContext('2d'); x.drawImage(img, 0, 0);
    const xs = f.quad.map((q) => q[0]), ys = f.quad.map((q) => q[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const d = x.getImageData(x0 + (x1 - x0) * 0.55, y0 + (y1 - y0) * 0.1, (x1 - x0) * 0.35, (y1 - y0) * 0.25).data;
    let m = 0, n = d.length / 4; for (let i = 0; i < d.length; i += 4) m += d[i + 1]; m /= n;
    let v = 0; for (let i = 0; i < d.length; i += 4) v += (d[i + 1] - m) ** 2;
    return Math.sqrt(v / n);
  });
  check('the clip shows its picture, not a blank rectangle', spread > 12, `spread ${spread.toFixed(1)}`);
}

// the motion mask keeps the picture's border real: there the output equals the camera
if ((await frame0(page)).mask) {
  const diff = await page.evaluate(async () => {
    const S = window.__edn, f = S.frames[0];
    const img = new Image(); img.src = S.snap(); await img.decode();
    const c = document.createElement('canvas'); c.width = S.W; c.height = S.H; const x = c.getContext('2d'); x.drawImage(img, 0, 0);
    const cam = document.createElement('canvas'); cam.width = S.W; cam.height = S.H; const y = cam.getContext('2d'); y.drawImage(document.querySelector('video') || S.frames[0].video, 0, 0);
    const at = (u, v) => { const w = f.H[6] * u + f.H[7] * v + f.H[8]; return [Math.round((f.H[0] * u + f.H[1] * v + f.H[2]) / w), Math.round((f.H[3] * u + f.H[4] * v + f.H[5]) / w)]; };
    const px = (ctx, [X, Y]) => ctx.getImageData(X - 2, Y - 2, 5, 5).data.reduce((s, v, i) => s + (i % 4 === 3 ? 0 : v), 0) / 75;
    S.useMotionMask = true; const on = px(x, at(0.5, 0.955));
    S.useMotionMask = false; const img2 = new Image(); img2.src = S.snap(); await img2.decode(); x.drawImage(img2, 0, 0); const off = px(x, at(0.5, 0.955));
    S.useMotionMask = true;
    return { on, off };
  });
  check('with the motion mask the border differs from a full overlay', Math.abs(diff.on - diff.off) > 1, JSON.stringify(diff));
}

// the person mask: the portrait is artwork, the body in the picture's foreground is not
const occ = await until(page, () => page.evaluate(() => {
  const S = window.__edn, o = S.occlusion(), f = S.frames[0]; if (!o) return null;
  const at = (x, y) => o.data[Math.min(o.h - 1, Math.round(y / S.H * o.h)) * o.w + Math.min(o.w - 1, Math.round(x / S.W * o.w))];
  const w = f.H[6] * 0.55 + f.H[7] * 0.42 + f.H[8], fx = (f.H[0] * 0.55 + f.H[1] * 0.42 + f.H[2]) / w, fy = (f.H[3] * 0.55 + f.H[4] * 0.42 + f.H[5]) / w;
  let body = 0; for (let i = 0; i < o.data.length; i++) body += o.data[i] > 128 ? 1 : 0;
  return { face: at(fx, fy), bodyShare: body / o.data.length };
}));
check('the face in the print is not masked as a person', occ && occ.face === 0, JSON.stringify(occ));
check('the real person is masked', occ && occ.bodyShare > 0.05, occ ? `share ${occ.bodyShare.toFixed(2)}` : '');

// touching the hotspot pops, the clip plays out and the frame rests; all of it recorded with the skeleton off
await page.click('#skel'); await page.click('#rec');
await page.evaluate(() => { const f = window.__edn.frames[0]; f.cfg.hs.x = f.finger.u; f.cfg.hs.y = f.finger.v; });
check('touching the hotspot pops', !!(await until(page, async () => ['pop', 'cool'].includes((await frame0(page)).mode))));
{
  const st = await page.evaluate(() => window.__edn.audio.stats);
  if (withSound) check("the pop plays the clip's own sound", st.clipPlays >= 1 && st.pops === 0, JSON.stringify({ clipPlays: st.clipPlays, pops: st.pops }));
  else check('a clip without sound pops with a made-up pop', st.pops >= 1);
}
check('the clip plays out and the frame rests', !!(await until(page, async () => (await frame0(page)).mode === 'cool', 40000)));
await page.click('#rec');
const size = await until(page, () => page.evaluate(() => window.__edn.lastBlob && window.__edn.lastBlob.size));
check('a recording is produced', size > 10000, `${size} bytes`);
const heard = await page.evaluate(async () => {
  try {
    const buf = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(await window.__edn.lastBlob.arrayBuffer());
    const d = buf.getChannelData(0); let s = 0, peak = 0; for (const v of d) { s += v * v; peak = Math.max(peak, Math.abs(v)); }
    return { rms: Math.sqrt(s / d.length), peak, seconds: buf.duration };
  } catch (e) { return { error: String(e) }; }
});
check('the recording carries the sound', heard.peak > 0.05, JSON.stringify(heard));
const card = await until(page, () => page.evaluate(async () => {
  const S = window.__edn; if (!S.lastReport) return null;
  const bmp = await createImageBitmap(S.lastReport);
  return { type: S.lastReport.type, size: S.lastReport.size, w: bmp.width, h: bmp.height, text: S.lastReportText.lines.join(' | '), shown: getComputedStyle(document.getElementById('report')).display !== 'none' };
}));
check('a report of the recording is made as a 4:5 picture', card && card.type === 'image/png' && card.w === 1080 && card.h === 1350 && card.size > 30000 && card.shown, card ? `${card.size} bytes` : '');
check('the report counts the touch and the pop', card && /cici: 1 dokunuş, 1 patlama/.test(card.text), card ? card.text : '');
if (card) fs.writeFileSync(path.join(process.env.EDN_OUT || '/tmp', 'tutanak.png'), Buffer.from(await page.evaluate(async () => { const b = new Uint8Array(await window.__edn.lastReport.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); }), 'base64'));
check('the recorded sound never reaches full scale', heard.peak < 0.98, `peak ${heard.peak && heard.peak.toFixed(3)}`);

// "Ölç"
await page.click('#bench');
const rows = await until(page, () => page.evaluate(() => window.__edn.benchRows), 60000);
check('the measurement reports four phases', rows && rows.length === 4, rows ? rows.map((r) => `${r.name} ${r.fps.toFixed(1)}`).join(' | ') : '');
check('the app is restored after measuring', await page.evaluate(() => window.__edn.force.hand === true && window.__edn.force.seg === null));

await page.close();

// 3. a picture without a clip: found the same way, and a finger stirs ripples in it
{
  const still = await open();
  await still.waitForFunction(() => document.getElementById('status').textContent.includes('Modeller hazır'), null, { timeout: 120000 });
  // the photo is given the way a phone hands it over: far larger than the picture needs to be
  const small = fs.readFileSync(path.join(EDN_PACK, fs.readdirSync(EDN_PACK).find((f) => /\.jpe?g$/i.test(f)))).toString('base64');
  const big = await still.evaluate(async (b64) => {
    const img = new Image(); img.src = 'data:image/jpeg;base64,' + b64; await img.decode();
    const c = document.createElement('canvas'); c.width = 4200; c.height = Math.round(4200 * img.height / img.width);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.8));
    const bytes = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }, small);
  await still.setInputFiles('#files', { name: 'cici.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(big, 'base64') });
  await still.waitForFunction(() => !document.getElementById('start').disabled, null, { timeout: 30000 });
  const fill = await still.evaluate(() => { const f = window.__edn.frames[0]; return { photo: f.img.naturalWidth, fill: f.fill ? Math.max(f.fill.width, f.fill.height) : null }; });
  check('a phone-sized photo is kept small enough to draw', fill.photo === 4200 && fill.fill !== null && fill.fill <= 1024, JSON.stringify(fill));
  check('a picture alone is listed as a frame without a clip', (await still.textContent('#packs')).includes('klipsiz'), await still.textContent('#packs'));
  await still.click('#start');
  check('a picture without a clip is found on the wall', !!(await until(still, async () => (await frame0(still))?.found)));
  const stirred = await until(still, () => still.evaluate(() => { const f = window.__edn.frames[0]; return f.ripple && f.ripple.strength > 0.1 && f.st.alpha > 0.5 && f.ripple; }));
  check('a finger over it starts a ripple', !!stirred, stirred ? `strength ${stirred.strength.toFixed(2)}` : '');
  const moved = await still.evaluate(async () => {
    const S = window.__edn, f = S.frames[0];
    const grab = async () => { const img = new Image(); img.src = S.snap(); await img.decode(); const c = document.createElement('canvas'); c.width = S.W; c.height = S.H; const x = c.getContext('2d'); x.drawImage(img, 0, 0);
      const xs = f.quad.map((q) => q[0]), ys = f.quad.map((q) => q[1]); const x0 = Math.min(...xs), y0 = Math.min(...ys);
      return x.getImageData(x0, y0, Math.max(...xs) - x0, Math.max(...ys) - y0).data; };
    const keep = f.ripple, alpha = f.st.alpha;
    f.ripple = { ...keep, strength: 1 }; f.st.alpha = 1; const a = await grab();
    f.ripple = { ...keep, strength: 0 }; const flat = await grab();
    f.st.alpha = 0; const bare = await grab(); const again = await grab();
    f.ripple = keep; f.st.alpha = alpha;
    const diff = (p, q) => { let s = 0; for (let i = 0; i < p.length; i += 4) s += Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2]); return s / (p.length / 4 * 3); };
    return { ripple: diff(a, flat), overlay: diff(flat, bare), camera: diff(bare, again) };
  });
  check('the ripple moves the picture on screen', moved.ripple > 1.5, `mean difference ${moved.ripple.toFixed(2)}`);
  check('at rest nothing changes on screen', moved.overlay < moved.camera + 1.5, `mean difference ${moved.overlay.toFixed(2)}, camera alone ${moved.camera.toFixed(2)}`);
  await still.close();
}

// 4. no pack at all: the frames are found on the wall and the camera's own view of them becomes their picture
{
  const page = await open();
  await page.waitForFunction(() => !document.getElementById('scan').disabled, null, { timeout: 120000 });
  check('the scan can start before any pack is chosen', await page.evaluate(() => document.getElementById('start').disabled));
  await page.click('#scan');
  const scan = await until(page, () => page.evaluate(() => { const s = window.__edn.scan; return s && s.chosen.length && { n: s.chosen.length, cands: s.cands.length, quads: s.chosen.map((c) => c.quad), W: window.__edn.W }; }), 60000);
  check('the scan finds frames on the wall', scan && scan.n >= 2, scan ? `${scan.n} chosen of ${scan.cands} outlines` : '');
  // where the portrait hangs in the fake camera, as found from its photo in the run above
  const cici = [[473, 166], [651, 156], [654, 385], [473, 392]], centre = (q) => [q.reduce((a, p) => a + p[0], 0) / 4, q.reduce((a, p) => a + p[1], 0) / 4];
  const [cx, cy] = centre(cici);
  const hit = scan && scan.quads.find((q) => { const [x, y] = centre(q); return Math.hypot(x - cx, y - cy) < 40; });
  check('one of them is the portrait', !!hit, hit ? JSON.stringify(hit.map((p) => p.map(Math.round))) : '');
  // a tap on a frame away from the middle (so a mirrored tap would land elsewhere) moves to its next outline or lets it go
  if (scan) {
    const target = scan.quads.reduce((a, q) => (Math.abs(centre(q)[0] - scan.W / 2) > Math.abs(centre(a)[0] - scan.W / 2) ? q : a));
    const [tx, ty] = centre(target);
    const box = await page.locator('#ov').boundingBox(), mirrored = await page.evaluate(() => document.getElementById('view').classList.contains('mirror'));
    const H = scan.W * box.height / box.width;
    const sx = (mirrored ? scan.W - tx : tx) / scan.W * box.width + box.x, sy = ty / H * box.height + box.y;
    const elsewhere = (quads) => quads.filter((q) => { const [x, y] = centre(q); return Math.hypot(x - tx, y - ty) >= 40; }).map((q) => JSON.stringify(q)).sort().join();
    const before = await page.evaluate(() => window.__edn.scan.chosen.map((c) => c.quad));
    await page.mouse.click(sx, sy);
    const after = await page.evaluate(() => window.__edn.scan.chosen.map((c) => c.quad));
    check('a tap on a chosen frame changes that frame and no other', !after.some((q) => JSON.stringify(q) === JSON.stringify(target)) && elsewhere(after) === elsewhere(before),
      `mirrored ${mirrored}, tapped ${Math.round(tx)},${Math.round(ty)}; ${before.length} → ${after.length} chosen`);
    await page.click('#rescan');
  }
  const n = await page.evaluate(() => window.__edn.scan.chosen.length);
  await page.click('#scanDone');
  const ready = await until(page, () => page.evaluate(() => !window.__edn.scan && window.__edn.frames.length && window.__edn.frames.map((f) => ({ found: f.found, w: f.img.naturalWidth, h: f.img.naturalHeight }))));
  check('each chosen outline becomes a frame, already in place', ready && ready.length === n && ready.every((f) => f.found && f.w > 100), JSON.stringify(ready));
  const stirred = await until(page, () => page.evaluate(() => window.__edn.frames.some((f) => f.ripple && f.ripple.strength > 0.1)));
  check('a finger over a scanned frame stirs it', !!stirred);
  await page.waitForTimeout(2500);   // long enough for the light to be matched on the scanned frames, which once threw
  await page.close();
}

await browser.close(); server.close();
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
