/**
 * Citation data layer — pure functions, no tiptap/DOM imports (unit-testable
 * cold). The document's bibliography is CSL-JSON in frontmatter `references`;
 * this module turns DOIs and Crossref search hits into CSL items, generates
 * stable cite keys, and merges imports Curvenote-style (same id → update in
 * place, so a re-exported .bib refreshes entries instead of duplicating).
 */

const CROSSREF = 'https://api.crossref.org';

/** Loose DOI detection — accepts bare DOIs and doi.org URLs. */
export function isDoi(s) {
  return /^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:)?10\.\d{4,9}\/\S+$/i.test(String(s || '').trim());
}

/** "https://doi.org/10.1/x" | "doi:10.1/x" | "10.1/x" → "10.1/x". */
export function normalizeDoi(s) {
  return String(s || '').trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '').replace(/^doi:/i, '');
}

// Crossref work types → CSL-JSON types (the rest pass through or default).
const TYPE_MAP = {
  'journal-article': 'article-journal',
  'proceedings-article': 'paper-conference',
  'book-chapter': 'chapter',
  'posted-content': 'article',
  'monograph': 'book',
  'edited-book': 'book',
  'reference-book': 'book',
  'dissertation': 'thesis',
  'report-component': 'report',
};

/** Crossref REST `message` (work) → CSL-JSON item (without id). */
export function crossrefToCsl(m) {
  if (!m) return null;
  const out = { type: TYPE_MAP[m.type] || m.type || 'article' };
  if (Array.isArray(m.title) && m.title[0]) out.title = String(m.title[0]).replace(/\s+/g, ' ').trim();
  if (Array.isArray(m.author) && m.author.length) {
    out.author = m.author.map((a) => {
      if (a.family || a.given) return { ...(a.family ? { family: a.family } : {}), ...(a.given ? { given: a.given } : {}) };
      return { literal: a.name || '' };
    });
  }
  const dp = (m.issued && m.issued['date-parts']) || (m['published-print'] && m['published-print']['date-parts'])
    || (m['published-online'] && m['published-online']['date-parts']);
  if (dp && dp[0] && dp[0][0]) out.issued = { 'date-parts': [dp[0].slice(0, 3)] };
  if (Array.isArray(m['container-title']) && m['container-title'][0]) out['container-title'] = m['container-title'][0];
  if (m.volume) out.volume = m.volume;
  if (m.issue) out.issue = m.issue;
  if (m.page) out.page = m.page;
  if (m.DOI) out.DOI = m.DOI;
  if (m.URL) out.URL = m.URL;
  if (m.publisher) out.publisher = m.publisher;
  return out;
}

/** "familyYYYY" key, deduped against existing ids with a/b/c… suffixes. */
export function genCiteKey(csl, existingIds) {
  const fam = (csl.author && csl.author[0] && (csl.author[0].family || csl.author[0].literal)) || 'ref';
  const year = (csl.issued && csl.issued['date-parts'] && csl.issued['date-parts'][0] && csl.issued['date-parts'][0][0]) || '';
  const base = (String(fam).toLowerCase().replace(/[^a-z0-9]/g, '') || 'ref') + year;
  const taken = new Set(existingIds || []);
  if (!taken.has(base)) return base;
  for (let i = 0; i < 26; i++) { const k = base + String.fromCharCode(97 + i); if (!taken.has(k)) return k; }
  let n = 2;
  while (taken.has(base + '-' + n)) n++;
  return base + '-' + n;
}

/** Merge imports: same id updates in place, new ids append. Pure. */
export function mergeRefs(existing, incoming) {
  const out = [...(existing || [])];
  for (const it of incoming || []) {
    if (!it || !it.id) continue;
    const i = out.findIndex((r) => r.id === it.id);
    if (i !== -1) out[i] = it; else out.push(it);
  }
  return out;
}

/** Substring search over id / authors / title / year. Empty query → all. */
export function searchRefs(refs, q) {
  const needle = String(q || '').trim().toLowerCase();
  if (!needle) return refs || [];
  const tokens = needle.split(/\s+/);
  return (refs || []).filter((r) => {
    const year = (r.issued && r.issued['date-parts'] && r.issued['date-parts'][0] && r.issued['date-parts'][0][0]) || '';
    const hay = [
      r.id, r.title, r['container-title'], year,
      ...(Array.isArray(r.author) ? r.author.map((a) => `${a.family || ''} ${a.given || ''} ${a.literal || ''}`) : []),
    ].join(' ').toLowerCase();
    return tokens.every((t) => hay.includes(t));
  });
}

/** DOI → CSL item (fetch injectable for tests). Throws on HTTP errors. */
export async function fetchDoi(doi, fetchFn) {
  const f = fetchFn || fetch;
  const resp = await f(`${CROSSREF}/works/${encodeURIComponent(normalizeDoi(doi))}`);
  if (!resp.ok) throw new Error(resp.status === 404 ? 'DOI not found' : 'Crossref error ' + resp.status);
  const json = await resp.json();
  return crossrefToCsl(json.message);
}

/** Bibliographic search → CSL items (≤ rows). Fetch injectable. */
export async function searchCrossref(q, fetchFn, rows = 8) {
  const f = fetchFn || fetch;
  const resp = await f(`${CROSSREF}/works?query.bibliographic=${encodeURIComponent(q)}&rows=${rows}`);
  if (!resp.ok) throw new Error('Crossref error ' + resp.status);
  const json = await resp.json();
  const items = (json.message && json.message.items) || [];
  return items.map(crossrefToCsl).filter(Boolean);
}
