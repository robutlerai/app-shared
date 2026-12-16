/**
 * The steps of an agent's work, as lines.
 *
 * WHAT A PERSON SEES. While the agent works: one short line of words a step, in order, the running one last with
 * the time it has taken and Stop. When it has finished: ONE line with a chevron ("Checked stock and 2 supplier
 * lists, spoke to 12 supplier agents"), closed by default; opened, the list, each line with a check. A step that
 * failed and a step that waits for the person ("Waiting for your answer") stay visible when the list is closed:
 * they are the two things a person must not miss.
 *
 * NEVER A FUNCTION NAME, NEVER JSON FIRST (the rule this module exists for: a person reads what was done, not a
 * log of calls). `words` is what the app says a step was, and an app that has nothing better will hand over the
 * name of the call it made (`search_stock`, `inventory.lookup`, `getQuotes()`) or the arguments. `stepWords` lets
 * words through only when they read as words: a single token with code punctuation or camelCase, a call with
 * brackets, or something that begins like JSON is replaced by a neutral sentence ("Worked on a step"). What went
 * to a step and what came back (`detail`) is one press further, under plain labels, and is text in a `pre`.
 *
 * SOMEBODY ELSE'S AGENT (`locked`). Such a step shows the agent's name and its state and nothing else: no words,
 * no detail, no steps of its own, and it does not open, whatever the data holds. The server leaves the rest out
 * already; this is the second lock, so a source that hands over too much still shows nothing.
 *
 * SEVERAL ALIKE ARE ONE LINE WITH A NUMBER. Neighbours with the same words and state are drawn as one line with
 * the count ("12 times"); a step may also bring its own `count`.
 *
 * A STEP MAY BE ANOTHER AGENT'S WHOLE RUN (`answer`; TEAM-CHAT unit H, 2026-12-16: "make sure delegation is
 * handled properly", one look for it in the agent window and in Chat). A step that hands work to another agent
 * carries that agent's own steps (`steps`) and what it answered (`answer`, its words). Such a step is ONE line in
 * the list, pressed like a step with detail; opened, it shows what was sent, the other agent's steps and its answer
 * as the blocks of blocks.js, so a table in a sub-agent's answer is the same table as in an answer of the chat.
 * Its steps are folded behind that press (a run of twenty steps under every delegation would bury the list); a
 * step with `steps` and no `answer` shows them with the list, as before. A locked step never has an answer.
 * An address in an answer opens through `onLink(url)`; without it an address is words (the rule of blocks.js).
 *
 * A STEP MAY HAVE A BODY THE HOST DRAWS (`body`; unit H round 2, 2026-12-16, the owner: "Keep them, restyled").
 * What an editor changed, a command and what it printed, a list of people found: those are not text in a `pre`, and
 * the host has renderers for them. For such a step the part leaves ONE EMPTY BOX (`.rc-step-body`, `data-step` the
 * step's id) where the detail stands, and the host fills it. `body: true` is behind the step's press, like detail;
 * `body: 'live'` stands under the line without a press (what a running step has printed so far). The part puts
 * nothing into the box and reads nothing from it. THE SAME BOX IS KEPT from draw to draw (the list is drawn again
 * every second while a step runs), so what the host put in stays. A locked step never has a box.
 *
 * The part decides nothing: `onStop` is the app's (which asks the host). Every word is a text node (dom.js).
 * Also taken: `summary` (the one line of a finished run, in the agent's words), `since` on a running step (when it
 * began, for the time), `now`.
 */
import { blocksOf, renderBlocks } from './blocks.js';
import { attr, el, fill, icon } from './dom.js';
import { fmt, num, plural } from './texts.js';

const STATES = new Set(['running', 'done', 'failed', 'waiting']);
const RUNS = new Set(['running', 'done', 'stopped', 'failed', 'limit']);
const WORDS_MAX = 200;
const DETAIL_MAX = 4000;
const ANSWER_MAX = 20000;
const STEPS_MAX = 200;
const DEPTH_MAX = 3;
const MARK = { running: 'loader-circle', done: 'check', failed: 'triangle-alert', waiting: 'circle-help' };

const cut = (v, max) => (typeof v === 'string' ? Array.from(v).slice(0, max).join('') : '');

/**
 * The words of a step as a person may read them, or '' when they are a name of code or data:
 *   - anything that begins like JSON (`{`, `[`), is one quoted token, or holds a `"key":`;
 *   - a call with brackets anywhere (`getQuotes(`), or an underscore anywhere (`search_stock`, `mcp__stock__search`);
 *   - a FIRST word that is a name of code: camelCase, or `. : = < > / \ { } [ ]` inside it (`inventory.lookup`).
 * A full stop at the end of a sentence is not code. A product name later in a sentence ("Asked for AB-C123-D")
 * stays: only the first word is held to the strict rule, because that is where a call's name stands.
 */
export function plainWords(words) {
  const w = cut(words, WORDS_MAX * 2).replace(/\s+/g, ' ').trim();
  if (!w) return '';
  if (/^[{[]/.test(w) || /^(["'`])[^"'`]*\1$/.test(w) || /"\s*:/.test(w)) return '';
  if (/[A-Za-z0-9_$]\(/.test(w) || w.includes('_')) return '';
  const first = w.split(' ')[0].replace(/[.,;:!?]+$/, '');
  if (/[.:=<>/\\{}[\]]/.test(first) || /[a-z0-9][A-Z]/.test(first)) return '';
  return cut(w, WORDS_MAX);
}

/** The words a line shows for a step: its own when they read as words, else the neutral sentence. */
export function stepWords(step, texts) {
  return plainWords(step && step.words) || fmt(texts, 'steps.unnamed');
}

/** A list of steps as it may be drawn: known states only, neighbours alike folded into one with a count. */
function tidy(list, depth) {
  const out = [];
  for (const raw of (Array.isArray(list) ? list : []).slice(0, STEPS_MAX)) {
    if (!raw || typeof raw !== 'object') continue;
    const locked = raw.locked === true;
    const step = {
      id: cut(String(raw.id ?? ''), 128) || `s${out.length}`,
      state: STATES.has(raw.state) ? raw.state : 'done',
      words: locked ? '' : plainWords(raw.words),
      count: Number.isInteger(raw.count) && raw.count > 1 ? Math.min(raw.count, 1e6) : 1,
      by: cut(raw.by, 80).trim(),
      locked,
      since: locked ? null : raw.since,
      went: locked || !raw.detail || typeof raw.detail !== 'object' ? '' : cut(raw.detail.went, DETAIL_MAX),
      came: locked || !raw.detail || typeof raw.detail !== 'object' ? '' : cut(raw.detail.came, DETAIL_MAX),
      steps: locked || depth >= DEPTH_MAX ? [] : tidy(raw.steps, depth + 1),
      answer: locked ? '' : cut(raw.answer, ANSWER_MAX).trim(),
      body: locked ? '' : raw.body === 'live' ? 'live' : raw.body === true ? 'open' : '',
    };
    const last = out[out.length - 1];
    const plain = (s) => !s.locked && !s.went && !s.came && !s.answer && !s.body && !s.steps.length && s.state !== 'running';
    if (last && plain(last) && plain(step) && last.words === step.words && last.state === step.state && last.by === step.by) last.count = Math.min(last.count + step.count, 1e6);
    else out.push(step);
  }
  return out;
}

/** "8 s", "2 min": how long a running step has taken. '' without a start. */
function took(texts, since, now) {
  const from = typeof since === 'number' ? since : typeof since === 'string' ? Date.parse(since) : NaN;
  if (!Number.isFinite(from)) return '';
  const s = Math.max(0, Math.floor((now - from) / 1000));
  return s < 90 ? fmt(texts, 'steps.seconds', { count: num(texts, s) }) : fmt(texts, 'steps.minutes', { count: num(texts, Math.floor(s / 60)) });
}

export function mountSteps(into, opts) {
  let o = { ...(opts || {}) };
  let dead = false;
  let open = o.open === true;
  let timer = null;
  const shown = new Set(); // ids of steps whose detail is open
  const boxes = new Map(); // the host's box of a step, by id: the same node in every draw
  let used = new Set();
  const safe = (id) => id.replace(/[^A-Za-z0-9._:-]/g, '_');
  function box(id) {
    let b = boxes.get(id);
    if (!b) boxes.set(id, (b = el('div', { class: 'rc-step-body', 'data-step': safe(id) })));
    used.add(id);
    return b;
  }

  const sum = el('button', { type: 'button', class: 'rc-steps-sum', hidden: true });
  const list = el('ul', { class: 'rc-steps-list', role: 'list' });
  const root = el('div', { class: 'rc rc-steps', role: 'group' }, sum, list);
  const nowMs = () => (typeof o.now === 'function' ? o.now() : Date.now());

  function line(step, running) {
    const state = step.state;
    const words = step.locked ? fmt(o.texts, 'steps.locked', { name: step.by || fmt(o.texts, 'steps.otherAgent'), state: fmt(o.texts, `steps.state.${state}`) }) : state === 'waiting' && !step.words ? fmt(o.texts, 'steps.waiting') : step.words || fmt(o.texts, 'steps.unnamed');
    // a step with an answer is another agent's run: its steps and its answer are behind its own press
    const isRun = !step.locked && !!step.answer;
    const hasDetail = !step.locked && !!(step.went || step.came || isRun || step.body === 'open');
    const isOpen = hasDetail && shown.has(step.id);
    const said = el('span', { class: 'rc-step-words', dir: 'auto' }, words);
    const head = hasDetail
      ? el('button', { type: 'button', class: 'rc-step-open', 'aria-expanded': String(isOpen), on: { click: () => toggle(step.id) } }, icon(MARK[state]), said)
      : [icon(MARK[state]), said];
    const notes = [];
    if (state === 'failed') notes.push(fmt(o.texts, 'steps.failedStep'));
    if (state === 'waiting' && step.words && !step.locked) notes.push(fmt(o.texts, 'steps.waiting'));
    if (step.count > 1) notes.push(fmt(o.texts, 'steps.times', { count: num(o.texts, step.count) }));
    if (step.by && !step.locked) notes.push(step.by);
    const time = running && state === 'running' ? took(o.texts, step.since, nowMs()) : '';
    const stop = running && state === 'running' && !step.locked && typeof o.onStop === 'function' ? el('button', { type: 'button', class: 'rc-btn rc-stop', on: { click: () => o.onStop() } }, fmt(o.texts, 'steps.stop')) : null;
    return el(
      'li',
      { class: 'rc-step', 'data-state': state, 'data-step': safe(step.id), 'data-locked': step.locked ? '1' : null },
      el('div', { class: 'rc-step-line' }, head, notes.map((n) => el('span', { class: 'rc-step-note', dir: 'auto' }, n)), time ? el('span', { class: 'rc-step-note rc-step-time' }, time) : null, stop),
      isOpen && (step.went || step.came)
        ? el(
            'div',
            { class: 'rc-step-detail' },
            step.went ? [el('p', { class: 'rc-line' }, fmt(o.texts, 'steps.went')), el('pre', { dir: 'auto' }, step.went)] : null,
            step.came ? [el('p', { class: 'rc-line' }, fmt(o.texts, 'steps.came')), el('pre', { dir: 'auto' }, step.came)] : null,
          )
        : null,
      step.steps.length && (!isRun || isOpen) ? el('ul', { class: 'rc-steps-list', role: 'list' }, step.steps.map((s) => line(s, running))) : null,
      isRun && isOpen ? el('div', { class: 'rc-step-answer rc-text', dir: 'auto' }, renderBlocks(blocksOf(step.answer), { texts: o.texts, ...(typeof o.onLink === 'function' ? { onLink: (url) => o.onLink(url) } : {}) })) : null,
      !step.locked && (step.body === 'live' || (step.body === 'open' && isOpen)) ? box(step.id) : null,
    );
  }

  function toggle(id) {
    if (shown.has(id)) shown.delete(id);
    else shown.add(id);
    draw();
  }

  function draw() {
    if (dead) return;
    const state = RUNS.has(o.state) ? o.state : 'done';
    const running = state === 'running';
    const steps = tidy(o.steps, 1);
    attr(root, 'data-state', state);
    attr(root, 'data-size', o.size === 'small' ? 'small' : null);
    attr(root, 'aria-label', fmt(o.texts, 'steps.label'));
    attr(root, 'aria-busy', running ? 'true' : null);
    // a finished run is ONE line; the list is behind it. A running one has no such line: the list is the thing.
    attr(sum, 'hidden', running);
    if (!running) {
      const count = steps.reduce((n, s) => n + s.count, 0);
      const words = plainWords(o.summary) || plural(o.texts, 'steps.count', count);
      const end = state === 'done' ? '' : fmt(o.texts, `steps.end.${state}`);
      attr(sum, 'aria-expanded', String(open));
      fill(sum, icon(open ? 'chevron-down' : 'chevron-right'), el('span', { class: 'rc-step-words', dir: 'auto' }, end ? `${words}. ${end}` : words));
    }
    // closed: only what a person must not miss stays, a step that failed and a step that waits for them
    const visible = running || open ? steps : steps.filter((s) => s.state === 'failed' || s.state === 'waiting');
    used = new Set();
    fill(list, visible.map((s) => line(running || open ? s : { ...s, steps: [] }, running)));
    for (const id of [...boxes.keys()]) if (!used.has(id)) boxes.delete(id);
    attr(list, 'hidden', !visible.length);
    attr(root, 'data-open', running || open ? '1' : null);
    const ticking = running && steps.some((s) => s.state === 'running' && s.since != null);
    if (ticking && timer === null) timer = setInterval(draw, 1000);
    if (!ticking && timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  }

  sum.addEventListener('click', () => {
    open = !open;
    draw();
  });
  into.appendChild(root);
  draw();

  return {
    update(next) {
      if (dead) return;
      const n = next || {};
      o = { ...o, ...n };
      if (typeof n.open === 'boolean') open = n.open;
      draw();
    },
    destroy() {
      if (dead) return;
      dead = true;
      if (timer !== null) clearInterval(timer);
      timer = null;
      if (root.parentNode) root.parentNode.removeChild(root);
    },
  };
}
