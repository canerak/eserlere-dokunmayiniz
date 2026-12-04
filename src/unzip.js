// A pack can come as one .zip: on a phone, picking one file is easier than picking thirty.
// Only what a pack needs is read: the list at the end of the archive, then each file, stored or deflated.
// Stored files are not copied: each is a slice of the archive, read only when the app uses it.

const TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', mp4: 'video/mp4', mov: 'video/quicktime',
  m4v: 'video/mp4', webm: 'video/webm', m4a: 'audio/mp4', mp3: 'audio/mpeg', wav: 'audio/wav', aac: 'audio/aac', json: 'application/json' };

export const isZip = (f) => /\.zip$/i.test(f.name) || /zip/i.test(f.type || '');

/** The type a file name suggests, or '' when it suggests none the app uses. */
export function typeOf(name) {
  const m = /\.([^.]+)$/.exec(name);
  return (m && TYPES[m[1].toLowerCase()]) || '';
}

/**
 * Where each file sits in an archive, read from its central directory.
 * @param {Uint8Array} tail the end of the archive (its last 64 KiB or all of it)
 * @param {number} size the whole archive's size in bytes
 * @param {(start: number, end: number) => Promise<Uint8Array>} read reads bytes of the archive
 * @returns {Promise<Array<{name: string, method: number, size: number, packed: number, at: number}>>}
 */
export async function listZip(tail, size, read) {
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) if (u32(tail, i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('zip dosyası değil');
  const count = u16(tail, eocd + 10), dirSize = u32(tail, eocd + 12), dirAt = u32(tail, eocd + 16);
  if (count === 0xffff || dirAt === 0xffffffff || dirAt + dirSize > size) throw new Error('bu zip çok büyük ya da bozuk');
  const dir = await read(dirAt, dirAt + dirSize);
  const out = [];
  for (let p = 0, n = 0; n < count; n++) {
    if (u32(dir, p) !== 0x02014b50) throw new Error('zip dizini bozuk');
    const method = u16(dir, p + 10), packed = u32(dir, p + 20), unpacked = u32(dir, p + 24);
    const nameLen = u16(dir, p + 28), extraLen = u16(dir, p + 30), noteLen = u16(dir, p + 32), at = u32(dir, p + 42);
    const name = new TextDecoder().decode(dir.subarray(p + 46, p + 46 + nameLen));
    out.push({ name, method, size: unpacked, packed, at });
    p += 46 + nameLen + extraLen + noteLen;
  }
  return out;
}

/** The files of a .zip as File objects, folders and the Mac's hidden companions left out. */
export async function unzip(file) {
  const size = file.size;
  const read = async (a, b) => new Uint8Array(await file.slice(a, b).arrayBuffer());
  const entries = await listZip(await read(Math.max(0, size - 65558), size), size, read);
  const files = [];
  for (const e of entries) {
    const base = e.name.split('/').pop();
    if (!base || e.name.endsWith('/') || e.name.startsWith('__MACOSX/') || base.startsWith('._') || base.startsWith('.')) continue;
    const head = await read(e.at, e.at + 30);
    if (u32(head, 0) !== 0x04034b50) throw new Error(base + ': zip içinde bulunamadı');
    const start = e.at + 30 + u16(head, 26) + u16(head, 28);
    const raw = file.slice(start, start + e.packed);
    let blob;
    if (e.method === 0) blob = raw;
    else if (e.method === 8 && typeof DecompressionStream === 'function') {
      blob = await new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
    } else throw new Error(base + ': bu sıkıştırma açılamıyor, zip\'i sıkıştırmadan yap');
    files.push(new File([blob], base, { type: typeOf(base) }));
  }
  return files;
}

/** Picked files with any .zip among them opened up in its place. */
export async function expandZips(picked) {
  const out = [];
  for (const f of picked) {
    if (isZip(f)) out.push(...(await unzip(f)));
    else out.push(f);
  }
  return out;
}

function u16(b, i) { return b[i] | (b[i + 1] << 8); }
function u32(b, i) { return (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0; }
