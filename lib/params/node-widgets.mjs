/*
 * node-widgets.mjs: lets a node test load app modules that import shared code by its page URL (/widgets/shared/...?v=N), the way every
 * app must (tests/unit/widgets/bundle-closure-dangling-refs.test.ts refuses a relative ../shared reference: it escapes the app bundle).
 * Import it FIRST, then load the app modules with a dynamic import(): a static import is resolved before this hook is registered.
 * [PARAMS-NODE-01] (2026-11-13, lane FASHION-L4)
 */
import { register } from 'node:module'
const PUBLIC = new URL('../../../', import.meta.url).href // public/
register('data:text/javascript,' + encodeURIComponent(`export async function resolve (s, c, next) { if (s.startsWith('/widgets/')) return { url: ${JSON.stringify(PUBLIC)} + s.slice(1), shortCircuit: true }; return next(s, c) }`))
