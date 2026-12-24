/**
 * `vscode-ext-kit l10n`: the messages in the source against their translations.
 *
 * Two parts. The reader is called directly, over the ways a message can be
 * written and the things that only look like one: what it does not find is what
 * the command would not know to miss. The command itself runs as a child process
 * on an extension written to a temporary directory.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

declare const process: { readonly execPath: string };

interface Found {
  readonly message: string;
  readonly comments: readonly string[];
  readonly given: number | undefined;
  readonly line: number;
}

interface Reader {
  readonly messagesIn: (
    source: string,
    markers?: ReadonlySet<string>
  ) => {
    readonly messages: readonly Found[];
    readonly elsewhere: readonly number[];
    readonly broken: readonly number[];
  };
  readonly keyOf: (found: Found) => string;
}

const { messagesIn, keyOf } = (await import(
  pathToFileURL(resolve('bin', 'source-messages.mjs')).href
)) as Reader;

describe('the messages in the source', () => {
  const keys = (source: string, ...markers: string[]): readonly string[] =>
    messagesIn(source, new Set(markers)).messages.map(keyOf);

  it('finds a message however the service was reached', () => {
    const source = `
      l10n.t('plain'); context.l10n.t("of a context"); vscode.l10n.t(\`of VS Code\`);
      this.#l10n.t('of a field'); services.l10n?.t('optional'); this.l10n!.t('asserted');
      localization.t('by its other name');
      l10n
        .t(
          // for the button
          'on lines of its own',
        );
    `;

    expect(keys(source)).toEqual([
      'plain',
      'of a context',
      'of VS Code',
      'of a field',
      'optional',
      'asserted',
      'by its other name',
      'on lines of its own',
    ]);
  });

  it('reads a text as the program does', () => {
    const source = String.raw`
      l10n.t('It\'s \u0041\x42\u{1F600}\n\tnow');
      l10n.t('one ' + "two " + ${'`three`'});
      l10n.t('goes \
on');
    `;

    expect(keys(source)).toEqual(["It's AB\u{1F600}\n\tnow", 'one two three', 'goes on']);
    // A template has the same line ends whatever the file has.
    expect(keys('l10n.t(`a\r\nb`)')).toEqual(['a\nb']);
  });

  it('puts the comments for translators in the key, as VS Code does', () => {
    const source = `
      l10n.t({ message: 'Open', comment: 'The verb' });
      l10n.t({ comment: ['A state', ', of a file'], args: [name], 'message': 'Open' });
      l10n.t({ message: 'Open {0}', args: [name] });
    `;

    expect(keys(source)).toEqual(['Open/The verb', 'Open/A state, of a file', 'Open {0}']);
  });

  it('finds a message inside another, and inside a template', () => {
    const source =
      "l10n.t('outer {0}', l10n.t('inner')); `a ${l10n.t('in a template')} ${f(`${l10n.t('deeper')}`)}`;" +
      "const o = `${{ a: 1 }.a}`; l10n.t('after it');";

    expect(keys(source)).toEqual(['outer {0}', 'inner', 'in a template', 'deeper', 'after it']);
  });

  it('is not misled by what only looks like a call, or like a text', () => {
    const source = `
      // l10n.t('in a comment')
      /**
       * l10n.t('in another'), and it's not closed
       */
      const a = "l10n.t('in a text')", b = /l10n.t('in an expression')/;
      const c = x / l10n.t('divides a name').length / 2;
      const d = f(x) / l10n.t('divides a call').length / 2, e = i++ / l10n.t('and a step').length / 2;
      s.replace(/['"\`]/g, l10n.t('after an expression'));
      s.split(/[/'"]/); return /'/.test(s) || l10n.t('after a class');
      i18n.t('of something else'); t('of nothing'); l10n.table('another method');
      l10n.t; const g = <p><b>x</b>{l10n.t('in markup')}</p>;
    `;

    expect(keys(source)).toEqual([
      'divides a name',
      'divides a call',
      'and a step',
      'after an expression',
      'after a class',
      'in markup',
    ]);
  });

  it('says where a message comes from elsewhere', () => {
    const source =
      'l10n.t(label);\nl10n.t(`Found ${n}`);\nl10n.t(a ? "b" : "c");\nl10n.t({ message });';

    expect(messagesIn(source)).toMatchObject({ messages: [], elsewhere: [1, 2, 3, 4] });
  });

  it('takes the functions it is told of for ones that mark a message', () => {
    const source = `
      export function translatable(message: string): string { return message; }
      const labels = { fast: translatable('Fast'), slow: i18n.translatable('Slow {0}') };
    `;

    expect(keys(source)).toEqual([]);
    expect(messagesIn(source, new Set(['translatable']))).toMatchObject({
      // There are no values yet where it is only marked.
      messages: [{ message: 'Fast' }, { message: 'Slow {0}', given: undefined }],
      elsewhere: [],
    });
  });

  it('counts the values a call gives, where that can be known', () => {
    const given = (call: string): number | undefined => messagesIn(call).messages[0]?.given;

    expect(given("l10n.t('{0}')")).toBe(0);
    expect(given("l10n.t('{0} {1}', f(a, [b, c]), { d, e }.d,)")).toBe(2);
    expect(given("l10n.t({ message: '{0}', args: [a, b] })")).toBe(2);
    expect(given("l10n.t({ message: '{0}' })")).toBe(0);
    expect(given("l10n.t('{0}', ...values)")).toBeUndefined();
    expect(given("l10n.t('{name}', { name })")).toBeUndefined();
    expect(given("l10n.t({ message: '{0}', args: values })")).toBeUndefined();
    expect(given("l10n.t({ message: '{0}', args })")).toBeUndefined();
    // The names that are told are looked at in addition.
    expect(messagesIn("l10n.t('{0}')", new Set(['t'])).messages[0]?.given).toBe(0);
  });

  it('says where it may have lost its way', () => {
    // Markup, where an apostrophe opens nothing.
    const markup = "const a = 1;\nconst b = <p>Don't</p>;\n";

    expect(messagesIn(`${markup}l10n.t('after it');`)).toMatchObject({
      messages: [{ message: 'after it', line: 3 }],
      broken: [2],
    });
    expect(messagesIn('l10n;\nconst c = `never\nclosed').broken).toEqual([2]);
    // Nothing can be lost in a file that has no call.
    expect(messagesIn(markup).broken).toEqual([]);
  });
});

interface Problem {
  readonly kind: string;
  readonly file: string;
  readonly key?: string;
  readonly at?: string;
}

// Each case starts a Node process, which a busy machine can hold up for seconds.
describe('vscode-ext-kit l10n', { timeout: 30_000 }, () => {
  const scratch: string[] = [];
  afterEach(() => {
    for (const dir of scratch.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  /** An extension whose translations agree, with `changes` made to its files. */
  function extension(changes: Readonly<Record<string, string | object | undefined>> = {}): string {
    const dir = mkdtempSync(join(tmpdir(), 'vek-l10n-'));
    scratch.push(dir);
    const files = {
      'package.json': {
        l10n: './l10n',
        contributes: { commands: [{ command: 'sample.open', title: '%command.open%' }] },
      },
      'package.nls.json': { 'command.open': 'Open' },
      'package.nls.ja.json': { 'command.open': '開く' },
      'l10n/bundle.l10n.json': { 'Moved {0} to {1}': 'Moved {0} to {1}' },
      'l10n/bundle.l10n.ja.json': { 'Moved {0} to {1}': '{0} を {1} に移しました' },
      'src/move.ts': "context.l10n.t('Moved {0} to {1}', from, to);\n",
      // Neither is part of the extension.
      'src/move.test.ts': "l10n.t('in a test');\n",
      'src/test/index.ts': "l10n.t('in another');\n",
      ...changes,
    };
    for (const [file, content] of Object.entries(files)) {
      if (content !== undefined) {
        mkdirSync(dirname(join(dir, file)), { recursive: true });
        writeFileSync(
          join(dir, file),
          typeof content === 'string' ? content : `${JSON.stringify(content, null, 2)}\n`,
          'utf8'
        );
      }
    }
    return dir;
  }

  function run(
    cwd: string,
    ...args: readonly string[]
  ): { readonly code: number; readonly stdout: string; readonly stderr: string } {
    try {
      const stdout = execFileSync(
        process.execPath,
        [resolve('bin', 'vscode-ext-kit.mjs'), 'l10n', ...args],
        { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
      );
      return { code: 0, stdout, stderr: '' };
    } catch (error) {
      const failed = error as { status?: number; stdout?: string; stderr?: string };
      return {
        code: failed.status ?? -1,
        stdout: failed.stdout ?? '',
        stderr: failed.stderr ?? '',
      };
    }
  }

  /** What `--format json` says, one line for each problem. */
  function problemsOf(cwd: string, ...args: readonly string[]): readonly string[] {
    const { stdout } = run(cwd, '--format', 'json', ...args);
    return (JSON.parse(stdout) as { problems: Problem[] }).problems.map(({ kind, file, key, at }) =>
      [
        `${kind} ${file}`,
        ...(key === undefined ? [] : [key]),
        ...(at === undefined ? [] : [at]),
      ].join(' | ')
    );
  }

  it('exits 0 with a summary when the translations agree', () => {
    const result = run(extension());

    expect(result.code).toBe(0);
    expect(result.stdout.trim()).toBe(
      'l10n ok: 1 message(s) in 1 file(s) and 1 key(s) of package.json, translated into ja'
    );
  });

  it('reports a message that was reworded, on both sides, and exits 1', () => {
    const dir = extension({
      'src/move.ts': "// Nothing here.\ncontext.l10n.t('{0} is now in {1}', from, to);\n",
    });
    const result = run(dir);

    expect(result.code).toBe(1);
    expect(result.stdout).toContain(
      'l10n/bundle.l10n.ja.json: no translation\n  "{0} is now in {1}" (src/move.ts:2)\n'
    );
    expect(result.stdout).toContain(
      'l10n/bundle.l10n.ja.json: not used any more\n  "Moved {0} to {1}"\n'
    );
    // What translators start from is behind too, which --write settles.
    expect(problemsOf(dir)).toHaveLength(4);
    expect(problemsOf(dir, '--write')).toEqual([
      'untranslated l10n/bundle.l10n.ja.json | {0} is now in {1} | src/move.ts:2',
      'unused l10n/bundle.l10n.ja.json | Moved {0} to {1}',
    ]);
  });

  it('reports a translation that would come out wrong', () => {
    const translated = (text: unknown): readonly string[] =>
      problemsOf(extension({ 'l10n/bundle.l10n.ja.json': { 'Moved {0} to {1}': text } }));

    expect(translated('')).toEqual([
      'untranslated l10n/bundle.l10n.ja.json | Moved {0} to {1} | src/move.ts:1',
    ]);
    for (const text of ['{0} を移しました', '{0} を {1} に {2}', '{0} を {l} に']) {
      expect(translated(text)).toEqual([
        'placeholders l10n/bundle.l10n.ja.json | Moved {0} to {1} | src/move.ts:1',
      ]);
    }
    // In another order, and one of them twice.
    expect(translated('{1} へ {0} を移しました（{0}）')).toEqual([]);
    // The form that translators start from has comments. A translation cannot.
    expect(translated({ message: '{0} を {1} に移しました', comment: ['A file'] })).toEqual([
      'object l10n/bundle.l10n.ja.json | Moved {0} to {1} | src/move.ts:1',
    ]);
  });

  it('reports a call that gives fewer values than its message has placeholders', () => {
    const dir = extension({ 'src/move.ts': "context.l10n.t('Moved {0} to {1}', from);\n" });

    expect(problemsOf(dir)).toEqual(['values src/move.ts | Moved {0} to {1} | src/move.ts:1']);
  });

  it('compares the keys of package.json with their texts', () => {
    const dir = extension({
      'package.nls.json': { 'command.close': 'Close' },
      'package.nls.ja.json': { 'command.open': '' },
    });

    expect(problemsOf(dir)).toEqual([
      'textless package.nls.json | command.open',
      'unused package.nls.json | command.close',
      'untranslated package.nls.ja.json | command.open',
    ]);
  });

  it('reports a language that has only one of its two files', () => {
    const dir = extension({
      'package.nls.ja.json': undefined,
      'package.nls.de.json': { 'command.open': 'Öffnen' },
    });

    expect(problemsOf(dir)).toEqual([
      'absent l10n/bundle.l10n.de.json',
      'absent package.nls.ja.json',
    ]);
  });

  it('reports files that VS Code does not read', () => {
    const bundle = { 'Moved {0} to {1}': '{0} {1}' };
    const dir = extension({
      // The messages in the source are the English ones, so this one is of no use.
      'l10n/bundle.l10n.en.json': bundle,
      'l10n/bundle.l10n.zh-CN.json': bundle,
      'package.nls.zh-cn.json': { 'command.open': '打开' },
    });

    expect(problemsOf(dir)).toEqual([
      'english l10n/bundle.l10n.en.json',
      'case l10n/bundle.l10n.zh-CN.json',
    ]);
  });

  it('misses nothing in English, which package.nls.json is in', () => {
    const manifest = {
      l10n: './l10n',
      contributes: { commands: [{ title: '%command.open%' }, { title: '%command.color%' }] },
    };
    const files = {
      'package.json': manifest,
      'package.nls.json': { 'command.open': 'Open', 'command.color': 'Pick a Color' },
      'package.nls.ja.json': { 'command.open': '開く', 'command.color': '色を選ぶ' },
    };

    // What differs in a kind of English is all that its file has to have.
    const british = { 'command.color': 'Pick a Colour' };
    expect(problemsOf(extension({ ...files, 'package.nls.en-gb.json': british }))).toEqual([]);
    expect(
      problemsOf(
        extension({
          ...files,
          'package.nls.en-gb.json': { 'command.color': '', 'command.gone': 'Gone' },
        })
      )
    ).toEqual([
      'untranslated package.nls.en-gb.json | command.color',
      'unused package.nls.en-gb.json | command.gone',
    ]);
  });

  it('reports a package.json that does not name the folder, once there is a translation', () => {
    const manifest = { contributes: { commands: [{ title: '%command.open%' }] } };

    expect(problemsOf(extension({ 'package.json': manifest }))).toEqual(['folder package.json']);
    // An extension that is only in English has nothing to be loaded.
    const english = extension({
      'package.json': manifest,
      'package.nls.ja.json': undefined,
      'l10n/bundle.l10n.json': undefined,
      'l10n/bundle.l10n.ja.json': undefined,
    });
    expect(run(english)).toMatchObject({
      code: 0,
      stdout: expect.stringContaining('without a translation') as string,
    });
  });

  it('writes what translators start from, sorted and with their comments', () => {
    const dir = extension({
      'l10n/bundle.l10n.json': '{\n    "Old": "Old"\n}\n',
      'src/open.ts': "l10n.t({ message: 'Open', comment: 'The verb' }); l10n.t('Close');\n",
    });
    const result = run(dir, '--write');

    expect(result.stdout).toContain('wrote 3 message(s) to l10n/bundle.l10n.json');
    expect(readFileSync(join(dir, 'l10n', 'bundle.l10n.json'), 'utf8')).toBe(
      `${JSON.stringify(
        {
          Close: 'Close',
          'Moved {0} to {1}': 'Moved {0} to {1}',
          'Open/The verb': { message: 'Open', comment: ['The verb'] },
        },
        null,
        4
      )}\n`
    );
  });

  it('writes that file where there is none, and makes its folder', () => {
    const dir = extension({
      'package.nls.ja.json': undefined,
      'l10n/bundle.l10n.json': undefined,
      'l10n/bundle.l10n.ja.json': undefined,
    });

    expect(run(dir, '--write').code).toBe(0);
    expect(readFileSync(join(dir, 'l10n', 'bundle.l10n.json'), 'utf8')).toBe(
      '{\n  "Moved {0} to {1}": "Moved {0} to {1}"\n}\n'
    );
  });

  it('writes nothing when a message may be missing from it', () => {
    const dir = extension({ 'src/view.tsx': "l10n.t('Shown'); const b = <p>Don't</p>;\n" });
    const result = run(dir, '--write');

    expect(result.code).toBe(1);
    expect(result.stdout).toContain('l10n/bundle.l10n.json was not written');
    expect(result.stdout).toContain('may be misread\n  src/view.tsx:1\n');
    expect(readFileSync(join(dir, 'l10n', 'bundle.l10n.json'), 'utf8')).not.toContain('Shown');
  });

  it('does without that file when there is none, and says what it could not compare', () => {
    const dir = extension({
      'l10n/bundle.l10n.json': undefined,
      'src/modes.ts': "const mode = mark('Fast');\ncontext.l10n.t(mode);\n",
    });
    const result = run(dir);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('not compared: 1 call(s)');
    expect(result.stdout).toContain('the first at src/modes.ts:2');
    expect(result.stdout).toContain('--call');
    expect(problemsOf(dir, '--call', 'mark')).toEqual([
      'untranslated l10n/bundle.l10n.ja.json | Fast | src/modes.ts:1',
    ]);
  });

  it('takes other folders than src, and explains one that is not there', () => {
    const dir = extension({ 'lib/more.ts': "l10n.t('More');\n" });

    expect(problemsOf(dir, 'src', 'lib')).toContain(
      'untranslated l10n/bundle.l10n.ja.json | More | lib/more.ts:1'
    );
    const result = run(dir, 'sources');
    expect(result.code).toBe(2);
    expect(result.stderr).toContain('sources is not a folder; name the one that has the source');
  });

  it('explains a file that is not JSON, and names it', () => {
    const result = run(extension({ 'l10n/bundle.l10n.ja.json': '{ "a": ' }));

    expect(result.code).toBe(2);
    expect(result.stderr).toMatch(/bundle\.l10n\.ja\.json is not valid JSON/u);
  });
});
