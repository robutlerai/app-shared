/**
 * Tables that markdown cannot hold.
 *
 * The file format is markdown, and a GFM pipe table has exactly one line per
 * row: no merged cells, no block content in a cell. So a table with a
 * `colspan`, a `rowspan`, or a cell holding anything but plain paragraphs is
 * stored as an HTML `<table>` instead — the same escape hatch margin notes
 * use, and `Markdown.configure({ html: true })` parses it straight back
 * through the schema's own `parseHTML` rules (`td[colspan]` → the attribute).
 *
 * This matters more than it sounds: without it a merged table does not just
 * lose its merges, every cell after one SHIFTS LEFT, so the numbers end up
 * under the wrong headings.
 *
 * Inline content is written as HTML here rather than markdown, because
 * markdown inside an HTML block is NOT re-parsed — `<td>**x**</td>` would
 * come back as literal asterisks.
 *
 * Pure: plain ProseMirror JSON in, a string out. No editor, no DOM.
 */

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = (s) => esc(s).replace(/"/g, '&quot;');

const typeOf = (n) => (n && (typeof n.type === 'string' ? n.type : (n.type && n.type.name))) || '';
const CELL = new Set(['tableCell', 'tableHeader']);

/** Marks the file model carries, in the order they wrap a run. */
const MARK_TAG = {
  link: (a) => [`<a href="${escAttr(a.href || '')}"${a.title ? ` title="${escAttr(a.title)}"` : ''}>`, '</a>'],
  bold: () => ['<strong>', '</strong>'],
  italic: () => ['<em>', '</em>'],
  strike: () => ['<s>', '</s>'],
  underline: () => ['<u>', '</u>'],
  code: () => ['<code>', '</code>'],
  highlight: (a) => [a && a.color ? `<mark style="background-color:${escAttr(a.color)}">` : '<mark>', '</mark>'],
  textStyle: (a) => {
    const st = [];
    if (a.color) st.push(`color:${a.color}`);
    if (a.backgroundColor) st.push(`background-color:${a.backgroundColor}`);
    if (a.fontFamily) st.push(`font-family:${a.fontFamily}`);
    if (a.fontSize) st.push(`font-size:${a.fontSize}`);
    return st.length ? [`<span style="${escAttr(st.join(';'))}">`, '</span>'] : ['', ''];
  },
};

/** Inline nodes → HTML (never markdown: it would not be parsed back). */
export function inlineToHtml(content) {
  let out = '';
  for (const n of content || []) {
    const t = typeOf(n);
    if (t === 'text') {
      let s = esc(n.text || '');
      // innermost mark first so the tags nest the way they were written
      for (const m of [...(n.marks || [])].reverse()) {
        const make = MARK_TAG[m.type];
        if (!make) continue;
        const [open, close] = make(m.attrs || {});
        if (open) s = open + s + close;
      }
      out += s;
    } else if (t === 'hardBreak') out += '<br>';
    else if (t === 'inlineMath') out += esc('$' + ((n.attrs && n.attrs.latex) || '') + '$');
    else if (t === 'crossRef') out += esc('@' + ((n.attrs && n.attrs.target) || ''));
    else if (t === 'footnoteRef') out += esc(`[^${(n.attrs && n.attrs.id) || ''}]`);
    else if (t === 'citation') out += esc('[' + (((n.attrs && n.attrs.keys) || []).map((k) => '@' + k.key).join('; ')) + ']');
    else if (t === 'image') out += `<img src="${escAttr((n.attrs && n.attrs.src) || '')}" alt="${escAttr((n.attrs && n.attrs.alt) || '')}">`;
    else if (n.content) out += inlineToHtml(n.content);
  }
  return out;
}

/** The blocks inside one cell → HTML. */
function cellHtml(cell) {
  const parts = [];
  const block = (b) => {
    const t = typeOf(b);
    if (t === 'paragraph') { parts.push(`<p>${inlineToHtml(b.content)}</p>`); return; }
    if (t === 'heading') { const l = Math.min(6, Math.max(1, (b.attrs && b.attrs.level) || 1)); parts.push(`<h${l}>${inlineToHtml(b.content)}</h${l}>`); return; }
    if (t === 'bulletList' || t === 'orderedList') {
      const tag = t === 'bulletList' ? 'ul' : 'ol';
      const start = t === 'orderedList' && b.attrs && b.attrs.start && b.attrs.start !== 1 ? ` start="${b.attrs.start}"` : '';
      const items = (b.content || []).map((li) => `<li>${(li.content || []).map((c) => {
        const inner = [];
        const save = parts.length;
        block(c);
        inner.push(...parts.splice(save));
        return inner.join('');
      }).join('')}</li>`).join('');
      parts.push(`<${tag}${start}>${items}</${tag}>`);
      return;
    }
    if (t === 'blockquote') {
      const save = parts.length;
      (b.content || []).forEach(block);
      parts.push(`<blockquote>${parts.splice(save).join('')}</blockquote>`);
      return;
    }
    if (t === 'codeBlock') {
      const code = (b.content || []).map((c) => c.text || '').join('');
      parts.push(`<pre><code>${esc(code)}</code></pre>`);
      return;
    }
    if (t === 'image' || t === 'docFigure') {
      const a = b.attrs || {};
      parts.push(`<p><img src="${escAttr(a.src || '')}" alt="${escAttr(a.alt || a.caption || '')}"></p>`);
      return;
    }
    if (t === 'horizontalRule') { parts.push('<hr>'); return; }
    if (b.content) parts.push(`<p>${inlineToHtml(b.content)}</p>`);
  };
  (cell.content || []).forEach(block);
  return parts.join('') || '<p></p>';
}

/** True when a GFM pipe table cannot hold this table without losing something. */
export function tableNeedsHtml(node) {
  for (const row of (node && node.content) || []) {
    for (const cell of row.content || []) {
      if (!CELL.has(typeOf(cell))) continue;
      const a = cell.attrs || {};
      if ((a.colspan || 1) > 1 || (a.rowspan || 1) > 1) return true;
      const blocks = cell.content || [];
      if (blocks.length > 1) return true;
      if (blocks.length === 1 && typeOf(blocks[0]) !== 'paragraph') return true;
    }
  }
  return false;
}

/** A table → an HTML block for the markdown file. */
export function tableToHtml(node) {
  const rows = [];
  for (const row of (node && node.content) || []) {
    const cells = [];
    for (const cell of row.content || []) {
      const t = typeOf(cell);
      if (!CELL.has(t)) continue;
      const a = cell.attrs || {};
      const tag = t === 'tableHeader' ? 'th' : 'td';
      let attrs = '';
      if ((a.colspan || 1) > 1) attrs += ` colspan="${a.colspan}"`;
      if ((a.rowspan || 1) > 1) attrs += ` rowspan="${a.rowspan}"`;
      if (Array.isArray(a.colwidth) && a.colwidth[0]) attrs += ` colwidth="${a.colwidth.join(',')}"`;
      if (a.align) attrs += ` style="text-align: ${escAttr(a.align)}"`;
      cells.push(`<${tag}${attrs}>${cellHtml(cell)}</${tag}>`);
    }
    if (cells.length) rows.push(`<tr>${cells.join('')}</tr>`);
  }
  return `<table>${rows.join('')}</table>\n\n`;
}
