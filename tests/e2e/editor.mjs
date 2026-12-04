// End-to-end check of the frame preparation page in headless Chrome.
//   EDN_PACK  folder holding a pack; its <name>.jpg is used as the picture on the wall
//   CHROME    path to Chrome (default /usr/bin/google-chrome)
// Needs `npm i --no-save playwright-core`.
import { chromium } from 'playwright-core';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const { EDN_PACK, CHROME = '/usr/bin/google-chrome' } = process.env;
if (!EDN_PACK) { console.error('EDN_PACK is required'); process.exit(2); }
const picture = fs.readdirSync(EDN_PACK).find((f) => /\.jpe?g$/i.test(f));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const file = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' }); res.end(fs.readFileSync(file));
}).listen(0);
let failed = 0;
const check = (name, ok, detail = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : '')); if (!ok) failed++; };

const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 430, height: 860 }, acceptDownloads: true });
page.on('pageerror', (e) => check('no page error', false, e.message));
await page.goto(`http://127.0.0.1:${server.address().port}/editor.html`);

// a photo of the picture hanging slightly crooked on a grey wall, and where its corners ended up
const b64 = fs.readFileSync(path.join(EDN_PACK, picture)).toString('base64');
const wall = await page.evaluate(async (b64) => {
  const img = new Image(); img.src = 'data:image/jpeg;base64,' + b64; await img.decode();
  const c = document.createElement('canvas'); c.width = 1200; c.height = 1600;
  const g = c.getContext('2d'); g.fillStyle = '#777'; g.fillRect(0, 0, c.width, c.height);
  const m = new DOMMatrix().translate(270, 230).rotate(4).scale(0.88);
  g.setTransform(m); g.drawImage(img, 0, 0);
  const corners = [[0, 0], [img.width, 0], [img.width, img.height], [0, img.height]].map(([x, y]) => { const p = m.transformPoint({ x, y }); return [p.x, p.y]; });
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.95));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { photo: btoa(s), corners, w: img.width, h: img.height };
}, b64);

check('the later steps stay hidden until a photo is chosen', await page.evaluate(() => document.getElementById('cornersStep').hidden && document.getElementById('saveStep').hidden));
await page.setInputFiles('#photo', { name: 'Çiçi Duvar.JPG', mimeType: 'image/jpeg', buffer: Buffer.from(wall.photo, 'base64') });
await page.waitForFunction(() => window.__editor.flat, null, { timeout: 15000 });
check('the photo opens and the steps appear', await page.evaluate(() => !document.getElementById('cornersStep').hidden && !document.getElementById('saveStep').hidden));
check('the pack name comes from the photo name', (await page.inputValue('#name')) === 'cici-duvar', await page.inputValue('#name'));

// drag the four handles onto the picture's corners
await page.locator('#pick').scrollIntoViewIfNeeded();
for (let i = 0; i < 4; i++) {
  const pos = await page.evaluate((i) => {
    const E = window.__editor, r = document.getElementById('pick').getBoundingClientRect();
    return { x: r.left + E.corners[i][0] / E.photo.w * r.width, y: r.top + E.corners[i][1] / E.photo.h * r.height, k: r.width / E.photo.w, left: r.left, top: r.top };
  }, i);
  await page.mouse.move(pos.x, pos.y); await page.mouse.down();
  await page.mouse.move(pos.x + 5, pos.y + 5);
  if (i === 0) check('a magnifier shows while a corner is held', await page.evaluate(() => window.__editor.drag === 0));
  await page.mouse.move(pos.left + wall.corners[i][0] * pos.k, pos.top + wall.corners[i][1] * pos.k, { steps: 4 });
  await page.mouse.up();
}
const off = await page.evaluate((truth) => Math.max(...window.__editor.corners.map(([x, y], i) => Math.hypot(x - truth[i][0], y - truth[i][1]))), wall.corners);
check('dragged corners land where the pointer let go', off < 3, `worst ${off.toFixed(2)} px`);

const diffFromPicture = () => page.evaluate(async (b64) => {
  const E = window.__editor, img = new Image(); img.src = 'data:image/jpeg;base64,' + b64; await img.decode();
  const c = document.createElement('canvas'); c.width = E.flat.w; c.height = E.flat.h;
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, c.width, c.height);
  const a = g.getImageData(0, 0, c.width, c.height).data, b = E.flat.data;
  let sum = 0, n = 0;
  for (let i = 0; i < a.length; i += 4) { sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); n += 3; }
  return { diff: sum / n, w: E.flat.w, h: E.flat.h };
}, b64);

let r = await diffFromPicture();
check('the shape is guessed from the corners', Math.abs(r.w / r.h - wall.w / wall.h) < 0.01, `${r.w}x${r.h}`);
await page.fill('#size', `${wall.w}x${wall.h}`);
r = await diffFromPicture();
const typed = wall.w >= wall.h ? [1024, Math.round(1024 * wall.h / wall.w)] : [Math.round(1024 * wall.w / wall.h), 1024];
check('a typed size sets the shape exactly', r.w === typed[0] && r.h === typed[1], `${r.w}x${r.h}, typed ${wall.w}x${wall.h}`);
check('the flat picture matches the original', r.diff < 8, `mean difference ${r.diff.toFixed(2)}`);

await page.click('#turn');
const turned = await diffFromPicture();
check('"Çevir" turns the picture', turned.diff > r.diff + 10, `mean difference ${turned.diff.toFixed(2)}`);
for (let i = 0; i < 3; i++) await page.click('#turn');
check('four turns bring it back', Math.abs((await diffFromPicture()).diff - r.diff) < 0.01);

// the touch point
await page.locator('#flat').scrollIntoViewIfNeeded();
const fb = await page.locator('#flat').boundingBox();
await page.mouse.click(fb.x + fb.width * 0.3, fb.y + fb.height * 0.46);
await page.$eval('#r0', (el) => { el.value = '0.11'; el.dispatchEvent(new Event('input', { bubbles: true })); });
await page.$eval('#r1', (el) => { el.value = '0.05'; el.dispatchEvent(new Event('input', { bubbles: true })); });
const spot = await page.evaluate(() => window.__editor.settings().hotspot);
check('a tap on the picture places the touch point', Math.abs(spot.x - 0.3) < 0.01 && Math.abs(spot.y - 0.46) < 0.01, JSON.stringify(spot));
check('the circles stay in order when a slider is pulled past another', Math.abs(spot.r0 - 0.11) < 1e-9 && spot.r1 >= spot.r0 && spot.reach > spot.r1, JSON.stringify(spot));
check('the sliders show what will be saved', await page.evaluate(() => Number(document.getElementById('r1').value) >= 0.11 && document.getElementById('r1v').textContent === '0.11'));

// the two files
await page.fill('#name', 'Çiçi balon');
let [dl] = await Promise.all([page.waitForEvent('download'), page.click('#saveJson')]);
const json = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
check('the settings file carries the touch point under the pack name', dl.suggestedFilename() === 'cici-balon.json' && json.hotspot && Math.abs(json.hotspot.r0 - 0.11) < 1e-9 && Math.abs(json.hotspot.x - 0.3) < 0.01, dl.suggestedFilename());
[dl] = await Promise.all([page.waitForEvent('download'), page.click('#saveJpg')]);
const jpg = fs.readFileSync(await dl.path());
check('the picture is saved as a JPEG under the same name', dl.suggestedFilename() === 'cici-balon.jpg' && jpg[0] === 0xff && jpg[1] === 0xd8 && jpg.length > 20000, `${dl.suggestedFilename()} ${jpg.length} bytes`);
check('the saved picture carries no camera data', !jpg.includes(Buffer.from('Exif')) && !jpg.includes(Buffer.from('http://ns.adobe.com')));

// a clip that reaches past the picture: the start frame takes the wall around it
check('no start frame is offered while the clip stays inside the picture', await page.evaluate(() => document.getElementById('start').hidden && document.getElementById('saveStart').hidden));
await page.fill('#spillBottom', '100'); await page.dispatchEvent('#spillBottom', 'change');
await page.fill('#spillLeft', '50'); await page.dispatchEvent('#spillLeft', 'change');
const start = await page.evaluate(() => {
  const E = window.__editor, { w, h, data } = E.start, f = E.flat;
  // the picture inside the start frame, compared with the flat picture at the same size
  const x0 = Math.round(w / 3), pw = Math.round(w * 2 / 3), ph = Math.round(h / 2);
  const c = document.createElement('canvas'); c.width = pw; c.height = ph;
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(E.flatCanvas, 0, 0, pw, ph);
  const a = g.getImageData(0, 0, pw, ph).data;
  let sum = 0, n = 0;
  for (let y = 4; y < ph - 4; y += 3) for (let x = 4; x < pw - 4; x += 3) {
    const i = (y * pw + x) * 4, j = (y * w + x0 + x) * 4;
    for (let k = 0; k < 3; k++) { sum += Math.abs(a[i + k] - data[j + k]); n++; }
  }
  const last = ((h - 2) * w + Math.round(w / 2)) * 4;
  return { w, h, ratio: (w / h) / ((f.w * 1.5) / (f.h * 2)), diff: sum / n, bottom: Array.from(data.slice(last, last + 3)), shown: !document.getElementById('start').hidden };
});
check('the start frame is the picture with half a width of wall on the left and a height below', start.shown && Math.abs(start.ratio - 1) < 0.01 && Math.max(start.w, start.h) === 1280, `${start.w}x${start.h}`);
check('the picture sits inside the start frame unchanged', start.diff < 6, `mean difference ${start.diff.toFixed(2)}`);
check('where the photo runs out, the wall colour fills in', start.bottom.every((v) => Math.abs(v - 119) < 12), JSON.stringify(start.bottom));
[dl] = await Promise.all([page.waitForEvent('download'), page.click('#saveJson')]);
const withSpill = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
check('the settings file says how far the clip reaches', JSON.stringify(withSpill.spill) === JSON.stringify({ left: 0.5, top: 0, right: 0, bottom: 1 }), JSON.stringify(withSpill.spill));
[dl] = await Promise.all([page.waitForEvent('download'), page.click('#saveStart')]);
check('the start frame downloads beside the pack, named so the app leaves it out', dl.suggestedFilename() === 'cici-balon.start.jpg', dl.suggestedFilename());

await browser.close(); server.close();
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
