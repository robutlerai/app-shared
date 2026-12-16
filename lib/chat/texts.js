/**
 * The words of the chat parts.
 *
 * WHY FILES OF THEIR OWN. A frame is not the portal's page: it cannot call the portal's translation hook, and it is
 * told the theme, not the language. The one source of every word stays the portal's translations (15 languages, the
 * same keys in each); texts/<locale>.js is generated from them, and a guard test fails when a file is stale or lacks
 * a key. The app asks `discussion.info` for the person's locale and calls `loadTexts(info.locale)`.
 *
 * English is imported with the package (it is the fallback for a key and for a language nobody translated). Every
 * other language is one file, loaded only when asked for. Each loader below is a LITERAL import on purpose: the
 * tools that bundle and release this library read specifiers from the text of a module, and a specifier put
 * together at run time would be invisible to them.
 *
 * `Texts` is a flat object, key to sentence (`'composer.reply'`), plus `$locale` for Intl. An app may lay its own
 * words over single keys: `{ ...texts, 'composer.pick': 'Pick a part' }`. Words are never markup: `fmt` answers a
 * string and the parts put it into a text node.
 */
import en from './texts/en.js';
import { LIMITS } from './pieces.js';

const LOADERS = {
  ar: () => import('./texts/ar.js'),
  de: () => import('./texts/de.js'),
  es: () => import('./texts/es.js'),
  fr: () => import('./texts/fr.js'),
  hi: () => import('./texts/hi.js'),
  id: () => import('./texts/id.js'),
  it: () => import('./texts/it.js'),
  ja: () => import('./texts/ja.js'),
  ko: () => import('./texts/ko.js'),
  nl: () => import('./texts/nl.js'),
  pt: () => import('./texts/pt.js'),
  uk: () => import('./texts/uk.js'),
  vi: () => import('./texts/vi.js'),
  zh: () => import('./texts/zh.js'),
};

/** The languages with a file of their own. */
export const LOCALES = Object.freeze(['en', ...Object.keys(LOADERS)]);

/** English: what a part shows when it is given no texts, and what fills a key a language lacks. */
export const fallbackTexts = Object.freeze({ ...en, $locale: 'en' });

function intlLocale(locale) {
  try {
    return Intl.DateTimeFormat.supportedLocalesOf([locale])[0] || 'en';
  } catch {
    return 'en';
  }
}

/**
 * The texts for a locale (`de`, `pt-BR`). An unknown or malformed locale answers English, and so does a file that
 * cannot be loaded: a part without words would be worse than a part in English. No base address is asked for,
 * because the files are found relative to this module.
 */
export async function loadTexts(locale) {
  const tag = typeof locale === 'string' && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/.test(locale) ? locale : 'en';
  const lang = tag.split('-')[0].toLowerCase();
  const $locale = intlLocale(tag);
  const load = Object.prototype.hasOwnProperty.call(LOADERS, lang) ? LOADERS[lang] : null;
  if (!load) return { ...en, $locale };
  try {
    const mod = await load();
    return { ...en, ...mod.default, $locale };
  } catch {
    return { ...en, $locale };
  }
}

/** A sentence with its `{name}` places filled. A key nobody has answers English, then the key itself. */
export function fmt(texts, key, values) {
  const own = texts && typeof texts[key] === 'string' ? texts[key] : undefined;
  const raw = own !== undefined ? own : typeof en[key] === 'string' ? en[key] : String(key);
  if (!values) return raw;
  return raw.replace(/\{([A-Za-z0-9_]+)\}/g, (all, name) => (Object.prototype.hasOwnProperty.call(values, name) && values[name] != null ? String(values[name]) : all));
}

const localeOf = (texts) => (texts && typeof texts.$locale === 'string' ? texts.$locale : 'en');

/** A count in the reader's digits. */
export function num(texts, n) {
  try {
    return new Intl.NumberFormat(localeOf(texts)).format(Number(n) || 0);
  } catch {
    return String(Number(n) || 0);
  }
}

/** One of two sentences by count (`thread.replyOne`, `thread.replyMany`), as the portal's own chat does. */
export function plural(texts, key, n) {
  return fmt(texts, `${key}${Number(n) === 1 ? 'One' : 'Many'}`, { count: num(texts, n) });
}

/**
 * A time as a row shows it: hours and minutes for today, the day and month before them otherwise, the year when it
 * is not this one. '' for a time that is not one. `now` is given by tests.
 */
export function timeText(texts, iso, now) {
  const d = new Date(typeof iso === 'string' || typeof iso === 'number' ? iso : NaN);
  if (Number.isNaN(d.getTime())) return '';
  const ref = now instanceof Date ? now : new Date();
  const sameDay = d.getFullYear() === ref.getFullYear() && d.getMonth() === ref.getMonth() && d.getDate() === ref.getDate();
  const opts = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  if (!sameDay) {
    opts.day = 'numeric';
    opts.month = 'short';
    if (d.getFullYear() !== ref.getFullYear()) opts.year = 'numeric';
  }
  try {
    return new Intl.DateTimeFormat(localeOf(texts), opts).format(d);
  } catch {
    return d.toISOString().slice(0, 16).replace('T', ' ');
  }
}

/** Names as one phrase in the reader's language ("Ana and Ben"). */
export function listText(texts, names) {
  const list = (Array.isArray(names) ? names : []).filter((n) => typeof n === 'string' && n).map((n) => Array.from(n).slice(0, 80).join('')).slice(0, 10);
  try {
    return new Intl.ListFormat(localeOf(texts), { style: 'long', type: 'conjunction' }).format(list);
  } catch {
    return list.join(', ');
  }
}

/**
 * The sentence for a refusal of the closed list (source.js CODES). Anything that is not one of them (a throw, no
 * answer, a code this version does not know) reads as "not connected": a part never shows a code, and never takes
 * a failure for an empty answer.
 */
export function refusalText(texts, refusal, limits) {
  const r = refusal && typeof refusal === 'object' ? refusal : {};
  const code = typeof r.code === 'string' && /^[a-z_]{1,32}$/.test(r.code) ? r.code : 'not_available';
  if (code === 'too_many' && typeof r.limit === 'string' && /^[a-z]{1,16}$/.test(r.limit) && typeof en[`limit.${r.limit}`] === 'string') {
    const max = limits && Number.isFinite(limits[r.limit]) ? limits[r.limit] : LIMITS[r.limit];
    return fmt(texts, `limit.${r.limit}`, { max: num(texts, max) });
  }
  if (code === 'mention_refused' && Array.isArray(r.who) && r.who.length) return fmt(texts, r.who.length === 1 ? 'refusal.mention_refused' : 'refusal.mention_refused_many', { names: listText(texts, r.who) });
  return typeof en[`refusal.${code}`] === 'string' ? fmt(texts, `refusal.${code}`) : fmt(texts, 'refusal.not_available');
}
