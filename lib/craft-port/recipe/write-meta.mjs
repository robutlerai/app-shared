#!/usr/bin/env node
/*
 * Write a Craft port's `<meta name="robutler:widget">` declaration from ONE source of truth: the
 * shell's SHARED_COMMANDS plus the app's own `commands.mjs` (`APP_META` and `APP_COMMANDS`).
 *
 * Why generated: the parity gate (scripts/check-widget-command-parity.ts) requires every handler the
 * shell registers to be declared in each app's meta, and the meta is a single-quoted HTML attribute
 * where one raw apostrophe silently drops the whole declaration (CLAUDE.md). Writing it by hand per
 * app is how those two things go wrong. The script replaces the existing meta line in index.html and
 * refuses to write a declaration with a straight apostrophe or over 60 KB (the 64 KB widget.json cap
 * minus the manifest's own fields).
 *
 * Usage: node public/widgets/shared/craft-port/recipe/write-meta.mjs public/widgets/<type>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = resolve(process.argv[2] || '.');
const shell = await import(pathToFileURL(resolve(dir, '../shared/craft-port/craft-shell.js')).href);
const app = await import(pathToFileURL(resolve(dir, 'commands.mjs')).href);

const commands = {};
for (const [name, spec] of Object.entries(shell.SHARED_COMMANDS)) commands[name] = decl(spec);
for (const [name, spec] of Object.entries(app.APP_COMMANDS)) {
  if (commands[name]) throw new Error(`${name} is already a shared command`);
  commands[name] = decl(spec);
}
function decl(spec) {
  const d = { description: spec.description };
  if (spec.args) d.args = spec.args;
  if (spec.returns) d.returns = spec.returns;
  return d;
}

const meta = { ...app.APP_META, kind: 'iframe', interface: { description: app.APP_META.description, commands } };
const json = JSON.stringify(meta);
if (json.includes("'")) throw new Error('a straight apostrophe would truncate the single-quoted meta attribute; use a curly one or reword');
if (Buffer.byteLength(json) > 60 * 1024) throw new Error(`meta is ${Buffer.byteLength(json)} bytes; the cap is 60 KB`);

const htmlPath = resolve(dir, 'index.html');
const html = readFileSync(htmlPath, 'utf8');
const re = /<meta name="robutler:widget" content='[^']*' \/>/;
if (!re.test(html)) throw new Error(`no robutler:widget meta line in ${htmlPath}`);
writeFileSync(htmlPath, html.replace(re, `<meta name="robutler:widget" content='${json}' />`));
console.log(`${htmlPath}: ${Object.keys(commands).length} commands, ${Buffer.byteLength(json)} bytes`);
