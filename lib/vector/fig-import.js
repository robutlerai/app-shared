/**
 * fig-import.js — Figma .fig / clipboard binary → node specs.
 *
 * The fig format is SELF-DESCRIBING kiwi (evanw/kiwi): an 8-byte
 * "fig-kiwi" magic, a u32 version, then length-prefixed chunks that are
 * raw-DEFLATE compressed. Chunk 0 is the kiwi BINARY SCHEMA, chunk 1 the
 * kiwi-encoded Message — so decoding needs no bundled schema and keeps
 * working across Figma schema revisions. .fig FILES may wrap that stream
 * in a ZIP (canvas.fig entry); clipboard buffers carry it directly as
 * base64 inside <span data-buffer="<!--(figma)…-->">.
 *
 * Mapped subset: CANVAS/FRAME/GROUP → frame, RECTANGLE/ROUNDED_RECTANGLE
 * → rect, ELLIPSE → ellipse, TEXT → text, LINE → line; solid fills/strokes,
 * gradients (first pass: GRADIENT_LINEAR/RADIAL with stops), opacity, corner
 * radius, positions from the local transform.
 *
 * VECTOR geometry (v2): decoded from `vectorData.vectorNetworkBlob` — the
 * reverse-engineered binary layout the fig2sketch project established:
 *   u32 vertexCount · u32 segmentCount · u32 regionCount
 *   vertex  = u32 styleID · f32 x · f32 y                       (12 B)
 *   segment = u32 styleID · u32 v0 · f32 t0x · f32 t0y
 *                          · u32 v1 · f32 t1x · f32 t1y         (28 B)
 *   region  = u32 winding+styleID · u32 loopCount ·
 *             per loop: u32 n · n × u32 segment index
 * Coordinates live in `normalizedSize` space and scale to the node box.
 * Tangents are RELATIVE handle offsets — exactly our anchor model. A blob
 * that fails to parse falls back to the old placeholder rect (never throw
 * away the rest of the file). STAR / REGULAR_POLYGON map to native star /
 * polygon nodes; BOOLEAN_OPERATION becomes an unclipped group of its
 * (decoded) children.
 */

let depsPromise = null;
function deps() {
  if (!depsPromise) {
    depsPromise = Promise.all([
      import('https://esm.sh/kiwi-schema@0.5.0'),
      import('https://esm.sh/pako@2.1.0'),
    ]).then(([kiwi, pako]) => ({ kiwi: kiwi.default || kiwi, pako: pako.default || pako }));
  }
  return depsPromise;
}

const MAGIC = 'fig-kiwi';

function u8concat(chunks) {
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

/** base64 (with or without data: prefix) → Uint8Array */
export function b64ToBytes(b64) {
  const clean = String(b64).replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Pull the fig-kiwi stream out of raw bytes: direct, or ZIP(canvas.fig). */
async function figStreamFrom(bytes, pako) {
  const ascii = (o, n) => String.fromCharCode(...bytes.slice(o, o + n));
  if (ascii(0, 8) === MAGIC) return bytes;
  if (ascii(0, 2) === 'PK') {
    // minimal ZIP walk: local file headers, stored or deflated entries
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let p = 0;
    while (p + 30 <= bytes.length && dv.getUint32(p, true) === 0x04034b50) {
      const method = dv.getUint16(p + 8, true);
      const compSize = dv.getUint32(p + 18, true);
      const nameLen = dv.getUint16(p + 26, true);
      const extraLen = dv.getUint16(p + 28, true);
      const name = ascii(p + 30, nameLen);
      const dataStart = p + 30 + nameLen + extraLen;
      const data = bytes.slice(dataStart, dataStart + compSize);
      if (/\.fig$/i.test(name) || name === 'canvas.fig') {
        const raw = method === 8 ? pako.inflateRaw(data) : data;
        if (String.fromCharCode(...raw.slice(0, 8)) === MAGIC) return raw;
      }
      p = dataStart + compSize;
    }
    throw new Error('ZIP contains no fig-kiwi canvas');
  }
  throw new Error('not a Figma binary (no fig-kiwi magic)');
}

/** fig-kiwi stream → decoded Message object (schema-driven). */
export async function decodeFig(bytesOrB64) {
  const { kiwi, pako } = await deps();
  const bytes = typeof bytesOrB64 === 'string' ? b64ToBytes(bytesOrB64) : new Uint8Array(bytesOrB64);
  const stream = await figStreamFrom(bytes, pako);
  const dv = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  let p = 8;
  const version = dv.getUint32(p, true); p += 4;
  const chunks = [];
  while (p + 4 <= stream.length) {
    const len = dv.getUint32(p, true); p += 4;
    if (len === 0 || p + len > stream.length) break;
    chunks.push(stream.slice(p, p + len)); p += len;
  }
  if (chunks.length < 2) throw new Error('fig stream has no schema+data chunks');
  const inflate = (c) => { try { return pako.inflateRaw(c); } catch (_) { return pako.inflate(c); } };
  const schemaBytes = inflate(chunks[0]);
  const dataBytes = inflate(chunks[1]);
  const schema = kiwi.compileSchema(kiwi.decodeBinarySchema(schemaBytes));
  const msg = schema.decodeMessage(dataBytes);
  return { version, message: msg };
}

const guidKey = (g) => (g ? `${g.sessionID || g.sessionId || 0}:${g.localID || g.localId || 0}` : null);
const chColor = (c) => {
  if (!c) return '#888888';
  const h = (v) => Math.round(Math.max(0, Math.min(1, v || 0)) * 255).toString(16).padStart(2, '0');
  return '#' + h(c.r) + h(c.g) + h(c.b);
};
const paintToFill = (pt) => {
  if (!pt || pt.visible === false) return null;
  const op = pt.opacity == null ? 1 : pt.opacity;
  const t = String(pt.type || '');
  if (t === 'SOLID') return { type: 'solid', color: chColor(pt.color), opacity: op * (pt.color && pt.color.a != null ? pt.color.a : 1) };
  if (t === 'GRADIENT_LINEAR' || t === 'GRADIENT_RADIAL') {
    const stops = (pt.stops || []).map((s) => ({ offset: s.position || 0, color: chColor(s.color), opacity: (s.color && s.color.a != null ? s.color.a : 1) * op }));
    if (stops.length >= 2) return { type: t === 'GRADIENT_RADIAL' ? 'radial' : 'linear', stops, angle: 90 };
  }
  return null; // image/other paints: later round
};

/** vectorNetworkBlob bytes → [{ anchors, closed }] contours in 0..normalized
 *  space scaled by (sx, sy). Throws on any structural surprise — the caller
 *  falls back to the placeholder. */
function parseVectorNetwork(bytes, sx, sy) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let o = 0;
  const rd32 = () => { const v = dv.getUint32(o, true); o += 4; return v; };
  const rdf = () => { const v = dv.getFloat32(o, true); o += 4; return v; };
  const vCount = rd32(), sCount = rd32(), rCount = rd32();
  if (vCount > 100000 || sCount > 100000) throw new Error('vector network too large');
  const verts = [];
  for (let i = 0; i < vCount; i++) { rd32(); const x = rdf() * sx, y = rdf() * sy; verts.push({ x, y }); }
  const segs = [];
  for (let i = 0; i < sCount; i++) {
    rd32();
    const v0 = rd32(), t0x = rdf() * sx, t0y = rdf() * sy;
    const v1 = rd32(), t1x = rdf() * sx, t1y = rdf() * sy;
    if (v0 >= vCount || v1 >= vCount) throw new Error('segment vertex out of range');
    segs.push({ v0, t0x, t0y, v1, t1x, t1y });
  }
  const loops = [];
  for (let i = 0; i < rCount; i++) {
    rd32(); // winding + styleID (we render nonzero either way)
    const lc = rd32();
    for (let j = 0; j < lc; j++) {
      const n = rd32();
      const idx = [];
      for (let k = 0; k < n; k++) { const si = rd32(); if (si >= sCount) throw new Error('loop segment out of range'); idx.push(si); }
      if (idx.length) loops.push(idx);
    }
  }
  const contours = [];
  const anchorsFromChain = (chain, closed) => {
    // chain: [{ seg, rev }] in traversal order. Anchor i sits at the chain's
    // i-th start vertex: OUT handle from this segment's start tangent, IN
    // handle from the PREVIOUS segment's end tangent.
    const startV = (e) => (e.rev ? e.seg.v1 : e.seg.v0);
    const outT = (e) => (e.rev ? { x: e.seg.t1x, y: e.seg.t1y } : { x: e.seg.t0x, y: e.seg.t0y });
    const inT = (e) => (e.rev ? { x: e.seg.t0x, y: e.seg.t0y } : { x: e.seg.t1x, y: e.seg.t1y });
    const anchors = chain.map((e, i) => {
      const v = verts[startV(e)];
      const prev = chain[(i - 1 + chain.length) % chain.length];
      const a = { x: v.x, y: v.y };
      const ot = outT(e); if (ot.x || ot.y) { a.outX = ot.x; a.outY = ot.y; }
      if (closed || i > 0) { const it = inT(prev); if (it.x || it.y) { a.inX = it.x; a.inY = it.y; } }
      if ((a.inX || a.inY) || (a.outX || a.outY)) a.type = 'smooth';
      return a;
    });
    if (!closed) { // open: append the final endpoint
      const last = chain[chain.length - 1];
      const endV = last.rev ? last.seg.v0 : last.seg.v1;
      const v = verts[endV];
      const it = inT(last);
      anchors.push({ x: v.x, y: v.y, ...((it.x || it.y) ? { inX: it.x, inY: it.y, type: 'smooth' } : {}) });
    }
    return anchors;
  };
  if (loops.length) {
    for (const idx of loops) {
      // orient each segment so its start matches the previous end
      const chain = [];
      let cur = null;
      for (const si of idx) {
        const s = segs[si];
        const rev = cur != null && s.v0 !== cur && s.v1 === cur;
        chain.push({ seg: s, rev });
        cur = rev ? s.v0 : s.v1;
      }
      if (chain.length) contours.push({ anchors: anchorsFromChain(chain, true), closed: true });
    }
  } else if (segs.length) {
    // no regions (stroke-only vector): greedy-chain segments into polylines
    const used = new Array(segs.length).fill(false);
    for (let i = 0; i < segs.length; i++) {
      if (used[i]) continue;
      const chain = [{ seg: segs[i], rev: false }];
      used[i] = true;
      let end = segs[i].v1;
      let grew = true;
      while (grew) {
        grew = false;
        for (let j = 0; j < segs.length; j++) {
          if (used[j]) continue;
          if (segs[j].v0 === end) { chain.push({ seg: segs[j], rev: false }); end = segs[j].v1; used[j] = true; grew = true; }
          else if (segs[j].v1 === end) { chain.push({ seg: segs[j], rev: true }); end = segs[j].v0; used[j] = true; grew = true; }
        }
      }
      const start = chain[0].seg.v0;
      const closed = chain.length > 1 && end === start;
      contours.push({ anchors: anchorsFromChain(chain, closed), closed });
    }
  }
  return contours.filter((c) => c.anchors.length >= 2);
}

/**
 * Decoded message → { specs, skipped }. Each spec: { kind, name, x, y, w, h,
 * children: [...], fills, strokes, strokeWidth, cornerRadius, opacity,
 * text?, fontSize?, fontFamily? } — a TREE (top-level = Figma pages' direct
 * children; pages themselves are flattened away, offsets preserved).
 */
export function figToSpecs(message) {
  const changes = message.nodeChanges || [];
  const blobs = message.blobs || []; // vectorNetworkBlob indexes point here
  const byGuid = new Map();
  const skipped = { vector: 0, other: 0, paints: 0 };
  for (const ch of changes) {
    const k = guidKey(ch.guid);
    if (k) byGuid.set(k, ch);
  }
  const kids = new Map(); // parentKey → [{ ch, pos }]
  for (const ch of changes) {
    const pk = ch.parentIndex ? guidKey(ch.parentIndex.guid) : null;
    if (!pk) continue;
    if (!kids.has(pk)) kids.set(pk, []);
    kids.get(pk).push({ ch, pos: (ch.parentIndex && ch.parentIndex.position) || '' });
  }
  for (const arr of kids.values()) arr.sort((a, b) => (a.pos < b.pos ? -1 : a.pos > b.pos ? 1 : 0));

  const toSpec = (ch) => {
    const t = String(ch.type || '');
    if (t === 'DOCUMENT') return null;
    const tf = ch.transform || {};
    const x = tf.m02 || 0, y = tf.m12 || 0;
    const w = (ch.size && ch.size.x) || 1, h = (ch.size && ch.size.y) || 1;
    const fills = (ch.fillPaints || []).map(paintToFill).filter(Boolean);
    const strokesP = (ch.strokePaints || []).map(paintToFill).filter(Boolean);
    const strokes = strokesP.filter((s) => s.type === 'solid').map((s) => ({ color: s.color, weight: ch.strokeWeight || 1, opacity: s.opacity }));
    const base = {
      name: ch.name || null, x, y, w: Math.max(1, w), h: Math.max(1, h),
      fills, strokes,
      ...(ch.cornerRadius ? { cornerRadius: ch.cornerRadius } : {}),
      ...(ch.opacity != null && ch.opacity < 1 ? { opacity: ch.opacity } : {}),
      children: (kids.get(guidKey(ch.guid)) || []).map((e) => toSpec(e.ch)).filter(Boolean),
    };
    if (t === 'CANVAS') return { ...base, kind: 'page', x: 0, y: 0 };
    if (t === 'FRAME' || t === 'GROUP' || t === 'SECTION' || t === 'COMPONENT' || t === 'INSTANCE' || t === 'SYMBOL') return { ...base, kind: 'frame' };
    if (t === 'RECTANGLE' || t === 'ROUNDED_RECTANGLE') return { ...base, kind: 'rect' };
    if (t === 'ELLIPSE') return { ...base, kind: 'ellipse' };
    if (t === 'LINE') return { ...base, kind: 'line' };
    if (t === 'TEXT') {
      const td = ch.textData || {};
      return {
        ...base, kind: 'text', text: String(td.characters || ch.name || ''),
        fontSize: ch.fontSize || (ch.textData && ch.textData.fontSize) || 14,
        fontFamily: (ch.fontName && (ch.fontName.family || ch.fontName.Family)) || null,
      };
    }
    if (t === 'REGULAR_POLYGON') return { ...base, kind: 'polygon', pointCount: ch.count || 3 };
    if (t === 'STAR') return { ...base, kind: 'star', pointCount: ch.count || 5, innerRadius: ch.starInnerScale != null ? ch.starInnerScale : 0.4 };
    if (t === 'BOOLEAN_OPERATION') {
      // children carry the real geometry — group them unclipped; the boolean
      // itself is not re-run (visual result ≈ stacked children for most files)
      return base.children.length ? { ...base, kind: 'frame', clip: false } : null;
    }
    if (t === 'VECTOR') {
      const vd = ch.vectorData || {};
      const blobIdx = vd.vectorNetworkBlob;
      const blob = (blobIdx != null && blobs && blobs[blobIdx] && blobs[blobIdx].bytes) ? blobs[blobIdx].bytes : null;
      if (blob) {
        try {
          const ns = vd.normalizedSize || { x: w, y: h };
          const sx = ns.x ? w / ns.x : 1, sy = ns.y ? h / ns.y : 1;
          const contours = parseVectorNetwork(blob instanceof Uint8Array ? blob : new Uint8Array(blob), sx, sy);
          if (contours.length) {
            const paths = contours.map((c, i) => ({
              kind: 'path', name: contours.length > 1 ? (ch.name || 'Vector') + ' ' + (i + 1) : (ch.name || 'Vector'),
              x: 0, y: 0, w: base.w, h: base.h, anchors: c.anchors, closed: c.closed,
              fills: c.closed ? fills : [], strokes, children: [],
            }));
            if (paths.length === 1) return { ...paths[0], x, y, ...(ch.opacity != null && ch.opacity < 1 ? { opacity: ch.opacity } : {}) };
            return { ...base, kind: 'frame', clip: false, fills: [], strokes: [], children: paths };
          }
        } catch (_) { /* fall through to the placeholder */ }
      }
      skipped.vector++;
      return (fills.length || strokes.length) ? { ...base, kind: 'rect', name: (ch.name || 'Vector') + ' (flattened)' } : null;
    }
    skipped.other++;
    return null;
  };

  // roots: children of DOCUMENT (the pages/CANVAS nodes)
  const doc = changes.find((c) => String(c.type || '') === 'DOCUMENT');
  const rootEntries = doc ? (kids.get(guidKey(doc.guid)) || []) : [];
  let pages = rootEntries.map((e) => toSpec(e.ch)).filter(Boolean);
  if (!pages.length) {
    // clipboard fragments: no DOCUMENT — take parentless non-internal nodes
    const parented = new Set([...kids.values()].flat().map((e) => guidKey(e.ch.guid)));
    pages = [{ kind: 'page', name: 'Pasted', x: 0, y: 0, w: 0, h: 0, fills: [], strokes: [], children: changes.filter((c) => !c.parentIndex && guidKey(c.guid)).map(toSpec).filter(Boolean) }];
  }
  // flatten pages → their children are the import roots
  const specs = pages.flatMap((p) => (p.kind === 'page' ? p.children : [p]));
  return { specs, skipped };
}

/** Clipboard HTML → base64 buffer (the <!--(figma)…--> span) or null. */
export function figClipboardBuffer(htmlText) {
  const m = /data-buffer="&lt;!--\(figma\)([\s\S]*?)--&gt;"|data-buffer="<!--\(figma\)([\s\S]*?)-->"/.exec(htmlText || '');
  return m ? (m[1] || m[2]) : null;
}
