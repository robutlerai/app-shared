// reda-convert.js: REDA's single-document project (formats v1 to v3, one JSON value) <-> the CASFS tree of ADR 0063
// section 9, losslessly (moved in from the CASFS prototype, ~/portal-reports/2026-10-26-casfs/casfs/reda-convert.mjs,
// where the ten HEY_ROBUTLER versions v84..v110 round-tripped byte for byte). ADR 0063 section 12 is the migration
// that uses it: `migrateDocument` converts, verifies that `toJson(toTree(doc))` gives back the original text EXACTLY
// before anything is committed, and names the original's 30-day keep, so a project is never moved on a conversion
// that loses a byte. The eda app calls it (eda-casfs.patch, CASFS-COMPLETE round 2).
//
//   project.json                 v, name, the cell order, library, libraries, params, uid, tools, simConfigs,
//                                activeConfig, unknown top-level fields
//   analyses.json, flows.json, requirements.json (reqs), baselines.json, manifests.json, sheets.json
//   docs/<key>.md                each document's text, as text
//   cells/<id>/cell.json         the cell's own fields and anything unclassified
//   cells/<id>/schematic.json    comps, wires, junctions, annos, netClasses, netCon
//   cells/<id>/symbol.json       gfx
//   cells/<id>/layout.json       shapes, devices, insts, vias, stack, icDevGen, padRing, drcRules, assembly, icFlow
//   cells/<id>/board.json        traces, pours, mountHoles, boardSize, boardPos, boardOutline, fab, stackup, pkg
//   cells/<id>/mechanical.json   mech
//   cells/<id>/rtl.v, tb.v, program.c   RTL, testbench and firmware text, as plain text files
//   cells/<id>/results.json      extract, spiceRun, redaDrc, redaDlvs, _syn, _tbLast, _scan
//
// [CASFS-PKG] (2026-11-02, HIER-AUDIT #9) FORMAT 2, READABLE. A person opening the tree met cells/cell222/ and a 250 KB line. toTree now writes
// cells/<name>/ (the id stays in cell.json, so a rename is one cheap move), formatted JSON with sorted-stable keys left as the document has
// them (toJson must give the document back byte for byte), and each analysis's result beside the definitions at results/analyses/<n>.json
// (ADR 0063 section 9: "no results" in analyses.json). toJson reads both formats: project.json names `format`, and a tree without it is
// format 1, read as it always was, so no project stops opening. toTreeLegacy keeps the old writer: a Save needs it to know which paths of an
// old tree are the converter's own before it moves them (app.js _casRewrite). Everything else stays: nothing here is a database change.
import { CasError } from './core.js';

const enc = new TextEncoder();
const VIEWS = {
  'schematic.json': ['comps', 'wires', 'junctions', 'annos', 'netClasses', 'netCon'],
  'symbol.json': ['gfx'],
  'layout.json': ['shapes', 'devices', 'insts', 'vias', 'stack', 'icDevGen', 'padRing', 'drcRules', 'assembly', 'icFlow'],
  'board.json': ['traces', 'pours', 'mountHoles', 'boardSize', 'boardPos', 'boardOutline', 'fab', 'stackup', 'pkg'],
  'fpga-flow.json': ['fpgaFlow'], // [FPGA-FP6] an FPGA cell view: part, pins, plan and the last build's summary; the bitstream itself stays out of the project
  'mechanical.json': ['mech'], // [MECH3D-APP-01] a mechanical cell view: its generator and its reda.scene/1 document
  'results.json': ['extract', 'spiceRun', 'redaDrc', 'redaDlvs', '_syn', '_tbLast', '_scan'],
};
const TEXT = { rtl: 'rtl.v', tb: 'tb.v', program: 'program.c' };
const TOP_FILES = { analyses: 'analyses.json', flows: 'flows.json', reqs: 'requirements.json', baselines: 'baselines.json', manifests: 'manifests.json', sheets: 'sheets.json' };
const FIELD_FILE = new Map(Object.entries(VIEWS).flatMap(([f, ks]) => ks.map((k) => [k, f])));
const FORMAT = 2;
const compact = (v) => JSON.stringify(v);
const pretty = (v) => JSON.stringify(v, null, 1) + '\n';
const dirOf = (name) => String(name ?? '').normalize('NFKC').replace(/[^A-Za-z0-9_.~-]+/g, '_').replace(/^\.+/, '_').slice(0, 120) || 'cell';
const td = new TextDecoder();
const safeName = (k) => encodeURIComponent(k).replace(/\./g, '%2E');

export async function toTree(project, docText) { return writeTree(project, docText, 2); }
export async function toTreeLegacy(project, docText) { return writeTree(project, docText, 1); }
async function writeTree(project, docText, format) {
  const json = format >= 2 ? pretty : compact;
  const doc = JSON.parse(docText);
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.cells)) throw new CasError('Cas:ConvertRefused', 'not a REDA project document (no cells list)');
  /* [NOT-A-DESIGN] (2026-11-26, lane APPS-CASFS vs2; the local migrate-all dry run, L36 repro d6ede4a9 and 8c0a9d79: {"v":3,"cells":["sc_int1","sc_int2"]})
     A CELL THAT IS NOT AN OBJECT IS REFUSED BY NAME. The loop below walks a cell with Object.entries, so a string cell was written as one key per
     character and read back as an object: migrateDocument's byte check then refused it as "differs from the document at character 16", which
     names no reason. The app never writes such a document; whatever does is told what is wrong, and nothing is written. */
  for (let i = 0; i < doc.cells.length; i++) { const c = doc.cells[i]; if (!c || typeof c !== 'object' || Array.isArray(c)) throw new CasError('Cas:ConvertRefused', `cell ${i + 1} of the cells list is ${c === null ? 'null' : Array.isArray(c) ? 'a list' : 'a ' + typeof c}, not a cell: not a REDA project document`, { at: i }); }
  const topKeys = Object.keys(doc);
  const proj = { _keys: topKeys, cellDirs: [] }; if (format >= 2) proj.format = format;
  const seen = new Set();
  for (const c of doc.cells) {
    let dir = format >= 2 ? dirOf(c.name ?? c.id) : String(c.id ?? 'cell');
    let n = 1; const base = dir; while (seen.has(dir) || (format >= 2 && seen.has(dir.toLowerCase())) || !/^[A-Za-z0-9_.~-]{1,200}$/.test(dir) || dir === '.' || dir === '..') dir = `${base.replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 190)}~${n++}`;
    seen.add(dir); seen.add(dir.toLowerCase()); proj.cellDirs.push(dir);
    const files = {}; const cellRest = { _keys: Object.keys(c) };
    for (const [k, v] of Object.entries(c)) {
      if (TEXT[k] && typeof v === 'string') { files[TEXT[k]] = v; cellRest._text = { ...(cellRest._text || {}), [k]: TEXT[k] }; continue; }
      const f = FIELD_FILE.get(k);
      if (f) (files[f] ||= {})[k] = v; else cellRest[k] = v;
    }
    await project.write(`cells/${dir}/cell.json`, enc.encode(json(cellRest)), { mediaType: 'application/vnd.reda.cell+json' });
    for (const [f, v] of Object.entries(files)) await project.write(`cells/${dir}/${f}`, enc.encode(typeof v === 'string' ? v : json(v)), { mediaType: typeof v === 'string' ? 'text/plain' : 'application/json' });
  }
  for (const k of topKeys) {
    if (k === 'cells') continue;
    if (format >= 2 && k === 'analyses' && Array.isArray(doc.analyses) && doc.analyses.some((a) => a && typeof a === 'object' && !Array.isArray(a) && 'result' in a)) {
      const defs = doc.analyses.map((a, i) => { if (!a || typeof a !== 'object' || Array.isArray(a) || !('result' in a)) return a; const keys = Object.keys(a), { result, ...rest } = a; proj.results = proj.results || []; proj.results.push({ i, at: keys.indexOf('result') }); return { rest, result, i }; });
      for (const d of defs) if (d && d.rest && 'i' in d && 'result' in d) await project.write(`results/analyses/${d.i}.json`, enc.encode(json(d.result)), { mediaType: 'application/json' });
      await project.write('analyses.json', enc.encode(json(defs.map((d) => (d && d.rest && 'result' in d && 'i' in d ? d.rest : d)))), { mediaType: 'application/json' }); continue;
    }
    if (TOP_FILES[k]) { await project.write(TOP_FILES[k], enc.encode(json(doc[k])), { mediaType: 'application/json' }); continue; }
    if (k === 'docs' && doc.docs && typeof doc.docs === 'object' && !Array.isArray(doc.docs) && Object.values(doc.docs).every((v) => typeof v === 'string')) {
      proj.docKeys = Object.keys(doc.docs);
      for (const [dk, text] of Object.entries(doc.docs)) await project.write(`docs/${safeName(dk)}.md`, enc.encode(text), { mediaType: 'text/markdown' });
      continue;
    }
    proj[k] = doc[k];
  }
  await project.write('project.json', enc.encode(json(proj)), { mediaType: 'application/vnd.reda.project+json' });
}

const readText = async (p, path) => td.decode(await p.read(path));
const exists = async (p, path) => { try { await p.stat(path); return true; } catch (e) { if (e.code === 'Cas:NotFound') return false; throw e; } };

export async function toJson(project) {
  const proj = JSON.parse(await readText(project, 'project.json'));
  const out = {};
  for (const k of proj._keys) {
    if (k === 'cells') {
      out.cells = [];
      for (const dir of proj.cellDirs) {
        const rest = JSON.parse(await readText(project, `cells/${dir}/cell.json`));
        const parts = {};
        for (const f of Object.keys(VIEWS)) if (await exists(project, `cells/${dir}/${f}`)) Object.assign(parts, JSON.parse(await readText(project, `cells/${dir}/${f}`)));
        for (const [k2, f] of Object.entries(rest._text || {})) parts[k2] = await readText(project, `cells/${dir}/${f}`);
        const cell = {};
        for (const ck of rest._keys) cell[ck] = ck in parts ? parts[ck] : rest[ck];
        out.cells.push(cell);
      }
    } else if (k === 'analyses' && proj.results) {
      const list = JSON.parse(await readText(project, 'analyses.json'));
      for (const { i, at } of proj.results) { const a = list[i], e = Object.entries(a); e.splice(at, 0, ['result', JSON.parse(await readText(project, `results/analyses/${i}.json`))]); list[i] = Object.fromEntries(e); }
      out.analyses = list;
    } else if (TOP_FILES[k]) out[k] = JSON.parse(await readText(project, TOP_FILES[k]));
    else if (k === 'docs' && proj.docKeys) { out.docs = {}; for (const dk of proj.docKeys) out.docs[dk] = await readText(project, `docs/${safeName(dk)}.md`); }
    else out[k] = proj[k];
  }
  return JSON.stringify(out);
}

// The original is kept this long after a migration (ADR 0063 section 12), then the caller may remove it.
toTreeLegacy.toJson = toJson;
export const ORIGINAL_KEEP_DAYS = 30;
export const formatOf = async (project) => { try { return JSON.parse(await readText(project, 'project.json')).format || 1; } catch (e) { if (e.code === 'Cas:NotFound') return 0; throw e; } };
export const CONVERT_FORMAT = FORMAT;

// Convert `docText` into `project` (an open tree.js Project with an empty or scratch tree), then rebuild the
// document from the tree and compare it with the original byte for byte. Refuses by name on any difference, so
// the caller commits only a lossless conversion. Returns what the caller records beside the original.
export async function migrateDocument(project, docText, { now = new Date() } = {}) {
  await toTree(project, docText);
  const back = await toJson(project);
  if (back !== docText) {
    let at = 0;
    while (at < back.length && back[at] === docText[at]) at++;
    throw new CasError('Cas:ConvertRefused', `the converted project differs from the document at character ${at}; nothing was moved`, { at });
  }
  const keepUntil = new Date(now.getTime() + ORIGINAL_KEEP_DAYS * 86_400_000).toISOString();
  return { kind: 'reda.migration/1', from: 'document', bytes: enc.encode(docText).length, migratedAt: now.toISOString(), keepOriginalUntil: keepUntil };
}
