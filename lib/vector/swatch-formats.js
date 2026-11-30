/**
 * swatch-formats.js — open palette codecs: GIMP .gpl (the only officially
 * documented one) and Adobe .ase (the industry interchange), plus
 * LibreOffice .soc read. Written by hand on purpose: the npm landscape is a
 * minefield (ase-utils is a 2015 Buffer package whose own source flags its
 * block-length reads; `ase-parser` parses Aseprite SPRITES, not swatches).
 *
 * Internal palette shape (the `swatches` asset kind):
 *   { name, groups: [{ name, colors: [{ n, c: '#rrggbb', cmyk?: [c,m,y,k] }] }] }
 *
 * Encoding gotchas honoured (each has a test):
 *   - .ase blockCount counts BLOCKS (groups open/close too), not colours
 *   - .ase names are UTF-16BE with a trailing NUL counted in nameLen;
 *     nameLen 0 exists in the wild and must not underflow
 *   - unknown .ase block types skip by blockLength (GIMP's own loader walks
 *     positionally — do not copy that)
 *   - .ase Lab is an interop minefield (GIMP ×100, Krita deviates):
 *     normalized to sRGB on read, best-effort
 *   - .gpl name = the REST OF THE LINE after three numbers, verbatim
 *   - .soc ships TWO root dialects in the same LibreOffice tree; namespaces
 *     are stripped, both accepted
 */

const clamp255 = (v) => Math.max(0, Math.min(255, Math.round(v)));
const hex = (r, g, b) => '#' + [r, g, b].map((v) => clamp255(v).toString(16).padStart(2, '0')).join('');

// ------------------------------------------------------------------ GPL ----
export function parseGpl(text) {
  const lines = String(text).split(/\r?\n/);
  if (!/^GIMP Palette/.test(lines[0] || '')) throw new Error('not a GIMP palette (missing magic)');
  let name = 'Palette';
  const colors = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || line[0] === '#') continue;
    const nm = /^Name:\s*(.+)$/.exec(line);
    if (nm) { name = nm[1].trim().slice(0, 60); continue; }
    if (/^Columns:/.test(line)) continue;
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)[ \t]*(.*)$/.exec(line);
    if (m) colors.push({ n: (m[4] || '').trim().slice(0, 60) || hex(+m[1], +m[2], +m[3]), c: hex(+m[1], +m[2], +m[3]) });
    if (colors.length >= 4096) break;
  }
  if (!colors.length) throw new Error('no colours in the palette');
  return { name, groups: [{ name: '', colors }] };
}

export function writeGpl(pal) {
  const out = ['GIMP Palette', 'Name: ' + (pal.name || 'Palette'), 'Columns: 8', '#'];
  for (const g of pal.groups || []) for (const c of g.colors || []) {
    const m = /^#?(..)(..)(..)/.exec(c.c || '#888888');
    out.push([parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)].map((v) => String(v).padStart(3)).join(' ') + '\t' + (c.n || c.c));
  }
  return out.join('\n') + '\n';
}

// ------------------------------------------------------------------ ASE ----
const CMYK_TO_RGB = (c, m, y, k) => hex(255 * (1 - c) * (1 - k), 255 * (1 - m) * (1 - k), 255 * (1 - y) * (1 - k));
function labToRgbHex(L, a, b) {
  // Lab (D50-ish, best effort) → sRGB. ASE writers disagree on L scaling;
  // accept both 0..1 and 0..100.
  const L9 = L <= 1 ? L * 100 : L;
  const fy = (L9 + 16) / 116, fx = fy + a / 500, fz = fy - b / 200;
  const f1 = (t) => (t * t * t > 0.008856 ? t * t * t : (t - 16 / 116) / 7.787);
  const X = 0.9642 * f1(fx), Y = 1.0 * f1(fy), Z = 0.8249 * f1(fz);
  let r = X * 3.1338561 + Y * -1.6168667 + Z * -0.4906146;
  let g = X * -0.9787684 + Y * 1.9161415 + Z * 0.033454;
  let b9 = X * 0.0719453 + Y * -0.2289914 + Z * 1.4052427;
  const gam = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(Math.max(0, v), 1 / 2.4) - 0.055);
  return hex(gam(r) * 255, gam(g) * 255, gam(b9) * 255);
}

export function parseAse(buf) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 12 || String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) !== 'ASEF') throw new Error('not an ASE file (missing ASEF magic)');
  const blockCount = dv.getUint32(8); // big-endian; counts BLOCKS, not colours
  let o = 12;
  const groups = [];
  let cur = { name: '', colors: [] };
  const pushCur = () => { if (cur.colors.length) groups.push(cur); };
  const readName = (at, nameLen) => {
    if (!nameLen) return ''; // nameLen 0 exists — never underflow
    let s = '';
    for (let i = 0; i < nameLen - 1; i++) s += String.fromCharCode(dv.getUint16(at + i * 2)); // UTF-16BE, NUL counted
    return s.slice(0, 120);
  };
  for (let b = 0; b < blockCount && o + 6 <= bytes.length; b++) {
    const type = dv.getUint16(o);
    const len = dv.getUint32(o + 2);
    const body = o + 6;
    if (type === 0xC001) { // group start
      pushCur();
      cur = { name: readName(body + 2, dv.getUint16(body)), colors: [] };
    } else if (type === 0xC002) { // group end
      pushCur(); cur = { name: '', colors: [] };
    } else if (type === 0x0001) { // colour
      const nameLen = dv.getUint16(body);
      const name = readName(body + 2, nameLen);
      let p = body + 2 + nameLen * 2;
      const model = String.fromCharCode(bytes[p], bytes[p + 1], bytes[p + 2], bytes[p + 3]).trim(); p += 4;
      let c = null, cmyk = null;
      if (model === 'RGB') c = hex(dv.getFloat32(p) * 255, dv.getFloat32(p + 4) * 255, dv.getFloat32(p + 8) * 255);
      else if (model === 'CMYK') { cmyk = [dv.getFloat32(p), dv.getFloat32(p + 4), dv.getFloat32(p + 8), dv.getFloat32(p + 12)]; c = CMYK_TO_RGB(...cmyk); }
      else if (model === 'LAB') c = labToRgbHex(dv.getFloat32(p), dv.getFloat32(p + 4), dv.getFloat32(p + 8));
      else if (model === 'Gray') { const v = dv.getFloat32(p) * 255; c = hex(v, v, v); }
      if (c) cur.colors.push({ n: name || c, c, ...(cmyk ? { cmyk: cmyk.map((v) => Math.max(0, Math.min(1, v))) } : {}) });
    } // unknown types: skip by len — never walk positionally
    o = body + len;
  }
  pushCur();
  const total = groups.reduce((s, g) => s + g.colors.length, 0);
  if (!total) throw new Error('no colours in the ASE file');
  return { name: '', groups };
}

export function writeAse(pal) {
  const blocks = [];
  const nameBytes = (s) => {
    const str = String(s || '');
    const out = new Uint8Array(2 + (str.length + 1) * 2);
    const dv = new DataView(out.buffer);
    dv.setUint16(0, str.length + 1); // UTF-16 units incl. trailing NUL
    for (let i = 0; i < str.length; i++) dv.setUint16(2 + i * 2, str.charCodeAt(i));
    return out;
  };
  const block = (type, body) => {
    const out = new Uint8Array(6 + body.length);
    const dv = new DataView(out.buffer);
    dv.setUint16(0, type); dv.setUint32(2, body.length);
    out.set(body, 6);
    return out;
  };
  for (const g of pal.groups || []) {
    const named = (g.name || '').length > 0 || (pal.groups.length > 1);
    if (named) blocks.push(block(0xC001, nameBytes(g.name || 'Group')));
    for (const c of g.colors || []) {
      const nb = nameBytes(c.n || c.c);
      let body;
      if (Array.isArray(c.cmyk) && c.cmyk.length === 4) {
        body = new Uint8Array(nb.length + 4 + 16 + 2);
        body.set(nb, 0);
        body.set([67, 77, 89, 75], nb.length); // 'CMYK'
        const dv = new DataView(body.buffer);
        c.cmyk.forEach((v, i) => dv.setFloat32(nb.length + 4 + i * 4, Math.max(0, Math.min(1, v))));
        dv.setUint16(body.length - 2, 2); // normal colour
      } else {
        const m = /^#?(..)(..)(..)/.exec(c.c || '#888888');
        body = new Uint8Array(nb.length + 4 + 12 + 2);
        body.set(nb, 0);
        body.set([82, 71, 66, 32], nb.length); // 'RGB '
        const dv = new DataView(body.buffer);
        [m[1], m[2], m[3]].forEach((h9, i) => dv.setFloat32(nb.length + 4 + i * 4, parseInt(h9, 16) / 255));
        dv.setUint16(body.length - 2, 2);
      }
      blocks.push(block(0x0001, body));
    }
    if (named) blocks.push(block(0xC002, new Uint8Array(0)));
  }
  const total = blocks.reduce((s, b) => s + b.length, 0);
  const out = new Uint8Array(12 + total);
  const dv = new DataView(out.buffer);
  out.set([65, 83, 69, 70], 0); // ASEF
  dv.setUint16(4, 1); dv.setUint16(6, 0);
  dv.setUint32(8, blocks.length);
  let o = 12;
  for (const b of blocks) { out.set(b, o); o += b.length; }
  return out;
}

// ------------------------------------------------------------------ SOC ----
export function parseSoc(text) {
  // Flat XML, two root dialects in the same LibreOffice tree — a namespace-
  // blind regex walk (Inkscape's own converter strips namespaces the same
  // way) also keeps this module DOM-free for workers and tests.
  const colors = [];
  const re = /<[\w-]*:?color\b([^>]*?)\/?>/g;
  let m;
  while ((m = re.exec(String(text))) && colors.length < 4096) {
    const attrs = m[1];
    const c = /(?:draw:)?color="(#[0-9a-fA-F]{6})"/.exec(attrs);
    const n = /(?:draw:)?name="([^"]*)"/.exec(attrs);
    if (c) colors.push({ n: ((n && n[1]) || c[1]).slice(0, 60), c: c[1].toLowerCase() });
  }
  if (!colors.length) throw new Error('no colours in the .soc file');
  return { name: '', groups: [{ name: '', colors }] };
}

/** Sniff + parse any supported palette file. */
export function parsePaletteFile(name, data) {
  if (/\.gpl$/i.test(name)) return parseGpl(typeof data === 'string' ? data : new TextDecoder().decode(data));
  if (/\.ase$/i.test(name)) return parseAse(data);
  if (/\.soc$/i.test(name)) return parseSoc(typeof data === 'string' ? data : new TextDecoder().decode(data));
  // sniff: ASEF magic, GIMP magic, XML
  const bytes = typeof data === 'string' ? null : new Uint8Array(data);
  if (bytes && bytes.length > 4 && String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) === 'ASEF') return parseAse(bytes);
  const text = typeof data === 'string' ? data : new TextDecoder().decode(data);
  if (/^GIMP Palette/.test(text)) return parseGpl(text);
  if (/color-table/.test(text)) return parseSoc(text);
  throw new Error('unrecognized palette format (want .gpl, .ase or .soc)');
}
