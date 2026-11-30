# app-shared

The shared modules of Robutler apps, released as the CASFS library `shared`.

- `lib/` is the served tree: what a release holds, byte for byte. Modules reach each other by relative
  path and carry no `?v=` cache keys. `lib/library.json` names the library, its licence and its peers.
- Apps pin a release in their `widget.json` and import
  `@shared/<path>` (for example `import { mountCollab } from '@shared/collab-kit.js'`). The frame's import
  map resolves `@shared/` to `/lib/shared/<root>/` on the app's own origin. A portal draft may say
  `"libs": { "shared": "release/<n>" }` (frozen to the root at publish). An app REPOSITORY commits the frozen form,
  the 64-character root plus each peer as `npm:<pkg>@<version>#<root>`: run
  `pnpm tsx scripts/lib-pin.ts <repo>/app/widget.json --portal <env> --set shared=release/<n>` from the portal tree.
- Peers (yjs, the Hocuspocus provider and what they import) are imported by bare name. An app pinned to the
  library gets the same exact versions in its `libs`; one frame holds one copy of each.

## Releasing

A release names one commit:

    ./infrastructure/admin.sh <env> lib shared <40-hex commit>            # dry run: files, peers, root
    ./infrastructure/admin.sh <env> lib shared <40-hex commit> --apply    # release

While the apps still live in the portal repository, `lib/` is written from the portal's
`public/widgets/shared/` by `pnpm tsx scripts/shared-lib-export.ts --out <this checkout>` (and checked with
`--check`), so a release from here has the same root as the portal's own build.

## Checks

    node test/check.mjs

See LICENSE (Robutler source-available terms) and NOTICE (third-party material).
