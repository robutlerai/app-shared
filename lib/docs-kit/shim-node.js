/**
 * Empty shim for node builtins (`fs`, `path`, …) that esm.sh occasionally
 * leaves as bare imports in node-flavored chunks. Mapped via the import map;
 * a real same-origin file because `data:` script URLs are not in the widget
 * CSP. Everything is inert — browser code paths never call these.
 */
const empty = {};
export default empty;
export const promises = {};
export const readFileSync = undefined;
export const writeFileSync = undefined;
export const existsSync = undefined;
export const join = undefined;
export const resolve = undefined;
export const dirname = undefined;
export const basename = undefined;
export const sep = '/';
export const fileURLToPath = undefined;
export const pathToFileURL = undefined;
export const createRequire = undefined;
