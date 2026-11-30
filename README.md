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

Push a version tag. `.github/workflows/library-release.yml` checks the tree, then releases the tag to dev, staging and
production in that order, through app-ci's `library-release.yml`. Staging and production each wait for the required
reviewer of the GitHub Environment of that name. The portal reads the tagged commit from GitHub, checks every file and
that every peer is already served, and only moves forward: a tag that is not newer than the ones the library was
released from releases nothing.

    git tag v1.2.0 && git push origin v1.2.0

A platform admin can do the same from a terminal, one environment at a time:

    robutler lib push shared --ref v1.2.0                                  # what the tag holds: files, peers, root
    robutler lib release shared --ref v1.2.0 --expect-commit <sha>         # release it

The operator's verb releases any commit, an older one included, and is how a first release reaches a new environment:

    ./infrastructure/admin.sh <env> lib shared <40-hex commit>            # dry run: files, peers, root
    ./infrastructure/admin.sh <env> lib shared <40-hex commit> --apply    # release

While the apps still live in the portal repository, `lib/` is written from the portal's
`public/widgets/shared/` by `pnpm tsx scripts/shared-lib-export.ts --out <this checkout>` (and checked with
`--check`), so a release from here has the same root as the portal's own build.

## Checks

    node test/check.mjs

See LICENSE (Robutler source-available terms) and NOTICE (third-party material).
