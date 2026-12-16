/**
 * The shapes and exports of the chat parts. Types only: no browser loads this file. It is here so that an app and
 * the tests are written against the real shapes and not against a guess. A guard test fails when a name exported by
 * index.js is missing here or the other way round.
 */

export const CHAT_PARTS_VERSION: '7';

// ---- pieces.js: places, texts, limits ----
export const PLACE_RE: RegExp;
export const GROUP_RE: RegExp;
export const CLIENT_ID_RE: RegExp;
export const PLACE_MAX_BYTES: 1500;
export const LINK_PLACE_MAX: 512;
export const LINK_PLACE_VALUE_MAX: 506;
export const TEXT_MAX: 2000;
export const TEXT_PLACES_MAX: 16;
export const TARGETS_MAX: 16;
export const CHIP_NAME_MAX: 120;
export interface Limits { text: number; targets: number; places: number; placeBytes: number; groupBytes: number; groups: number; threads: number; notes: number; project: number; sendsPerMinute: number; moveThreads: number; moveNotes: number; moveRows: number }
export const LIMITS: Readonly<Limits>;
export function isPlace(s: unknown): s is string;
export function isLinkPlace(s: unknown): s is string;
export function isGroup(s: unknown): s is string;
export function isClientId(s: unknown): s is string;
export function placeKind(s: unknown): string | null;
export function placeFields(s: unknown): string[] | null;
export function makePlace(kind: string, fields?: string[] | null): string | null;
export function b64urlField(bytes: Uint8Array): string | null;
export function bytesOfField(s: unknown): Uint8Array | null;
export function cleanText(s: unknown): string;
export type Piece = { type: 'text'; text: string } | { type: 'place'; place: string } | { type: 'mention'; handle: string };
export function piecesOf(text: unknown): Piece[];
export function textOf(pieces: unknown): string;
export function placesIn(text: unknown): string[];
export function placeOfAddress(s: unknown): string | null;
export function firstWords(text: unknown, max?: number, labelOf?: (place: string) => string): string;
export function firstSentence(words: unknown): string;
export function tailGap(rows: Array<{ top: number; bottom: number }>, top: number, tail?: number): number;
export function idAttr(v: unknown): string | null;
export function isoOf(v: unknown): string | null;

// ---- the shapes of the answers ----
/** `handle`: without it a part cannot write `@handle` for a person it lists. */
export interface Person { id: string; name: string; avatarUrl: string | null; kind: 'person' | 'agent'; handle?: string }
export type Author = Person | { id: null; name: string; kind: 'file' };
/** `here: true`: written through the app that is asking; the parts then leave "via <app>" out. Set by the source only. */
export type Via = { appId: string; name: string; here?: boolean } | null;
export interface Target { ord: number; place: string; was: string | null; setAt: string | null }
export interface Reaction { key: string; count: number; mine: boolean }
export interface Note {
  id: string; thread: string; by: Author; at: string; text: string; places: string[]; via: Via; byAgent: boolean;
  moved: boolean; mine: boolean; rev: string | null; origin: string | null; reactions: Reaction[];
  /** The handles of `text` the server resolved among the readers. */
  mentions?: string[];
  /** The person an agent's moved note was written for. */
  for?: string;
}
export interface Thread {
  id: string; grp: string; targets: Target[]; done: boolean; doneBy: Person | null; doneAt: string | null; first: Note;
  notes: number; lastAt: string; lastBy: Author; follows: boolean; unread: number; origin: string | null;
}
export type Code =
  | 'no_session' | 'not_readable' | 'needs_read' | 'needs_write' | 'forbidden_owner' | 'forbidden_org' | 'view_only'
  | 'home_file' | 'moving' | 'app_too_old' | 'bad_text' | 'bad_place' | 'bad_group' | 'bad_cursor' | 'bad_id' | 'too_many'
  | 'not_found' | 'not_yours' | 'mention_refused' | 'rate_limited' | 'not_available';
export type LimitName = 'text' | 'targets' | 'places' | 'groups' | 'threads' | 'notes' | 'project';
export interface Refusal { ok: false; code: Code; limit?: LimitName; retryAfterMs?: number; who?: string[] }
export interface Info { ok: true; v: 1; home: 'file' | 'chat'; moving: boolean; mayRead: boolean; mayWrite: boolean; canAsk: { read: boolean; write: boolean }; why: Code | null; locale: string; me: Person | null; limits: Limits }
export interface AskAnswer { ok: true; read: boolean; write: boolean; decided: 'now' | 'before' | 'dismissed' | 'forbidden' }
export interface OpenAnswer { ok: true; count: { open: number; done: number }; byGroup: Record<string, number>; threads: Thread[]; next: string | null; mark: string }
export interface ListAnswer { ok: true; threads: Thread[]; next: string | null }
export interface ThreadAnswer { ok: true; thread: Thread; notes: Note[]; prev: string | null }
export interface SendAnswer { ok: true; thread: Thread; note: Note; repeated: boolean }
export type Scope = { groups: string[] } | { all: true };
/** A thread is named by the host's id or by the app's own id of it. */
export type ThreadRef = { thread: string } | { origin: string };
export type Push =
  /** `sent` (frameSource only): the `clientId` of a kept note that turned out to be written; it is in `thread` now. */
  | { type: 'thread'; thread: string; change: 'added' | 'note' | 'done' | 'reopened' | 'removed' | 'place'; mark: string; sent?: string }
  | { type: 'access'; mayRead: boolean; mayWrite: boolean }
  | { type: 'moved' }
  | { type: 'resync' };

/** The one way a part gets data. */
export interface ChatSource {
  info(): Promise<Info | Refusal>;
  ask(what: { read?: true; write?: true }): Promise<AskAnswer | Refusal>;
  open(q: Scope & { limit?: number; cursor?: string | null }): Promise<OpenAnswer | Refusal>;
  list(q: { state: 'done' | 'open' | 'all'; mine?: true; limit?: number; cursor?: string | null } & Partial<{ groups: string[]; all: true }>): Promise<ListAnswer | Refusal>;
  thread(q: ThreadRef & { before?: string | null; limit?: number }): Promise<ThreadAnswer | Refusal>;
  /** Pushes until the answer is called. */
  watch(fn: (push: Push) => void): () => void;
  add(a: { grp: string; targets: string[]; text: string; clientId: string; byAgent?: true; threadId?: string }): Promise<SendAnswer | Refusal>;
  answer(a: ThreadRef & { text: string; clientId: string; byAgent?: true }): Promise<SendAnswer | Refusal>;
  setDone(a: ThreadRef & { done: boolean }): Promise<{ ok: true; thread: Thread } | Refusal>;
  remove(a: ThreadRef & { note?: string }): Promise<{ ok: true; removed: 'note' | 'thread' } | Refusal>;
  setPlace(a: ThreadRef & { ord: number; place: string }): Promise<{ ok: true; thread: Thread } | Refusal>;
}

// ---- source.js ----
export const CODES: readonly Code[];
export const LIMIT_NAMES: readonly LimitName[];
export function isRefusal(a: unknown): a is Refusal;
export interface FixtureNote { id?: string; by: Author & { handle?: string }; at?: string; text: string; appId?: string; byAgent?: boolean; moved?: boolean; rev?: string | null; origin?: string; reactions?: Reaction[]; mentions?: string[]; clientId?: string; for?: string }
export interface FixtureThread { id?: string; appId?: string; grp?: string; targets?: Array<string | Partial<Target>>; done?: boolean; doneBy?: Person | null; doneAt?: string | null; origin?: string; follows?: boolean; unread?: number; notes: FixtureNote[] }
/**
 * What `memorySource` is made from. Every field is optional:
 *   appId, appName        the calling app (the host knows it from the frame; an app never sends it)
 *   apps                  { [appId]: name } for the "via" of notes other apps wrote
 *   me                    Person (with `handle`), or null for nobody signed in
 *   owner                 true when `me` owns the project (the move)
 *   people                the readers of the project: Person plus `handle`
 *   outsiders             real accounts that may NOT read the project: { handle, name }
 *   threads               the threads, each with its notes
 *   now                   () => ms, for tests
 */
export interface Fixture {
  appId?: string; appName?: string; apps?: Record<string, string>; me?: Person | null; owner?: boolean; people?: Person[];
  outsiders?: Array<{ handle: string; name: string }>; home?: 'file' | 'chat'; moving?: boolean; mayRead?: boolean; mayWrite?: boolean;
  canAsk?: { read?: boolean; write?: boolean }; why?: Code | null; locale?: string; knowsMoved?: boolean; threads?: FixtureThread[]; now?: () => number;
}
export type MoveArgs =
  | { step: 'begin'; threads: number; notes: number }
  | { step: 'rows'; moveId: string; threads: Array<{ id: string; grp: string; targets: string[]; done: boolean; notes: Array<{ id: string; by: { id?: string; name: string }; at: number; text: string; for?: string; byAgent?: true }> }> }
  | { step: 'end' | 'cancel'; moveId: string };
export type MoveAnswer =
  | { ok: true; moveId: string }
  | { ok: true; written: { threads: number; notes: number }; skipped: { threads: number; notes: number }; refused: Array<{ id: string; code: Code }> }
  | { ok: true; home: 'file' | 'chat' };
export type CallName = 'info' | 'ask' | 'open' | 'list' | 'thread' | 'add' | 'answer' | 'setDone' | 'remove' | 'setPlace' | 'move' | '*';
export interface MemorySource extends ChatSource {
  move(a: MoveArgs): Promise<MoveAnswer | Refusal>;
  /** The handles a test or a harness page steers the source with. */
  memory: {
    /** Every later `call` is refused (null clears); call '*' is every call. */
    refuse(call: CallName, refusal: Code | Omit<Refusal, 'ok'> | null): void;
    /** Only the next one. */
    refuseOnce(call: CallName, refusal: Code | Omit<Refusal, 'ok'>): void;
    /** A push to every watch, as the host would send it. */
    push(push: Push): void;
    /** Change the fixture's switches (pushes `access`). */
    set(patch: Partial<Pick<Fixture, 'mayRead' | 'mayWrite' | 'moving' | 'owner' | 'knowsMoved' | 'home' | 'me' | 'why' | 'canAsk'>>): void;
    /** A copy of the store. */
    state(): { threads: unknown[]; home: 'file' | 'chat'; moving: boolean; mayRead: boolean; mayWrite: boolean };
    readonly watchers: number;
  };
}
export function memorySource(fixture?: Fixture): MemorySource;

// ---- source.js: the source of an app's frame ----
/** What `frameSource` needs of `window.host` (the app SDK): `host.discussion`. */
export interface FrameHost { discussion: Record<string, (o?: any) => Promise<unknown>> }
/**
 * The app's store for notes that were not sent, for example over `host.kv`. It must be the PROJECT'S own. A `get` that
 * fails must reject, never answer null: it is tried again, and the store is not written before it was read once.
 */
export interface UnsentStore { get(key: string): unknown | Promise<unknown>; set(key: string, value: string): unknown | Promise<unknown> }
/** A failed read may carry the last good answer to the same question, and its time (ISO). */
export type Stale<A> = Refusal & { stale?: { answer: A; at: string } };
/** A note that was not sent: Note-shaped, drawn "Not sent". `clientId` is what `sendAgain` and `drop` take. */
export interface UnsentNote extends Omit<Note, 'by' | 'thread'> { by: Person | null; thread: string | null; clientId: string; unsent: true }
/** A send whose answer was lost: the note is kept by the source. */
export type UnsentAnswer = Refusal & { unsent?: true; note?: UnsentNote };
export interface FrameSource extends ChatSource {
  info(): Promise<Info | Stale<Info>>;
  open(q: Parameters<ChatSource['open']>[0]): Promise<OpenAnswer | Stale<OpenAnswer>>;
  list(q: Parameters<ChatSource['list']>[0]): Promise<ListAnswer | Stale<ListAnswer>>;
  thread(q: Parameters<ChatSource['thread']>[0]): Promise<ThreadAnswer | Stale<ThreadAnswer>>;
  add(a: Parameters<ChatSource['add']>[0]): Promise<SendAnswer | UnsentAnswer>;
  answer(a: Parameters<ChatSource['answer']>[0]): Promise<SendAnswer | UnsentAnswer>;
  origins(q: string | ThreadRef): Promise<{ ok: true; origins: string[]; removed: string[] } | Refusal>;
  move(a: MoveArgs): Promise<MoveAnswer | { ok: true; moveId: string | null; home: 'file' | 'chat'; decided: 'now' | 'before' | 'dismissed' } | Refusal>;
  unsent(q?: ThreadRef | { new: { grp: string; targets: string[] } }): Promise<UnsentNote[]>;
  sendAgain(clientId: string): Promise<SendAnswer | UnsentAnswer>;
  drop(clientId: string): Promise<boolean>;
}
export function frameSource(host: FrameHost, opts?: { store?: UnsentStore; timeoutMs?: number; now?: () => number }): FrameSource;

// ---- icons.js, css.js, dom.js ----
export const ICONS: Readonly<Record<string, readonly string[]>>;
export const PLACE_ICON: string;
export function iconPaths(nameOrPath: unknown, fallback?: string): readonly string[];
export function pathData(d: unknown): string | null;
export function reactionIcon(key: unknown): string;
export const TOKENS: readonly string[];
export const chatCss: string;
export const partsCss: string;
export const tokensCss: string;
export type Child = Node | string | number | null | false | undefined | Child[];
export function el(tag: string, props?: Record<string, unknown> | null, ...children: Child[]): HTMLElement;
export function attr(node: Element, name: string, value: unknown): void;
export function text(s: unknown, doc?: Document): Text;
export function clear<T extends Node>(node: T): T;
export function fill<T extends Node>(node: T, ...children: Child[]): T;
export function icon(name: unknown, opts?: { doc?: Document; fallback?: string }): SVGElement;
export function putCss(root?: Document | ShadowRoot): HTMLStyleElement;
export function frag(doc?: Document | null, ...children: Child[]): DocumentFragment;

// ---- texts.js ----
export type Texts = Record<string, string>;
export const LOCALES: readonly string[];
export const fallbackTexts: Readonly<Texts>;
export function loadTexts(locale: unknown): Promise<Texts>;
export function fmt(texts: Texts | null | undefined, key: string, values?: Record<string, unknown>): string;
export function num(texts: Texts | null | undefined, n: unknown): string;
export function plural(texts: Texts | null | undefined, key: string, n: unknown): string;
export function timeText(texts: Texts | null | undefined, iso: unknown, now?: Date): string;
export function listText(texts: Texts | null | undefined, names: unknown): string;
export function refusalText(texts: Texts | null | undefined, refusal: unknown, limits?: Partial<Limits>): string;

// ---- the parts ----
/** `note`: the app's own sentence for `changed` and `unclear`, shown as the chip's title. */
export interface ChipAnswer { name: string; kind: string; state: 'found' | 'changed' | 'lost' | 'unclear'; icon?: string; note?: string }
export type ChipOf = (place: string) => Promise<ChipAnswer> | ChipAnswer;
export interface CommonOpts {
  source: ChatSource; texts: Texts; size: 'small' | 'full'; chipOf: ChipOf; onPlace(place: string): void;
  /** A part draws no card of its own; `true` asks for one, the tile. */
  tile?: boolean;
  /** For tests: the moment "today" is judged from. */
  now?: Date;
  /** The person who reads: a mention of their `handle` stands on the tinted chip. The thread part sets it from `info`; give it when you call `messageRow` or `textNodes` yourself. */
  me?: Person | null;
}
export interface ComposerSlot {
  /** `icon`: a lucide name of ICONS or the app's own path data. With `onPicking` the button switches picking on and off; else `press` answers one place. */
  button?: { icon?: string; label: string; press?(): Promise<string | null> };
  things?(words: string): Promise<Array<{ place: string; name: string; kind: string; icon?: string }>>;
  onPicking?(on: boolean): void;
}
export interface Handle<O> { update(opts: Partial<O>): void; destroy(): void }
export interface ComposerOpts extends CommonOpts {
  thread: string | null;
  /** With `thread: null`: the thread the first send begins. */
  new?: { grp: string; targets: string[]; threadId?: string } | null;
  draftKey: string; slot?: ComposerSlot; people?(words: string): Promise<Person[]>; at?: boolean;
  onPicking?(on: boolean): void; onSent(note: Note, answer: SendAnswer): void;
  /** When `update` changes `draftKey`, the words in the box go along to the new key. Not given: the box shows the new key's draft. */
  carry?: boolean;
  /** The answer was lost and the source keeps the note. Given: the box is emptied. Not given: the words stay in it. */
  onUnsent?(note: UnsentNote, answer: UnsentAnswer): void;
}
export interface ComposerHandle extends Handle<ComposerOpts> {
  put(place: string): boolean; setPicking(on: boolean): void; focus(): void; value(): string; send(): Promise<void>; type(words: string): void; say(sentence: string): void;
}
export interface ThreadOpts extends CommonOpts {
  thread: string | { new: { grp: string; targets: string[]; threadId?: string } };
  onClose(): void; onSent?(note: Note): void; slot?: ComposerSlot; people?(words: string): Promise<Person[]>; at?: boolean; onPicking?(on: boolean): void;
  /** An address in an agent's answer was pressed (https only, as `URL` writes it). The app opens it through the host. Not given: addresses are words. */
  onLink?(url: string): void;
}
export interface ThreadHandle extends Handle<ThreadOpts> { put(place: string): boolean; setPicking(on: boolean): void; focus(): void }
export interface ThreadListOpts extends CommonOpts {
  groups: string[] | 'all'; state: 'open' | 'done' | 'all'; onOpen(threadId: string): void; onCount?(n: { open: number; done: number }): void;
}
export interface ThreadListHandle extends Handle<ThreadListOpts> { reload(): void }
export function askChip(chipOf: ChipOf | null | undefined, place: unknown): Promise<{ name: string; kind: string; state: ChipAnswer['state']; icon: string | null; note: string }>;
export function forgetChips(chipOf: unknown): void;
export function wordsOf(text: unknown, max: number, opts: { chipOf?: ChipOf; texts?: Texts }): { now: string; then: Promise<string> };
export function toneOf(id: unknown): string;
export function placeChip(place: unknown, opts: { chipOf?: ChipOf; onPlace?(place: string): void; texts?: Texts; still?: boolean }): HTMLButtonElement;
export function initialsOf(name: unknown): string;
export function avatar(by: Author | null | undefined): HTMLElement;
export function authorName(by: Author | null | undefined, texts?: Texts): string;
export function textNodes(note: Partial<Note>, opts: Partial<CommonOpts>): Array<Node | string>;
export function messageRow(note: Partial<Note> | null | undefined, opts: Partial<CommonOpts> & { onRemove?: ((note: Note) => void) | null; unsent?: { again(): void; drop?(): void }; blocks?: Pick<AgentParts, 'blocksOf' | 'renderBlocks'> | null; onLink?(url: string): void }): HTMLElement;
export function newClientId(): string;
export function mountComposer(into: Element, opts: ComposerOpts): ComposerHandle;
export function mountThread(into: Element, opts: ThreadOpts): ThreadHandle;
export function mountThreadList(into: Element, opts: ThreadListOpts): ThreadListHandle;

// ---- the agent part: steps.js, approval.js, blocks.js, agent-css.js. Loaded with `loadAgentParts()`. ----
/** One step of an agent's work. `words` are a person's words; a name of code or data is replaced by a neutral sentence. */
export interface Step {
  id: string; words: string; state: 'running' | 'done' | 'failed' | 'waiting'; count?: number; by?: string;
  /** Somebody else's agent: name and state only, never words, detail or steps of its own. */
  locked?: boolean;
  detail?: { went?: string; came?: string }; steps?: Step[];
  /** Another agent's run: what it answered, in its words. Drawn as blocks, with `steps`, behind the step's own press. */
  answer?: string;
  /**
   * The host draws this step's body: the part leaves one empty `.rc-step-body[data-step]` box for it. `true`: behind
   * the step's press. `'live'`: under the line without a press. Never for a locked step.
   */
  body?: boolean | 'live';
  /** When a running step began (ms or ISO), for the time on its line. */
  since?: number | string;
}
export interface StepsOpts {
  texts: Texts; state: 'running' | 'done' | 'stopped' | 'failed' | 'limit'; steps: Step[]; open?: boolean; onStop?(): void;
  /** The one line of a finished run, in the agent's words. Without it: "6 steps". */
  summary?: string; size?: 'small' | 'full'; now?: () => number;
  /** Opens an address in the answer of a step that is another agent's run. Without it an address is words. */
  onLink?(url: string): void;
}
export interface ApprovalOpts {
  texts: Texts; action: { label: string; icon?: string } | null; asks: { name: string } | null; line: string | null;
  state: 'idle' | 'waiting' | 'approved' | 'declined';
  /** The ONLY thing the button does. Deciding stays the host's. May answer a promise: the button waits for it. */
  onAct?(): void | Promise<void>; size?: 'small' | 'full';
}
export type Span = { t: 'text'; text: string } | { t: 'strong'; text: string } | { t: 'code'; text: string } | { t: 'place'; place: string } | { t: 'link'; url: string; label: string };
export type Block =
  | { type: 'p'; spans: Span[] }
  | { type: 'h'; spans: Span[] }
  | { type: 'list'; ordered: boolean; items: Span[][] }
  | { type: 'table'; head: Span[][]; rows: Span[][][] }
  | { type: 'code'; text: string };
export interface BlocksOpts { texts?: Texts; chipOf?: ChipOf; onPlace?(place: string): void; onLink?(url: string): void; doc?: Document }
export interface AgentParts {
  mountSteps(into: Element, opts: StepsOpts): Handle<StepsOpts>;
  plainWords(words: unknown): string;
  stepWords(step: Partial<Step> | null | undefined, texts?: Texts): string;
  mountApproval(into: Element, opts: ApprovalOpts): Handle<ApprovalOpts>;
  blocksOf(text: unknown): Block[];
  renderBlocks(blocks: Block[], opts?: BlocksOpts): DocumentFragment;
  linkOf(address: unknown): string | null;
  agentCss: string;
  putAgentCss(root?: Document | ShadowRoot): HTMLStyleElement;
  putAgentCssBeside(node: Node): HTMLStyleElement | null;
}
export function loadAgentParts(): Promise<AgentParts>;
