/**
 * Paragraph → markdown with a leading list marker escaped.
 *
 * A paragraph whose text begins "2. " (or "2) ", or is exactly "2.") reads as
 * an ordered-list marker to every markdown parser, and the stock serializer
 * writes it unescaped: it escapes inline syntax (`*`, `_`, `[`, ...) and no
 * block syntax at all. Markdown IS this editor's file format, so any reparse
 * of the saved file (version restore, a cold seed from the stored .md, source
 * mode, a multi-block paste) turned the paragraph into a LIST numbered from 2.
 * Hand-numbered paragraphs are routine in legal drafting and in Word files
 * whose numbers are typed text, so this is not a corner case. `2\. ` is the
 * CommonMark escape; the parser reads it back as a plain "2. " (marked emits
 * an `escape` token and @tiptap/markdown turns that into text, the same path
 * the inline escapes already take). Found 2026-09-29 alongside the Typst
 * list-start omission.
 *
 * Escaped only where the paragraph opens a markdown block: the document body,
 * a list item, a task item, a blockquote. A margin note stores its paragraphs
 * inside an HTML block (margin-note.js), where escapes are NOT processed and
 * the backslash would come back as visible text; a pipe-table cell is inline
 * only and never starts a list.
 */
import { Paragraph } from '@tiptap/extension-paragraph';

/** Up to three spaces of indent, a 1-9 digit number, `.` or `)`, then a
 *  space, tab, line end or the end of the paragraph: CommonMark's marker. */
const LIST_MARKER_START = /^( {0,3})(\d{1,9})([.)])(?=[ \t\n]|$)/;

/** Parents whose paragraphs start a markdown block (see above). */
const MD_BLOCK_PARENTS = new Set(['doc', 'listItem', 'taskItem', 'blockquote']);

/** `2. text` → `2\. text`, `2) text` → `2\) text`; anything else unchanged. */
export function escapeListMarkerStart(md) {
  return String(md == null ? '' : md).replace(LIST_MARKER_START, '$1$2\\$3');
}

/**
 * StarterKit's paragraph with only its markdown rendering changed: the stock
 * renderer (`this.parent`, which also owns the empty-paragraph `&nbsp;` rule)
 * produces the text, and a leading list marker is escaped on the way out.
 */
export const ParagraphMd = Paragraph.extend({
  renderMarkdown(node, h, ctx) {
    const md = this.parent ? this.parent(node, h, ctx) : h.renderChildren((node && node.content) || []);
    return ctx && MD_BLOCK_PARENTS.has(ctx.parentType) ? escapeListMarkerStart(md) : md;
  },
});
