/**
 * The one glob translator in the codebase.
 *
 * Shared by the managed watcher's ignore list and by the fake watcher's event
 * routing, so a test cannot pass against different matching rules than the
 * engine applies. It reads the syntax VS Code documents for `GlobPattern`: a
 * star, a question mark, a globstar segment, a `{a,b}` group, and a `[a-c]` or
 * `[!a-c]` class.
 *
 * This translator is not a replacement for `vscode.GlobPattern`. The patterns a
 * watcher is asked to watch go to the host as they are, and a feature that
 * promises the host's own matching must delegate to it.
 *
 * Two anchorings, because the two call sites mean different things by a match:
 * an ignore entry means "this path ends this way" while a watch pattern means
 * "this whole path looks like this".
 */

/**
 * The most patterns one entry may stand for. Every group multiplies the number,
 * and an entry can come from a setting, so an unbounded one could hang the host.
 */
const MAX_PATTERNS = 1000;

/** The two characters no file name holds, so an entry with one is a glob. */
const WILDCARD = /[*?]/;

/**
 * A group that offers a choice. `{id}` is a name until something else is a glob.
 * The part before the first comma holds none, so there is one way to read a long
 * entry and not one for each comma.
 */
const CHOICE = /\{[^{},]*,[^{}]*\}/;

/** Both separators as `/`, so a pattern reads the same on every platform. */
function toSlashes(path: string): string {
  return path.replaceAll('\\', '/');
}

/**
 * Writes the `{a,b}` groups out: one pattern per combination, the innermost
 * group first so that nested ones work. A brace without its counterpart stays an
 * ordinary character.
 */
function writeOutGroups(pattern: string): readonly string[] {
  const written = new Set<string>();
  const pending = [pattern];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const group = /\{([^{}]*)\}/.exec(next);
    if (group === null) {
      written.add(next);
      continue;
    }
    const before = next.slice(0, group.index);
    const after = next.slice(group.index + group[0].length);
    for (const choice of (group[1] ?? '').split(',')) {
      pending.push(before + choice + after);
    }
    if (written.size + pending.length > MAX_PATTERNS) {
      throw new Error(`The glob "${pattern}" stands for more than ${MAX_PATTERNS} patterns.`);
    }
  }
  return [...written];
}

/** Translates one name of a pattern: what stands between two separators. */
function nameToRegex(name: string): string {
  return name.replace(
    /\*+|\?|\[([!^]?)(\][^[\]]*|[^[\]]+)\]|[$()+.[\]^{|}]/g,
    (token: string, negation: string | undefined, members: string | undefined) => {
      if (members !== undefined) {
        const set = members.replace(/[\\\]^]/g, '\\$&');
        // Neither kind of class reaches into the next folder.
        return negation === '' ? `[${set}]` : `(?!/)[^${set}]`;
      }
      if (token === '?') {
        return '[^/]';
      }
      return token.startsWith('*') ? '[^/]*' : `\\${token}`;
    }
  );
}

/**
 * Translates a glob without groups into a regex body.
 *
 * A globstar is one only as a whole segment, and then it stands for any number
 * of folders, **zero** included: `'**\/*.ts'` covers `a.ts` as well as
 * `src/a.ts`, and `'dist/**'` covers `dist` itself.
 */
function toRegexBody(glob: string): string {
  const segments = glob
    .replace(/(?<=.)\/$/, '')
    .split('/')
    // Two in a row say no more than one does.
    .filter((segment, index, all) => segment !== '**' || all[index + 1] !== '**');

  let body = '';
  for (const [index, segment] of segments.entries()) {
    const separator = index === 0 || segments[index - 1] === '**' ? '' : '/';
    if (segment !== '**') {
      body += separator + nameToRegex(segment);
    } else if (index < segments.length - 1) {
      body += `${separator}(?:.*/)?`;
    } else {
      body += index === 0 ? '.*' : '(?:/.*)?';
    }
  }
  return body;
}

/**
 * Compiles one glob into a matcher over the **tail** of a path — the semantics
 * an ignore list wants, where `*.log` means "any file whose path ends in a
 * `.log` segment" no matter how deep it sits.
 *
 * Anchored on purpose: an unanchored
 * `[^/]*\.log` would also match inside `x.log.txt` and `foo.logs`, and their
 * events would be dropped with the rest. Glob semantics say `*.log` means "a path
 * segment ending the path", not "this substring appears somewhere".
 *
 * A pattern with no star and no question mark is text, and matches anywhere in
 * the path. That is what an ignore list like `['dist']` means in practice, and
 * it lets a caller pass a path as it is, brackets and all.
 *
 * @example
 * ```ts
 * const isLog = compileGlobMatcher('*.log');
 * isLog('/logs/app.log'); // true
 * isLog('/x.log.txt');    // false — `.log` is not the end of the path
 * ```
 */
export function compileGlobMatcher(pattern: string): (filePath: string) => boolean {
  const entries =
    WILDCARD.test(pattern) || CHOICE.test(pattern) ? writeOutGroups(pattern) : [pattern];
  const matchers = entries.map((entry): ((path: string) => boolean) => {
    const glob = toSlashes(entry);
    if (!WILDCARD.test(glob)) {
      return (path) => glob !== '' && path.includes(glob);
    }
    const regex = new RegExp(`(?:^|/)${toRegexBody(glob)}$`);
    return (path) => regex.test(path);
  });
  return (filePath) => {
    const path = toSlashes(filePath);
    return matchers.some((matches) => matches(path));
  };
}

/**
 * Compiles one glob into a matcher over a **whole** path — the semantics a
 * watch pattern wants, where `*.ts` means "a `.ts` file directly here" and only
 * a leading globstar segment reaches into subdirectories.
 *
 * @example
 * ```ts
 * const shallow = compileFullPathGlobMatcher('*.ts');
 * shallow('a.ts');     // true
 * shallow('src/a.ts'); // false — a single star stops at the separator
 * ```
 */
export function compileFullPathGlobMatcher(pattern: string): (filePath: string) => boolean {
  const regexes = writeOutGroups(toSlashes(pattern)).map(
    (glob) => new RegExp(`^${toRegexBody(glob)}$`)
  );
  return (filePath) => {
    const path = toSlashes(filePath);
    return regexes.some((regex) => regex.test(path));
  };
}
