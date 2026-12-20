/**
 * The committed goldens. There are two, and they are NOT the same kind of thing.
 *
 * tank-arena's is generated from the HAND-WRITTEN reference ROM, not from any
 * compiler output. That is what makes it a meaningful target for the compiler
 * rather than a tautology, and why writing it again is harmless: nothing in the
 * compiler can change it.
 *
 * rally's is generated from the COMPILER's own ROM, so on its own it proves only
 * that the compiler still does what it did. It is worth having because other
 * tests hold that output to something that is not the compiler, listed in
 * packages/emulator/test/support/rally-golden.ts. Writing it again is NOT
 * harmless: it would turn any red comparison green, whatever the cause. So this
 * script never replaces it unasked:
 *
 *   npm run golden                      writes tank-arena's; CHECKS rally's, and
 *                                       fails if the two are not equivalent
 *   npm run golden -- --record-rally    replaces rally's, but only if the tests
 *                                       that give it its meaning pass first.
 *                                       New frames are marked NOT YET REVIEWED
 *   npm run golden -- --record-rally --stella-review "who, when, what"
 *                                       the same, naming a review that happened
 *
 * When recording rally's again is legitimate: docs/testing.md, "Goldens".
 */

import { runGolden } from './golden.ts';

process.exitCode = runGolden({ argv: process.argv.slice(2) });
