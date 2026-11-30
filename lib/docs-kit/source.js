/**
 * Markdown source mode — CodeMirror 6 in the sheet.
 *
 * Two stacked editors keep the grammars honest: a small YAML-lite editor for
 * the frontmatter (keys/strings/comments via a StreamLanguage — no grammar
 * blending with markdown) and the markdown body underneath. Folding is
 * TEXTUAL fold services (yaml indent blocks; markdown sections by heading
 * level) — deterministic, no reliance on parser fold props. The
 * `references:` block starts folded. `@` completes cite keys + crossref
 * targets; `/` at line start offers block snippets.
 *
 * All @codemirror/@lezer packages ride the page import map (?external=*,
 * exact versions) — single-instance @codemirror/state is identity-critical,
 * same discipline as the prosemirror stack.
 *
 * Changes apply when the mode toggles OFF (App routes the text through
 * restoreFromSnapshot — comments re-anchor by quote).
 */
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, Decoration, ViewPlugin, MatchDecorator, WidgetType } from '@codemirror/view';
import { history, historyKeymap, defaultKeymap, indentWithTab } from '@codemirror/commands';
import {
  StreamLanguage, foldService, foldEffect, foldGutter, foldKeymap, codeFolding,
  syntaxHighlighting, HighlightStyle,
} from '@codemirror/language';
import { autocompletion, completionKeymap } from '@codemirror/autocomplete';
import { markdown } from '@codemirror/lang-markdown';
import { tags } from '@lezer/highlight';
import { splitFrontmatter, joinFrontmatter } from './editor.js';

/* -------------------------------------------------------- highlighting --- */

// class-based (not inline styles) so docs.css themes the tokens
const srcHighlight = HighlightStyle.define([
  { tag: tags.heading, class: 'cms-heading' },
  { tag: tags.strong, class: 'cms-strong' },
  { tag: tags.emphasis, class: 'cms-em' },
  { tag: tags.strikethrough, class: 'cms-strike' },
  { tag: tags.link, class: 'cms-link' },
  { tag: tags.url, class: 'cms-url' },
  { tag: tags.monospace, class: 'cms-code' },
  { tag: tags.quote, class: 'cms-quote' },
  { tag: tags.contentSeparator, class: 'cms-hr' },
  { tag: tags.labelName, class: 'cms-label' },
  { tag: tags.processingInstruction, class: 'cms-mark' },
  { tag: tags.meta, class: 'cms-mark' },
  { tag: tags.propertyName, class: 'cms-key' },
  { tag: tags.string, class: 'cms-string' },
  { tag: tags.comment, class: 'cms-comment' },
  { tag: tags.keyword, class: 'cms-dash' },
]);

// frontmatter: a tiny YAML-lite tokenizer — keys, dashes, strings, comments
const yamlLite = StreamLanguage.define({
  token(stream) {
    if (stream.sol() && stream.match(/^\s*-(?=\s|$)/)) return 'keyword';
    if (stream.match(/^[A-Za-z_][\w-]*(?=\s*:)/)) return 'propertyName';
    if (stream.match(/^#.*/)) return 'comment';
    if (stream.match(/^"(?:[^"\\]|\\.)*"/) || stream.match(/^'[^']*'/)) return 'string';
    stream.next();
    return null;
  },
});

/* ----------------------------------------------- inline base64 collapse -- */

// Imported / pasted images can ride as `data:…;base64,<huge blob>` in the
// markdown. Like the folded `references:` block, collapse the base64 payload to
// a quiet placeholder so the source stays readable. Display-only (an atomic
// view decoration) — the underlying text, and the saved file, are untouched.
class Base64Widget extends WidgetType {
  constructor(len) { super(); this.len = len; }
  eq(o) { return o.len === this.len; }
  toDOM() {
    const el = document.createElement('span');
    el.textContent = `… ${Math.max(1, Math.round((this.len * 3) / 4 / 1024))} KB image data`;
    el.style.cssText = 'opacity:.5;font-style:italic;';
    el.title = 'Inline base64 image data — collapsed (the file keeps the full data)';
    return el;
  }
  ignoreEvent() { return true; }
}
const b64Matcher = new MatchDecorator({
  regexp: /base64,([A-Za-z0-9+/=]{64,})/g,
  decorate: (add, from, to, m) => {
    const payload = m[1];
    add(to - payload.length, to, Decoration.replace({ widget: new Base64Widget(payload.length) }));
  },
});
const collapseBase64 = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = b64Matcher.createDeco(view); }
  update(u) { this.decorations = b64Matcher.updateDeco(u, this.decorations); }
}, {
  decorations: (v) => v.decorations,
  // cursor/selection treat a collapsed blob as one unit
  provide: (plugin) => EditorView.atomicRanges.of((view) => view.plugin(plugin)?.decorations || Decoration.none),
});

/* ------------------------------------------------------------- folding --- */

/** yaml indent blocks: a `key:` line folds its deeper-indented run. */
function yamlFoldRange(doc, lineNumber) {
  const line = doc.line(lineNumber);
  const m = /^(\s*)[\w-]+:/.exec(line.text);
  if (!m) return null;
  const indent = m[1].length;
  let endLine = lineNumber;
  for (let n = lineNumber + 1; n <= doc.lines; n++) {
    const t = doc.line(n).text;
    if (!t.trim()) continue; // blanks belong to whoever follows
    const ind = (t.match(/^\s*/) || [''])[0].length;
    if (ind > indent) endLine = n;
    else break;
  }
  if (endLine <= lineNumber) return null;
  return { from: line.to, to: doc.line(endLine).to };
}
const yamlFold = foldService.of((state, from) => yamlFoldRange(state.doc, state.doc.lineAt(from).number));

/** markdown sections: a heading folds until the next same-or-higher one. */
const sectionFold = foldService.of((state, from) => {
  const doc = state.doc;
  const line = doc.lineAt(from);
  const h = /^(#{1,6})\s/.exec(line.text);
  if (!h) return null;
  const lvl = h[1].length;
  let endLine = doc.lines;
  for (let n = line.number + 1; n <= doc.lines; n++) {
    const m = /^(#{1,6})\s/.exec(doc.line(n).text);
    if (m && m[1].length <= lvl) { endLine = n - 1; break; }
  }
  if (endLine <= line.number) return null;
  return { from: line.to, to: doc.line(endLine).to };
});

/* --------------------------------------------------------- completions --- */

function mdCompletions(getRefs, getTargets) {
  return (ctx) => {
    const at = ctx.matchBefore(/@[\w:-]*/);
    if (at) {
      const options = [
        ...((getTargets && getTargets()) || []).map((t) => ({ label: '@' + t, type: 'keyword', detail: 'cross-reference' })),
        ...((getRefs && getRefs()) || []).map((r) => ({ label: '@' + r.id, type: 'text', detail: (r.title || '').slice(0, 40) })),
      ];
      if (!options.length) return null;
      return { from: at.from, options, validFor: /^@[\w:-]*$/ };
    }
    const slash = ctx.matchBefore(/\/\w*/);
    if (slash && ctx.state.doc.lineAt(ctx.pos).from === slash.from) {
      const snippets = [
        ['/h1', '# ', 'Heading 1'], ['/h2', '## ', 'Heading 2'], ['/h3', '### ', 'Heading 3'],
        ['/bullet', '- ', 'Bullet list'], ['/numbered', '1. ', 'Numbered list'], ['/task', '- [ ] ', 'Task list'],
        ['/quote', '> ', 'Quote'], ['/code', '```\n\n```', 'Code block'],
        ['/table', '| A | B |\n| --- | --- |\n|   |   |\n\n: Caption {#tbl:label}', 'Table with caption'],
        ['/figure', '![Caption](https://…){#fig:label}', 'Figure'],
        ['/equation', '$$\nE = mc^2\n$$ {#eq:label}', 'Equation'],
        ['/footnote', '[^1]', 'Footnote ref'], ['/divider', '---', 'Divider'],
      ];
      return {
        from: slash.from,
        options: snippets.map(([label, apply, detail]) => ({ label, apply, detail })),
        validFor: /^\/\w*$/,
      };
    }
    return null;
  };
}

/* ----------------------------------------------------------- component --- */

function SourceModeImpl({ React, html, initial, bind, onChange, getRefs, getTargets }) {
  const { useRef, useEffect } = React;
  const fmHostRef = useRef(null);
  const bodyHostRef = useRef(null);
  const hasFm = !!splitFrontmatter(initial || '').fm;
  const onChangeRef = useRef(onChange); onChangeRef.current = onChange;

  useEffect(() => {
    const { fm, body } = splitFrontmatter(initial || '');
    // notify on every content edit so the live paper preview can recompile
    // from the markdown buffer (the live editor is frozen in source mode)
    const notify = EditorView.updateListener.of((u) => {
      if (u.docChanged && onChangeRef.current) onChangeRef.current();
    });
    const common = [
      history(),
      keymap.of([...defaultKeymap, ...historyKeymap, ...completionKeymap, ...foldKeymap, indentWithTab]),
      EditorView.lineWrapping,
      syntaxHighlighting(srcHighlight),
      codeFolding({ placeholderText: ' … ' }),
      foldGutter({ openText: '▾', closedText: '▸' }),
      notify,
    ];
    let fmView = null;
    if (fm && fmHostRef.current) {
      fmView = new EditorView({
        parent: fmHostRef.current,
        state: EditorState.create({ doc: fm, extensions: [...common, yamlLite, yamlFold] }),
      });
      // references: folded by default (usually the longest, least-edited part)
      const doc = fmView.state.doc;
      for (let n = 1; n <= doc.lines; n++) {
        if (/^references:\s*$/.test(doc.line(n).text)) {
          const range = yamlFoldRange(doc, n);
          if (range) fmView.dispatch({ effects: foldEffect.of(range) });
          break;
        }
      }
    }
    const bodyView = new EditorView({
      parent: bodyHostRef.current,
      state: EditorState.create({
        doc: body,
        extensions: [
          ...common, sectionFold, collapseBase64, markdown(),
          autocompletion({ override: [mdCompletions(getRefs, getTargets)] }),
        ],
      }),
    });
    bind.current = {
      getText: () => {
        const f = fmView ? fmView.state.doc.toString() : '';
        const b = bodyView.state.doc.toString();
        return f.trim() ? joinFrontmatter(f, b) : b;
      },
    };
    setTimeout(() => bodyView.focus(), 30);
    return () => { if (fmView) fmView.destroy(); bodyView.destroy(); };
  }, []);

  return html`<div class="src-cm" onKeyDown=${(e) => e.stopPropagation()}>
    ${hasFm ? html`<div class="src-fm-cap">FRONTMATTER</div>` : null}
    ${hasFm ? html`<div class="src-fm" ref=${fmHostRef}></div>` : null}
    <div class="src-body" ref=${bodyHostRef}></div>
  </div>`;
}

export function createSourceMode(props) {
  return props.html`<${SourceModeImpl} ...${props} />`;
}
