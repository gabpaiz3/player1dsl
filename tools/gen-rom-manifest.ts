/**
 * Builds every example twice and holds the ROMs to tests/goldens/roms.sha256.
 *
 *   npm run rom-manifest                 check (what CI runs)
 *   npm run rom-manifest -- --write      write the manifest again
 *
 * See tools/rom-manifest.ts, and docs/testing.md, "Goldens", for when writing
 * it again is legitimate.
 */

import { runRomManifest } from './rom-manifest.ts';

process.exitCode = await runRomManifest({ argv: process.argv.slice(2) });
