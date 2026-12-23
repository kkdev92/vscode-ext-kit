import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * The examples in the doc comments under `src/`, compiled.
 *
 * An editor shows them on hover and the API reference prints them, so they are
 * copied more than any page is, and nothing else runs them. Every fenced `ts`
 * block in a doc comment is compiled here against the working tree.
 *
 * An example is a fragment and leaves open the names its reader has. Each of
 * those is declared before the example is compiled, as the first that applies of
 *
 * - what the documentation always means by that name (`CONVENTIONS`)
 * - what `src/` exports under it, the file with the example before the others
 * - a token or a contract, where the name stands in the place of one
 * - `any`
 *
 * So this settles that an example calls the API as it is. Whether it also does
 * what its comment says is for its author to try.
 */
const KIT = '@kkdev92/vscode-ext-kit';

const CONVENTIONS: Readonly<Record<string, string>> = {
  app: `import('${KIT}').Extension`,
  ask: `import('${KIT}').QuickInputService`,
  clipboard: `import('${KIT}').ClipboardService`,
  commands: `import('${KIT}').CommandsService`,
  context: `import('${KIT}').OperationContext`,
  editor: `import('${KIT}').ActiveEditor`,
  editors: `import('${KIT}').EditorService`,
  extensionContext: `import('vscode').ExtensionContext`,
  l10n: `import('${KIT}').LocalizationService`,
  list: `import('${KIT}').ManagedTreeView`,
  logger: `import('${KIT}').Logger`,
  module: `import('${KIT}').ModuleBuilder`,
  notify: `import('${KIT}').NotificationService`,
  panel: `import('${KIT}').ManagedWebviewPanel`,
  plan: `import('${KIT}').ApplicationPlan`,
  sidebar: `import('${KIT}').ManagedWebviewView`,
  status: `import('${KIT}').ManagedStatusBarItem`,
  view: `import('${KIT}').ManagedWebview`,
  webviews: `import('${KIT}').WebviewService`,
  workspace: `import('${KIT}').WorkspaceService`,
};

/** Diagnostics that only say an example is a fragment. */
const FRAGMENT: ReadonlySet<number> = new Set([
  1108, // `return` outside a function: the example is the inside of a handler.
  2347, // Type arguments on a call to something that is declared as `any`.
]);

interface Example {
  readonly file: string;
  readonly line: number;
  readonly code: string;
}

const posix = (path: string): string => path.split('\\').join('/');

function examplesIn(file: string): Example[] {
  const text = readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
  return [...text.matchAll(/\/\*\*[\s\S]*?\*\//g)].flatMap((comment) =>
    [...comment[0].matchAll(/```(?:ts|typescript)\n([\s\S]*?)```/g)].map((fence) => ({
      file,
      line: text.slice(0, comment.index + fence.index).split('\n').length + 1,
      // A comment cannot contain its own end, so an example writes it `*\/`.
      code: (fence[1] ?? '').replaceAll(/^\s*\* ?/gm, '').replaceAll('*\\/', '*/'),
    }))
  );
}

/** Each subpath the package exports, with the source file behind it. */
function entryPoints(): [specifier: string, file: string][] {
  const manifest = JSON.parse(readFileSync('package.json', 'utf8')) as {
    readonly exports: Readonly<Record<string, string | { readonly types?: string }>>;
  };
  return Object.entries(manifest.exports).flatMap(([subpath, target]) =>
    typeof target === 'object' && target.types !== undefined
      ? [
          [
            KIT + subpath.slice(1),
            target.types.replace('./dist/', 'src/').replace(/\.d\.ts$/, '.ts'),
          ],
        ]
      : []
  );
}

/** Compiles the examples and lists what is wrong with them as `file:line message`. */
function problemsIn(examples: readonly Example[], sources: readonly string[]): string[] {
  const entries = entryPoints();
  const { config } = ts.readConfigFile('tsconfig.samples.json', (path) =>
    ts.sys.readFile(path)
  ) as {
    config: unknown;
  };
  const options: ts.CompilerOptions = {
    ...ts.parseJsonConfigFileContent(config, ts.sys, '.').options,
    // No DOM: with it, a `status` or `event` that an example leaves open would
    // be a property of `window`.
    lib: ['lib.es2023.d.ts', 'lib.esnext.disposable.d.ts'],
    types: ['vscode', 'node'],
    // A callback handed to something that is `any` has nothing to type it.
    noImplicitAny: false,
    paths: Object.fromEntries(entries.map(([specifier, file]) => [specifier, [resolve(file)]])),
  };

  const host = ts.createCompilerHost(options);
  const parsed = new Map<string, ts.SourceFile | undefined>();
  const pathOf = ({ file, line }: Example): string =>
    posix(resolve('docs', 'samples', `${file.replaceAll('/', '_')}_${String(line)}.ts`));

  const compile = (preludes: ReadonlyMap<Example, string>, previous?: ts.Program): ts.Program => {
    const texts = new Map(
      [...preludes].map(([example, prelude]) => [pathOf(example), `${example.code}\n${prelude}`])
    );
    return ts.createProgram(
      [...texts.keys(), ...sources],
      options,
      {
        ...host,
        fileExists: (path) => texts.has(path) || host.fileExists(path),
        readFile: (path) => texts.get(path) ?? host.readFile(path),
        getSourceFile: (path, version) => {
          const text = texts.get(path);
          if (text !== undefined) {
            return ts.createSourceFile(path, text, version, true);
          }
          if (!parsed.has(path)) {
            parsed.set(path, host.getSourceFile(path, version));
          }
          return parsed.get(path);
        },
      },
      previous
    );
  };

  /** The diagnostics inside the example itself, not in what was declared for it. */
  const diagnose = (program: ts.Program, example: Example): { message: string; line: number }[] => {
    const source = program.getSourceFile(pathOf(example));
    return [...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source)]
      .filter(({ code, start = 0 }) => start < example.code.length && !FRAGMENT.has(code))
      .map(({ messageText, start = 0 }) => ({
        message: ts.flattenDiagnosticMessageText(messageText, ' '),
        line: example.line + example.code.slice(0, start).split('\n').length - 1,
      }));
  };

  const conventions = (except: ReadonlySet<string>): string =>
    Object.entries(CONVENTIONS)
      .filter(([name]) => !except.has(name))
      .map(([name, type]) => `declare const ${name}: ${type};`)
      .join('\n');

  // The first compilation is for the names: which ones an example leaves open,
  // and which of the conventions it declares itself.
  const first = compile(new Map(examples.map((example) => [example, conventions(new Set())])));
  const checker = first.getTypeChecker();
  const exported = new Map(
    sources.map((file) => {
      const source = first.getSourceFile(posix(resolve(file)));
      const symbol = source && checker.getSymbolAtLocation(source);
      return [
        file,
        new Set(symbol ? checker.getExportsOfModule(symbol).map(({ name }) => name) : []),
      ];
    })
  );
  const searched = [...entries.map(([, file]) => file), ...sources];

  const declare = (name: string, { file, code }: Example): string => {
    const home = [file, ...searched].find((candidate) => exported.get(candidate)?.has(name));
    if (home !== undefined) {
      return `import { ${name} } from '${posix(resolve(home)).replace(/\.ts$/, '.js')}';`;
    }
    if (name === 'vscode') {
      return "import * as vscode from 'vscode';";
    }
    if (/^(?:create|define)[A-Z]/.test(name)) {
      // Named like the API and not in it: a rename that this example missed.
      return '';
    }
    const token = `import('${KIT}').ServiceToken<any>`;
    const roles: [pattern: string, type: string][] = [
      [`(?:inject|uses): \\{[^}]*\\b${name}\\b(?!\\.)`, token],
      [`(?:inject|uses): \\{[^}]*\\b${name}\\.token\\b`, `{ token: ${token} }`],
      [`handle(?:TextEditor)?\\(${name}\\b`, `import('${KIT}').CommandContract<any, any>`],
    ];
    const role = roles.find(([pattern]) => new RegExp(pattern).test(code));
    return `declare const ${name}: ${role?.[1] ?? 'any'}; type ${name}<A = any, B = any> = any;`;
  };

  const matches = (messages: readonly { message: string }[], pattern: RegExp): Set<string> =>
    new Set(messages.flatMap(({ message }) => pattern.exec(message)?.[1] ?? []));

  const second = compile(
    new Map(
      examples.map((example) => {
        const found = diagnose(first, example);
        const open = matches(
          found,
          /^(?:Cannot find (?:name|namespace)|No value exists in scope for the shorthand property) '([^']+)'/
        );
        const own = matches(
          found,
          /^(?:Cannot redeclare block-scoped variable|Duplicate identifier|Import declaration conflicts with local declaration of) '([^']+)'/
        );
        return [
          example,
          [conventions(own), ...[...open].map((name) => declare(name, example))].join('\n'),
        ];
      })
    ),
    first
  );

  return examples.flatMap((example) =>
    diagnose(second, example)
      // The rest of the reader's project is not here.
      .filter(({ message }) => !/^Cannot find module '\.\.?\//.test(message))
      .map(({ message, line }) => `${example.file}:${String(line)} ${message}`)
  );
}

const sources = readdirSync('src', { recursive: true })
  .filter((path) => path.endsWith('.ts'))
  .map((path) => posix(`src/${path}`))
  .sort();
const examples = sources.flatMap(examplesIn);

/** Wrong on purpose. Once it is not reported, neither is anything else. */
const CONTROL: Example = { file: 'control.ts', line: 1, code: 'module.noSuchMember.add({});\n' };
const problems = problemsIn([...examples, CONTROL], sources);

describe('examples in doc comments', () => {
  it('match the API they show', () => {
    expect(problems.filter((problem) => !problem.startsWith(CONTROL.file))).toEqual([]);
  });

  it('would be reported if they did not', () => {
    expect(problems.filter((problem) => problem.startsWith(CONTROL.file))).toEqual([
      expect.stringMatching(/^control\.ts:1 Property 'noSuchMember' does not exist on type/),
    ]);
  });

  it('are found', () => {
    // A change to how comments are written would otherwise switch this off.
    expect(examples.length).toBeGreaterThan(200);
  });
});
