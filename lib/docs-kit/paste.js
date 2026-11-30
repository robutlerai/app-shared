/**
 * Paste hygiene — external HTML (Google Docs, Word, web pages) arrives
 * loaded with junk markup that breaks the markdown round-trip. This cleans
 * it to the semantic subset the schema understands. Pure function (fixture-
 * tested); editor.js wires it into editorProps.transformPastedHTML.
 */

const KEEP_STYLE = /^(font-weight|font-style|text-decoration(-line)?|color|background-color)$/;

export function cleanPastedHtml(htmlStr) {
  let s = String(htmlStr || '');
  if (!s) return s;
  // MS Office conditional comments + <o:p> noise
  s = s.replace(/<!--\[if[\s\S]*?<!\[endif\]-->/gi, '').replace(/<\/?o:p[^>]*>/gi, '');
  let doc;
  try { doc = new DOMParser().parseFromString(s, 'text/html'); } catch (_) { return s; }

  doc.querySelectorAll('meta, style, script, link, title').forEach((el) => el.remove());
  // comments
  const tw = doc.createTreeWalker(doc.body, NodeFilter.SHOW_COMMENT);
  const comments = [];
  while (tw.nextNode()) comments.push(tw.currentNode);
  comments.forEach((c) => c.remove());

  // Google Docs wraps everything in <b style="font-weight:normal"> — unwrap
  doc.querySelectorAll('b[style*="font-weight:normal"], b[style*="font-weight: normal"]').forEach((b) => {
    while (b.firstChild) b.parentNode.insertBefore(b.firstChild, b);
    b.remove();
  });

  doc.body.querySelectorAll('*').forEach((el) => {
    // attribute strip: keep only semantics the schema reads
    const keep = new Set(['href', 'src', 'alt', 'colspan', 'rowspan', 'start']);
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();
      if (name === 'style') {
        const kept = attr.value.split(';').map((d) => d.trim()).filter((d) => {
          const prop = d.split(':')[0]?.trim().toLowerCase();
          if (!prop || !KEEP_STYLE.test(prop)) return false;
          // dropping no-op decorations avoids phantom textStyle marks
          const val = d.split(':').slice(1).join(':').trim().toLowerCase();
          if (prop === 'font-weight' && (val === 'normal' || val === '400')) return false;
          if (prop === 'font-style' && val === 'normal') return false;
          if (prop.startsWith('text-decoration') && val === 'none') return false;
          return true;
        });
        if (kept.length) el.setAttribute('style', kept.join('; '));
        else el.removeAttribute('style');
      } else if (!keep.has(name)) {
        el.removeAttribute(attr.name);
      }
    }
  });
  // empty spans left behind by the strip
  doc.body.querySelectorAll('span:not([style])').forEach((sp) => {
    while (sp.firstChild) sp.parentNode.insertBefore(sp.firstChild, sp);
    sp.remove();
  });
  return doc.body.innerHTML;
}

/**
 * Plain-text paste sniffing: does this smell like markdown SOURCE? Used by
 * the MarkdownPaste extension (editor.js) so pasting .md text renders rich
 * instead of landing as literal `# Title` strings. Conservative: a single
 * unmarked sentence stays plain text.
 */
export function looksLikeMarkdown(text) {
  const s = String(text || '');
  if (s.trim().length < 4) return false;
  const signals = [
    /^#{1,6}\s\S/m,                  // headings
    /\*\*[^*\n]+\*\*/,            // bold
    /(^|\s)_[^_\n]+_(\s|$)/,        // italics
    /^\s*[-*+]\s+\S/m,              // bullet list
    /^\s*\d+\.\s+\S/m,            // ordered list
    /\[[^\]\n]+\]\([^)\n]+\)/,  // links / images
    /^```/m,                           // fenced code
    /\$\$[\s\S]+\$\$/,           // display math
    /^>\s+\S/m,                      // quote
    /^\|.+\|\s*$/m,                 // table row
    /\{\+\+|\{--/,                 // CriticMarkup
    /^\[\^[A-Za-z0-9_-]+\]:/m,      // footnote def
  ];
  return signals.some((re) => re.test(s));
}

/**
 * Does pasted HTML carry REAL structure/formatting, or is it just plain text
 * wrapped in divs/spans (VS Code, textareas, terminals all add an HTML
 * flavor)? Wrapped plain text should take the markdown-parse path.
 */
export function htmlHasRichStructure(htmlStr) {
  const s = String(htmlStr || '');
  if (!s) return false;
  let doc;
  try { doc = new DOMParser().parseFromString(s, 'text/html'); } catch (_) { return true; }
  if (doc.querySelector('h1,h2,h3,h4,h5,h6,ul,ol,table,img,blockquote,a[href],em,i,u,s,strike,code,pre')) return true;
  // bold counts only when it isn't Google Docs' font-weight:normal wrapper
  for (const b of doc.querySelectorAll('b,strong')) {
    if (!/font-weight:\s*(normal|400)/i.test(b.getAttribute('style') || '')) return true;
  }
  return false;
}
