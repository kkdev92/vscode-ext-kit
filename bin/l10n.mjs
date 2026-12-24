// `vscode-ext-kit l10n`: the messages of an extension against their translations.
//
// VS Code looks a translation up by the text of the message. One that was reworded
// in the source no longer finds its translation, and one that was added has none.
// The user then sees the text of the source, which nobody who works in English
// notices. A key of package.json without a text is shown as it is.
//
// `bundle.l10n.json` is what translators start from. VS Code does not read it, so
// an extension need not have one. `--write` writes it from the source.

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import process from 'node:process';
import { indentationOf, readJson, readText, UsageError } from './files.mjs';
import { keyOf, messagesIn } from './source-messages.mjs';

/** What is said of each kind of problem, after the name of the file it is in. */
const HEADINGS = {
  // The source.
  broken: 'a text does not end on its line, so what follows may be misread',
  values: 'fewer values in the call than placeholders in the message',
  // package.json, and the texts of its keys.
  folder: 'names no "l10n" folder, so VS Code loads no translation of the source',
  textless: 'no text for a key of package.json, which is shown as it is',
  // A translation.
  absent: 'does not exist, though the other file of the language does',
  english: 'never read, since VS Code takes the messages in the source for English',
  case: 'not found on Linux, since VS Code asks for the language in lower case',
  untranslated: 'no translation',
  object: 'an object, where VS Code can only show a text',
  placeholders: 'other placeholders than in the source',
  unused: 'not used any more',
  // What translators start from.
  outdated: 'differs from the source, which --write puts right',
};

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** A path as it is shown: from where the command runs, with the same slashes on every system. */
const shown = (path) => relative(process.cwd(), path).replaceAll('\\', '/');

/** The text of an entry, which can also be an object that has comments beside it. */
const textOf = (entry) => (typeof entry === 'string' ? entry : (entry?.message ?? ''));

/** `{0}` and `{name}`, each once. */
const placeholdersOf = (text) => new Set(text.match(/\{[\w$]+\}/g));

/** Every source file under a folder. Tests and declarations are not part of what is shipped. */
function sourceFiles(folder) {
  return readdirSync(folder, { withFileTypes: true })
    .sort((a, b) => compare(a.name, b.name))
    .flatMap((entry) => {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) {
        return /^(?:\..*|node_modules|tests?|__tests__)$/.test(entry.name) ? [] : sourceFiles(path);
      }
      const isSource = /(?<!\.(?:d|test|spec))\.(?:[cm]?[jt]s|[jt]sx)$/.test(entry.name);
      return isSource ? [path] : [];
    });
}

/** Reads the messages of every file, each with the place where its key comes first. */
function readSource(files, markers) {
  const messages = new Map();
  const elsewhere = [];
  const problems = [];
  for (const path of files) {
    const file = shown(path);
    const read = messagesIn(readFileSync(path, 'utf8'), markers);
    elsewhere.push(...read.elsewhere.map((line) => `${file}:${line}`));
    if (read.broken.length > 0) {
      problems.push({ kind: 'broken', file, at: `${file}:${read.broken[0]}` });
    }
    for (const found of read.messages) {
      const key = keyOf(found);
      const at = `${file}:${found.line}`;
      if (!messages.has(key)) {
        messages.set(key, { ...found, at });
      }
      const highest = Math.max(
        -1,
        ...Array.from(found.message.matchAll(/\{(\d+)\}/g), ([, index]) => Number(index))
      );
      if (found.given !== undefined && found.given <= highest) {
        problems.push({ kind: 'values', file, key, at });
      }
    }
  }
  return { messages, elsewhere, problems };
}

/** The keys that stand for a text in package.json: a whole value between `%` signs. */
function manifestKeys(value) {
  if (typeof value === 'string') {
    return /^%[^]*%$/.test(value) ? [value.slice(1, -1)] : [];
  }
  return Object.values(value ?? {}).flatMap(manifestKeys);
}

/** The files `<name>.<language>.json` of a folder. `<name>.json` is that of the language `''`. */
function filesOf(folder, name) {
  const files = existsSync(folder) ? readdirSync(folder) : [];
  return {
    pathFor: (language) => join(folder, `${name}.${language}.json`),
    byLanguage: new Map(
      files
        .filter((file) => file.startsWith(`${name}.`) && file.endsWith('.json'))
        .map((file) => {
          const path = join(folder, file);
          const language = file.slice(name.length + 1, -'.json'.length).toLowerCase();
          return [language, { path, value: readJson(path).value }];
        })
    ),
  };
}

/**
 * What a file lacks of `wanted`, and what it has beyond that. `wanted` has an
 * object for each key, with the place that asks for it as `at` where there is one.
 */
function compareKeys({ path, value }, wanted, lacks, exceeds) {
  const file = shown(path);
  // An empty text is worse than none: VS Code shows nothing for a message, and
  // the key itself for one of package.json.
  const has = (key) => Object.hasOwn(value, key) && textOf(value[key]) !== '';
  return [
    ...[...wanted]
      .filter(([key]) => !has(key))
      .map(([key, { at }]) => ({ kind: lacks, file, key, ...(at === undefined ? {} : { at }) })),
    ...Object.keys(value)
      .filter((key) => !wanted.has(key))
      .map((key) => ({ kind: exceeds, file, key })),
  ];
}

/** Compares the file of one language with what it is to translate. */
function compareFile({ pathFor, byLanguage }, language, wanted) {
  const file = shown(pathFor(language));
  const found = byLanguage.get(language);
  if (found === undefined) {
    return wanted.size > 0 ? [{ kind: 'absent', file }] : [];
  }
  const actual = shown(found.path);
  return [
    ...(actual === file ? [] : [{ kind: 'case', file: actual }]),
    ...compareKeys(found, wanted, 'untranslated', 'unused'),
  ];
}

/** The translations of messages that are there and come out wrong all the same. */
function compareTexts({ path, value }, messages) {
  return [...messages].flatMap(([key, { message, at }]) => {
    const entry = Object.hasOwn(value, key) ? value[key] : '';
    const problem = { file: shown(path), key, at };
    if (typeof entry !== 'string') {
      return [{ kind: 'object', ...problem }];
    }
    const difference = placeholdersOf(message).symmetricDifference(placeholdersOf(entry));
    return entry === '' || difference.size === 0 ? [] : [{ kind: 'placeholders', ...problem }];
  });
}

/** Writes what translators start from, in the form the tools for it read. */
function writeBase(path, messages) {
  const entries = [...messages]
    .sort(([a], [b]) => compare(a, b))
    .map(([key, { message, comments }]) => [
      key,
      comments.length === 0 ? message : { message, comment: comments },
    ]);
  const indentation = indentationOf(readText(path) ?? '');
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(Object.fromEntries(entries), null, indentation)}\n`);
}

/** The problems, with one heading for each kind in each file. */
function formatProblems(problems) {
  return [...Map.groupBy(problems, ({ file, kind }) => `${file}: ${HEADINGS[kind]}`)]
    .flatMap(([heading, group]) => [
      heading,
      ...group.flatMap(({ key, at }) => {
        const place = at === undefined ? '' : ` (${at})`;
        return key === undefined && at === undefined
          ? []
          : [`  ${key === undefined ? at : `${JSON.stringify(key)}${place}`}`];
      }),
    ])
    .join('\n');
}

/** Compares, and returns the `problems` and the `text` that tells a person. */
export function checkTranslations({ manifestPath, folders, calls, write }) {
  const { value: manifest } = readJson(
    manifestPath,
    "point --manifest at the extension's package.json"
  );
  const root = dirname(manifestPath);
  const sources = folders.length > 0 ? folders : [join(root, 'src')];
  for (const folder of sources) {
    if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) {
      throw new UsageError(`${folder} is not a folder; name the one that has the source`);
    }
  }
  const files = sources.flatMap(sourceFiles);
  const { messages, elsewhere, problems } = readSource(files, new Set(calls));

  const lines = [];
  const l10n = join(root, manifest.l10n ?? 'l10n');
  const base = join(l10n, 'bundle.l10n.json');
  if (write && problems.some(({ kind }) => kind === 'broken')) {
    lines.push(`${shown(base)} was not written, since a message may be missing from it`);
  } else if (write) {
    writeBase(base, messages);
    lines.push(`wrote ${messages.size} message(s) to ${shown(base)}`);
  }

  const bundles = filesOf(l10n, 'bundle.l10n');
  const texts = filesOf(root, 'package.nls');
  const keys = new Map(manifestKeys(manifest).map((key) => [key, {}]));
  const languages = [...new Set([...bundles.byLanguage.keys(), ...texts.byLanguage.keys()])]
    .filter((language) => language !== '')
    .sort(compare);

  const isTranslated = bundles.byLanguage.size > 0 || languages.length > 0;
  if (manifest.l10n === undefined && messages.size > 0 && isTranslated) {
    problems.push({ kind: 'folder', file: shown(manifestPath) });
  }
  if (bundles.byLanguage.has('')) {
    problems.push(...compareKeys(bundles.byLanguage.get(''), messages, 'outdated', 'outdated'));
  }
  const own = texts.byLanguage.get('') ?? { path: join(root, 'package.nls.json'), value: {} };
  problems.push(...compareKeys(own, keys, 'textless', 'unused'));
  for (const language of languages) {
    const bundle = bundles.byLanguage.get(language);
    if (!/^en\b/.test(language)) {
      problems.push(...compareFile(bundles, language, messages));
      problems.push(...(bundle === undefined ? [] : compareTexts(bundle, messages)));
      problems.push(...compareFile(texts, language, keys));
      continue;
    }
    if (bundle !== undefined) {
      problems.push({ kind: 'english', file: shown(bundle.path) });
    }
    // What a file for English does not have is taken from package.nls.json, which is
    // in English too.
    const given = texts.byLanguage.get(language)?.value ?? {};
    const asked = new Map([...keys].filter(([key]) => Object.hasOwn(given, key)));
    problems.push(...compareFile(texts, language, asked));
  }

  const compared =
    `${messages.size} message(s) in ${files.length} file(s) and ` +
    `${keys.size} key(s) of package.json`;
  const translated =
    languages.length > 0 ? `translated into ${languages.join(', ')}` : 'without a translation';
  lines.push(
    problems.length === 0
      ? `l10n ok: ${compared}, ${translated}`
      : `${problems.length} problem(s) in the translation of ${compared}:\n${formatProblems(problems)}`
  );
  if (elsewhere.length > 0) {
    lines.push(
      `not compared: ${elsewhere.length} call(s) whose message is not written in them, ` +
        `the first at ${elsewhere[0]}`
    );
    if (calls.length === 0) {
      lines.push('  If a function of yours marks those messages, name it with --call.');
    }
  }
  return { problems, elsewhere, text: lines.join('\n') };
}
