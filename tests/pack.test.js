import test from 'node:test';
import assert from 'node:assert/strict';
import { groupFiles, parseHash, normalizeSettings } from '../src/pack.js';

const f = (name, type) => ({ name, type });
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

test('files with the same stem become one frame', () => {
  const g = groupFiles([f('Cici.JPG', 'image/jpeg'), f('cici.mp4', 'video/mp4'), f('cici.json', 'application/json')]);
  assert.equal(g.length, 1);
  assert.equal(g[0].name, 'cici');
  assert.equal(g[0].img.name, 'Cici.JPG');
  assert.equal(g[0].vid.name, 'cici.mp4');
  assert.equal(g[0].json.name, 'cici.json');
});

test('a picture on its own is a frame without a clip', () => {
  const g = groupFiles([f('harita.jpg', 'image/jpeg'), f('harita.json', 'application/json'), f('geyik.png', 'image/png')]);
  assert.deepEqual(g.map((x) => x.name), ['harita', 'geyik']);
  assert.equal(g[0].vid, undefined);
  assert.equal(g[0].json.name, 'harita.json');
});

test('a clip or settings file without its picture is left out', () => {
  assert.deepEqual(groupFiles([f('cici.mp4', 'video/mp4'), f('geyik.json', 'application/json')]), []);
});

test('a pack link may list a picture without a clip', () => {
  const m = { frames: [{ name: 'harita', image: 'https://a/h.jpg' }, { name: 'cici', image: 'https://a/b.jpg', clip: 'https://a/b.mp4' }] };
  assert.deepEqual(parseHash('#p=' + b64(m)), m);
});

test('a link whose clip is not a plain https address gives nothing', () => {
  assert.equal(parseHash('#p=' + b64({ frames: [{ name: 'a', image: 'https://a/b.jpg', clip: 'javascript:alert(1)' }] })), null);
  assert.equal(parseHash('#p=' + b64({ frames: [{ name: 'a', image: 'https://a/b.jpg', clip: 7 }] })), null);
});

test('a pack link round-trips', () => {
  const m = { frames: [{ name: 'cici', image: 'https://a/b.jpg', clip: 'https://a/b.mp4', settings: { popAt: 2 } }] };
  assert.deepEqual(parseHash('#p=' + b64(m)), m);
});

test('a broken or foreign link gives nothing', () => {
  assert.equal(parseHash(''), null);
  assert.equal(parseHash('#p=%%%'), null);
  assert.equal(parseHash('#p=' + b64({ frames: 'x' })), null);
  assert.equal(parseHash('#p=' + b64({ frames: [{ name: 'a', image: 'javascript:alert(1)', clip: 'https://a/b.mp4' }] })), null);
});

test('frame names from a link are plain short strings', () => {
  const p = parseHash('#p=' + b64({ frames: [{ name: { toString: 1 }, image: 'https://a/b.jpg', clip: 'https://a/b.mp4' }, { name: 'x'.repeat(200), image: 'https://a/c.jpg', clip: 'https://a/c.mp4' }] }));
  assert.equal(p.frames[0].name, 'cerceve');
  assert.equal(p.frames[1].name.length, 60);
});

test('missing settings fall back to defaults that fit the clip', () => {
  const s = normalizeSettings({}, 5);
  assert.deepEqual(s.hs, { x: 0.5, y: 0.5, r0: 0.1, r1: 0.1, reach: 0.6 });
  assert.equal(s.inflateEnd, 1.75);
  assert.equal(s.popAt, 1.75);
  assert.equal(s.voice, 'string');
  assert.equal(s.mask, null);
});

test('text where a number belongs is ignored', () => {
  const s = normalizeSettings({ hotspot: { x: 'left', y: 0.4, r0: null }, inflateEnd: 'soon', voice: 7 }, 4);
  assert.equal(s.hs.x, 0.5);
  assert.equal(s.hs.y, 0.4);
  assert.equal(s.hs.r0, 0.1);
  assert.equal(s.inflateEnd, 1.4);
  assert.equal(s.voice, 'string');
});

test('a clip shorter than its pop time still pops inside the clip', () => {
  const s = normalizeSettings({ inflateEnd: 1.9, popAt: 1.96 }, 1.0);
  assert.ok(s.inflateEnd <= 0.9 && s.inflateEnd >= 0.1);
  assert.ok(s.popAt <= 0.95 && s.popAt >= 0);
});

test('a motion mask is decoded only when its size matches', () => {
  const data = Buffer.from(new Uint8Array(6).fill(200)).toString('base64');
  assert.deepEqual([...normalizeSettings({ mask: { w: 3, h: 2, data } }, 5).mask.data], [200, 200, 200, 200, 200, 200]);
  assert.equal(normalizeSettings({ mask: { w: 4, h: 2, data } }, 5).mask, null);
  assert.equal(normalizeSettings({ mask: { w: 3, h: 2, data: '!!' } }, 5).mask, null);
});

// ---- sound ----

test('a sound file with the same name joins the frame', () => {
  const g = groupFiles([f('cici.jpg', 'image/jpeg'), f('cici.mp4', 'video/mp4'), f('Cici.m4a', 'audio/mp4'), f('harita.jpg', 'image/jpeg'), f('harita.mp3', '')]);
  assert.equal(g[0].aud.name, 'Cici.m4a');
  assert.equal(g[0].vid.name, 'cici.mp4');
  assert.equal(g[1].aud.name, 'harita.mp3');
});

test('a sound file without its picture is left out', () => {
  assert.deepEqual(groupFiles([f('cici.m4a', 'audio/mp4')]), []);
});

test('a pack link may carry a sound for a frame', () => {
  const m = { frames: [{ name: 'cici', image: 'https://a/b.jpg', clip: 'https://a/b.mp4', audio: 'https://a/b.m4a' }] };
  assert.deepEqual(parseHash('#p=' + b64(m)), m);
});

test('a link whose sound is not a plain https address gives nothing', () => {
  assert.equal(parseHash('#p=' + b64({ frames: [{ name: 'a', image: 'https://a/b.jpg', audio: 'data:audio/mp4;base64,AAAA' }] })), null);
});

test('a frame can pick its voice; anything else is a string', () => {
  assert.equal(normalizeSettings({ voice: 'bell' }, 4).voice, 'bell');
  assert.equal(normalizeSettings({ voice: 'wood' }, 4).voice, 'wood');
  assert.equal(normalizeSettings({ voice: 'kazoo' }, 4).voice, 'string');
});

test('an old settings file with its own scale still loads', () => {
  const s = normalizeSettings({ popAt: 2, scale: [261.63, 293.66] }, 5);
  assert.equal(s.popAt, 2);
  assert.equal(s.scale, undefined);
});

test('a start frame picked along with the pack is not taken for a frame of its own', () => {
  const g = groupFiles([f('cici.jpg', 'image/jpeg'), f('cici.start.jpg', 'image/jpeg'), f('cici.json', 'application/json')]);
  assert.deepEqual(g.map((x) => x.name), ['cici']);
  assert.equal(g[0].img.name, 'cici.jpg');
});

test('a clip that reaches past its picture keeps how far, per side', () => {
  assert.deepEqual(normalizeSettings({ spill: { top: 0.4, bottom: 1 } }, 4).spill, { left: 0, top: 0.4, right: 0, bottom: 1 });
  assert.deepEqual(normalizeSettings({ spill: { left: 9, right: -1, top: 'a' } }, 4).spill, { left: 3, top: 0, right: 0, bottom: 0 }, 'limited to 3 picture sizes, never negative');
});

test('a clip that reaches past its picture may carry its matte below it in the video', () => {
  const m = { clip: 0.66, top: 0.67, height: 0.33 };
  assert.deepEqual(normalizeSettings({ spill: { bottom: 1 }, matte: m }, 4).matte, m);
  assert.equal(normalizeSettings({ spill: { bottom: 1 } }, 4).matte, null, 'an older pack has none');
  assert.equal(normalizeSettings({ matte: m }, 4).matte, null, 'only a clip that reaches past its picture uses one');
  assert.equal(normalizeSettings({ spill: { bottom: 1 }, matte: { clip: 0.7, top: 0.6, height: 0.3 } }, 4).matte, null, 'the matte cannot start inside the picture');
  assert.equal(normalizeSettings({ spill: { bottom: 1 }, matte: { clip: 0.66, top: 0.67, height: 0.6 } }, 4).matte, null, 'nor run past the video');
  assert.equal(normalizeSettings({ spill: { bottom: 1 }, matte: { clip: '0.66', top: 0.67, height: 0.33 } }, 4).matte, null);
});

test('a clip that stays inside its picture has no spill', () => {
  assert.equal(normalizeSettings({}, 4).spill, null);
  assert.equal(normalizeSettings({ spill: { left: 0, top: 0 } }, 4).spill, null);
  assert.equal(normalizeSettings({ spill: 'wide' }, 4).spill, null);
});

test('a frame may fire a few pixel shots at the others; none unless it says so', () => {
  assert.equal(normalizeSettings({}, 4).hits, 0);
  assert.equal(normalizeSettings({ hits: 5 }, 4).hits, 5);
  assert.equal(normalizeSettings({ hits: 99 }, 4).hits, 12);
  assert.equal(normalizeSettings({ hits: 2.6 }, 4).hits, 3);
});
