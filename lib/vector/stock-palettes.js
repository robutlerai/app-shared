/**
 * stock-palettes.js — curated STOCK PALETTES (self-authored hex sets, no
 * third-party licensing): comics, manga, retro print and deck-ready themes.
 * Same shape as installed swatch packs ({ name, groups: [{ name, colors:
 * [{ n, c }] }] }); they surface beside Open Color in the palette row of
 * every colour picker and in the Library tab.
 */

export const STOCK_PALETTES = [
  { id: 'comic-pop', name: 'Comic Pop', groups: [
    { name: 'ink + paper', colors: [{ n: 'ink', c: '#141414' }, { n: 'warm-ink', c: '#2b2118' }, { n: 'paper', c: '#f7f1df' }, { n: 'aged-paper', c: '#efe3bd' }] },
    { name: 'primaries', colors: [{ n: 'hero-red', c: '#d7263d' }, { n: 'hero-blue', c: '#1b6ca8' }, { n: 'hero-yellow', c: '#f7c948' }, { n: 'sidekick-green', c: '#2e933c' }] },
    { name: 'ben-day', colors: [{ n: 'dot-cyan', c: '#59c1e8' }, { n: 'dot-magenta', c: '#ef6eb5' }, { n: 'dot-flesh', c: '#f6c9a0' }, { n: 'dot-shadow', c: '#7469b6' }] },
  ] },
  { id: 'manga-tone', name: 'Manga Tone', groups: [
    { name: 'ink ramp', colors: [{ n: 'sumi-100', c: '#101014' }, { n: 'sumi-80', c: '#33333b' }, { n: 'sumi-60', c: '#5a5a64' }, { n: 'sumi-40', c: '#8b8b95' }, { n: 'sumi-20', c: '#c2c2c9' }, { n: 'sumi-10', c: '#e3e3e8' }, { n: 'paper', c: '#fafaf7' }] },
    { name: 'accents', colors: [{ n: 'blush', c: '#e86a73' }, { n: 'indigo', c: '#3d4a8a' }, { n: 'sakura', c: '#f4c6cf' }] },
  ] },
  { id: 'print-1950s', name: '1950s Print', groups: [
    { name: 'press', colors: [{ n: 'press-black', c: '#221f1a' }, { n: 'cream', c: '#f6e7bd' }, { n: 'faded-red', c: '#c84a3b' }, { n: 'teal', c: '#3d7f79' }, { n: 'mustard', c: '#d9a53a' }, { n: 'powder-blue', c: '#9cc3d5' }] },
    { name: 'accents', colors: [{ n: 'pulp-navy', c: '#1f3a5f' }, { n: 'brick', c: '#a24936' }, { n: 'olive', c: '#7d8c4c' }] },
  ] },
  { id: 'pulp', name: 'Retro Pulp', groups: [
    { name: 'pulp', colors: [{ n: 'midnight', c: '#152238' }, { n: 'ochre', c: '#cf9d3c' }, { n: 'brick', c: '#a63c2e' }, { n: 'cream', c: '#f2e6c9' }, { n: 'forest', c: '#2f5d46' }, { n: 'plum', c: '#5b3550' }] },
  ] },
  { id: 'neo-deck', name: 'Neo Deck', groups: [
    { name: 'surface', colors: [{ n: 'void', c: '#0a0a0c' }, { n: 'panel', c: '#141419' }, { n: 'card', c: '#1e1e26' }, { n: 'line', c: '#2c2c38' }, { n: 'text', c: '#f5f5f7' }, { n: 'muted', c: '#9a9aa8' }] },
    { name: 'accents', colors: [{ n: 'violet', c: '#8b5cf6' }, { n: 'lime', c: '#c8f04d' }, { n: 'coral', c: '#ff6f61' }, { n: 'sky', c: '#4cc3ff' }] },
  ] },
];
