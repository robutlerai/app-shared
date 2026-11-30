/**
 * marketing-kit.js — the CRM app's rendering + lint engine (workstream D3).
 *
 * A faithful JS port of the portal's pure marketing lib (lib/marketing/
 * blocks.ts + shell.ts + linter.ts and the pieces of lib/email/templates/
 * layout.ts the shell splices into), packaged as a shared widget module so the
 * app owns its own campaign surface end to end:
 *
 *   - the block editor lints and previews with THIS code in the iframe;
 *   - enqueue-time rendering happens client-side with THIS code, and the
 *     send fn validates the legal furniture is present before storing
 *     (the splice-throw pattern keeps the unsubscribe footer non-deletable
 *     by construction);
 *   - the portal's TS originals stay behind for transactional templates and
 *     the shelved desk fallback. If you fix a bug here, check whether the
 *     TS side needs the same fix, and vice versa.
 *
 * Rule packs are PLUGGABLE (the tenant-linter decision): structure, link
 * health, accessibility and deliverability ship for every tenant;
 * ROBUTLER_RULE_PACK carries OUR claim-ladder / terms / house-style rules and
 * is loaded by our instance only. A tenant supplies their own pack (or none).
 *
 * Import with a version pin and NEVER reuse a version number:
 *   import * as MK from './marketing-kit.js';
 */

// ── Escaping + URL guards (layout.ts pieces) ────────────────────────────────

export function escapeHtml(raw) {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Only http(s) links reach a recipient's mail client from here. */
export function safeUrl(raw) {
  const trimmed = String(raw ?? '').trim();
  if (/^https?:\/\//i.test(trimmed)) return escapeHtml(trimmed);
  return '#';
}

// ── Block schema ────────────────────────────────────────────────────────────

export const BLOCK_TYPES = ['heading', 'paragraph', 'button', 'divider', 'list', 'image'];

export const MERGE_FIELDS = {
  first_name: { description: 'First word of the display name.', fallback: 'there' },
  display_name: { description: 'The account display name.', fallback: 'there' },
  username: { description: 'The @username, without the @.', fallback: 'there' },
  app_count: { description: 'How many apps this person has published.', fallback: '0' },
  app_url: { description: 'Absolute link to the app home.', fallback: 'https://robutler.ai' },
  settings_url: { description: 'Where the recipient changes what mail they receive.', fallback: '' },
  unsubscribe_url: { description: 'One-click unsubscribe for this recipient.', fallback: '' },
};

export const MERGE_FIELD_NAMES = Object.keys(MERGE_FIELDS);

/**
 * Per-recipient merge SLOTS (same discipline as UNSUB_PLACEHOLDER): the
 * store-time render substitutes these markers instead of the fallbacks, and
 * the drain replaces them per recipient from the contact row. Alphanumeric
 * only, so they survive HTML escaping and attribute contexts unchanged.
 * Without this, `{{first_name}}` resolved to "there" ONCE at enqueue and
 * every recipient got the fallback.
 */
export const MERGE_SLOT_FIELDS = ['first_name', 'display_name', 'username', 'app_count'];
export function mergeSlot(name) { return `RBMRG0${name}0GRM`; }
export const MERGE_SLOTS = Object.fromEntries(MERGE_SLOT_FIELDS.map((n) => [n, mergeSlot(n)]));
export const MERGE_SLOT_RE = /RBMRG0([a-z0-9_]+)0GRM/g;

const MERGE_RE = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;

export function isMergeField(name) {
  return Object.prototype.hasOwnProperty.call(MERGE_FIELDS, name);
}

export function collectMergeFields(raw) {
  const out = [];
  for (const m of String(raw ?? '').matchAll(MERGE_RE)) out.push(m[1]);
  return out;
}

/** Substitute known fields; a known field with no value falls back to its default. */
export function resolveMergeFields(raw, values = {}) {
  return String(raw ?? '').replace(MERGE_RE, (whole, name) => {
    if (!isMergeField(name)) return whole;
    const supplied = values[name];
    if (typeof supplied === 'string' && supplied.length > 0) return supplied;
    return MERGE_FIELDS[name].fallback;
  });
}

// ── URL safety ──────────────────────────────────────────────────────────────

const BLOCKED_HOST_EXACT = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1']);
const BLOCKED_HOST_PATTERNS = [
  /^localhost$/i,
  /\.localhost$/i,
  /\.local$/i,
  /\.test$/i,
  /\.internal$/i,
  /^(staging|stage|dev|preview|test|qa)\./i,
  /^\d{1,3}(\.\d{1,3}){3}$/,
];

export function checkUrl(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return { ok: false, problem: 'empty' };
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, problem: 'unparseable' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, problem: 'scheme' };
  }
  const host = parsed.hostname.toLowerCase();
  if (BLOCKED_HOST_EXACT.has(host) || BLOCKED_HOST_PATTERNS.some((re) => re.test(host))) {
    return { ok: false, problem: 'blocked_host' };
  }
  if (parsed.protocol === 'http:') return { ok: false, problem: 'insecure' };
  return { ok: true, url: parsed.toString() };
}

export function isSendableUrl(raw) {
  return checkUrl(raw).ok;
}

export function urlProblemMessage(url, problem) {
  switch (problem) {
    case 'empty':
      return 'This link has no address.';
    case 'unparseable':
      return `"${url}" is not a usable web address.`;
    case 'scheme':
      return `"${url}" is not an http or https link.`;
    case 'blocked_host':
      return `"${url}" points at localhost or a staging host, which no recipient can open.`;
    case 'insecure':
      return `"${url}" is http. Campaign links must be https.`;
    default:
      return `"${url}" is not usable.`;
  }
}

// ── Restricted inline markdown ──────────────────────────────────────────────
// Parsing runs on the RAW string, before escaping; merge values substitute
// into token text AFTER parsing, so a display name with an asterisk cannot
// inject formatting and one with a bracket cannot inject a link.

export function parseInline(raw) {
  const source = String(raw ?? '');
  const re = /\[([^\]\n]+)\]\(([^)\s]+)\)|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*/g;
  const tokens = [];
  let last = 0;
  for (const m of source.matchAll(re)) {
    const at = m.index ?? 0;
    if (at > last) tokens.push({ kind: 'text', text: source.slice(last, at) });
    if (m[1] != null) tokens.push({ kind: 'link', text: m[1], url: m[2] });
    else if (m[3] != null) tokens.push({ kind: 'bold', text: m[3] });
    else if (m[4] != null) tokens.push({ kind: 'italic', text: m[4] });
    last = at + m[0].length;
  }
  if (last < source.length) tokens.push({ kind: 'text', text: source.slice(last) });
  return tokens;
}

export function collectInlineUrls(raw) {
  return parseInline(raw)
    .filter((t) => t.kind === 'link')
    .map((t) => t.url);
}

function plain(text, values) {
  return escapeHtml(resolveMergeFields(text, values));
}

function inlineHtml(raw, values) {
  return parseInline(raw)
    .map((t) => {
      switch (t.kind) {
        case 'bold':
          return `<strong>${plain(t.text, values)}</strong>`;
        case 'italic':
          return `<em>${plain(t.text, values)}</em>`;
        case 'link': {
          const url = resolveMergeFields(t.url, values);
          const href = isSendableUrl(url) ? safeUrl(url) : '#';
          return `<a href="${href}" style="color:inherit;text-decoration:underline;">${plain(t.text, values)}</a>`;
        }
        default:
          return plain(t.text, values);
      }
    })
    .join('');
}

function inlineText(raw, values) {
  return parseInline(raw)
    .map((t) => {
      const text = resolveMergeFields(t.text, values);
      if (t.kind !== 'link') return text;
      const url = resolveMergeFields(t.url, values);
      return `${text} (${url})`;
    })
    .join('');
}

// ── Validation ──────────────────────────────────────────────────────────────

const MERGEABLE_FIELDS_NOTE = `Known merge fields: ${MERGE_FIELD_NAMES.map((n) => `{{${n}}}`).join(', ')}.`;

function checkMergeFieldsInto(text, path, out) {
  for (const name of collectMergeFields(text)) {
    if (!isMergeField(name)) {
      out.push({ path, message: `Unknown merge field {{${name}}}. ${MERGEABLE_FIELDS_NOTE}` });
    }
  }
}

function checkInlineLinksInto(text, path, out) {
  for (const url of collectInlineUrls(text)) {
    if (/^\{\{\s*[a-zA-Z0-9_]+\s*\}\}$/.test(url.trim())) continue;
    const checked = checkUrl(url);
    if (!checked.ok) out.push({ path, message: urlProblemMessage(url, checked.problem) });
  }
}

/** Structural + safety validation: "can we render this at all". */
export function validateBlocks(blocks) {
  const out = [];
  if (!Array.isArray(blocks)) return [{ path: 'blocks', message: 'Blocks must be a list.' }];
  if (blocks.length === 0) return [{ path: 'blocks', message: 'A campaign needs at least one block.' }];

  blocks.forEach((raw, i) => {
    const path = `blocks.${i}`;
    if (!raw || typeof raw !== 'object') {
      out.push({ path, message: 'This block is not an object.' });
      return;
    }
    const block = raw;
    const type = block.type;
    if (typeof type !== 'string' || !BLOCK_TYPES.includes(type)) {
      out.push({
        path: `${path}.type`,
        message: `Unknown block type ${JSON.stringify(type)}. Allowed: ${BLOCK_TYPES.join(', ')}.`,
      });
      return;
    }

    switch (type) {
      case 'heading': {
        const text = block.text;
        if (typeof text !== 'string' || !text.trim()) {
          out.push({ path: `${path}.text`, message: 'A heading needs text.' });
          break;
        }
        if (block.level != null && block.level !== 2 && block.level !== 3) {
          out.push({ path: `${path}.level`, message: 'Heading level must be 2 or 3.' });
        }
        checkMergeFieldsInto(text, `${path}.text`, out);
        break;
      }
      case 'paragraph': {
        const text = block.text;
        if (typeof text !== 'string' || !text.trim()) {
          out.push({ path: `${path}.text`, message: 'A paragraph needs text.' });
          break;
        }
        checkMergeFieldsInto(text, `${path}.text`, out);
        checkInlineLinksInto(text, `${path}.text`, out);
        break;
      }
      case 'button': {
        const label = block.label;
        if (typeof label !== 'string' || !label.trim()) {
          out.push({ path: `${path}.label`, message: 'A button needs a label.' });
        } else {
          checkMergeFieldsInto(label, `${path}.label`, out);
        }
        const url = typeof block.url === 'string' ? block.url : '';
        const checked = checkUrl(resolveMergeFields(url, {}));
        if (!checked.ok) out.push({ path: `${path}.url`, message: urlProblemMessage(url, checked.problem) });
        break;
      }
      case 'divider':
        break;
      case 'list': {
        const items = block.items;
        if (!Array.isArray(items) || items.length === 0) {
          out.push({ path: `${path}.items`, message: 'A list needs at least one item.' });
          break;
        }
        items.forEach((item, j) => {
          if (typeof item !== 'string' || !item.trim()) {
            out.push({ path: `${path}.items.${j}`, message: 'A list item needs text.' });
            return;
          }
          checkMergeFieldsInto(item, `${path}.items.${j}`, out);
          checkInlineLinksInto(item, `${path}.items.${j}`, out);
        });
        break;
      }
      case 'image': {
        const alt = block.alt;
        if (typeof alt !== 'string' || !alt.trim()) {
          out.push({
            path: `${path}.alt`,
            message:
              'Every image needs alt text. Most clients block images by default, so the alt text is the message.',
          });
        }
        const url = typeof block.url === 'string' ? block.url : '';
        const checked = checkUrl(url);
        if (!checked.ok) out.push({ path: `${path}.url`, message: urlProblemMessage(url, checked.problem) });
        if (block.href != null) {
          const hrefChecked = checkUrl(String(block.href));
          if (!hrefChecked.ok) {
            out.push({ path: `${path}.href`, message: urlProblemMessage(String(block.href), hrefChecked.problem) });
          }
        }
        break;
      }
      default:
        break;
    }
  });

  return out;
}

export function isBlockList(blocks) {
  return validateBlocks(blocks).length === 0;
}

export function asBlockList(blocks) {
  return Array.isArray(blocks) ? blocks : [];
}

// ── Rendering: blocks ───────────────────────────────────────────────────────

const TEXT_STYLE = 'margin:0 0 14px;font-size:15px;line-height:23px;';

/* Per-block styling, mirroring lib/marketing/blocks.ts. Everything author-
   supplied is sanitized here because it is interpolated into a style attribute
   of mail we send on someone's behalf. */
const HEX_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const hex = (v, fallback) => (typeof v === 'string' && HEX_RE.test(v.trim()) ? v.trim() : fallback);
const num = (v, min, max, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
};
const align = (v) => (v === 'center' || v === 'right' ? v : 'left');
const box = (st, mt, mb) => `margin:${num(st && st.mt, 0, 64, mt)}px 0 ${num(st && st.mb, 0, 64, mb)}px;`;
const styleOf = (block) => (block && block.st && typeof block.st === 'object' ? block.st : {});
const MUTED_BORDER = '#e4e4e7';

/** Blocks to HTML - the BODY only; the shell owns the frame + legal footer. */
export function renderBlocksHtml(blocks, values = {}) {
  return asBlockList(blocks)
    .map((block, index) => {
      switch (block.type) {
        case 'heading': {
          const stH = styleOf(block);
          const size = num(stH.size, 11, 44, block.level === 3 ? 15 : 17);
          const line = Math.round(size * 1.45);
          const colourH = hex(stH.fg, null);
          return `<p class="em-text" style="${box(stH, 18, 10)}font-size:${size}px;line-height:${line}px;font-weight:${num(stH.weight, 400, 800, 600)};text-align:${align(stH.align)};${colourH ? `color:${colourH};` : ''}">${inlineHtml(block.text, values)}</p>`;
        }
        case 'paragraph': {
          const stP = styleOf(block);
          if (!Object.keys(stP).length) return `<p class="em-text" style="${TEXT_STYLE}">${inlineHtml(block.text, values)}</p>`;
          const sizeP = num(stP.size, 11, 32, 15);
          const colourP = hex(stP.fg, null);
          return `<p class="em-text" style="${box(stP, 0, 14)}font-size:${sizeP}px;line-height:${Math.round(sizeP * 1.55)}px;font-weight:${num(stP.weight, 400, 800, 400)};text-align:${align(stP.align)};${colourP ? `color:${colourP};` : ''}">${inlineHtml(block.text, values)}</p>`;
        }
        case 'button': {
          const url = resolveMergeFields(block.url ?? '', values);
          const href = isSendableUrl(url) ? safeUrl(url) : '#';
          const stB = styleOf(block);
          const bg = hex(stB.bg, '#18181b');
          const fg = hex(stB.fg, '#ffffff');
          const bd = hex(stB.border, null);
          const radius = num(stB.radius, 0, 28, 8);
          const padX = num(stB.padX, 6, 48, 20);
          const padY = num(stB.padY, 4, 32, 11);
          const bgImg = typeof stB.bgImage === 'string' && isSendableUrl(stB.bgImage)
            ? `background-image:url(${safeUrl(stB.bgImage)});background-size:cover;background-position:center;`
            : '';
          const cell = `background-color:${bg};${bgImg}border-radius:${radius}px;${bd ? `border:1px solid ${bd};` : ''}`;
          return `<div style="${box(stB, 20, 8)}text-align:${align(stB.align)};">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="display:inline-table;">
        <tbody><tr><td class="em-cta" style="${cell}">
          <a class="em-cta" href="${href}" style="display:inline-block;padding:${padY}px ${padX}px;font-size:${num(stB.size, 11, 22, 14)}px;font-weight:${num(stB.weight, 400, 800, 600)};line-height:20px;color:${fg};text-decoration:none;border-radius:${radius}px;">${plain(block.label, values)}</a>
        </td></tr></tbody>
      </table></div>`;
        }
        case 'divider': {
          const stD = styleOf(block);
          return `<hr class="em-rule" style="border:0;border-top:1px solid ${hex(stD.fg, MUTED_BORDER)};${box(stD, 20, 20)}" />`;
        }
        case 'list': {
          const tag = block.ordered ? 'ol' : 'ul';
          const items = (block.items ?? [])
            .map((item) => `<li style="margin:0 0 6px;">${inlineHtml(item, values)}</li>`)
            .join('');
          return `<${tag} class="em-text" style="margin:0 0 14px;padding-left:20px;font-size:15px;line-height:23px;">${items}</${tag}>`;
        }
        case 'image': {
          const src = isSendableUrl(block.url) ? safeUrl(block.url) : '';
          if (!src) return '';
          /* Mirrors lib/marketing/blocks.ts: `full` escapes the card's 32px
             padding for an edge-to-edge banner, `inset` is the default. */
          const fit = block.fit === 'full' || block.fit === 'natural' ? block.fit : 'inset';
          const capped = Number.isFinite(block.width) && block.width > 0 ? Math.floor(block.width) : null;
          const boxWidth = fit === 'full' ? 600 : 536;
          const width = fit === 'natural' && capped
            ? ` width="${capped}"`
            : ` width="${capped ? Math.min(boxWidth, capped) : boxWidth}"`;
          /* Edge to edge means EDGE: escape the card's 32px sides, and when the
             picture is FIRST, its 26px top padding too, so the banner meets the
             top of the card and takes the card's own top corners. */
          const stI = styleOf(block);
          const first = index === 0;
          const rounded = fit === 'full'
            ? (first ? 'border-radius:12px 12px 0 0;' : '')
            : `border-radius:${num(stI.radius, 0, 28, 8)}px;`;
          const img = `<img src="${src}" alt="${escapeHtml(resolveMergeFields(block.alt ?? '', values))}"${width} style="display:${fit === 'full' ? 'block' : 'inline-block'};max-width:100%;height:auto;${rounded}" />`;
          const linked =
            block.href && isSendableUrl(block.href) ? `<a href="${safeUrl(block.href)}">${img}</a>` : img;
          if (fit === 'full') {
            // See lib/marketing/blocks.ts: a row of its own, because Gmail
            // strips the negative margin the old version relied on.
            const top = first ? '' : `padding-top:${num(stI.mt, 0, 64, 0)}px;`;
            return `</td></tr>
      <tr><td class="em-bleed" style="padding:0;line-height:0;font-size:0;${top}">${linked}</td></tr>
      <tr><td class="em-pad" style="padding:${num(stI.mb, 0, 64, 16)}px 32px 26px;">`;
          }
          return `<div style="${box(stI, 0, 16)}text-align:${align(stI.align)};">${linked}</div>`;
        }
        default:
          return '';
      }
    })
    .filter(Boolean)
    .join('\n');
}

/** Blocks to plaintext - hand-shaped, links written out in full. */
export function renderBlocksText(blocks, values = {}) {
  const lines = [];
  for (const block of asBlockList(blocks)) {
    switch (block.type) {
      case 'heading':
      case 'paragraph':
        lines.push(inlineText(block.text, values), '');
        break;
      case 'button': {
        const url = resolveMergeFields(block.url ?? '', values);
        lines.push(`${resolveMergeFields(block.label ?? '', values)}: ${url}`, '');
        break;
      }
      case 'divider':
        lines.push('---', '');
        break;
      case 'list': {
        (block.items ?? []).forEach((item, i) => {
          const bullet = block.ordered ? `${i + 1}.` : '-';
          lines.push(`${bullet} ${inlineText(item, values)}`);
        });
        lines.push('');
        break;
      }
      case 'image': {
        const alt = resolveMergeFields(block.alt ?? '', values);
        lines.push(`[image: ${alt}]`, '');
        break;
      }
      default:
        break;
    }
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function textLength(blocks) {
  return renderBlocksText(blocks).replace(/\s+/g, ' ').trim().length;
}

export function imageCount(blocks) {
  return asBlockList(blocks).filter((b) => b?.type === 'image').length;
}

// ── The trusted shell (layout.ts frame + shell.ts splice) ───────────────────

export const WORDMARK = 'Robutler';

const LIGHT = {
  pageBg: '#f6f6f7',
  cardBg: '#ffffff',
  text: '#18181b',
  muted: '#6b7280',
  border: '#e4e4e7',
  accent: '#18181b',
  accentText: '#ffffff',
};
const DARK = {
  pageBg: '#0b0b0c',
  cardBg: '#141416',
  text: '#ededed',
  muted: '#9ca3af',
  border: '#2a2a2e',
  accent: '#ededed',
  accentText: '#111111',
};
const FONT_STACK =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

function styleBlock() {
  return `
    :root { color-scheme: light dark; supported-color-schemes: light dark; }
    body { margin: 0; padding: 0; width: 100% !important; background: ${LIGHT.pageBg}; }
    a { color: inherit; }
    .em-page { background: ${LIGHT.pageBg}; }
    .em-card { background: ${LIGHT.cardBg}; border-color: ${LIGHT.border}; }
    .em-text { color: ${LIGHT.text}; }
    .em-muted { color: ${LIGHT.muted}; }
    .em-rule { border-color: ${LIGHT.border}; }
    /* Transactional buttons only: a campaign button carries em-cta and its
       author's own colour, which this !important would otherwise erase. */
    .em-btn { background: ${LIGHT.accent} !important; color: ${LIGHT.accentText} !important; }
    @media (prefers-color-scheme: dark) {
      body { background: ${DARK.pageBg} !important; }
      .em-page { background: ${DARK.pageBg} !important; }
      .em-card { background: ${DARK.cardBg} !important; border-color: ${DARK.border} !important; }
      .em-text { color: ${DARK.text} !important; }
      .em-muted { color: ${DARK.muted} !important; }
      .em-rule { border-color: ${DARK.border} !important; }
      .em-btn { background: ${DARK.accent} !important; color: ${DARK.accentText} !important; }
    }
    @media only screen and (max-width: 620px) {
      .em-card { width: 100% !important; border-radius: 0 !important; }
      .em-pad { padding-left: 20px !important; padding-right: 20px !important; }
      /* The card loses its corners at this width, so the banner in its own
         full-width row loses them too. */
      .em-bleed img { border-radius: 0 !important; }
    }
  `.trim();
}

function renderLayout(input) {
  const paragraphs = (input.paragraphs ?? [])
    .map(
      (p) =>
        `<p class="em-text" style="margin:0 0 14px;font-size:15px;line-height:23px;">${escapeHtml(p)}</p>`,
    )
    .join('');
  const settingsNote = input.settingsNote ? ` ${escapeHtml(input.settingsNote)}` : '';

  return `<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light dark" />
    <meta name="supported-color-schemes" content="light dark" />
    <title>${escapeHtml(input.summary)}</title>
    <style>${styleBlock()}</style>
  </head>
  <body class="em-page" style="margin:0;padding:0;background:${LIGHT.pageBg};font-family:${FONT_STACK};">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(input.summary)}</div>
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" class="em-page" style="background:${LIGHT.pageBg};width:100%;">
      <tbody>
        <tr>
          <td align="center" style="padding:28px 12px;">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" class="em-card" style="width:600px;max-width:600px;background:${LIGHT.cardBg};border:1px solid ${LIGHT.border};border-radius:12px;">
              <tbody>
                ${input.bareBody ? '' : `<tr>
                  <td class="em-pad" style="padding:26px 32px 0;">
                    <div class="em-text" style="font-size:15px;font-weight:700;letter-spacing:-0.01em;">${WORDMARK}</div>
                  </td>
                </tr>`}
                <tr>
                  <td class="em-pad" style="${input.flushTop ? 'padding:0;line-height:0;font-size:0;' : `padding:${input.bareBody ? '26px' : '14px'} 32px 26px;`}">
                    ${input.bareBody ? '' : `<p class="em-text" style="margin:0 0 14px;font-size:17px;line-height:25px;font-weight:600;">${escapeHtml(input.summary)}</p>`}
                    ${paragraphs}
                  </td>
                </tr>
                <tr>
                  <td class="em-pad em-rule" style="padding:18px 32px 24px;border-top:1px solid ${LIGHT.border};">
                    <p class="em-muted" style="margin:0 0 6px;font-size:12px;line-height:18px;">${escapeHtml(input.why)}</p>
                    <p class="em-muted" style="margin:0;font-size:12px;line-height:18px;">
                      <a class="em-muted" href="${safeUrl(input.settingsUrl)}" style="color:${LIGHT.muted};text-decoration:underline;">Email settings</a>.${settingsNote}
                    </p>
                  </td>
                </tr>
              </tbody>
            </table>
          </td>
        </tr>
      </tbody>
    </table>
  </body>
</html>`;
}

function renderTextLayout(input) {
  const lines = input.bareBody ? [] : [WORDMARK, '', input.summary, ''];
  for (const p of input.paragraphs ?? []) lines.push(p, '');
  lines.push('---', input.why, `Email settings: ${input.settingsUrl}`);
  if (input.settingsNote) lines.push(input.settingsNote);
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

/** Alphanumeric so HTML escaping is a no-op on them. */
const BODY_SLOT = 'RBMARKETINGBODYSLOT0';
const FOOTER_SLOT = 'RBMARKETINGFOOTERSLOT0';

export const MARKETING_WHY =
  'You received this because you have a Robutler account and have not opted out of product news.';

function spliceSlot(source, slot, replacement, what) {
  const wrapped = new RegExp(`<p[^>]*>\\s*${slot}\\s*</p>`);
  if (wrapped.test(source)) return source.replace(wrapped, replacement);
  if (source.includes(slot)) return source.split(slot).join(replacement);
  // THE GUARD: never silently ship a campaign without its legal footer.
  throw new Error(
    `Marketing shell lost its ${what} slot; fix marketing-kit.js before sending anything.`,
  );
}

function footerHtml(unsubscribeUrl, postalAddress) {
  const link = safeUrl(unsubscribeUrl);
  return (
    `<br /><a class="em-muted" href="${link}" style="color:inherit;text-decoration:underline;">Unsubscribe from product news</a>.` +
    `<br />${escapeHtml(postalAddress)}`
  );
}

function footerText(unsubscribeUrl, postalAddress) {
  return `Unsubscribe from product news: ${unsubscribeUrl}\n${postalAddress}`;
}

/**
 * Render one campaign for one recipient. Pure: same inputs, same bytes.
 * `unsubscribeUrl` may be a per-recipient URL or the enqueue-time placeholder
 * (see UNSUB_PLACEHOLDER) that the drain substitutes per recipient.
 */
export function renderCampaign(input) {
  const merge = {
    app_url: input.appUrl ?? 'https://robutler.ai',
    settings_url: input.settingsUrl ?? '',
    unsubscribe_url: input.unsubscribeUrl,
    ...(input.merge ?? {}),
  };

  const subject = resolveMergeFields(input.subject ?? '', merge).trim();
  const summary = resolveMergeFields((input.preheader ?? '').trim() || subject, merge);

  const firstBlock = (input.blocks || [])[0];
  const layoutInput = {
    // See lib/marketing/shell.ts: a campaign owns everything above its body.
    bareBody: true,
    flushTop: !!(firstBlock && firstBlock.type === 'image' && firstBlock.fit === 'full'),
    summary,
    paragraphs: [BODY_SLOT],
    why: input.why ?? MARKETING_WHY,
    settingsUrl: input.settingsUrl ?? '',
    settingsNote: FOOTER_SLOT,
  };

  const html = spliceSlot(
    spliceSlot(renderLayout(layoutInput), BODY_SLOT, renderBlocksHtml(input.blocks, merge), 'body'),
    FOOTER_SLOT,
    footerHtml(input.unsubscribeUrl, input.postalAddress),
    'footer',
  );

  const text = spliceSlot(
    spliceSlot(renderTextLayout(layoutInput), BODY_SLOT, renderBlocksText(input.blocks, merge), 'body'),
    FOOTER_SLOT,
    footerText(input.unsubscribeUrl, input.postalAddress),
    'footer',
  );

  return { subject, html, text };
}

/**
 * Enqueue-time rendering (plan D5c): render ONCE per version with this
 * placeholder as the unsubscribe URL; the drain substitutes the per-recipient
 * u2 URL by plain string replacement. Alphanumeric, unguessable-shaped, and
 * checked by the send fn: content WITHOUT the placeholder (or with a leftover
 * one after substitution) never ships.
 */
export const UNSUB_PLACEHOLDER = 'https://robutler.ai/u/RBUNSUBTOKENSLOT0';

export const PREVIEW_UNSUBSCRIBE_URL = 'https://robutler.ai/unsubscribe?preview=1';

export function renderCampaignPreview(input) {
  return renderCampaign({
    subject: input.subject,
    preheader: input.preheader,
    blocks: input.blocks,
    merge: {
      first_name: 'Ada',
      display_name: 'Ada Lovelace',
      username: 'ada',
      app_count: '3',
      ...(input.merge ?? {}),
    },
    unsubscribeUrl: PREVIEW_UNSUBSCRIBE_URL,
    postalAddress: input.postalAddress ?? 'Postal address not configured.',
    settingsUrl: input.settingsUrl,
    appUrl: input.appUrl,
    why: input.why,
  });
}

// ── The linter ──────────────────────────────────────────────────────────────

/**
 * ROBUTLER_RULE_PACK: our claim ladder, terms alignment and house style.
 * Loaded by OUR instance; a tenant runs the core rules plus their own pack.
 * A pack is [{ id, category, re, message, cashoutClosedOnly? }].
 */
export const ROBUTLER_RULE_PACK = {
  blocking: [
    // Claim safety (FTC section 5 exposure - all blocking).
    { id: 'claim.creators-cashing-out', category: 'claim_safety', re: /\bcreators?\s+(are\s+)?(already\s+)?(cashing\s+out|getting\s+paid|earning\s+(real\s+)?(money|cash))/i, message: 'Not true yet. Credits accrue and cash-out opens on a date we publish. "We funded creators through the Creator Fund" is true and usable.' },
    { id: 'claim.robutler-pays', category: 'claim_safety', re: /\brobutler\s+pays\b/i, message: 'The claim ladder puts "Robutler pays the people who make it" in the never-in-present-tense rung until money has actually moved.' },
    { id: 'claim.get-paid-today', category: 'claim_safety', re: /\b(get|getting)\s+paid\s+(today|now|this\s+week)\b/i, message: 'A present-tense earnings claim the ledger cannot back.' },
    { id: 'claim.we-will-pay-you', category: 'claim_safety', re: /\bwe'?(ll|\s+will)\s+pay\s+you\b/i, message: 'That is an offer, and from us it can bind. Grants are discretionary.' },
    { id: 'claim.earnings-amount', category: 'claim_safety', re: /\byou'?(ll|\s+will)\s+(make|earn)\s+\$?\d/i, message: 'No earnings promises, ever. Many creators will earn nothing, and saying otherwise is an earnings claim.' },
    { id: 'claim.amount-per-period', category: 'claim_safety', re: /\$\s?[\d,]+(\.\d+)?\s*(\+|plus)?\s*(a|per|\/)\s*(month|week|day|year)\b/i, message: 'A guaranteed-amount earnings claim. Remove the figure or attribute it to a named creator after the fact.' },
    { id: 'claim.guaranteed', category: 'claim_safety', re: /\bguarantee(d|s)?\b/i, message: 'The playbook bans "guaranteed" outright. Grants are discretionary.' },
    { id: 'claim.definitely', category: 'claim_safety', re: /\byou'?(ll|\s+will)\s+definitely\b/i, message: 'Banned phrasing. Nothing about earnings is definite.' },
    { id: 'claim.everyone-gets', category: 'claim_safety', re: /\beveryone\s+who\s+(builds|publishes|joins|remixes)\s+(gets|earns|receives)\b/i, message: 'Banned phrasing. Grants are discretionary and earnings are not universal.' },
    { id: 'claim.risk-free', category: 'claim_safety', re: /\brisk[-\s]?free\b/i, message: 'Guaranteed-income language. Remove it.' },
    { id: 'claim.passive-income', category: 'claim_safety', re: /\bpassive\s+income\b/i, message: 'An earnings claim we cannot back, and a phrase that reads as a scam signal.' },
    { id: 'claim.make-money', category: 'claim_safety', re: /\bmake\s+money\s+(fast|online|from|with)\b/i, message: 'An earnings claim and a spam-filter magnet at the same time.' },
    { id: 'claim.pay-to-post', category: 'claim_safety', re: /\bpay\s+you\s+to\s+(post|tweet|write|share)\b/i, message: 'That is sponsorship. It needs a different agreement and mandatory disclosure. Escalate.' },
    // Terms alignment.
    { id: 'terms.money-moves', category: 'terms_alignment', re: /\b(cash(ing)?\s+out|cash[-\s]?out|withdraw(al|als|ing|n)?)\b/i, message: 'Cash-out is not open yet, so nothing may say money moves. Credits accrue; the cash-out date is published separately.', cashoutClosedOnly: true },
    { id: 'terms.real-money', category: 'terms_alignment', re: /\b(real\s+money|paid\s+out|payouts?)\b/i, message: 'Cash-out is not open yet, so a payout claim is not true at utterance time.', cashoutClosedOnly: true },
    { id: 'terms.open-source', category: 'terms_alignment', re: /\bopen[-\s]source\b/i, message: 'House rule: we say "open code", not "open source". The licence is source-available.' },
    { id: 'terms.live-network', category: 'terms_alignment', re: /\b(web\s+of\s+agents\s+is\s+(a\s+)?live|live\s+network\s+of\s+agents)\b/i, message: 'The infrastructure is live, the volume is not. Do not describe the Web of Agents as a live network yet.' },
    { id: 'terms.clone', category: 'terms_alignment', re: /\b(clone|knock[-\s]?off|rip[-\s]?off)\s+of\b|\b(minecraft|fortnite|among\s+us|wordle|tetris|doom|mario|pok[eé]mon|roblox|valorant|overwatch)\s+(clone|killer)\b/i, message: 'Never name a game as a clone of an existing hit. Describe what it does instead.' },
    // House style.
    { id: 'style.em-dash', category: 'style', re: /[—–]/, message: 'House style has zero em-dashes and en-dashes. Use a comma, a colon, or a full stop.' },
    { id: 'style.emoji', category: 'style', re: /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{1F1E6}-\u{1F1FF}]/u, message: 'House style has no emoji in user-facing copy.' },
    { id: 'style.internal-jargon', category: 'style', re: /\b(attribution_payout|widgetType|widget_dev_token|content_link(s)?|workspace_item(s)?|nanocents|Y\.Doc|CRDT|pgTable|subagent|idempotency)\b/i, message: 'Internal jargon. Recipients do not share our vocabulary; say it in plain language.' },
    { id: 'style.widget-word', category: 'style', re: /\bwidgets?\b/i, message: 'User-facing copy says "apps". "Widget" is SDK vocabulary and never appears in a message to a person.' },
  ],
  warnings: [
    { id: 'surface.creator-economy', category: 'deliverability', re: /\bcreator\s+economy\b/i, message: 'Category words are on the never list for user surfaces. Say what the product does.' },
    { id: 'surface.youtube-of-software', category: 'deliverability', re: /\byoutube\s+of\s+software\b/i, message: 'The YouTube analogy belongs in a founder quote to press, never on a user surface.' },
  ],
};

/** Core deliverability warnings every tenant gets. */
const SPAM_PHRASES = [
  { id: 'spam.act-now', category: 'deliverability', re: /\bact\s+now\b/i, message: 'Classic spam-trigger phrase.' },
  { id: 'spam.limited-time', category: 'deliverability', re: /\blimited\s+time\b/i, message: 'Classic spam-trigger phrase.' },
  { id: 'spam.free-money', category: 'deliverability', re: /\bfree\s+money\b/i, message: 'Classic spam-trigger phrase.' },
  { id: 'spam.no-obligation', category: 'deliverability', re: /\bno\s+obligation\b/i, message: 'Classic spam-trigger phrase.' },
  { id: 'spam.congratulations', category: 'deliverability', re: /\bcongratulations?\b/i, message: 'Reads as a prize notification to spam filters.' },
  { id: 'spam.winner', category: 'deliverability', re: /\byou'?re\s+a\s+winner\b/i, message: 'Reads as a prize notification to spam filters.' },
  { id: 'spam.urgent', category: 'deliverability', re: /\burgent\b/i, message: 'Urgency words hurt deliverability and rarely help a product announcement.' },
  { id: 'spam.buy-now', category: 'deliverability', re: /\b(buy|order)\s+now\b/i, message: 'Classic spam-trigger phrase.' },
  { id: 'spam.dont-miss', category: 'deliverability', re: /\bdon'?t\s+miss\s+out\b/i, message: 'Classic spam-trigger phrase.' },
  { id: 'spam.100-free', category: 'deliverability', re: /\b100%\s+free\b/i, message: 'Classic spam-trigger phrase.' },
];

const BARE_LINK_TEXT = /^(click here|here|this link|link|read more|more|click)$/i;

/** Every authored string in a campaign, with the path the UI needs. */
export function collectAuthoredText(input) {
  const out = [
    { path: 'subject', text: input.subject ?? '' },
    { path: 'preheader', text: input.preheader ?? '' },
  ];
  asBlockList(input.blocks).forEach((block, i) => {
    if (!block || typeof block !== 'object') return;
    const path = `blocks.${i}`;
    switch (block.type) {
      case 'heading':
      case 'paragraph':
        out.push({ path: `${path}.text`, text: block.text ?? '' });
        break;
      case 'button':
        out.push({ path: `${path}.label`, text: block.label ?? '' });
        break;
      case 'list':
        (block.items ?? []).forEach((item, j) => out.push({ path: `${path}.items.${j}`, text: item ?? '' }));
        break;
      case 'image':
        out.push({ path: `${path}.alt`, text: block.alt ?? '' });
        break;
      default:
        break;
    }
  });
  return out.filter((s) => typeof s.text === 'string' && s.text.length > 0);
}

function applyPhraseRules(strings, rules, severity, ctx) {
  const out = [];
  for (const rule of rules) {
    if (rule.cashoutClosedOnly && ctx.cashoutOpen) continue;
    for (const s of strings) {
      const m = rule.re.exec(s.text);
      if (!m) continue;
      out.push({ rule: rule.id, category: rule.category, severity, message: rule.message, path: s.path, match: m[0] });
    }
  }
  return out;
}

const SUBJECT_MAX = 60;
const THIN_TEXT_CHARS = 200;
const IMAGE_HEAVY_TEXT_CHARS = 120;

/**
 * Lint a campaign. `ctx`: { cashoutOpen?, rulePack? } - rulePack defaults to
 * NONE (the tenant-neutral core); our instance passes ROBUTLER_RULE_PACK.
 * Blocking findings prevent SENDING, not saving.
 */
export function lintCampaign(input, ctx = {}) {
  const blocking = [];
  const warnings = [];
  const strings = collectAuthoredText(input);
  const blocks = asBlockList(input.blocks);
  const pack = ctx.rulePack ?? null;

  // Structure first: a campaign that will not render cannot be lint-clean.
  for (const problem of validateBlocks(input.blocks)) {
    blocking.push({
      rule: 'structure.invalid',
      category: problem.path.endsWith('.alt') ? 'accessibility' : 'structure',
      severity: 'blocking',
      message: problem.message,
      path: problem.path,
    });
  }

  if (!input.subject || !input.subject.trim()) {
    blocking.push({
      rule: 'structure.subject-missing',
      category: 'structure',
      severity: 'blocking',
      message: 'A campaign needs a subject line.',
      path: 'subject',
    });
  }

  if (pack) {
    blocking.push(...applyPhraseRules(strings, pack.blocking ?? [], 'blocking', ctx));
    warnings.push(...applyPhraseRules(strings, pack.warnings ?? [], 'warning', ctx));
  }

  // Accessibility: descriptive link text (core, every tenant).
  blocks.forEach((block, i) => {
    if (!block || typeof block !== 'object') return;
    if (block.type === 'button' && BARE_LINK_TEXT.test((block.label ?? '').trim())) {
      blocking.push({
        rule: 'a11y.bare-link-text',
        category: 'accessibility',
        severity: 'blocking',
        message: 'Say where the link goes. "Click here" is unusable with a screen reader.',
        path: `blocks.${i}.label`,
        match: block.label,
      });
    }
    const inlineSources =
      block.type === 'paragraph'
        ? [{ path: `blocks.${i}.text`, text: block.text ?? '' }]
        : block.type === 'list'
          ? (block.items ?? []).map((item, j) => ({ path: `blocks.${i}.items.${j}`, text: item ?? '' }))
          : [];
    for (const src of inlineSources) {
      for (const m of src.text.matchAll(/\[([^\]\n]+)\]\(([^)\s]+)\)/g)) {
        if (BARE_LINK_TEXT.test(m[1].trim())) {
          blocking.push({
            rule: 'a11y.bare-link-text',
            category: 'accessibility',
            severity: 'blocking',
            message: 'Say where the link goes. "Click here" is unusable with a screen reader.',
            path: src.path,
            match: m[1],
          });
        }
      }
    }
  });

  // Link health (core, every tenant). Shape only - pure function.
  const seenLinks = [];
  blocks.forEach((block, i) => {
    if (!block || typeof block !== 'object') return;
    if (block.type === 'button' && block.url) seenLinks.push({ path: `blocks.${i}.url`, url: block.url });
    if (block.type === 'image') {
      if (block.url) seenLinks.push({ path: `blocks.${i}.url`, url: block.url });
      if (block.href) seenLinks.push({ path: `blocks.${i}.href`, url: block.href });
    }
    if (block.type === 'paragraph') {
      for (const url of collectInlineUrls(block.text ?? '')) seenLinks.push({ path: `blocks.${i}.text`, url });
    }
    if (block.type === 'list') {
      (block.items ?? []).forEach((item, j) => {
        for (const url of collectInlineUrls(item ?? '')) seenLinks.push({ path: `blocks.${i}.items.${j}`, url });
      });
    }
  });
  for (const link of seenLinks) {
    if (/^\{\{\s*[a-zA-Z0-9_]+\s*\}\}$/.test(link.url.trim())) continue;
    const checked = checkUrl(link.url);
    if (checked.ok) continue;
    blocking.push({
      rule: 'link.unsafe',
      category: 'link_health',
      severity: 'blocking',
      message: urlProblemMessage(link.url, checked.problem),
      path: link.path,
      match: link.url,
    });
  }

  // Deliverability warnings (core, every tenant).
  warnings.push(...applyPhraseRules(strings, SPAM_PHRASES, 'warning', ctx));

  const subject = (input.subject ?? '').trim();
  if (subject.length > SUBJECT_MAX) {
    warnings.push({
      rule: 'deliverability.subject-length',
      category: 'deliverability',
      severity: 'warning',
      message: `Subject is ${subject.length} characters. Most inboxes cut it around ${SUBJECT_MAX}.`,
      path: 'subject',
    });
  }
  const letters = subject.replace(/[^A-Za-z]/g, '');
  if (letters.length >= 6 && letters === letters.toUpperCase()) {
    warnings.push({
      rule: 'deliverability.subject-caps',
      category: 'deliverability',
      severity: 'warning',
      message: 'An all-caps subject reads as shouting and is a spam signal.',
      path: 'subject',
    });
  }
  if (/[!?]{2,}|!.*!/.test(subject)) {
    warnings.push({
      rule: 'deliverability.subject-punctuation',
      category: 'deliverability',
      severity: 'warning',
      message: 'Excessive punctuation in the subject is a spam signal.',
      path: 'subject',
    });
  }
  if (!(input.preheader ?? '').trim()) {
    warnings.push({
      rule: 'deliverability.preheader-missing',
      category: 'deliverability',
      severity: 'warning',
      message: 'No preheader. The inbox will show the first line of the body instead.',
      path: 'preheader',
    });
  }

  const bodyChars = textLength(blocks);
  if (bodyChars > 0 && bodyChars < THIN_TEXT_CHARS) {
    warnings.push({
      rule: 'deliverability.thin-text',
      category: 'deliverability',
      severity: 'warning',
      message: `The plaintext alternative is ${bodyChars} characters. Thin text with images is a spam signal.`,
      path: 'blocks',
    });
  }
  if (imageCount(blocks) > 0 && bodyChars < IMAGE_HEAVY_TEXT_CHARS) {
    warnings.push({
      rule: 'deliverability.image-heavy',
      category: 'deliverability',
      severity: 'warning',
      message: 'Image-heavy with little text. Most clients block images by default, so this arrives blank.',
      path: 'blocks',
    });
  }

  return { blocking: dedupe(blocking), warnings: dedupe(warnings) };
}

function dedupe(findings) {
  const seen = new Set();
  const out = [];
  for (const f of findings) {
    const key = `${f.rule}|${f.path}|${f.match ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(f);
  }
  return out;
}

/** The one question the send path asks. */
export function canSend(result) {
  return result.blocking.length === 0;
}
