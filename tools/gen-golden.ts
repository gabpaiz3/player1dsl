/**
 * The committed goldens. There are three, and they are NOT all the same kind of thing.
 *
 * tank-arena's is generated from the HAND-WRITTEN reference ROM, not from any
 * compiler output. That is what makes it a meaningful target for the compiler
 * rather than a tautology, and why writing it again is harmless: nothing in the
 * compiler can change it.
 *
 * rally's and frog-crossing's are generated from the COMPILER's own ROMs, so on
 * their own they prove only that the compiler still does what it did. They are worth
 * having because other tests hold that output to something that is not the compiler,
 * listed in packages/emulator/test/support/rally-golden.ts and frog-golden.ts beside
 * it. Writing one again is NOT harmless: it would turn any red comparison green,
 * whatever the cause. So this script never replaces one unasked:
 *
 *   npm run golden                      writes tank-arena's; CHECKS the other two, and
 *                                       fails if either is not equivalent
 *   npm run golden -- --record-rally    replaces rally's, but only if the tests
 *                                       that give it its meaning pass first.
 *                                       New frames are marked NOT YET REVIEWED
 *   npm run golden -- --record-rally --stella-review "who, when, what"
 *                                       the same, naming a review that happened
 *   npm run golden -- --record-frog-crossing
 *                                       frog-crossing's, under the same rules. One
 *                                       is recorded a run, and the other checked:
 *                                       if it differs, the run exits 1 all the same
 *
 * When recording one again is legitimate: docs/testing.md, "Goldens".
 */

import { runGolden } from './golden.ts';

process.exitCode = runGolden({ argv: process.argv.slice(2) });
