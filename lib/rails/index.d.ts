/**
 * The shapes and exports of the rail (TEAM-CHAT unit E0, 2026-12-15). Types only: no browser loads this file. It is
 * here so that an editor and the tests are written against the real shapes and not against a guess. A guard test
 * (the guards test beside the tests of the rail) fails when a name exported by index.js is missing here or the
 * other way round.
 */
import type * as chatParts from '../chat/index.js';
import type { ChatSource, FrameHost, Info, Note, Refusal, Texts, Thread, UnsentStore } from '../chat/index.js';

export const RAILS_VERSION: '4';
/** The chat parts at the pin the rail was written against: one copy for the rail and the app that loads it. */
export const chat: typeof chatParts;

// ---- switch.js: the per-app switch, one line in the app's shell ----
export const RAILS_META: 'robutler:widget:discussion';
export const RAILS_META_ON: 'v1';
export function railsSwitch(doc?: Pick<Document, 'querySelectorAll'> | null): boolean;

// ---- places.js ----
export const PLACE_MAX_BYTES: 1500;
export const LINK_PLACE_VALUE_MAX: 506;
export function isPlace(s: unknown): s is string;
export function isLinkPlace(s: unknown): s is string;
export function isGroup(s: unknown): s is string;
export function placeKind(s: unknown): string | null;
export function placeFields(s: unknown): string[] | null;
export function makePlace(kind: string, fields?: string[] | null): string | null;
export function fracField(n: unknown): string | null;
export function fracOf(field: unknown): number | null;
export function intField(n: unknown, max?: number): string | null;
export function intOf(field: unknown, max?: number): number | null;
export function readPlace(place: unknown, kind: string, min: number, max?: number): string[] | null;
export function placeLink(base: string, contentId: string, place: unknown): string | null;
export type CopyLinkAnswer = { ok: true; url: string } | { ok: false; why: 'no_content' | 'no_link' | 'clipboard' };
export function copyPlaceLink(o: { host?: unknown; place: unknown; contentId?: string; base?: string; write?: (url: string) => unknown }): Promise<CopyLinkAnswer>;
export type PlaceAnswer = 'found' | 'unclear' | 'lost';
/** Both arrivals of a place (at boot and by push) end in the app's one `openPlace`. Answers its own stop. */
export function watchPlace(host: unknown, openPlace: (place: string) => PlaceAnswer | string | void | Promise<PlaceAnswer | string | void>, opts?: { onAnswer?: (place: string, answer: PlaceAnswer) => void }): () => void;
export function linkButton(o: { texts?: Texts | null; onCopy: () => unknown }): HTMLButtonElement;

// ---- store.js: threads of the discussion in the kit's record shape ----
export interface RailAuthor { id: string | null; name: string; color: string; avatar: string | null; agent: boolean; file: boolean }
export interface RailRecord {
  id: string;
  rail: true;
  draft?: true;
  grp: string;
  place: string;
  places: string[];
  resolved: boolean;
  by: RailAuthor;
  ts: number;
  count: number;
  unread: number;
  text: string;
  mine: boolean;
  /** The id the thread had in the app (a moved thread: its id in the document). `store.get` answers under it too. */
  origin: string | null;
  thread: Thread | null;
}
export interface RailMsg { id: string; threadId: string; by: RailAuthor; text: string; ts: number; reactions: Record<string, string[]>; note: Note | null; [k: string]: unknown }
export type RailAnswer = { ok: true; [k: string]: unknown } | Refusal;
export interface RailStore {
  /** Settles when the first read answered, whatever it answered. */
  ready: Promise<void>;
  /** `failed`: nothing was ever read (never "no comments"). `stale`: what is shown was read before a failure. */
  state(): 'loading' | 'ok' | 'stale' | 'failed';
  threads(): RailRecord[];
  get(id: string): RailRecord | null;
  msgs(threadId: string): RailMsg[];
  /** Reads a thread's notes from the host. This is the read that marks the thread read. Answers what is loaded, whatever the host said. */
  load(threadId: string): Promise<RailMsg[]>;
  /** The same read, answering the host's refusal as it came (`retryAfterMs` when the host gave one). A thread of the live list or of `readAll`. */
  loadAnswer(threadId: string): Promise<{ ok: true; msgs: RailMsg[] } | { ok: false; code: string; retryAfterMs?: number }>;
  /** Every thread of the store's groups in one state (`done: true`: the done ones), page by page, 40 pages at most. `complete` false when the cap stopped it. Nothing enters the live list. */
  readAll(what?: { done?: boolean }): Promise<{ ok: true; threads: RailRecord[]; complete: boolean } | { ok: false; code: string; retryAfterMs?: number }>;
  subscribe(fn: () => void): () => void;
  /** A local draft at a place; nothing is sent until `say`. Null for a place or group that is not one. */
  begin(a: { grp: string; place: string; places?: string[]; id?: string }): string | null;
  drop(id: string): void;
  /** `more.byAgent` is the only thing read from `more` besides `clientId`: the host stamps the author. */
  say(threadId: string, text: string, more?: { byAgent?: boolean; clientId?: string }): Promise<RailAnswer>;
  setResolved(threadId: string, done: boolean): Promise<RailAnswer>;
  remove(threadId: string, noteId?: string): Promise<RailAnswer>;
  setPlace(threadId: string, place: string, ord?: number): Promise<RailAnswer>;
  setGroups(next: string[] | 'all'): void;
  reload(): Promise<void>;
  destroy(): void;
}
export function colorOf(id: unknown): string;
export function recordOf(thread: unknown): RailRecord;
export function msgOf(note: unknown, threadId: string): RailMsg;
export function railStore(source: ChatSource, opts?: {
  groups?: string[] | 'all';
  /** The app's word on which groups are this document's: threads of any other group never enter the store. */
  keep?: (grp: string) => boolean;
  /** `threadId`: the thread a refused call was about, when it was about one. */
  onError?: (a: Refusal, threadId?: string) => void;
  now?: () => number;
}): RailStore;
export interface Rail {
  /** `chat` only on the host's own word. Every way of not knowing is `file`. */
  home: 'file' | 'chat';
  info: Info | Refusal;
  source: ChatSource & { move?: (q: Record<string, unknown>) => Promise<Record<string, unknown>> };
  texts: Texts | null;
  mayRead: boolean;
  mayWrite: boolean;
  me: { id: string; name: string } | null;
  /** Shown "Move comments to Chat": `info.isProjectOwner` when the host gives it, else `mayWrite`. The host decides at the move. */
  owner: boolean;
  /** True after a refresh that got no answer: everything above is the last answer the host gave. */
  stale: boolean;
  onHome(fn: (home: 'file' | 'chat') => void): () => void;
  /** Asks the person through the host, from a press. Answers whether the right is there now. */
  ask(what?: { read?: boolean; write?: boolean }): Promise<boolean>;
  refresh(): Promise<void>;
}
export function connectRail(host: FrameHost | null | undefined, opts?: { store?: UnsentStore; source?: unknown; locale?: string }): Promise<Rail>;

// ---- pins.js and margin.js: the two layers ----
export interface RailRect { x: number; y: number; w: number; h: number }
export interface RailChip { name: string; kind: string; state: PlaceAnswer; icon?: string }
export interface LayerOptions {
  rail: Rail;
  store: RailStore;
  chipOf(place: string): RailChip;
  onPlace(place: string): void;
  linkOf?(place: string): Promise<{ ok: boolean }> | { ok: boolean };
  people?(): unknown;
  showDone?: boolean;
}
export interface PinsOptions extends LayerOptions {
  /** The rectangle of a place in the coordinates of `into`, or null when it is not laid out. */
  rectOf(place: string): RailRect | null;
  /** The place under a point of the window, or null where a comment cannot be put. */
  placeAt(pt: { clientX: number; clientY: number }): { grp: string; place: string } | null;
  bounds?(): { left: number; right: number; top: number; bottom: number } | null;
  onOpen?(id: string | null): void;
}
export interface PinsHandle {
  update(next?: Partial<PinsOptions>): void;
  destroy(): void;
  layout(): void;
  open(id: string | null): void;
  opened(): string | null;
  /** Placing mode: the next press on a place begins a thread there. `onDone` runs when the mode ends. */
  setPlacing(on: boolean, onDone?: () => void): void;
  /** A new thread at a place the app names, without a press. False for a place or group that is not one, or a place with no rectangle now. */
  begin(a: { grp: string; place: string }): boolean;
}
export function mountPins(into: Element, opts: PinsOptions): PinsHandle;
export function packCards(items: Array<{ id: string; top: number; height: number }>, opts?: { gap?: number; active?: string | null; min?: number }): Array<{ id: string; top: number }>;
export interface MarginOptions extends LayerOptions {
  /** The top of a place in the coordinates of `into`, or null when it is not laid out. */
  topOf(place: string): number | null;
  width?: number;
  onActive?(id: string | null): void;
  filter?(rec: RailRecord): boolean;
}
export interface MarginHandle {
  update(next?: Partial<MarginOptions>): void;
  destroy(): void;
  layout(): void;
  open(id: string | null): void;
  opened(): string | null;
  /** A new card with the box open, at a place. False for a place or group that is not one. */
  begin(a: { grp: string; place: string }): boolean;
}
export function mountMargin(into: Element, opts: MarginOptions): MarginHandle;

// ---- move.js: the document's comments into Chat ----
export interface FileMaps { cthreads: unknown; cmsgs: unknown; cvotes?: unknown }
export type PlaceOf = (record: Record<string, unknown>) => { grp: string; place: string } | null;
/** A NAME only: no account id leaves the document (every moved note is "From the file: <name>"). */
export interface MoveRowNote { id: string; by: { name: string }; at: number; text: string; byAgent?: true }
export interface MoveRow { id: string; grp: string; targets: string[]; done: boolean; notes: MoveRowNote[] }
/** A row as `readFileComments` answers it: `authors` are the account ids the document recorded, beside the notes, read only by `newerOf`. */
export interface FileRow extends MoveRow { ts: number; authors: Array<string | null> }
/** A note's words as the host takes them: cleaned, trimmed, cut to the chat parts' text limit with a trailing "…". */
export function noteText(raw: unknown): string;
export interface MovedMark { v: 1; at: number; from: number; by: string; moveId: string }
export function moveId(id: unknown): string;
export function readFileComments(maps: FileMaps, opts: { placeOf: PlaceOf }): { threads: FileRow[]; notes: number; left: Array<{ id: string; why: 'no_place' | 'empty' }> };
/** The mark the move leaves in the document (`meta.movedTo`), or null. With it, an app on the rail writes no comment into the document. */
export function movedMark(meta: unknown): MovedMark | null;
export type MoveAnswer =
  | { ok: true; written: { threads: number; notes: number }; skipped: { threads: number; notes: number }; refused: unknown[]; left: Array<{ id: string; why: string }>; already?: true }
  /** `moved_elsewhere`: the project is in Chat already and this document's comments are not: nothing was written, no mark. */
  | { ok: false; code: string; decided?: string };
export function moveToChat(opts: { source: unknown; maps: FileMaps; meta: unknown; ydoc?: unknown; placeOf: PlaceOf; by?: string; onProgress?: (done: number, total: number) => void; now?: () => number }): Promise<MoveAnswer>;
/** This person's notes in the document that MAY not be in Chat (no clock decides); `offerNewer` asks the host which are not. */
export function newerOf(maps: FileMaps, meta: unknown, meId: string, placeOf: PlaceOf): { count: number; threads: FileRow[]; replies: Array<{ thread: string; note: MoveRowNote }> };
/** A note of the file as the offer sends it: "From the file: <name>", a new line, the words, every `@` quieted, cut to the limit. */
export function fromFileText(name: unknown, text: unknown): string;
/**
 * The once-only offer. `ask(count, words)` MUST show `words` (each note exactly as it will be sent, "From the file:
 * <name>" first); a yes sends those strings and nothing else. Never the person's own words: the file's records are any
 * editor's to write.
 */
export function offerNewer(opts: { source: unknown; maps: FileMaps; meta: unknown; meId: string; placeOf: PlaceOf; store: { get(k: string): unknown; set(k: string, v: string): unknown }; ask: (count: number, words: string[]) => boolean | Promise<boolean> }): Promise<{ offered: number; sent: number }>;
/** The rail's own question: the sentence, every note as it will be sent, Send and Discard. No words to show: asks nothing, answers false. */
export function askNewer(doc: Document, texts: Texts | null | undefined, count: number, words?: string[]): Promise<boolean>;

// ---- commands.js: the agent's four comment commands ----
export const COMMENT_COMMANDS: readonly ['get-comments', 'add-comment', 'reply-comment', 'resolve-comment'];
export interface CommentCommandOptions {
  /** The store while the comments are in Chat, else null. */
  store(): RailStore | null;
  /** How the app reads the place an agent names. The author is never an argument: the host stamps it. */
  placeFor?(args: Record<string, unknown>): { grp: string; place: string } | { error: string } | null | Promise<{ grp: string; place: string } | { error: string } | null>;
  describe?(rec: RailRecord): Record<string, unknown> | null;
  onAdded?(id: string): void;
  texts?: Texts | null | (() => Texts | null);
}
export type CommentCommands = Record<'get-comments' | 'add-comment' | 'reply-comment' | 'resolve-comment', (args?: unknown) => Promise<any>>;
export function commentCommands(opts: CommentCommandOptions): CommentCommands;
/** Registers the four names with `host.commands`. `fallback`: the app's own handlers, run while `store()` is null. */
export function registerCommentCommands(host: unknown, opts: Partial<CommentCommandOptions> & { fallback?: Record<string, (args: unknown) => unknown> }): void;

// ---- texts.js and css.js ----
export const RAIL_WORDS: Readonly<Record<string, Readonly<Record<string, string>>>>;
export const RAIL_TEXT_KEYS: readonly string[];
export function railWords(locale?: string | null): Readonly<Record<string, string>>;
export function railTexts(locale?: string | null): Promise<Texts>;
export function say(texts: Texts | null | undefined, key: string, values?: Record<string, string | number>): string;
export function sayCount(texts: Texts | null | undefined, key: string, n: number): string;
export const railsCss: string;
export function putRailsCss(root?: Document | ShadowRoot | null): HTMLStyleElement;
