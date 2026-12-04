import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { unzip, expandZips, typeOf, isZip } from '../src/unzip.js';

// a zip made by hand: stored and deflated entries, a folder, and the Mac's hidden companions
function makeZip(entries) {
  const locals = [], central = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name), data = Buffer.from(e.data ?? '');
    const body = e.deflate ? deflateRawSync(data) : data;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(e.deflate ? 8 : 0, 8);
    local.writeUInt32LE(body.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26); local.writeUInt16LE(3, 28);
    const extra = Buffer.from([1, 2, 3]);   // a local extra field the central one does not have
    locals.push(local, name, extra, body);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(e.deflate ? 8 : 0, 10);
    c.writeUInt32LE(body.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, name);
    offset += 30 + name.length + extra.length + body.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return new File([Buffer.concat([...locals, dir, end])], 'paket.zip', { type: 'application/zip' });
}

test('a pack zip opens into its files, stored or deflated', async () => {
  const zip = makeZip([
    { name: 'paket/', data: '' },
    { name: 'paket/cici.json', data: '{"popAt":2}', deflate: true },
    { name: 'paket/cici.mp4', data: 'not really a video' },
    { name: '__MACOSX/paket/._cici.mp4', data: 'x' },
    { name: 'paket/.DS_Store', data: 'x' },
  ]);
  const files = await unzip(zip);
  assert.deepEqual(files.map((f) => f.name), ['cici.json', 'cici.mp4']);
  assert.equal(await files[0].text(), '{"popAt":2}');
  assert.equal(await files[1].text(), 'not really a video');
  assert.deepEqual(files.map((f) => f.type), ['application/json', 'video/mp4']);
});

test('picked files keep their order, with a zip opened in its place', async () => {
  const zip = makeZip([{ name: 'tex.jpg', data: 'jpg' }]);
  const loose = new File(['x'], 'orko.jpg', { type: 'image/jpeg' });
  const out = await expandZips([loose, zip]);
  assert.deepEqual(out.map((f) => f.name), ['orko.jpg', 'tex.jpg']);
});

test('something that is not a zip says so', async () => {
  await assert.rejects(unzip(new File(['hello'], 'x.zip')), /zip/);
});

test('file types come from the names a pack uses', () => {
  assert.equal(typeOf('a.MP4'), 'video/mp4');
  assert.equal(typeOf('a.m4a'), 'audio/mp4');
  assert.equal(typeOf('a.txt'), '');
  assert.ok(isZip({ name: 'Paket.ZIP', type: '' }));
  assert.ok(!isZip({ name: 'cici.mp4', type: 'video/mp4' }));
});
