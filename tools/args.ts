/**
 * Command-line flags for the tools, read one way everywhere. `--flag value` and
 * `--flag=value` are the same; anything else that starts with `-` is refused
 * rather than ignored. Ignored, `--golden-dir=x` fell back to the committed
 * goldens, and `--manifest=x` with `--write` would have overwritten the
 * committed ROM manifest.
 */

/**
 * The word after a flag, or after its `=`: '' when there is none, undefined when
 * the flag is absent.
 */
export function argValue(argv: readonly string[], flag: string): string | undefined {
  const at = argv.indexOf(flag);
  if (at >= 0) return argv[at + 1] ?? '';
  const joined = argv.find((arg) => arg.startsWith(`${flag}=`));
  return joined?.slice(flag.length + 1);
}

/** Whether a flag's value names something: not empty, and not another flag. */
export function names(value: string): boolean {
  return /^\s*[^\s-]/.test(value);
}

/**
 * The first argument that is not one of `switches`, one of `valued` (with its
 * value after it or after `=`), or that value: null when there is none.
 */
export function unknownArg(
  argv: readonly string[],
  switches: readonly string[],
  valued: readonly string[],
): string | null {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (switches.includes(arg)) continue;
    if (valued.includes(arg)) {
      i += 1;
      continue;
    }
    if (valued.some((flag) => arg.startsWith(`${flag}=`))) continue;
    return arg;
  }
  return null;
}

/**
 * The first of `switches` or `valued` given more than once, in either form: null
 * when none is. Read once each, `--manifest d1 --manifest=d2` wrote d1 and
 * `--manifest=e1 --manifest e2` wrote e2; which one wins is not for a reader of
 * the command to work out.
 */
export function repeatedFlag(
  argv: readonly string[],
  switches: readonly string[],
  valued: readonly string[],
): string | null {
  const seen = new Set<string>();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    let flag: string | undefined;
    if (switches.includes(arg)) flag = arg;
    else if (valued.includes(arg)) {
      flag = arg;
      i += 1;
    } else flag = valued.find((name) => arg.startsWith(`${name}=`));
    if (flag === undefined) continue;
    if (seen.has(flag)) return flag;
    seen.add(flag);
  }
  return null;
}
