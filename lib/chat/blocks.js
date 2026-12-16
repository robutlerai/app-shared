/**
 * An agent's answer as blocks: paragraphs, lists, one kind of table, code.
 *
 * WHY NOT A MARKDOWN LIBRARY. An agent's answer is text somebody else's model wrote, drawn inside an app's frame.
 * A library that turns text into markup is exactly what these parts must never hold (dom.js says why). So the text
 * is read into a CLOSED set of blocks, plain data, and each block is built node by node through dom.js. What is not
 * one of the blocks stays the words it was. No block and no span carries an attribute, a class or an address that
 * comes from the text.
 *
 *   Block  { type: 'p', spans } | { type: 'h', spans } | { type: 'list', ordered, items: Span[][] }
 *        | { type: 'table', head: Span[][], rows: Span[][][] } | { type: 'code', text }
 *   Span   { t: 'text', text } | { t: 'strong', text } | { t: 'code', text } | { t: 'place', place }
 *        | { t: 'link', url, label }
 *
 * A LINK IS SHOWN WITH ITS FULL ADDRESS AND OPENS THROUGH THE APP. Only `https:`, read with `URL` and shown
 * as `URL` writes it back (so a look-alike name shows in its punycode form and what is read is what opens),
 * without a name and password in it. `[words](address)` draws the words and then the address; the address is the
 * pressable part. It is a button that calls `onLink(url)`, never an `a` with an `href`: the app opens it through
 * the host, which asks the person. Without `onLink` the address is words. Any other scheme stays words.
 *
 * A PLACE (`[p1~...]`) in an answer is a chip, as in a note. An `@word` is words: an answer resolves no mention.
 *
 * `blocksOf` is pure and also runs under node. Reading is linear in the length of the text: every pattern below
 * is bounded and anchored, and the text is cut at 100,000 characters, 500 blocks, 200 rows, 12 columns.
 */
import { el, frag } from './dom.js';
import { placeChip } from './chip.js';
import { isPlace, piecesOf } from './pieces.js';
import { fmt } from './texts.js';

const TEXT_MAX = 100000;
const BLOCKS_MAX = 500;
const ROWS_MAX = 200;
const COLS_MAX = 12;
const ITEMS_MAX = 200;
const URL_MAX = 2000;

const INLINE = /\*\*([^*\n]{1,500})\*\*|`([^`\n]{1,500})`|\[([^\]\n]{1,300})\]\((https:\/\/[^\s()]{1,2000})\)|(https:\/\/[^\s<>"'`\]]{1,2000})/g;
const FENCE = /^\s{0,3}```/;
const ITEM = /^\s{0,6}(?:[-*\u2022]|(\d{1,4})[.)])\s+(.*)$/;
const HEAD = /^\s{0,3}#{1,6}\s+(.*)$/;
const ROW = /^\s*\|(.*)\|\s*$/;
const RULE = /^\s*\|(?:\s*:?-{1,100}:?\s*\|)+\s*$/;

/** An address that may be opened: https, no name or password in it, as `URL` writes it. Else null. */
export function linkOf(address) {
  if (typeof address !== 'string' || address.length > URL_MAX) return null;
  try {
    const u = new URL(address);
    if (u.protocol !== 'https:' || u.username || u.password || !u.hostname) return null;
    return u.href.length <= URL_MAX ? u.href : null;
  } catch {
    return null;
  }
}

function pushText(out, text) {
  if (!text) return;
  for (const p of piecesOf(text)) {
    if (p.type === 'place') out.push({ t: 'place', place: p.place });
    else {
      const words = p.type === 'mention' ? `@${p.handle}` : p.text;
      const last = out[out.length - 1];
      if (last && last.t === 'text') last.text += words;
      else out.push({ t: 'text', text: words });
    }
  }
}

/** One line of text as spans. */
function spansOf(text) {
  const out = [];
  let at = 0;
  INLINE.lastIndex = 0;
  for (let m = INLINE.exec(text); m; m = INLINE.exec(text)) {
    let whole = m[0];
    let span = null;
    if (m[1] !== undefined) span = { t: 'strong', text: m[1] };
    else if (m[2] !== undefined) span = { t: 'code', text: m[2] };
    else {
      // a sentence's own full stop or bracket after a bare address is not part of it
      const bare = m[5] !== undefined ? m[5].replace(/[.,;:!?)]+$/, '') : null;
      if (bare !== null) whole = bare;
      const url = linkOf(bare !== null ? bare : m[4]);
      if (url) span = { t: 'link', url, label: bare !== null ? '' : m[3] };
    }
    if (!span) continue; // not one of ours: it stays words, with what follows
    pushText(out, text.slice(at, m.index));
    out.push(span);
    at = m.index + whole.length;
    INLINE.lastIndex = at;
  }
  pushText(out, text.slice(at));
  return out;
}

const cells = (line) => {
  const m = ROW.exec(line);
  return m ? m[1].split('|').slice(0, COLS_MAX).map((c) => spansOf(c.trim())) : null;
};

/** The blocks of an agent's answer. Anything that is not a string answers no block. */
export function blocksOf(text) {
  if (typeof text !== 'string') return [];
  const lines = text.slice(0, TEXT_MAX).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let para = [];
  const flush = () => {
    if (para.length) out.push({ type: 'p', spans: spansOf(para.join('\n')) });
    para = [];
  };
  for (let i = 0; i < lines.length; i += 1) {
    if (out.length >= BLOCKS_MAX) {
      // past the cap nothing is dropped: the rest is one paragraph of words
      para.push(...lines.slice(i));
      break;
    }
    const line = lines[i];
    if (FENCE.test(line)) {
      let end = i + 1;
      while (end < lines.length && !FENCE.test(lines[end])) end += 1;
      if (end < lines.length) {
        flush();
        out.push({ type: 'code', text: lines.slice(i + 1, end).join('\n') });
        i = end;
        continue;
      }
    }
    if (ROW.test(line) && i + 1 < lines.length && RULE.test(lines[i + 1])) {
      flush();
      const head = cells(line);
      const rows = [];
      let j = i + 2;
      while (j < lines.length && rows.length < ROWS_MAX && ROW.test(lines[j]) && !RULE.test(lines[j])) {
        rows.push(cells(lines[j]));
        j += 1;
      }
      out.push({ type: 'table', head, rows });
      i = j - 1;
      continue;
    }
    const item = ITEM.exec(line);
    if (item) {
      flush();
      const ordered = item[1] !== undefined;
      const items = [];
      let j = i;
      for (let m = item; m && (m[1] !== undefined) === ordered && items.length < ITEMS_MAX; m = j < lines.length ? ITEM.exec(lines[j]) : null) {
        items.push(spansOf(m[2]));
        j += 1;
      }
      out.push({ type: 'list', ordered, items });
      i = j - 1;
      continue;
    }
    const head = HEAD.exec(line);
    if (head) {
      flush();
      out.push({ type: 'h', spans: spansOf(head[1]) });
      continue;
    }
    if (!line.trim()) flush();
    else para.push(line);
  }
  flush();
  return out;
}

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

function spanNodes(spans, o) {
  return (Array.isArray(spans) ? spans : []).slice(0, 2000).map((s) => {
    if (!s || typeof s !== 'object') return null;
    if (s.t === 'strong') return el('strong', null, str(s.text, 2000));
    if (s.t === 'code') return el('code', { class: 'rc-b-inline' }, str(s.text, 2000));
    if (s.t === 'place') return isPlace(s.place) ? placeChip(s.place, o) : null;
    if (s.t === 'link') {
      // checked again here: blocks are data and may come from anywhere, not only from blocksOf
      const url = linkOf(s.url);
      const label = str(s.label, 300);
      if (!url) return label || str(s.url, URL_MAX);
      const shown = typeof o.onLink === 'function' ? el('button', { type: 'button', class: 'rc-b-link', title: fmt(o.texts, 'blocks.open'), on: { click: () => o.onLink(url) } }, url) : url;
      return label && label !== url ? [`${label} (`, shown, ')'] : shown;
    }
    return s.t === 'text' ? str(s.text, TEXT_MAX) : null;
  });
}

/**
 * The nodes of blocks, side by side. `opts`: `texts`, `chipOf`, `onPlace` (for places), `onLink(url)` (the app
 * opens an address through the host; without it an address is words). A block that is not of the closed set is
 * left out; nothing in a block is ever read as a tag, an attribute or a class.
 */
export function renderBlocks(blocks, opts) {
  const o = opts || {};
  // a cell of a few plain words ("Week 2") stays on one line: a narrow table would break it in two
  const short = (c) => (Array.isArray(c) && c.length === 1 && c[0] && c[0].t === 'text' && typeof c[0].text === 'string' && c[0].text.length <= 12 ? 'rc-b-short' : null);
  const row = (tag, list, scope) => el('tr', null, (Array.isArray(list) ? list : []).slice(0, COLS_MAX).map((c) => el(tag, { class: short(c), dir: 'auto', ...(scope ? { scope: 'col' } : {}) }, spanNodes(c, o))));
  const nodes = (Array.isArray(blocks) ? blocks : []).slice(0, BLOCKS_MAX + 1).map((b) => {
    if (!b || typeof b !== 'object') return null;
    if (b.type === 'p') return el('p', { class: 'rc-b-p', dir: 'auto' }, spanNodes(b.spans, o));
    if (b.type === 'h') return el('h3', { class: 'rc-b-h', dir: 'auto' }, spanNodes(b.spans, o));
    if (b.type === 'code') return el('pre', { class: 'rc-b-code', dir: 'ltr' }, el('code', null, str(b.text, TEXT_MAX)));
    if (b.type === 'list') return el(b.ordered === true ? 'ol' : 'ul', { class: 'rc-b-list' }, (Array.isArray(b.items) ? b.items : []).slice(0, ITEMS_MAX).map((it) => el('li', { dir: 'auto' }, spanNodes(it, o))));
    if (b.type === 'table') {
      return el(
        'div',
        { class: 'rc-b-scroll' },
        el('table', { class: 'rc-b-table' }, el('thead', null, row('th', b.head, true)), el('tbody', null, (Array.isArray(b.rows) ? b.rows : []).slice(0, ROWS_MAX).map((r) => row('td', r, false)))),
      );
    }
    return null;
  });
  return frag(o.doc, nodes);
}
