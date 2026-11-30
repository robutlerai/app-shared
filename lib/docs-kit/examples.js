/**
 * Template EXAMPLE documents — the short chapter a template loads to show
 * what it can do ("Load example" in the Document panel and the shelf card
 * menu). Kept out of typst.js so a template entry stays a table of keys, and
 * import-free so the golden harness stays deterministic.
 *
 * The artwork is inline SVG: a data URI travels inside the markdown, so the
 * example is one self-contained string with no assets to fetch, no CDN, and
 * nothing to break when the network is down. URI-encoded rather than base64 —
 * the source stays readable and diffable, and `#` in a fill has to be escaped
 * either way.
 */

/**
 * SVG source → a data URI an <img> and the typeset engine both accept.
 * Parentheses MUST be escaped even though encodeURIComponent leaves them:
 * a markdown image URL ends at the first `)`, so an unescaped `rotate(-14)`
 * cuts the picture in half and leaves the rest as prose.
 */
const svg = (src) => 'data:image/svg+xml;charset=utf-8,'
  + encodeURIComponent(src.replace(/\n\s*/g, ' ').trim()).replace(/\(/g, '%28').replace(/\)/g, '%29');

const TEAL = '#0f766e';
const NAVY = '#0f4c81';

/** One marsh plot: soil band plus blades of grass at a given height. */
const plot = (x, y, w, h, blades, color) => {
  const base = Math.round(y + h - 14);
  const d = [];
  for (let i = 0; i < blades; i++) {
    const bx = Math.round(x + 8 + (i * (w - 16)) / (blades - 1));
    const bh = Math.round(h - 18 - (i % 3) * 6);
    d.push(`M${bx} ${base}q${i % 2 ? -5 : 5} ${-Math.round(bh / 2)} ${i % 2 ? 4 : -4} ${-bh}`);
  }
  return `<rect x="${x}" y="${base}" width="${w}" height="14" rx="2" fill="#8b6f47"/>`
    + `<path d="${d.join('')}" stroke="${color}" stroke-width="2" fill="none" stroke-linecap="round"/>`;
};

/** A numbered step card: badge, rule, title, then whatever the step draws. */
const step = (n, x, y, w, title, inner) => `
  <g>
    <rect x="${x}" y="${y}" width="${w}" height="26" rx="4" fill="${TEAL}"/>
    <circle cx="${x + 15}" cy="${y + 13}" r="9" fill="#ffffff"/>
    <text x="${x + 15}" y="${y + 17}" font-family="Helvetica,Arial,sans-serif" font-size="11" font-weight="bold" fill="${TEAL}" text-anchor="middle">${n}</text>
    <text x="${x + 31}" y="${y + 17}" font-family="Helvetica,Arial,sans-serif" font-size="10" font-weight="bold" fill="#ffffff" letter-spacing="0.6">${title}</text>
    ${inner}
  </g>`;

/**
 * The signature multi-panel method figure: five numbered steps of a real
 * experiment, drawn full width under the text.
 */
const SALT_MARSH = svg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 524 306" width="524" height="306" font-family="Helvetica, Arial, sans-serif"><g xmlns="http://www.w3.org/2000/svg"><g><rect x="0" y="0" width="524" height="306" rx="0" fill="#ffffff" fill-opacity="1" stroke="none"/></g><clipPath id="clip-768eea-u-grxf-frame-0"><rect x="0" y="0" width="524" height="306" rx="0"/></clipPath><g clip-path="url(#clip-768eea-u-grxf-frame-0)"><g transform="translate(8 8)"><rect x="0" y="0" width="250" height="16" rx="3" fill="#0f766e" fill-opacity="1" stroke="none"/></g><g transform="translate(12 10)"><ellipse cx="6" cy="6" rx="6" ry="6" fill="#ffffff" fill-opacity="1" stroke="none"/></g><g transform="translate(12 12)"><g><rect x="0" y="0" width="12" height="11" fill="transparent" stroke="none"/><g><text x="4.27" y="-0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="8px" font-weight="700" fill="rgb(15, 118, 110)">1</text></g></g></g><g transform="translate(30 12)"><g><rect x="0" y="0" width="224" height="10" fill="transparent" stroke="none"/><g><text x="-0.00" y="-0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="7px" font-weight="700" fill="rgb(255, 255, 255)">OBSERVING AND ASKING QUESTIONS</text></g></g></g><g transform="translate(8 28)"><rect x="0" y="0" width="250" height="72" rx="0" fill="#f4f7f5" fill-opacity="1" stroke="none"/></g><g transform="translate(20 82)"><rect x="0" y="0" width="104" height="8" rx="2" fill="#8b6f47" fill-opacity="1" stroke="none"/></g><g transform="translate(142 82)"><rect x="0" y="0" width="104" height="8" rx="2" fill="#8b6f47" fill-opacity="1" stroke="none"/></g><g transform="translate(20 90)"><g><rect x="0" y="0" width="104" height="9" fill="transparent" stroke="none"/><g><text x="35.62" y="-0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="6.5px" font-weight="400" fill="rgb(51, 65, 85)">Location A</text></g></g></g><g transform="translate(142 90)"><g><rect x="0" y="0" width="104" height="9" fill="transparent" stroke="none"/><g><text x="35.73" y="-0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="6.5px" font-weight="400" fill="rgb(51, 65, 85)">Location B</text></g></g></g><g transform="translate(266 8)"><rect x="0" y="0" width="250" height="16" rx="3" fill="#0f766e" fill-opacity="1" stroke="none"/></g><g transform="translate(270 10)"><ellipse cx="6" cy="6" rx="6" ry="6" fill="#ffffff" fill-opacity="1" stroke="none"/></g><g transform="translate(270 12)"><g><rect x="0" y="0" width="12" height="11" fill="transparent" stroke="none"/><g><text x="3.48" y="-0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="8px" font-weight="700" fill="rgb(15, 118, 110)">2</text></g></g></g><g transform="translate(288 12)"><g><rect x="0" y="0" width="224" height="10" fill="transparent" stroke="none"/><g><text x="0.00" y="-0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="7px" font-weight="700" fill="rgb(255, 255, 255)">INFERRING AND HYPOTHESIZING</text></g></g></g><g transform="translate(266 28)"><rect x="0" y="0" width="250" height="72" rx="0" fill="#f4f7f5" fill-opacity="1" stroke="none"/></g><g transform="translate(278 82)"><rect x="0" y="0" width="104" height="8" rx="2" fill="#8b6f47" fill-opacity="1" stroke="none"/></g><g transform="translate(400 82)"><rect x="0" y="0" width="104" height="8" rx="2" fill="#8b6f47" fill-opacity="1" stroke="none"/></g><g transform="translate(8 110)"><rect x="0" y="0" width="508" height="16" rx="3" fill="#0f766e" fill-opacity="1" stroke="none"/></g><g transform="translate(12 112)"><ellipse cx="6" cy="6" rx="6" ry="6" fill="#ffffff" fill-opacity="1" stroke="none"/></g><g transform="translate(12 114)"><g><rect x="0" y="0" width="12" height="11" fill="transparent" stroke="none"/><g><text x="3.41" y="0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="8px" font-weight="700" fill="rgb(15, 118, 110)">3</text></g></g></g><g transform="translate(30 114)"><g><rect x="0" y="0" width="300" height="10" fill="transparent" stroke="none"/><g><text x="-0.00" y="0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="7px" font-weight="700" fill="rgb(255, 255, 255)">DESIGNING CONTROLLED EXPERIMENTS</text></g></g></g><g transform="translate(8 130)"><rect x="0" y="0" width="508" height="72" rx="0" fill="#f4f7f5" fill-opacity="1" stroke="none"/></g><g transform="translate(26 184)"><rect x="0" y="0" width="214" height="8" rx="2" fill="#8b6f47" fill-opacity="1" stroke="none"/></g><g transform="translate(284 184)"><rect x="0" y="0" width="214" height="8" rx="2" fill="#8b6f47" fill-opacity="1" stroke="none"/></g><g transform="translate(8 212)"><rect x="0" y="0" width="250" height="16" rx="3" fill="#0f766e" fill-opacity="1" stroke="none"/></g><g transform="translate(12 214)"><ellipse cx="6" cy="6" rx="6" ry="6" fill="#ffffff" fill-opacity="1" stroke="none"/></g><g transform="translate(12 216)"><g><rect x="0" y="0" width="12" height="11" fill="transparent" stroke="none"/><g><text x="3.29" y="-0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="8px" font-weight="700" fill="rgb(15, 118, 110)">4</text></g></g></g><g transform="translate(30 216)"><g><rect x="0" y="0" width="224" height="10" fill="transparent" stroke="none"/><g><text x="-0.00" y="-0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="7px" font-weight="700" fill="rgb(255, 255, 255)">COLLECTING DATA</text></g></g></g><g transform="translate(8 232)"><rect x="0" y="0" width="250" height="72" rx="0" fill="#f4f7f5" fill-opacity="1" stroke="none"/></g><g transform="translate(20 286)"><rect x="0" y="0" width="104" height="8" rx="2" fill="#8b6f47" fill-opacity="1" stroke="none"/></g><g transform="translate(142 286)"><rect x="0" y="0" width="104" height="8" rx="2" fill="#8b6f47" fill-opacity="1" stroke="none"/></g><g transform="translate(126 244)"><rect x="0" y="0" width="4" height="50" rx="0" fill="#fbbf24" fill-opacity="1" stroke="#b45309" stroke-width="0.6"/></g><g transform="translate(248 240)"><rect x="0" y="0" width="4" height="54" rx="0" fill="#fbbf24" fill-opacity="1" stroke="#b45309" stroke-width="0.6"/></g><g transform="translate(266 212)"><rect x="0" y="0" width="250" height="16" rx="3" fill="#0f766e" fill-opacity="1" stroke="none"/></g><g transform="translate(270 214)"><ellipse cx="6" cy="6" rx="6" ry="6" fill="#ffffff" fill-opacity="1" stroke="none"/></g><g transform="translate(270 216)"><g><rect x="0" y="0" width="12" height="11" fill="transparent" stroke="none"/><g><text x="3.51" y="-0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="8px" font-weight="700" fill="rgb(15, 118, 110)">5</text></g></g></g><g transform="translate(288 216)"><g><rect x="0" y="0" width="224" height="10" fill="transparent" stroke="none"/><g><text x="0.00" y="-0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="7px" font-weight="700" fill="rgb(255, 255, 255)">ANALYZING CONCLUSIONS</text></g></g></g><g transform="translate(266 232)"><rect x="0" y="0" width="250" height="72" rx="0" fill="#ffffff" fill-opacity="1" stroke="#e2e8f0" stroke-width="1"/></g><g transform="translate(26 66)"><rect x="0" y="0" width="2" height="16" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(41.3 61)"><rect x="0" y="0" width="2" height="21" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(56.7 56)"><rect x="0" y="0" width="2" height="26" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(72 66)"><rect x="0" y="0" width="2" height="16" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(87.3 61)"><rect x="0" y="0" width="2" height="21" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(102.7 56)"><rect x="0" y="0" width="2" height="26" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(118 66)"><rect x="0" y="0" width="2" height="16" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(148 56)"><rect x="0" y="0" width="2" height="26" rx="1" fill="#7cc48f" fill-opacity="1" stroke="none"/></g><g transform="translate(163.3 49)"><rect x="0" y="0" width="2" height="33" rx="1" fill="#7cc48f" fill-opacity="1" stroke="none"/></g><g transform="translate(178.7 42)"><rect x="0" y="0" width="2" height="40" rx="1" fill="#7cc48f" fill-opacity="1" stroke="none"/></g><g transform="translate(194 56)"><rect x="0" y="0" width="2" height="26" rx="1" fill="#7cc48f" fill-opacity="1" stroke="none"/></g><g transform="translate(209.3 49)"><rect x="0" y="0" width="2" height="33" rx="1" fill="#7cc48f" fill-opacity="1" stroke="none"/></g><g transform="translate(224.7 42)"><rect x="0" y="0" width="2" height="40" rx="1" fill="#7cc48f" fill-opacity="1" stroke="none"/></g><g transform="translate(240 56)"><rect x="0" y="0" width="2" height="26" rx="1" fill="#7cc48f" fill-opacity="1" stroke="none"/></g><g transform="translate(284 66)"><rect x="0" y="0" width="2" height="16" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(299.3 61)"><rect x="0" y="0" width="2" height="21" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(314.7 56)"><rect x="0" y="0" width="2" height="26" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(330 66)"><rect x="0" y="0" width="2" height="16" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(345.3 61)"><rect x="0" y="0" width="2" height="21" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(360.7 56)"><rect x="0" y="0" width="2" height="26" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(376 66)"><rect x="0" y="0" width="2" height="16" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(406 56)"><rect x="0" y="0" width="2" height="26" rx="1" fill="#7cc48f" fill-opacity="1" stroke="none"/></g><g transform="translate(421.3 49)"><rect x="0" y="0" width="2" height="33" rx="1" fill="#7cc48f" fill-opacity="1" stroke="none"/></g><g transform="translate(436.7 42)"><rect x="0" y="0" width="2" height="40" rx="1" fill="#7cc48f" fill-opacity="1" stroke="none"/></g><g transform="translate(452 56)"><rect x="0" y="0" width="2" height="26" rx="1" fill="#7cc48f" fill-opacity="1" stroke="none"/></g><g transform="translate(467.3 49)"><rect x="0" y="0" width="2" height="33" rx="1" fill="#7cc48f" fill-opacity="1" stroke="none"/></g><g transform="translate(482.7 42)"><rect x="0" y="0" width="2" height="40" rx="1" fill="#7cc48f" fill-opacity="1" stroke="none"/></g><g transform="translate(498 56)"><rect x="0" y="0" width="2" height="26" rx="1" fill="#7cc48f" fill-opacity="1" stroke="none"/></g><g transform="translate(32 164)"><rect x="0" y="0" width="2" height="20" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(62 158)"><rect x="0" y="0" width="2" height="26" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(92 164)"><rect x="0" y="0" width="2" height="20" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(122 158)"><rect x="0" y="0" width="2" height="26" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(152 164)"><rect x="0" y="0" width="2" height="20" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(182 158)"><rect x="0" y="0" width="2" height="26" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(212 164)"><rect x="0" y="0" width="2" height="20" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(290 164)"><rect x="0" y="0" width="2" height="20" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(320 158)"><rect x="0" y="0" width="2" height="26" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(350 164)"><rect x="0" y="0" width="2" height="20" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(380 158)"><rect x="0" y="0" width="2" height="26" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(410 164)"><rect x="0" y="0" width="2" height="20" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(440 158)"><rect x="0" y="0" width="2" height="26" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(470 164)"><rect x="0" y="0" width="2" height="20" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(26 268)"><rect x="0" y="0" width="2" height="18" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(48 264)"><rect x="0" y="0" width="2" height="22" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(70 260)"><rect x="0" y="0" width="2" height="26" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(92 264)"><rect x="0" y="0" width="2" height="22" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(114 268)"><rect x="0" y="0" width="2" height="18" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(148 256)"><rect x="0" y="0" width="2" height="30" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(170 248)"><rect x="0" y="0" width="2" height="38" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(192 242)"><rect x="0" y="0" width="2" height="44" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(214 248)"><rect x="0" y="0" width="2" height="38" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(236 256)"><rect x="0" y="0" width="2" height="30" rx="1" fill="#4a9d5f" fill-opacity="1" stroke="none"/></g><g transform="translate(291.99999999999994 244)"><g><path d="M 0 0 L 0 48 L 208 48" fill-rule="nonzero" fill="none" fill-opacity="1" stroke="#94a3b8" stroke-width="1"/></g></g><g transform="translate(292 250)"><g><path d="M 0 38 C 58 22 138 0 208 0" fill-rule="nonzero" fill="none" fill-opacity="1" stroke="#dc2626" stroke-width="2"/></g></g><g transform="translate(292 272)"><g><path d="M 0 16 C 68 10 148 0 208 0" fill-rule="nonzero" fill="none" fill-opacity="1" stroke="#0f4c81" stroke-width="2"/></g></g><g transform="translate(462 238)"><g><rect x="0" y="0" width="40" height="10" fill="transparent" stroke="none"/><g><text x="29.91" y="0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="7px" font-weight="700" fill="rgb(220, 38, 38)">+N</text></g></g></g><g transform="translate(452 262)"><g><rect x="0" y="0" width="50" height="10" fill="transparent" stroke="none"/><g><text x="25.80" y="-0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="7px" font-weight="700" fill="rgb(15, 76, 129)">control</text></g></g></g><g transform="translate(330 293)"><g><rect x="0" y="0" width="130" height="9" fill="transparent" stroke="none"/><g><text x="45.23" y="-0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="6.5px" font-weight="400" fill="rgb(71, 85, 105)">time (weeks)</text></g></g></g><g transform="translate(396 44)"><rect x="0" y="0" width="104" height="18" rx="9" fill="#fde68a" fill-opacity="1" stroke="#d9a441" stroke-width="0.8"/></g><g transform="translate(396 49)"><g><rect x="0" y="0" width="104" height="10" fill="transparent" stroke="none"/><g><text x="26.99" y="0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="7px" font-weight="400" fill="rgb(120, 53, 15)">More nitrogen?</text></g></g></g><g transform="translate(74 166)"><rect x="0" y="0" width="118" height="14" rx="7" fill="#ffffff" fill-opacity="1" stroke="#94a3b8" stroke-width="0.8"/></g><g transform="translate(74 170)"><g><rect x="0" y="0" width="118" height="9" fill="transparent" stroke="none"/><g><text x="30.38" y="0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="6.5px" font-weight="400" fill="rgb(51, 65, 85)">No nitrogen added</text></g></g></g><g transform="translate(332 166)"><rect x="0" y="0" width="118" height="14" rx="7" fill="#0f766e" fill-opacity="1" stroke="none"/></g><g transform="translate(332 170)"><g><rect x="0" y="0" width="118" height="9" fill="transparent" stroke="none"/><g><text x="35.16" y="0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="6.5px" font-weight="400" fill="rgb(255, 255, 255)">Nitrogen added</text></g></g></g></g></g></svg>`);

/** The study site: a wide horizon plate for the FADING bottom bleed — its
 *  top edge dissolves into the paper instead of stopping on a hard seam. */
const MARSHLAND = svg(`<svg viewBox="0 0 612 210" width="612" height="210" font-family="Helvetica, Arial, sans-serif"><g><g><rect x="0" y="0" width="612" height="210" fill="#cfe8f5"/></g><clipPath id="clip-ml"><rect x="0" y="0" width="612" height="210"/></clipPath><g clip-path="url(#clip-ml)"><rect x="0" y="0" width="612" height="23" fill="#bfe0f2"/><rect x="0" y="22" width="612" height="23" fill="#cbe7f5"/><rect x="0" y="44" width="612" height="23" fill="#d8eef8"/><rect x="0" y="66" width="612" height="23" fill="#e6f4fb"/><ellipse cx="497" cy="45" rx="27" ry="27" fill="#fdf0c8" fill-opacity="0.85"/><rect x="0" y="88" width="612" height="12" fill="#6f8f6a"/><rect x="0" y="100" width="612" height="22" fill="#7fb3c4"/><rect x="0" y="118" width="612" height="26" fill="#8fae6a"/><rect x="0" y="140" width="612" height="30" fill="#7d9d55"/><rect x="0" y="166" width="612" height="46" fill="#6b8c45"/><path d="M250 122 L462 122 L470 210 L150 210 Z" fill="#a9855c"/><path d="M258 132 L354 132" stroke="#8b6b46" stroke-width="1.4"/><path d="M246 148 L366 148" stroke="#8b6b46" stroke-width="1.4"/><path d="M230 168 L382 168" stroke="#8b6b46" stroke-width="1.4"/><path d="M212 190 L400 190" stroke="#8b6b46" stroke-width="1.4"/><path d="M31.5 178 L34.5 157" stroke="#5f7f3c" stroke-width="1.6"/><path d="M78.5 178 L81.5 143" stroke="#5f7f3c" stroke-width="1.6"/><path d="M125.5 178 L128.5 157" stroke="#5f7f3c" stroke-width="1.6"/><path d="M172.5 178 L175.5 143" stroke="#5f7f3c" stroke-width="1.6"/><path d="M219.5 178 L222.5 157" stroke="#5f7f3c" stroke-width="1.6"/><path d="M431 178 L428 150" stroke="#5f7f3c" stroke-width="1.6"/><path d="M478 178 L475 164" stroke="#5f7f3c" stroke-width="1.6"/><path d="M525 178 L522 150" stroke="#5f7f3c" stroke-width="1.6"/><path d="M572 178 L569 164" stroke="#5f7f3c" stroke-width="1.6"/></g></g></svg>`);

/** A tall margin figure: fieldwork on a reef, in the outer rail. */
const REEF = svg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 125 158" width="125" height="158" font-family="Helvetica, Arial, sans-serif"><g xmlns="http://www.w3.org/2000/svg"><g><rect x="0" y="0" width="125" height="158" rx="0" fill="#0c4a6e" fill-opacity="1" stroke="none"/></g><clipPath id="clip-reef-0"><rect x="0" y="0" width="125" height="158" rx="0"/></clipPath><g clip-path="url(#clip-reef-0)"><g transform="translate(0 0)"><rect x="0" y="0" width="125" height="96" rx="0" fill="#0e7490" fill-opacity="1" stroke="none"/></g><g transform="translate(-30 84)"><ellipse cx="92.5" cy="23" rx="92.5" ry="23" fill="#155e75" fill-opacity="1" stroke="none"/></g><g transform="translate(18 14)"><ellipse cx="3.5" cy="3.5" rx="3.5" ry="3.5" fill="#e0f2fe" fill-opacity="0.55" stroke="none"/></g><g transform="translate(34 6)"><ellipse cx="2.5" cy="2.5" rx="2.5" ry="2.5" fill="#e0f2fe" fill-opacity="0.45" stroke="none"/></g><g transform="translate(12 30)"><ellipse cx="2" cy="2" rx="2" ry="2" fill="#e0f2fe" fill-opacity="0.4" stroke="none"/></g><g transform="translate(14 118)"><ellipse cx="13" cy="13" rx="13" ry="13" fill="#f97316" fill-opacity="1" stroke="none"/></g><g transform="translate(30 128)"><ellipse cx="9" cy="9" rx="9" ry="9" fill="#fb923c" fill-opacity="1" stroke="none"/></g><g transform="translate(88 122)"><ellipse cx="11" cy="11" rx="11" ry="11" fill="#e11d48" fill-opacity="1" stroke="none"/></g><g transform="translate(58.47 108)"><g><path d="M 1.53 38 C -4.47 20 9.53 14 3.53 0" fill-rule="nonzero" fill="none" fill-opacity="1" stroke="#facc15" stroke-width="3.4"/></g></g><g transform="translate(71.44 112)"><g><path d="M 0.56 34 C 8.56 18 -5.44 12 2.56 0" fill-rule="nonzero" fill="none" fill-opacity="1" stroke="#facc15" stroke-width="3.4"/></g></g><g transform="translate(40 54)"><ellipse cx="20" cy="11" rx="20" ry="11" fill="#ef4444" fill-opacity="1" stroke="none"/></g><g transform="translate(72 50)"><ellipse cx="7.5" cy="7.5" rx="7.5" ry="7.5" fill="#111827" fill-opacity="1" stroke="none"/></g><g transform="translate(76 53)"><ellipse cx="3" cy="3" rx="3" ry="3" fill="#93c5fd" fill-opacity="1" stroke="none"/></g><g transform="translate(30 50)"><rect x="0" y="0" width="14" height="20" rx="3" fill="#334155" fill-opacity="1" stroke="none"/></g><g transform="translate(84 66)"><rect x="0" y="0" width="22" height="5" rx="2" fill="#e5e7eb" fill-opacity="1" stroke="none"/></g><g transform="translate(96 34)"><ellipse cx="8" cy="4.5" rx="8" ry="4.5" fill="#fde68a" fill-opacity="1" stroke="none"/></g><g transform="translate(22 92)"><ellipse cx="6.5" cy="3.5" rx="6.5" ry="3.5" fill="#fca5a5" fill-opacity="1" stroke="none"/></g></g></g></svg>`);

/** A wide diagram under the text: energy moving through a food chain. */
/** Energy flow: drawn in Vector Design, exported through exportExchange.
 *  The embedded @font-face payload is stripped on the way in — it is 67KB
 *  of base64 woff2 the typeset engine never reads. */
const ENERGY = svg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 612 178" width="612" height="178" font-family="Helvetica, Arial, sans-serif"><g xmlns="http://www.w3.org/2000/svg"><g><rect x="0" y="0" width="612" height="178" rx="0" fill="#ffffff" fill-opacity="1" stroke="none"/></g><clipPath id="clip-768eea-0-iu2e-frame-0"><rect x="0" y="0" width="612" height="178" rx="0"/></clipPath><g clip-path="url(#clip-768eea-0-iu2e-frame-0)"><g transform="translate(18 34)"><ellipse cx="26" cy="26" rx="26" ry="26" fill="#f6b93b" fill-opacity="1" stroke="none"/></g><g transform="translate(12 94)"><g><rect x="0" y="0" width="64" height="11" fill="transparent" stroke="none"/><g><text x="15.75" y="0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="8px" font-weight="700" fill="rgb(138, 109, 31)">Sunlight</text></g></g></g><g transform="translate(100 30)"><rect x="0" y="0" width="96" height="60" rx="5" fill="#dcf3e4" fill-opacity="1" stroke="#2f855a" stroke-width="1.2"/></g><g transform="translate(100 96)"><g><rect x="0" y="0" width="96" height="12" fill="transparent" stroke="none"/><g><text x="26.54" y="0.50" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="8.5px" font-weight="700" fill="rgb(47, 133, 90)">Producers</text></g></g></g><g transform="translate(96 108)"><g><rect x="0" y="0" width="104" height="9" fill="transparent" stroke="none"/><g><text x="19.74" y="0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="6.8px" font-weight="400" fill="rgb(74, 85, 104)">capture light energy</text></g></g></g><g transform="translate(228 30)"><rect x="0" y="0" width="96" height="60" rx="5" fill="#fdf0d5" fill-opacity="1" stroke="#b7791f" stroke-width="1.2"/></g><g transform="translate(224 96)"><g><rect x="0" y="0" width="104" height="12" fill="transparent" stroke="none"/><g><text x="11.34" y="0.50" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="8.5px" font-weight="700" fill="rgb(183, 121, 31)">Primary consumers</text></g></g></g><g transform="translate(356 30)"><rect x="0" y="0" width="96" height="60" rx="5" fill="#fde8e8" fill-opacity="1" stroke="#c53030" stroke-width="1.2"/></g><g transform="translate(352 96)"><g><rect x="0" y="0" width="104" height="12" fill="transparent" stroke="none"/><g><text x="5.12" y="0.50" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="8.5px" font-weight="700" fill="rgb(197, 48, 48)">Secondary consumers</text></g></g></g><g transform="translate(484 30)"><rect x="0" y="0" width="96" height="60" rx="5" fill="#ece8fb" fill-opacity="1" stroke="#6b46c1" stroke-width="1.2"/></g><g transform="translate(484 96)"><g><rect x="0" y="0" width="96" height="12" fill="transparent" stroke="none"/><g><text x="19.10" y="0.50" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="8.5px" font-weight="700" fill="rgb(107, 70, 193)">Decomposers</text></g></g></g><g transform="translate(74 59.999999999999986)"><g><path d="M 0 0 L 18 0" fill-rule="nonzero" fill="none" fill-opacity="1" stroke="#4a5568" stroke-width="1.6"/></g></g><g transform="translate(89.99999999999999 55)"><path d="M 0 0 L 10 5 L 0 10 L 0 0 Z" fill-rule="nonzero" fill="#4a5568" fill-opacity="1" stroke="#1f2430" stroke-width="2"/></g><g transform="translate(200 59.999999999999986)"><g><path d="M 0 0 L 18 0" fill-rule="nonzero" fill="none" fill-opacity="1" stroke="#4a5568" stroke-width="1.6"/></g></g><g transform="translate(215.99999999999991 55)"><path d="M 0 0 L 10 5 L 0 10 L 0 0 Z" fill-rule="nonzero" fill="#4a5568" fill-opacity="1" stroke="#1f2430" stroke-width="2"/></g><g transform="translate(328 59.999999999999986)"><g><path d="M 0 0 L 18 0" fill-rule="nonzero" fill="none" fill-opacity="1" stroke="#4a5568" stroke-width="1.6"/></g></g><g transform="translate(343.9999999999999 55)"><path d="M 0 0 L 10 5 L 0 10 L 0 0 Z" fill-rule="nonzero" fill="#4a5568" fill-opacity="1" stroke="#1f2430" stroke-width="2"/></g><g transform="translate(456 59.999999999999986)"><g><path d="M 0 0 L 18 0" fill-rule="nonzero" fill="none" fill-opacity="1" stroke="#4a5568" stroke-width="1.6"/></g></g><g transform="translate(471.9999999999999 55)"><path d="M 0 0 L 10 5 L 0 10 L 0 0 Z" fill-rule="nonzero" fill="#4a5568" fill-opacity="1" stroke="#1f2430" stroke-width="2"/></g><g transform="translate(152 118)"><g><path d="M 380 0 C 380 26 268 38 188 38 C 108 38 0 30 0 4" fill-rule="nonzero" fill="none" fill-opacity="1" stroke="#6b46c1" stroke-width="1.3"/></g></g><g transform="translate(147 116)"><path d="M 0 12 L 5 0 L 10 12 L 0 12 Z" fill-rule="nonzero" fill="#6b46c1" fill-opacity="1" stroke="#1f2430" stroke-width="2"/></g><g transform="translate(250 134)"><g><rect x="0" y="0" width="180" height="10" fill="transparent" stroke="none"/><g><text x="47.45" y="0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="7px" font-weight="400" fill="rgb(107, 70, 193)">nutrients return to the soil</text></g></g></g></g></g></svg>`);

/** A column-width diagram for the lab: where to cut a planarian. */
const PLANARIAN = svg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 330 122" width="330" height="122" font-family="Helvetica, Arial, sans-serif"><g xmlns="http://www.w3.org/2000/svg"><g><rect x="0" y="0" width="330" height="122" rx="0" fill="#ffffff" fill-opacity="1" stroke="none"/></g><clipPath id="clip-768eea-v-i2av-frame-0"><rect x="0" y="0" width="330" height="122" rx="0"/></clipPath><g clip-path="url(#clip-768eea-v-i2av-frame-0)"><g transform="translate(40 34)"><rect x="0" y="0" width="250" height="54" rx="27" fill="#8a8f5a" fill-opacity="1" stroke="#5c6137" stroke-width="1.2"/></g><g transform="translate(26.864 34.5)"><path d="M 17.14 9.5 C -4.86 -4.5 -0.86 -0.5 3.14 5.5 C -0.86 11.5 17.14 21.5 17.14 21.5 L 17.14 9.5 Z" fill-rule="nonzero" fill="#8a8f5a" fill-opacity="1" stroke="#5c6137" stroke-width="1"/></g><g transform="translate(60 48)"><ellipse cx="4.5" cy="4.5" rx="4.5" ry="4.5" fill="#1f2937" fill-opacity="1" stroke="none"/></g><g transform="translate(60 66)"><ellipse cx="4.5" cy="4.5" rx="4.5" ry="4.5" fill="#1f2937" fill-opacity="1" stroke="none"/></g><g transform="translate(164.99999999999994 20)"><g><path d="M 0 0 L 0 82" fill-rule="nonzero" fill="none" fill-opacity="1" stroke="#dc2626" stroke-width="2"/></g></g><g transform="translate(132 4)"><g><rect x="0" y="0" width="66" height="11" fill="transparent" stroke="none"/><g><text x="16.95" y="0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="8px" font-weight="700" fill="rgb(220, 38, 38)">cut here</text></g></g></g><g transform="translate(46 104)"><g><rect x="0" y="0" width="78" height="10" fill="transparent" stroke="none"/><g><text x="22.40" y="0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="7.5px" font-weight="400" fill="rgb(75, 85, 99)">head end</text></g></g></g><g transform="translate(216 104)"><g><rect x="0" y="0" width="74" height="10" fill="transparent" stroke="none"/><g><text x="24.08" y="0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="7.5px" font-weight="400" fill="rgb(75, 85, 99)">tail end</text></g></g></g><g transform="translate(84.99999999999999 92)"><g><path d="M 0 0 L 0 10" fill-rule="nonzero" fill="none" fill-opacity="1" stroke="#9ca3af" stroke-width="0.8"/></g></g><g transform="translate(252.99999999999994 92)"><g><path d="M 0 0 L 0 10" fill-rule="nonzero" fill="none" fill-opacity="1" stroke="#9ca3af" stroke-width="0.8"/></g></g></g></g></svg>`);

/** The four Earth systems, drawn as overlapping spheres. Wide. */
const SPHERES = svg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 612 176" width="612" height="176" font-family="Helvetica, Arial, sans-serif"><g xmlns="http://www.w3.org/2000/svg"><g><rect x="0" y="0" width="612" height="176" rx="0" fill="#eaf3fb" fill-opacity="1" stroke="none"/></g><clipPath id="clip-768eea-s-46aw-frame-0"><rect x="0" y="0" width="612" height="176" rx="0"/></clipPath><g clip-path="url(#clip-768eea-s-46aw-frame-0)"><g transform="translate(120 40)"><ellipse cx="54" cy="54" rx="54" ry="54" fill="#38bdf8" fill-opacity="0.62" stroke="none"/></g><g transform="translate(204 40)"><ellipse cx="54" cy="54" rx="54" ry="54" fill="#4ade80" fill-opacity="0.62" stroke="none"/></g><g transform="translate(288 40)"><ellipse cx="54" cy="54" rx="54" ry="54" fill="#fbbf24" fill-opacity="0.62" stroke="none"/></g><g transform="translate(372 40)"><ellipse cx="54" cy="54" rx="54" ry="54" fill="#c084fc" fill-opacity="0.62" stroke="none"/></g><g transform="translate(108 18)"><g><rect x="0" y="0" width="132" height="12" fill="transparent" stroke="none"/><g><text x="37.40" y="0.50" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="9px" font-weight="700" fill="rgb(3, 105, 161)">Hydrosphere</text></g></g></g><g transform="translate(192 154)"><g><rect x="0" y="0" width="132" height="12" fill="transparent" stroke="none"/><g><text x="43.80" y="0.50" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="9px" font-weight="700" fill="rgb(21, 128, 61)">Biosphere</text></g></g></g><g transform="translate(276 18)"><g><rect x="0" y="0" width="132" height="12" fill="transparent" stroke="none"/><g><text x="41.94" y="0.50" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="9px" font-weight="700" fill="rgb(161, 98, 7)">Geosphere</text></g></g></g><g transform="translate(360 154)"><g><rect x="0" y="0" width="132" height="12" fill="transparent" stroke="none"/><g><text x="39.00" y="0.50" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="9px" font-weight="700" fill="rgb(126, 34, 206)">Atmosphere</text></g></g></g><g transform="translate(222 88)"><g><rect x="0" y="0" width="156" height="10" fill="transparent" stroke="none"/><g><text x="37.09" y="0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="7px" font-weight="400" fill="rgb(31, 41, 55)">the four systems overlap</text></g></g></g><g transform="translate(14 78)"><g><rect x="0" y="0" width="62" height="11" fill="transparent" stroke="none"/><g><text x="12.75" y="0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="8px" font-weight="700" fill="rgb(180, 83, 9)">energy in</text></g></g></g><g transform="translate(78 87.99999999999997)"><g><path d="M 0 0 L 38 0" fill-rule="nonzero" fill="none" fill-opacity="1" stroke="#b45309" stroke-width="1.4"/></g></g><g transform="translate(111.99999999999997 83)"><path d="M 0 0 L 10 5 L 0 10 L 0 0 Z" fill-rule="nonzero" fill="#b45309" fill-opacity="1" stroke="#1f2430" stroke-width="2"/></g><g transform="translate(536 78)"><g><rect x="0" y="0" width="62" height="11" fill="transparent" stroke="none"/><g><text x="14.95" y="0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="8px" font-weight="700" fill="rgb(190, 18, 60)">heat out</text></g></g></g><g transform="translate(486 87.99999999999997)"><g><path d="M 0 0 L 38 0" fill-rule="nonzero" fill="none" fill-opacity="1" stroke="#be123c" stroke-width="1.4"/></g></g><g transform="translate(519.9999999999999 83)"><path d="M 0 0 L 10 5 L 0 10 L 0 0 Z" fill-rule="nonzero" fill="#be123c" fill-opacity="1" stroke="#1f2430" stroke-width="2"/></g></g></g></svg>`);

/** Latitude bands and the biomes that follow them. Wide. */
const BIOMES = svg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 612 208" width="612" height="208" font-family="Helvetica, Arial, sans-serif"><g xmlns="http://www.w3.org/2000/svg"><g><rect x="0" y="0" width="612" height="208" rx="0" fill="#ffffff" fill-opacity="1" stroke="none"/></g><clipPath id="clip-768eea-t-i97f-frame-0"><rect x="0" y="0" width="612" height="208" rx="0"/></clipPath><g clip-path="url(#clip-768eea-t-i97f-frame-0)"><g transform="translate(8 16)"><g><rect x="0" y="0" width="74" height="10" fill="transparent" stroke="none"/><g><text x="-0.00" y="-0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="7px" font-weight="700" fill="rgb(100, 116, 139)">LATITUDE</text></g></g></g><g transform="translate(84 28)"><rect x="0" y="0" width="470" height="30" rx="3" fill="#e0f2fe" fill-opacity="1" stroke="none"/></g><g transform="translate(94 37)"><g><rect x="0" y="0" width="300" height="11" fill="transparent" stroke="none"/><g><text x="-0.00" y="0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="8px" font-weight="400" fill="rgb(12, 74, 110)">Polar ice · below 0 °C mean</text></g></g></g><g transform="translate(560 37)"><g><rect x="0" y="0" width="44" height="10" fill="transparent" stroke="none"/><g><text x="31.20" y="0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="7.5px" font-weight="400" fill="rgb(100, 116, 139)">90°</text></g></g></g><g transform="translate(84 62)"><rect x="0" y="0" width="470" height="30" rx="3" fill="#dcfce7" fill-opacity="1" stroke="none"/></g><g transform="translate(94 71)"><g><rect x="0" y="0" width="300" height="11" fill="transparent" stroke="none"/><g><text x="-0.00" y="0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="8px" font-weight="400" fill="rgb(22, 101, 52)">Boreal forest · long cold winter</text></g></g></g><g transform="translate(560 71)"><g><rect x="0" y="0" width="44" height="10" fill="transparent" stroke="none"/><g><text x="31.20" y="0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="7.5px" font-weight="400" fill="rgb(100, 116, 139)">60°</text></g></g></g><g transform="translate(84 96)"><rect x="0" y="0" width="470" height="30" rx="3" fill="#bbf7d0" fill-opacity="1" stroke="none"/></g><g transform="translate(94 105)"><g><rect x="0" y="0" width="300" height="11" fill="transparent" stroke="none"/><g><text x="-0.00" y="0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="8px" font-weight="400" fill="rgb(22, 101, 52)">Temperate forest · four seasons</text></g></g></g><g transform="translate(560 105)"><g><rect x="0" y="0" width="44" height="10" fill="transparent" stroke="none"/><g><text x="31.28" y="0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="7.5px" font-weight="400" fill="rgb(100, 116, 139)">45°</text></g></g></g><g transform="translate(84 130)"><rect x="0" y="0" width="470" height="30" rx="3" fill="#fef3c7" fill-opacity="1" stroke="none"/></g><g transform="translate(94 139)"><g><rect x="0" y="0" width="340" height="11" fill="transparent" stroke="none"/><g><text x="-0.00" y="-0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="8px" font-weight="400" fill="rgb(146, 64, 14)">Desert and grassland · under 250 mm rain</text></g></g></g><g transform="translate(560 139)"><g><rect x="0" y="0" width="44" height="10" fill="transparent" stroke="none"/><g><text x="31.55" y="-0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="7.5px" font-weight="400" fill="rgb(100, 116, 139)">25°</text></g></g></g><g transform="translate(84 164)"><rect x="0" y="0" width="470" height="30" rx="3" fill="#86efac" fill-opacity="1" stroke="none"/></g><g transform="translate(94 173)"><g><rect x="0" y="0" width="340" height="11" fill="transparent" stroke="none"/><g><text x="-0.00" y="-0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="8px" font-weight="400" fill="rgb(20, 83, 45)">Tropical rain forest · warm and wet all year</text></g></g></g><g transform="translate(560 173)"><g><rect x="0" y="0" width="44" height="10" fill="transparent" stroke="none"/><g><text x="35.85" y="-0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="7.5px" font-weight="400" fill="rgb(100, 116, 139)">0°</text></g></g></g><g transform="translate(69.99999999999999 30)"><g><path d="M 0 0 L 0 162" fill-rule="nonzero" fill="none" fill-opacity="1" stroke="#94a3b8" stroke-width="1"/></g></g></g></g></svg>`);

/** A water molecule and the hydrogen bonds between two of them. Column width. */
const WATER = svg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 310 152" width="310" height="152" font-family="Helvetica, Arial, sans-serif"><g xmlns="http://www.w3.org/2000/svg"><g><rect x="0" y="0" width="310" height="152" rx="0" fill="#ffffff" fill-opacity="1" stroke="none"/></g><clipPath id="clip-768eea-w-du0y-frame-0"><rect x="0" y="0" width="310" height="152" rx="0"/></clipPath><g clip-path="url(#clip-768eea-w-du0y-frame-0)"><g transform="translate(46 30)"><ellipse cx="23" cy="23" rx="23" ry="23" fill="#dc2626" fill-opacity="1" stroke="none"/></g><g transform="translate(46 44)"><g><rect x="0" y="0" width="46" height="20" fill="transparent" stroke="none"/><g><text x="17.22" y="0.50" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="15px" font-weight="700" fill="rgb(255, 255, 255)">O</text></g></g></g><g transform="translate(18 76)"><ellipse cx="14" cy="14" rx="14" ry="14" fill="#e5e7eb" fill-opacity="1" stroke="#9ca3af" stroke-width="1"/></g><g transform="translate(18 84)"><g><rect x="0" y="0" width="28" height="13" fill="transparent" stroke="none"/><g><text x="10.26" y="0.50" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="10px" font-weight="700" fill="rgb(55, 65, 81)">H</text></g></g></g><g transform="translate(92 76)"><ellipse cx="14" cy="14" rx="14" ry="14" fill="#e5e7eb" fill-opacity="1" stroke="#9ca3af" stroke-width="1"/></g><g transform="translate(92 84)"><g><rect x="0" y="0" width="28" height="13" fill="transparent" stroke="none"/><g><text x="10.26" y="0.50" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="10px" font-weight="700" fill="rgb(55, 65, 81)">H</text></g></g></g><g transform="translate(36 68)"><g><path d="M 20 0 L 0 14" fill-rule="nonzero" fill="none" fill-opacity="1" stroke="#6b7280" stroke-width="2.4"/></g></g><g transform="translate(82 68)"><g><path d="M 0 0 L 20 14" fill-rule="nonzero" fill="none" fill-opacity="1" stroke="#6b7280" stroke-width="2.4"/></g></g><g transform="translate(92 26)"><g><rect x="0" y="0" width="30" height="12" fill="transparent" stroke="none"/><g><text x="0.00" y="0.50" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="9px" font-weight="700" fill="rgb(220, 38, 38)">δ−</text></g></g></g><g transform="translate(4 100)"><g><rect x="0" y="0" width="26" height="12" fill="transparent" stroke="none"/><g><text x="-0.00" y="0.50" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="9px" font-weight="700" fill="rgb(29, 78, 216)">δ+</text></g></g></g><g transform="translate(196 66)"><ellipse cx="23" cy="23" rx="23" ry="23" fill="#dc2626" fill-opacity="1" stroke="none"/></g><g transform="translate(196 80)"><g><rect x="0" y="0" width="46" height="20" fill="transparent" stroke="none"/><g><text x="17.22" y="0.50" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="15px" font-weight="700" fill="rgb(255, 255, 255)">O</text></g></g></g><g transform="translate(168 112)"><ellipse cx="14" cy="14" rx="14" ry="14" fill="#e5e7eb" fill-opacity="1" stroke="#9ca3af" stroke-width="1"/></g><g transform="translate(168 120)"><g><rect x="0" y="0" width="28" height="13" fill="transparent" stroke="none"/><g><text x="10.26" y="0.50" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="10px" font-weight="700" fill="rgb(55, 65, 81)">H</text></g></g></g><g transform="translate(242 112)"><ellipse cx="14" cy="14" rx="14" ry="14" fill="#e5e7eb" fill-opacity="1" stroke="#9ca3af" stroke-width="1"/></g><g transform="translate(242 120)"><g><rect x="0" y="0" width="28" height="13" fill="transparent" stroke="none"/><g><text x="10.26" y="0.50" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="10px" font-weight="700" fill="rgb(55, 65, 81)">H</text></g></g></g><g transform="translate(186 104)"><g><path d="M 20 0 L 0 14" fill-rule="nonzero" fill="none" fill-opacity="1" stroke="#6b7280" stroke-width="2.4"/></g></g><g transform="translate(232 104)"><g><path d="M 0 0 L 20 14" fill-rule="nonzero" fill="none" fill-opacity="1" stroke="#6b7280" stroke-width="2.4"/></g></g><g transform="translate(112 77.99999999999997)"><g><path d="M 0 14 L 26 0 L 58 0 L 84 10" fill-rule="nonzero" fill="none" fill-opacity="1" stroke="#1d4ed8" stroke-width="1.6"/></g></g><g transform="translate(108 52)"><g><rect x="0" y="0" width="116" height="10" fill="transparent" stroke="none"/><g><text x="30.25" y="-0.00" dominant-baseline="text-before-edge" font-family="Helvetica, Arial, sans-serif" font-size="7.5px" font-weight="700" fill="rgb(29, 78, 216)">hydrogen bond</text></g></g></g></g></g></svg>`);

/**
 * A school-science chapter that exercises every element the template owns:
 * the unit divider, the chapter and lesson openers, the four in-text boxes,
 * the three margin boxes, key terms, and figures in all three homes (in the
 * column, in the outer rail, and full width under the text).
 */
export const TEXTBOOK_EXAMPLE = [
  // The designed cover and back cover interpolate {{title}} and {{author}},
  // which come from the document's own front matter: a leading `# ` heading
  // IS the title, and `## Authors` IS the byline. Without these two the
  // example opened on a blank gradient leaf with a rule under nothing.
  '# Biology',
  '',
  '## Authors',
  '',
  'First Author, Second Author',
  '',
  '## Ecology {:::unit}',
  '',
  'Problem-Based Learning: Invasives in Your Neighborhood',
  '',
  '## The Science of Biology',
  '',
  '### How can a scientist tell a hunch from an answer? {:::case-study}',
  '',
  'A marsh ecologist notices that cordgrass grows taller near a river mouth than it does a kilometre away. That observation is where the work starts, not where it ends. Follow the chapter to see how a question becomes evidence.',
  '',
  '### What Is Science?',
  '',
  '#### Key Questions',
  '',
  'What are the goals of science? What procedures are at the core of scientific methodology? What is a scientific theory?',
  '',
  '#### Vocabulary',
  '',
  'observation · inference · hypothesis · controlled experiment · independent variable · dependent variable · control group · data · theory',
  '',
  '#### Reading Tool',
  '',
  'Make a chart that lists and describes the different steps of scientific methodology as you read.',
  '',
  '#### Observing and Asking Questions',
  '',
  'Scientific investigations begin with <mark>observation</mark>, the act of noticing and describing events or processes in a careful, orderly way. Of course, scientific observation involves more than just looking. The right kind of observation leads to asking questions that no one has asked, or answered, before.',
  '',
  '![A diver records cordgrass height and water chemistry on every plot, twice a week, for a full growing season.](' + REEF + '){#fig:field title="Collecting Data" placement=margin}',
  '',
  '#### Inferring and Forming a Hypothesis',
  '',
  'After posing questions, scientists use further observations to make inferences. An <mark>inference</mark> is a logical interpretation based on what scientists already know. Inference, combined with a creative imagination, can lead to a <mark>hypothesis</mark>: a tentative scientific explanation that can be tested by further observation or by experimentation.',
  '',
  '#### Designing Controlled Experiments',
  '',
  'Testing a hypothesis often involves designing an experiment that measures factors that can change. Ideally, a hypothesis is tested by an experiment in which only one variable is changed. All other variables are kept unchanged, or controlled. This is called a <mark>controlled experiment</mark>. The variable deliberately changed is the <mark>independent variable</mark>; the one observed for change is the <mark>dependent variable</mark>.',
  '',
  '![Researchers observed that marsh grass grows taller in some places than others, proposed nitrogen as the limiting factor, and tested it on matched plots across one growing season.](' + SALT_MARSH + '){#fig:marsh title="Salt Marsh Experiment" span=wide}',
  '',
  'See @fig:marsh for the whole method, from the first observation to the conclusion the data supported.',
  '',
  '#### Collecting and Analyzing Data',
  '',
  'Scientists gather two main kinds of <mark>data</mark>. Quantitative data are numbers obtained by counting or measuring: the number of plants per plot, the height of each blade. Qualitative data are descriptive characteristics that cannot usually be measured, such as whether the grass grew upright or sideways.',
  '',
  '#### Drawing Conclusions',
  '',
  'Data on their own settle nothing. Scientists look for a difference big enough that chance is an unlikely explanation, and they say how confident they are rather than claiming proof. When the plots given extra nitrogen outgrew the untreated ones season after season, at every site, the pattern became hard to explain any other way. A single season at a single site would not have been enough.',
  '',
  '#### When a Hypothesis Fails',
  '',
  'A hypothesis that survives testing is useful; one that fails is often more useful still, because it rules something out. The marsh team first suspected salinity, measured it carefully, and found no relationship with height at all. That dead end is what sent them looking at nitrogen. Published science keeps the failures visible so nobody repeats them.',
  '',
  '#### Theories',
  '',
  'In ordinary speech a theory is a guess. In science a <mark>theory</mark> is the opposite: a well-tested explanation that ties together a broad range of observations and has survived every attempt to break it. Cell theory and the theory of evolution are theories in this sense. A theory can still be revised, but the evidence needed to overturn one is enormous.',
  '',
  '![A season of measurements on matched plots, photographed from the boardwalk that crosses the marsh.](' + MARSHLAND + '){#fig:marshland title="The Study Site" span=edge fade=2.6cm}',
  '',
  '### Does a planarian regrow a head? {:::quick-lab}',
  '',
  'Cut one flatworm across the middle. Keep both halves in pond water, in the dark, at room temperature. Record what you see each day for a week, and predict which end regrows first.',
  '',
  '![Both halves regenerate, but not at the same rate. Measure daily and plot the difference.](' + PLANARIAN + '){#fig:planarian title="Where to Cut" width=88%}',
  '',
  ':::',
  '',
  '### Gestational Period {:::analyzing-data}',
  '',
  'Larger mammals generally carry their young longer. Plot gestation against adult mass for the ten species in your data sheet, then describe the trend and name one species that sits well off it.',
  '',
  '### Energy, Producers, and Consumers',
  '',
  '#### Try the simulation {:::interactivity}',
  '',
  'Move each organism into the level it feeds at, then watch what happens to the ones above it when a level is removed.',
  '',
  ':::',
  '',
  'Primary producers store energy in forms that make it available to other organisms. Energy moves from the sun through producers to consumers, and decomposers return the nutrients to the soil.',
  '',
  '#### Producers',
  '',
  'Organisms that make their own food are <mark>autotrophs</mark>, or producers. Most capture sunlight through photosynthesis, but some do not: in the dark water around deep-sea vents, bacteria run on chemical energy from the vent fluid, a process called chemosynthesis. Both build the sugars every other organism in the community eventually eats.',
  '',
  '#### Consumers and Decomposers',
  '',
  'Organisms that must take in food are <mark>heterotrophs</mark>. Herbivores eat producers, carnivores eat other consumers, and omnivores do both. Decomposers break down the remains of everything else, and without them the nutrients locked in dead tissue would never return to the soil. A forest with no decomposers would bury itself.',
  '',
  '#### Food Chains and Food Webs',
  '',
  'A food chain is a single path: grass, then rabbit, then fox. Real communities are food WEBS, because almost nothing eats only one thing. The web matters for a practical reason: remove one species from a chain and the chain breaks, but remove it from a web and the effects spread in directions that are hard to predict.',
  '',
  '#### Why the Pyramid Narrows',
  '',
  'Only about ten percent of the energy at one feeding level becomes tissue at the next. The rest is spent moving, breathing and staying warm, and leaves the system as heat. That single number explains why top predators are rare, why they need large territories, and why a given area of land feeds far more people growing grain than raising cattle.',
  '',
  '![Energy enters as sunlight and leaves as heat; only the nutrients cycle.](' + ENERGY + '){#fig:flow title="Energy Flow in an Ecosystem" span=edge}',
  '',
  '### Wrap-Up: what did the evidence show? {:::case-study-wrap}',
  '',
  'The plots with added nitrogen grew taller and heavier than the controls, and the difference held across the season. The hunch became a supported hypothesis, and the next question is already waiting: where does the extra nitrogen come from?',
  '',
  ':::',
  '',
  '## The Biosphere',
  '',
  '### From harmless algal bloom to toxic menace: what is to blame? {:::case-study}',
  '',
  'Every summer the same shallow bay turns green, and some summers the green turns poisonous. The water is warmer than it was, and the river carries more fertiliser than it did. Which of those two is doing the damage, and how would you tell?',
  '',
  '### Introduction to Global Systems',
  '',
  '#### Key Questions',
  '',
  'How do Earth systems interact? What is the biosphere? How do matter and energy move through it?',
  '',
  '#### Vocabulary',
  '',
  'biosphere · hydrosphere · geosphere · atmosphere · biogeochemical cycle',
  '',
  '#### Reading Tool',
  '',
  'As you read, sketch the four systems and label one exchange between each pair.',
  '',
  '#### Earth as a System',
  '',
  'The <mark>biosphere</mark> is every part of the planet where life exists, from the deepest ocean trench to the lower atmosphere. It is not a layer stacked on the others; it overlaps all of them, and the overlaps are where the interesting chemistry happens.',
  '',
  '![The four systems share material at every boundary. Energy arrives as sunlight and leaves as heat, but the matter stays.](' + SPHERES + '){#fig:spheres title="Earth\u2019s Four Systems" span=edge placement=bleed-top tint=#eaf3fb caption=margin-above}',
  '',
  '#### Matter Cycles, Energy Flows',
  '',
  'Energy makes a one-way trip: in as light, out as heat. Matter does not leave. Carbon, nitrogen, and water move between the four systems in <mark>biogeochemical cycles</mark>, and a molecule of water in your glass has been through all four many times.',
  '',
  '#### The Water Cycle',
  '',
  'Water evaporates from the ocean, condenses into cloud, falls as rain or snow, and runs back to the sea through soil, rivers and living tissue. Plants move a surprising share of it: a mature oak can lift several hundred litres from the ground and release it through its leaves in a single summer day, a process called transpiration.',
  '',
  '#### The Carbon Cycle',
  '',
  'Carbon moves between the atmosphere, the ocean, rock and living things. Photosynthesis pulls it out of the air; respiration and decay put it back. Some escapes the cycle for a long time, locked in limestone or in buried organic matter, and burning fossil fuels returns that ancient carbon to the atmosphere far faster than the slow processes that stored it.',
  '',
  '#### The Nitrogen Cycle',
  '',
  'Nitrogen gas makes up most of the atmosphere, but almost nothing can use it in that form. Bacteria in soil and in the roots of legumes fix it into compounds plants can absorb, and other bacteria eventually return it to the air. This is why the marsh experiment mattered: in many ecosystems nitrogen, not sunlight or water, is what runs out first.',
  '',
  '#### How much water is where? {:::analyzing-data}',
  '',
  'Ocean 97.5 percent · ice caps 1.7 percent · groundwater 0.75 percent · lakes and rivers 0.01 percent. Calculate what share of Earth\u2019s fresh water is locked in ice, then explain why the surface figure matters more to a farmer than the total.',
  '',
  ':::',
  '',
  '### Climate, Weather, and Life',
  '',
  '#### Key Questions',
  '',
  'What is the difference between weather and climate? What shapes a biome?',
  '',
  '#### Weather and Climate',
  '',
  'Weather is the state of the atmosphere at a moment. <mark>Climate</mark> is the pattern of weather over decades, and it is climate, not weather, that decides which organisms can live somewhere.',
  '',
  '#### What Shapes a Climate',
  '',
  'Three things do most of the work: latitude, which sets how directly sunlight arrives; altitude, which cools roughly six degrees for every kilometre of height; and distance from a large body of water, which steadies the temperature swing. A coastal town and an inland town at the same latitude can belong to different biomes.',
  '',
  '#### Microclimates',
  '',
  'Climate also varies at the scale of a few metres. The north face of a boulder, the floor of a forest, the strip of ground beside a heated wall: each holds conditions its surroundings do not, and each supports species that could not survive a step away. A city is a patchwork of microclimates, several degrees warmer than the countryside around it.',
  '',
  '![Temperature and rainfall both fall as you move away from the equator, and the biomes follow them in bands.](' + BIOMES + '){#fig:biomes title="Biomes Follow Latitude" span=edge}',
  '',
  'See @fig:biomes: the bands are not sharp lines, and every boundary is a place where a small change in rainfall moves a whole community.',
  '',
  '#### Why do different surfaces heat differently? {:::quick-lab}',
  '',
  'Fill three trays with dry soil, sand, and water. Leave them in the sun for ten minutes, then take each temperature. Predict first, then explain the differences using what you know about specific heat.',
  '',
  ':::',
  '',
  '### Wrap-Up: warmer water or richer water? {:::case-study-wrap}',
  '',
  'Both changed, so neither can be blamed from the correlation alone. The bay needs the same treatment the marsh got: matched sites, one variable at a time, and a season long enough to see the difference.',
  '',
  ':::',
  '',
  '## The Chemistry of Life',
  '',
  '### Why does ice float, and why does that matter? {:::case-study}',
  '',
  'Almost every liquid is denser than its own solid. Water is not, and a lake that froze from the bottom up would kill everything in it every winter.',
  '',
  '### Properties of Water',
  '',
  '#### Key Questions',
  '',
  'Why is a water molecule polar? What does hydrogen bonding explain?',
  '',
  '#### Vocabulary',
  '',
  'polar molecule · hydrogen bond · cohesion · adhesion · specific heat',
  '',
  '#### The Water Molecule',
  '',
  'Oxygen pulls the shared electrons harder than hydrogen does, so one end of the molecule carries a small negative charge and the other a small positive one. A molecule with charged ends is a <mark>polar molecule</mark>.',
  '',
  '![The weak attraction between the negative end of one molecule and the positive end of another is what holds liquid water together.](' + WATER + '){#fig:water title="Hydrogen Bonding" width=80%}',
  '',
  '#### Cohesion and Adhesion',
  '',
  'Hydrogen bonds pull water molecules toward each other, which is <mark>cohesion</mark>, and toward other polar surfaces, which is <mark>adhesion</mark>. Together they carry water up a stem against gravity, and they are why a paperclip can rest on a full glass.',
  '',
  '#### Specific Heat',
  '',
  'Breaking hydrogen bonds takes energy, so water absorbs a great deal of heat for a small rise in temperature. That high <mark>specific heat</mark> is why coastal towns swing less than inland ones, and why a body of water is a stable place to live.',
  '',
  '#### Water as a Solvent',
  '',
  'Because its ends carry opposite charges, water pulls apart other charged substances and surrounds their pieces, which is why so much dissolves in it. A mixture in which one substance is evenly dispersed through another is a <mark>solution</mark>. Blood, sap and seawater are all solutions, and nearly every reaction in a living cell happens in one.',
  '',
  '#### Acids, Bases, and pH',
  '',
  'A small fraction of water molecules break apart into charged fragments, and the balance between them sets whether a solution is acidic or basic. The pH scale runs from 0 to 14, and each step is a tenfold change, so a drop of two points means a hundredfold difference. Most cells work within a narrow band near neutral and spend real energy staying there.',
  '',
  '#### Try the model {:::interactivity}',
  '',
  'Drag molecules together and watch which orientations form a bond and which do not.',
  '',
  ':::',
  '',
  '### Carbon Compounds',
  '',
  '#### Key Questions',
  '',
  'Why is carbon the backbone of living chemistry? What are the four families of large molecule, and what does each one do?',
  '',
  '#### Vocabulary',
  '',
  'monomer \u00b7 polymer \u00b7 carbohydrate \u00b7 lipid \u00b7 nucleic acid \u00b7 protein \u00b7 amino acid',
  '',
  '#### Why Carbon',
  '',
  'A carbon atom has four electrons available for bonding, so it can join four other atoms at once, including other carbons. That single fact lets carbon build straight chains, branched chains and rings of almost any length. No other common element is anywhere near as versatile, which is why the chemistry of life is carbon chemistry.',
  '',
  '#### Monomers and Polymers',
  '',
  'Most large biological molecules are built the same way: small repeating units, called <mark>monomers</mark>, joined into long chains called <mark>polymers</mark>. Cells build polymers by removing a molecule of water at each join and take them apart by putting one back. The same trick assembles starch, protein and DNA alike.',
  '',
  '#### Carbohydrates',
  '',
  'A <mark>carbohydrate</mark> is made of carbon, hydrogen and oxygen, usually with twice as many hydrogens as oxygens. Sugars are the small ones and supply quick energy; starch and glycogen are storage polymers; cellulose is the polymer plants build cell walls from, and most animals cannot digest it at all.',
  '',
  '#### Lipids',
  '',
  'A <mark>lipid</mark> does not dissolve in water. Fats and oils store more energy per gram than any other molecule, waxes waterproof a leaf or a feather, and a double layer of phospholipids forms the membrane around every cell you have. The shared property is not a shared shape but a shared indifference to water.',
  '',
  '#### Nucleic Acids and Proteins',
  '',
  'A <mark>nucleic acid</mark> stores information: DNA carries the instructions, RNA carries working copies of them. A <mark>protein</mark> does the work, and is a chain of <mark>amino acids</mark> folded into a specific shape. Twenty amino acids in different orders produce enzymes, antibodies, muscle fibre and the channels that let a nerve fire.',
  '',
  '### Which foods store the most energy? {:::quick-lab}',
  '',
  'Burn a shelled peanut, a corn chip and a piece of dried pasta under a measured amount of water, and record how much the temperature rises for each. Predict the order first, then explain the result using what you know about fats and carbohydrates.',
  '',
  ':::',
  '',
  '### Wrap-Up: the anomaly that keeps lakes alive {:::case-study-wrap}',
  '',
  'Ice floats because hydrogen bonds hold the molecules further apart in the solid than in the liquid. The floating layer then insulates the water below, which is the whole reason a frozen lake still has fish in spring.',
  '',
  ':::',
  '',
  // A named section the template’s back cover splices in ({{section:blurb}}).
  '## Blurb',
  '',
  'Three chapters on how biologists turn a hunch into evidence: the marsh experiment that started with one observation, the four systems that share every molecule on the planet, and the strange behaviour of water that keeps a frozen lake alive.',
].join('\n');
