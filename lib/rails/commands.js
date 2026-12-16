/**
 * The agent's comment commands over the project's discussion (TEAM-CHAT unit E0, 2026-12-15; PLAN-editors "What is
 * common", item 8).
 *
 * Every editor gives an agent the same four commands under the same names: `get-comments`, `add-comment`,
 * `reply-comment`, `resolve-comment`. Their bodies used to write into the document, each app its own copy. Here is
 * ONE body over the rail's store. An app adds only how IT names a place for an agent (a page and a passage, a cell
 * address, a slide number): `placeFor(args)`.
 *
 * THE AUTHOR IS STAMPED BY THE HOST, NEVER AN ARGUMENT. The old commands took or built a `by`, which is how an
 * agent's comment could carry any name. These read no author from their arguments at all: `by`, `author`, `name`
 * and `user` are not looked at. A note written here is the signed-in person's, marked as written by their agent
 * (`byAgent`), until the host passes the calling agent's own account through (unit D6).
 *
 * ARGUMENTS ARE HOSTILE INPUT. A command can be called by any agent the person let in, with anything. Each field is
 * checked for its type and its size before it is used; an id is looked up, never trusted; a refusal of the host is
 * thrown as plain words, and its code is never shown as a sentence.
 *
 * READING MARKS NOTHING READ: `get-comments` without an id answers from the list. With `{ id }` it reads that
 * thread's replies, as a person opening it would.
 */
import { TEXT_MAX, cleanText, isGroup, isPlace, refusalText } from '../chat/index.js';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const ID_MAX = 128;

function textOfArg(v) {
  if (typeof v !== 'string') throw new Error('text must be a string');
  const t = cleanText(v).trim();
  if (!t) throw new Error('text must not be empty');
  if (t.length > TEXT_MAX) throw new Error(`text is longer than ${TEXT_MAX} characters`);
  return t;
}
function idOfArg(v) {
  if (typeof v !== 'string' || !v || v.length > ID_MAX || !/^[A-Za-z0-9._:-]+$/.test(v)) throw new Error('id must be the id of a comment thread');
  return v;
}

export function commentCommands(opts) {
  const o = isObj(opts) ? opts : {};
  const store = () => {
    const s = typeof o.store === 'function' ? o.store() : null;
    if (!s) throw new Error('comments are not available right now');
    return s;
  };
  const texts = () => (typeof o.texts === 'function' ? o.texts() : o.texts) || null;
  const refused = (a) => new Error(refusalText(texts(), a));
  const ready = async (s) => {
    await s.ready;
    if (s.state() === 'failed') throw new Error(refusalText(texts(), { ok: false, code: 'not_available' }));
  };
  const shape = (rec) => {
    let more = null;
    try {
      more = typeof o.describe === 'function' ? o.describe(rec) : null;
    } catch {
      more = null;
    }
    return { ...(isObj(more) ? more : {}), id: rec.id, resolved: rec.resolved, by: rec.by.name, text: rec.text, replies: Math.max(0, rec.count - 1), place: rec.place };
  };

  return {
    async 'get-comments'(args) {
      const a = isObj(args) ? args : {};
      const s = store();
      await ready(s);
      if (a.id !== undefined) {
        const rec = s.get(idOfArg(a.id));
        if (!rec || rec.draft) throw new Error('no such comment thread');
        const msgs = await s.load(rec.id);
        return { threads: [{ ...shape(s.get(rec.id) || rec), messages: msgs.map((m) => ({ by: m.by.name, text: m.text })) }] };
      }
      return { threads: s.threads().filter((r) => !r.draft).map(shape) };
    },
    async 'add-comment'(args) {
      const a = isObj(args) ? args : {};
      const text = textOfArg(a.text);
      const s = store();
      const where = typeof o.placeFor === 'function' ? await o.placeFor(a) : null;
      if (isObj(where) && typeof where.error === 'string') throw new Error(where.error.slice(0, 300));
      if (!isObj(where) || !isGroup(where.grp) || !isPlace(where.place)) throw new Error('this place cannot be commented on');
      const draft = s.begin({ grp: where.grp, place: where.place });
      if (!draft) throw new Error('this place cannot be commented on');
      const sent = await s.say(draft, text, { byAgent: true });
      if (!sent || sent.ok !== true) {
        s.drop(draft);
        throw refused(sent);
      }
      const id = sent.thread.id;
      if (typeof o.onAdded === 'function') {
        try {
          o.onAdded(id);
        } catch {
          /* showing it is a courtesy */
        }
      }
      return { id, place: where.place };
    },
    async 'reply-comment'(args) {
      const a = isObj(args) ? args : {};
      const id = idOfArg(a.id);
      const text = textOfArg(a.text);
      const s = store();
      await ready(s);
      const rec = s.get(id);
      if (!rec || rec.draft) throw new Error('no such comment thread');
      const sent = await s.say(rec.id, text, { byAgent: true });
      if (!sent || sent.ok !== true) throw refused(sent);
      return { ok: true, id: rec.id };
    },
    async 'resolve-comment'(args) {
      const a = isObj(args) ? args : {};
      const id = idOfArg(a.id);
      const done = a.done !== false;
      const s = store();
      await ready(s);
      const rec = s.get(id);
      if (!rec || rec.draft) throw new Error('no such comment thread');
      if (rec.resolved !== done) {
        const r = await s.setResolved(rec.id, done);
        if (!r || r.ok !== true) throw refused(r);
      }
      return { ok: true, id: rec.id, resolved: done };
    },
  };
}

export const COMMENT_COMMANDS = Object.freeze(['get-comments', 'add-comment', 'reply-comment', 'resolve-comment']);

/**
 * Register the four names once. In chat mode (`store()` answers a store) the rail's body runs; otherwise the app's
 * own handler of today (`fallback[name]`), unchanged.
 */
export function registerCommentCommands(host, opts) {
  const o = isObj(opts) ? opts : {};
  const mine = commentCommands(o);
  const fallback = isObj(o.fallback) ? o.fallback : {};
  if (!host || !host.commands || typeof host.commands.handle !== 'function') return;
  for (const name of COMMENT_COMMANDS) {
    host.commands.handle(name, (args) => {
      const s = typeof o.store === 'function' ? o.store() : null;
      if (s) return mine[name](args);
      if (typeof fallback[name] !== 'function') throw new Error('comments are not available right now');
      return fallback[name](args);
    });
  }
}
