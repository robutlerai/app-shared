/**
 * One note, as a row.
 *
 * A round avatar with initials, the name in bold, then small muted words (Agent, the time, "via <app>"), the text,
 * the reactions as small pills.
 *
 * EVERYTHING HERE IS SOMEBODY ELSE'S TEXT. The name, the app's name, the note: each goes in as a text node through
 * dom.js. The text is drawn from `piecesOf` and from nothing else: words, a place as a chip, a mention as a span.
 * An address in a note is words, never a link. Avatars are initials: no picture is loaded from an address in data,
 * so no note can make a reader's browser ask somebody's server.
 *
 * A MENTION IS THE SERVER'S WORD. `@word` is drawn as a mention only when the note lists the handle under
 * `mentions` (what the server resolved among the readers). Every other `@word`, and `@agent` always, stays words.
 * A mention has two forms: plain bold for others, the tinted chip for the reader (`opts.me.handle`).
 *
 * WHO WROTE IT. A person: their name. An agent's account: the name and "Agent". An app's own agent writing for a
 * person (`byAgent`): the PERSON'S name with "your agent" or "their agent", because the message counts as the
 * person's as long as no agent account stands behind it. A moved note of somebody without access:
 * "From the file: <name>", no avatar of a person.
 */
import { attr, el, fill, icon } from './dom.js';
import { placeChip } from './chip.js';
import { reactionIcon } from './icons.js';
import { idAttr, isoOf, piecesOf } from './pieces.js';
import { fmt, num, timeText } from './texts.js';

const str = (v, max) => (typeof v === 'string' ? Array.from(v).slice(0, max).join('') : '');

/** Two letters for a name: the first letters of its first and last word. */
export function initialsOf(name) {
  const words = str(name, 200).trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '';
  const first = Array.from(words[0])[0] || '';
  const last = words.length > 1 ? Array.from(words[words.length - 1])[0] || '' : '';
  return (first + last).toUpperCase();
}

/**
 * One of five tones for an id, so a person keeps a colour (`--rc-tone-a` to `-e` in css.js).
 */
export function toneOf(id) {
  let h = 0;
  for (const ch of str(id, 200)) h = (h * 37 + ch.codePointAt(0)) % 7919;
  return 'abcde'[h % 5];
}

/** The avatar of an author: initials, the bot mark for an agent's account, the file mark for "From the file". */
export function avatar(by) {
  const kind = by && by.kind === 'file' ? 'file' : by && by.kind === 'agent' ? 'agent' : 'person';
  if (kind === 'file') return el('span', { class: 'rc-av', 'data-kind': 'file', 'aria-hidden': 'true' }, icon('file-text'));
  const name = by ? str(by.name, 200) : '';
  return el('span', { class: 'rc-av', 'data-kind': kind, 'data-tone': toneOf(by && typeof by.id === 'string' ? by.id : name), 'aria-hidden': 'true' }, kind === 'agent' ? icon('bot') : initialsOf(name));
}

/** The name as a row shows it. */
export function authorName(by, texts) {
  const name = by ? str(by.name, 200) : '';
  return by && by.kind === 'file' ? fmt(texts, 'message.fromFile', { name }) : name;
}

/** The text of a note as nodes: words, chips, resolved mentions. */
export function textNodes(note, opts) {
  const mentions = new Set((Array.isArray(note.mentions) ? note.mentions : []).filter((h) => typeof h === 'string').map((h) => h.toLowerCase()));
  const me = opts && opts.me && str(opts.me.handle, 64).toLowerCase();
  return piecesOf(typeof note.text === 'string' ? note.text : '').map((p) => {
    if (p.type === 'place') return placeChip(p.place, opts);
    if (p.type === 'mention') {
      const h = p.handle.toLowerCase();
      return h !== 'agent' && mentions.has(h) ? el('span', { class: 'rc-mention', 'data-mine': h === me ? '1' : null }, `@${p.handle}`) : `@${p.handle}`;
    }
    return p.text;
  });
}

/**
 * The row of one note. `opts`: `texts`, `chipOf`, `onPlace`; `onRemove(note)` draws the mark that takes an own note
 * away (two presses: the first asks); `unsent: { again(), drop?() }` marks a note that was not sent, with
 * "Send again" and, when `drop` is given, "Discard". `blocks` (the loaded blocks.js) and `onLink(url)` draw an
 * agent's answer as blocks.
 */
export function messageRow(note, opts) {
  const o = opts || {};
  const n = note && typeof note === 'object' ? note : {};
  const by = n.by && typeof n.by === 'object' ? n.by : null;
  const head = el('div', { class: 'rc-msg-head' }, el('span', { class: 'rc-name', dir: 'auto' }, authorName(by, o.texts)));
  if (by && by.kind === 'agent') head.appendChild(el('span', { class: 'rc-tag' }, fmt(o.texts, 'message.agent')));
  if (n.byAgent === true) head.appendChild(el('span', { class: 'rc-tag' }, fmt(o.texts, n.mine === true ? 'message.yourAgent' : 'message.theirAgent')));
  const at = timeText(o.texts, n.at, o.now);
  if (at) head.appendChild(el('time', { class: 'rc-time', datetime: isoOf(n.at) }, at));
  // no "via <app>" on a note written in this same app (`via.here`, the source's word, never the app's)
  if (n.via && typeof n.via === 'object' && n.via.here !== true && str(n.via.name, 80)) head.appendChild(el('span', { class: 'rc-via' }, fmt(o.texts, 'message.via', { app: str(n.via.name, 80) })));

  // The answer of an agent's ACCOUNT (the server's word, `by.kind`) is drawn as blocks (lists, a table, code)
  // once blocks.js is loaded and handed in as `blocks`; until then, and for every note of a person, it is words.
  const asBlocks = !!by && by.kind === 'agent' && !!o.blocks && typeof o.blocks.renderBlocks === 'function' && typeof o.blocks.blocksOf === 'function';
  const words = asBlocks ? el('div', { class: 'rc-text rc-blocks', dir: 'auto' }, o.blocks.renderBlocks(o.blocks.blocksOf(typeof n.text === 'string' ? n.text : ''), o)) : el('p', { class: 'rc-text', dir: 'auto' }, textNodes(n, o));
  const body = el('div', { class: 'rc-msg-body' }, head, words);

  const reactions = (Array.isArray(n.reactions) ? n.reactions : []).filter((r) => r && typeof r === 'object' && Number(r.count) > 0).slice(0, 50);
  if (reactions.length) {
    body.appendChild(
      el('div', { class: 'rc-reacts' }, reactions.map((r) => el('span', { class: 'rc-react', 'data-mine': r.mine === true ? '1' : null, title: fmt(o.texts, 'message.reacted', { count: num(o.texts, r.count) }) }, icon(reactionIcon(r.key)), num(o.texts, r.count)))),
    );
  }
  if (o.unsent) {
    body.appendChild(
      el('div', { class: 'rc-line rc-status', 'data-tone': 'danger', role: 'status' }, fmt(o.texts, 'message.notSent'), el('button', { type: 'button', class: 'rc-btn', 'data-act': 'again', on: { click: () => o.unsent.again() } }, fmt(o.texts, 'message.sendAgain')), typeof o.unsent.drop === 'function' ? el('button', { type: 'button', class: 'rc-btn', 'data-act': 'drop', on: { click: () => o.unsent.drop() } }, fmt(o.texts, 'message.discard')) : null),
    );
  }

  const row = el('div', { class: 'rc-msg', role: 'listitem', 'data-note': idAttr(n.id), 'data-state': o.unsent ? 'unsent' : null }, avatar(by), body);

  if (n.mine === true && typeof o.onRemove === 'function' && !o.unsent) {
    let asked = false;
    const mark = el('button', { type: 'button', class: 'rc-mark rc-remove', 'aria-live': 'polite', 'aria-label': fmt(o.texts, 'message.remove'), title: fmt(o.texts, 'message.remove') }, icon('trash-2'));
    const reset = () => {
      asked = false;
      attr(mark, 'data-ask', null);
      attr(mark, 'aria-label', fmt(o.texts, 'message.remove'));
      fill(mark, icon('trash-2'));
    };
    mark.addEventListener('click', () => {
      if (!asked) {
        asked = true;
        attr(mark, 'data-ask', '1');
        attr(mark, 'aria-label', null); // the question is the name now, and is said
        fill(mark, fmt(o.texts, 'message.removeAsk'));
        return;
      }
      reset();
      o.onRemove(n);
    });
    mark.addEventListener('blur', reset);
    row.appendChild(mark);
  }
  return row;
}
