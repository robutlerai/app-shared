/*
 * craft-zip: read a Craft engine's zip container into its files, and write files back as a zip.
 *
 * WHY. Several Craft engines save a zip of separate parts: Tracks a `.scraftz` (the session JSON plus one WAV
 * per audio source, stored), Texture a `.tcraft` (project JSON, mesh, one pixel file per layer channel,
 * deflated), Materials a `.mcraft` (the package plus its resources). Stored as one file, every save of a
 * 200 MB session re-uploads 200 MB to change a fader. The craft-port shell's CASFS mode (craft-cas.js, owner
 * 2026-11-12: "should we move apps to casfs which fit? doit") splits the container into a project tree, so a
 * save sends only the parts that changed, and puts it back together for the engine on open.
 *
 * The reader takes stored (0) and deflated (8) entries, ZIP64 sizes and offsets (Tracks writes every entry with
 * the ZIP64 flag), and checks each entry's CRC-32 and size; anything else is refused with a named error, never
 * guessed at. The writer writes STORED entries: every engine reads them (the Rust `zip` crate takes any
 * method), and stored entries put back the exact bytes the tree holds. A container written here is limited to
 * 4 GiB and 65,535 entries (no ZIP64 on the way out); the shell caps a document well below that.
 *
 * The bytes are hostile input (an engine save, a peer's tree, a library file): every offset and length is
 * bounds-checked before it is used, and the entry count and total size are capped.
 */

export const ZIP_LIMITS = { entries: 100_000, bytes: 2 ** 31 };

export class ZipError extends Error {
  constructor(message) { super(message); this.name = 'ZipError'; }
}

let CRC_TABLE = null;
function crcTable() {
  if (CRC_TABLE) return CRC_TABLE;
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return (CRC_TABLE = t);
}
export function crc32(u8) {
  const t = crcTable();
  let c = 0xffffffff;
  for (let i = 0; i < u8.length; i++) c = t[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export const isZip = (u8) => !!u8 && u8.length >= 4 && u8[0] === 0x50 && u8[1] === 0x4b && (u8[2] === 3 || u8[2] === 5) && (u8[3] === 4 || u8[3] === 6);

const u64 = (dv, o) => { const lo = dv.getUint32(o, true), hi = dv.getUint32(o + 4, true); const v = hi * 2 ** 32 + lo; if (!Number.isSafeInteger(v)) throw new ZipError('a size or offset is out of range'); return v; };

/** The entries of a zip: [{ name, method, crc, csize, usize, dataStart }], directories left out. */
export function listZip(u8) {
  if (!(u8 instanceof Uint8Array)) throw new ZipError('not bytes');
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const need = (o, n) => { if (o < 0 || n < 0 || o + n > u8.length) throw new ZipError('the container is cut short'); };
  // End of central directory: the last 22 bytes plus at most a 65,535-byte comment.
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 22 - 65535); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new ZipError('no end of central directory');
  let count = dv.getUint16(eocd + 10, true);
  let cdSize = dv.getUint32(eocd + 12, true);
  let cdOff = dv.getUint32(eocd + 16, true);
  // ZIP64: the locator sits just before the EOCD and points at the ZIP64 EOCD record.
  if (eocd >= 20 && dv.getUint32(eocd - 20, true) === 0x07064b50) {
    const z = u64(dv, eocd - 20 + 8);
    need(z, 56);
    if (dv.getUint32(z, true) !== 0x06064b50) throw new ZipError('a broken ZIP64 record');
    count = u64(dv, z + 32); cdSize = u64(dv, z + 40); cdOff = u64(dv, z + 48);
  }
  if (count > ZIP_LIMITS.entries) throw new ZipError(`more than ${ZIP_LIMITS.entries} entries`);
  need(cdOff, cdSize);
  const dec = new TextDecoder('utf-8', { fatal: false });
  const out = [];
  let p = cdOff, total = 0;
  for (let i = 0; i < count; i++) {
    need(p, 46);
    if (dv.getUint32(p, true) !== 0x02014b50) throw new ZipError('a broken central directory');
    const method = dv.getUint16(p + 10, true);
    const crc = dv.getUint32(p + 16, true);
    let csize = dv.getUint32(p + 20, true), usize = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), commentLen = dv.getUint16(p + 32, true);
    let lho = dv.getUint32(p + 42, true);
    need(p + 46, nameLen + extraLen + commentLen);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nameLen));
    // ZIP64 extra field: the 64-bit values, in this order, only for the fields that read 0xFFFFFFFF.
    let x = p + 46 + nameLen; const xEnd = x + extraLen;
    while (x + 4 <= xEnd) {
      const id = dv.getUint16(x, true), len = dv.getUint16(x + 2, true);
      if (x + 4 + len > xEnd) break;
      if (id === 0x0001) {
        let q = x + 4;
        if (usize === 0xffffffff && q + 8 <= x + 4 + len) { usize = u64(dv, q); q += 8; }
        if (csize === 0xffffffff && q + 8 <= x + 4 + len) { csize = u64(dv, q); q += 8; }
        if (lho === 0xffffffff && q + 8 <= x + 4 + len) { lho = u64(dv, q); q += 8; }
      }
      x += 4 + len;
    }
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;
    need(lho, 30);
    if (dv.getUint32(lho, true) !== 0x04034b50) throw new ZipError(`a broken entry header: ${name}`);
    const dataStart = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true);
    need(dataStart, csize);
    total += usize;
    if (total > ZIP_LIMITS.bytes) throw new ZipError('the container unpacks to more than 2 GiB');
    out.push({ name, method, crc, csize, usize, dataStart });
  }
  return out;
}

async function inflateRaw(u8, expect) {
  if (typeof DecompressionStream !== 'function') throw new ZipError('this browser cannot read a compressed entry');
  const ds = new DecompressionStream('deflate-raw');
  const w = ds.writable.getWriter();
  w.write(u8).catch(() => {}); w.close().catch(() => {});
  const r = ds.readable.getReader();
  const out = new Uint8Array(expect);
  let n = 0;
  for (;;) {
    const { done, value } = await r.read();
    if (done) break;
    if (n + value.length > expect) { try { await r.cancel(); } catch (_) {} throw new ZipError('an entry unpacks to more than its size'); }
    out.set(value, n); n += value.length;
  }
  if (n !== expect) throw new ZipError('an entry unpacks to less than its size');
  return out;
}

/** One entry's bytes, checked against its CRC-32 and size. Stored entries are a view on `u8`, not a copy. */
export async function entryBytes(u8, e) {
  const raw = u8.subarray(e.dataStart, e.dataStart + e.csize);
  let b;
  if (e.method === 0) { if (e.csize !== e.usize) throw new ZipError(`a stored entry with two sizes: ${e.name}`); b = raw; }
  else if (e.method === 8) b = await inflateRaw(raw, e.usize);
  else throw new ZipError(`entry ${e.name} uses compression method ${e.method}, which is not read here`);
  if (crc32(b) !== e.crc) throw new ZipError(`entry ${e.name} fails its checksum`);
  return b;
}

/** Every file of a zip as [{ name, bytes }], in the container's order. */
export async function readZip(u8) {
  const list = listZip(u8);
  const out = [];
  for (const e of list) out.push({ name: e.name, bytes: await entryBytes(u8, e) });
  return out;
}

/** Files [{ name, bytes }] as a zip of stored entries (UTF-8 names, no ZIP64). */
export function writeZip(files) {
  if (files.length > 65535) throw new ZipError('more than 65,535 entries');
  const enc = new TextEncoder();
  const parts = [], central = [];
  let off = 0;
  for (const f of files) {
    const name = enc.encode(f.name), b = f.bytes, crc = crc32(b);
    if (b.length > 0xfffffffe || off > 0xfffffffe) throw new ZipError('the container would pass 4 GiB');
    const lh = new Uint8Array(30 + name.length), l = new DataView(lh.buffer);
    l.setUint32(0, 0x04034b50, true); l.setUint16(4, 20, true); l.setUint16(6, 0x0800, true); l.setUint16(8, 0, true);
    l.setUint32(14, crc, true); l.setUint32(18, b.length, true); l.setUint32(22, b.length, true); l.setUint16(26, name.length, true);
    lh.set(name, 30);
    const ch = new Uint8Array(46 + name.length), c = new DataView(ch.buffer);
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
    c.setUint32(16, crc, true); c.setUint32(20, b.length, true); c.setUint32(24, b.length, true); c.setUint16(28, name.length, true);
    c.setUint32(42, off, true);
    ch.set(name, 46);
    parts.push(lh, b); central.push(ch);
    off += lh.length + b.length;
  }
  const cdSize = central.reduce((s, x) => s + x.length, 0);
  if (off + cdSize > 0xfffffffe) throw new ZipError('the container would pass 4 GiB');
  const end = new Uint8Array(22), d = new DataView(end.buffer);
  d.setUint32(0, 0x06054b50, true); d.setUint16(8, files.length, true); d.setUint16(10, files.length, true);
  d.setUint32(12, cdSize, true); d.setUint32(16, off, true);
  const out = new Uint8Array(off + cdSize + 22);
  let p = 0;
  for (const x of parts) { out.set(x, p); p += x.length; }
  for (const x of central) { out.set(x, p); p += x.length; }
  out.set(end, p);
  return out;
}
