#!/usr/bin/env node
// The command-line tool.
//
//   vscode-ext-kit plan <entry> [--export <name>] [--format json|mermaid|dot] [--check] [--kit <path>]
//   vscode-ext-kit manifest <entry> [--manifest <path>] [--format text|json] [--apply] [--export <name>] [--kit <path>]
//   vscode-ext-kit l10n [<folder>...] [--manifest <path>] [--format text|json] [--call <name>]... [--write]
//
// `plan` reads the plan an extension compiles at import time and prints it: as
// the JSON `describePlan` produces, as a Mermaid or Graphviz graph of modules,
// services and the edges between them, or — with `--check` — as nothing but
// an exit code and the list of problems preflight found.
//
// `manifest` compares that plan with the extension's package.json — the same
// comparison `diffManifest` makes — and reports every disagreement. With
// `--apply` it adds what the manifest is missing and the source can supply:
// commands and settings, with placeholder titles and descriptions, the
// activation event of a restored panel, and the entry that hides from the
// Command Palette a command that needs an argument. Anything a person has to
// decide — a view's container, a drifted default, an entry only the manifest
// has — is reported and left alone.
//
// `l10n` compares the messages in the source with their translations, and the
// keys of package.json with their texts (see l10n.mjs). It reads files and
// evaluates nothing.
//
// The entry module of the other two is evaluated with a stand-in for `vscode` (see
// vscode-stub.cjs), because the real module only exists inside an extension
// host. Nothing in this package touches VS Code before `activate`, so a
// well-formed entry evaluates to its plan without noticing. Module-scope code
// that reads a VS Code value gets a proxy instead when the entry is a bundle;
// an unbundled ES module entry sees no named exports on `vscode`, so the same
// read fails there. Keep such reads inside `activate` or a handler, which the
// framework asks for anyway.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { relative, resolve as resolvePath } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { indentationOf, InputError, readJson } from './files.mjs';
import { checkTranslations } from './l10n.mjs';
import { renderPlanDiagram } from './plan-diagram.mjs';
import { resolve as resolveModule } from './vscode-stub-hooks.mjs';

const EXIT_OK = 0;
// Preflight rejected the plan, or the manifest or a translation disagrees: one
// code for all of them, the way a linter exits.
const EXIT_REJECTED = 1;
const EXIT_USAGE = 2;

const USAGE = `usage: vscode-ext-kit <command> [options]

commands
  plan <entry>         print the plan an extension compiles at import time
  manifest <entry>     compare that plan with package.json; report what
                       disagrees, or add what the manifest is missing
  l10n [<folder>...]   compare the messages in the source (default: src) with
                       their translations, and the keys of package.json with
                       their texts
  --help               this text

plan and manifest
  <entry>              the extension's entry module (ESM or a CommonJS bundle)
  --export <name>      the export holding the defineExtension result or the plan
                       (default: tries "app", then the default export)
  --kit <path>         the @kkdev92/vscode-ext-kit to read the plan with
                       (default: the copy this tool ships in)

plan
  --format <fmt>       json (default) | mermaid | dot
  --explain <id>       trace one command's declared dependencies as text
  --check              print a summary on success; exit 1 listing every problem
                       preflight found

manifest
  --manifest <path>    the package.json to compare (default: ./package.json)
  --format <fmt>       text (default) | json
  --apply              add what the manifest is missing: commands and settings,
                       with placeholder titles and descriptions marked TODO,
                       activation events, and what hides a command from the
                       Command Palette. Views, drifted values and entries only
                       the manifest has are reported, never changed.

l10n
  --manifest <path>    the package.json of the extension (default: ./package.json)
  --format <fmt>       text (default) | json
  --call <name>        a function of yours that takes a message which is
                       translated elsewhere; can be given more than once
  --write              write bundle.l10n.json, which translators start from

exit codes: 0 ok, 1 preflight rejected the plan, or the manifest or a translation
            disagrees, 2 usage or load error
`;

// --- `vscode` stand-in ----------------------------------------------------
// Registered before anything else is imported. ESM imports go through the hook;
// CommonJS `require('vscode')` — what a bundled extension does — goes through
// Node's CommonJS resolver, which is patched here to agree.
const STUB_PATH = fileURLToPath(new URL('./vscode-stub.cjs', import.meta.url));
const requireFromHere = createRequire(import.meta.url);
const NodeModule = requireFromHere('node:module');
const resolveFilename = NodeModule._resolveFilename;
NodeModule._resolveFilename = function (request, ...rest) {
  return request === 'vscode' ? STUB_PATH : resolveFilename.call(this, request, ...rest);
};
if (NodeModule.registerHooks === undefined) {
  // Node before 22.15. Later ones have both, and Node 26 warns of this one.
  NodeModule.register('./vscode-stub-hooks.mjs', import.meta.url);
} else {
  NodeModule.registerHooks({ resolve: resolveModule });
}

// --- arguments ------------------------------------------------------------
/** A command line that says nothing that can be done. The usage is printed with it. */
class UsageError extends InputError {}

/** @param {string[]} argv */
function parse(argv) {
  const options = {
    command: undefined,
    entry: undefined,
    folders: [],
    exportName: undefined,
    format: undefined,
    check: false,
    explain: undefined,
    kit: undefined,
    manifest: undefined,
    apply: false,
    calls: [],
    write: false,
    help: false,
  };
  const positional = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const value = () => {
      const next = argv[index + 1];
      if (next === undefined || next.startsWith('--')) {
        throw new UsageError(`${arg} needs a value`);
      }
      index += 1;
      return next;
    };
    switch (arg) {
      case '--help':
      case '-h':
        options.help = true;
        break;
      case '--export':
        options.exportName = value();
        break;
      case '--format':
        options.format = value();
        break;
      case '--check':
        options.check = true;
        break;
      case '--explain':
        options.explain = value();
        break;
      case '--kit':
        options.kit = value();
        break;
      case '--manifest':
        options.manifest = value();
        break;
      case '--apply':
        options.apply = true;
        break;
      case '--call':
        options.calls.push(value());
        break;
      case '--write':
        options.write = true;
        break;
      default:
        if (arg.startsWith('--')) {
          throw new UsageError(`unknown option ${arg}`);
        }
        positional.push(arg);
    }
  }
  [options.command, ...options.folders] = positional;
  [options.entry] = options.folders;
  return options;
}

/** `--format`, checked against what the command can print; the first is the default. */
function formatOf(options, command, allowed) {
  const format = options.format ?? allowed[0];
  if (!allowed.includes(format)) {
    throw new UsageError(
      `--format must be ${allowed.slice(0, -1).join(', ')} or ${allowed.at(-1)} for ${command}, not ${format}`
    );
  }
  return format;
}

/** How many letters have to be changed, added or left out to get from one text to the other. */
function distanceBetween(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 0; i < a.length; i += 1) {
    const next = [i + 1];
    for (let j = 0; j < b.length; j += 1) {
      next.push(Math.min(row[j + 1] + 1, next[j] + 1, row[j] + (a[i] === b[j] ? 0 : 1)));
    }
    row = next;
  }
  return row.at(-1);
}

/** At most three of `ids` that contain what was typed, or are a slip or two away from it. */
function idsCloseTo(typed, ids) {
  const wanted = typed.toLowerCase();
  return ids
    .map((id) => {
      const other = id.toLowerCase();
      return { id, distance: other.includes(wanted) ? 0 : distanceBetween(wanted, other) };
    })
    .filter(({ distance }) => distance <= 2)
    .sort((a, b) => a.distance - b.distance)
    .slice(0, 3)
    .map(({ id }) => id);
}

// Trace by token identity. Two unrelated tokens can have the same debug id.
// Older bundles still have the full graph but do not retain the origin of
// each binding, so label those dependencies without guessing.
function explainCommand(plan, id) {
  const editor = plan.textEditorCommands.find((item) => item.contract.descriptor.id === id);
  const command = editor ?? plan.commands.find((item) => item.contract.descriptor.id === id);
  if (!command) {
    const close = idsCloseTo(
      id,
      [...plan.commands, ...plan.textEditorCommands].map((item) => item.contract.descriptor.id)
    );
    throw new InputError(
      `no command named "${id}" in "${plan.name}"` +
        (close.length === 0 ? '' : `; did you mean ${close.join(' or ')}?`)
    );
  }
  const module = plan.modules.find((item) => item.id === command.moduleId);
  const services = new Map(plan.services.map((service) => [service.token, service]));
  const expanded = new Set();
  const lines = [`${id} (${editor ? 'text editor' : 'command'}, ${command.moduleId})`];
  function trace(dependencies, indent) {
    for (const [key, token] of Object.entries(dependencies)) {
      const service = services.get(token);
      let origin = '';
      if (!indent && module?.uses !== undefined) {
        origin = Object.hasOwn(module.uses, key) ? 'uses ' : 'inject ';
      }
      const owner = service ? ` (${service.lifetime}, ${service.moduleId})` : '';
      lines.push(`${indent}${origin}${key} -> ${token.id}${owner}`);
      if (service && !expanded.has(token)) {
        expanded.add(token);
        trace(service.dependencies, indent + '  ');
      }
    }
  }
  trace(command.dependencies, '');
  if (lines.length === 1) lines.push('No declared dependencies.');
  return lines.join('\n') + '\n';
}

// --- loading --------------------------------------------------------------
/** Whether a value has the shape `compileApplication` produces. */
function isPlan(value) {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof value.name === 'string' &&
    Array.isArray(value.modules) &&
    Array.isArray(value.services)
  );
}

/**
 * Finds the plan in what the entry module exported: either a
 * `defineExtension` result (which carries `.plan`) or a plan itself.
 */
async function loadPlan(entryPath, exportName) {
  if (!existsSync(entryPath)) {
    throw new InputError(
      `${entryPath} does not exist; build the extension first, or name the file it is built to`
    );
  }
  let exported;
  try {
    exported = await import(pathToFileURL(resolvePath(entryPath)).href);
  } catch (error) {
    // Node runs some TypeScript as it is, and not what most extensions have: an
    // import of `./other.js` that is `other.ts` on disk.
    if (/\.[cm]?tsx?$/.test(entryPath) && error?.name !== 'PreflightError') {
      const [reason] = String(error?.message ?? error).split('\n');
      throw new InputError(
        `${entryPath} could not be loaded: ${reason}\n` +
          'Name the JavaScript it is built to, such as dist/extension.js.'
      );
    }
    throw error;
  }
  const candidates =
    exportName === undefined
      ? [exported.app, exported.default?.app, exported.default, exported.plan]
      : [exported[exportName], exported.default?.[exportName]];
  for (const candidate of candidates) {
    if (isPlan(candidate)) {
      return candidate;
    }
    if (typeof candidate === 'object' && candidate !== null && isPlan(candidate.plan)) {
      return candidate.plan;
    }
  }
  throw new InputError(
    exportName === undefined
      ? `${entryPath} exports no plan. Export the defineExtension result as "app", or name the export with --export.`
      : `${entryPath} has no export "${exportName}" holding a defineExtension result or a plan.`
  );
}

/** Where each entry point lives inside the package, for a copy without an exports map to ask. */
const KIT_ENTRIES = { '.': 'dist/index.js', './testing': 'dist/testing/index.js' };

/**
 * One entry point of the package the plan is read with: the copy this tool
 * ships in, unless `--kit` names another. Accepts a package directory or, for
 * the root entry, a module file. `expected` names the export that has to be
 * there, which is also how a copy too old to have it is recognised; `since` is
 * the release that export arrived in.
 */
async function loadKit(kitPath, subpath, expected, since) {
  let target;
  if (kitPath === undefined) {
    target = new URL(`../${KIT_ENTRIES[subpath]}`, import.meta.url);
  } else {
    const absolute = resolvePath(kitPath);
    const manifestPath = resolvePath(absolute, 'package.json');
    if (existsSync(manifestPath)) {
      const entry =
        JSON.parse(readFileSync(manifestPath, 'utf8')).exports?.[subpath]?.import ??
        KIT_ENTRIES[subpath];
      target = pathToFileURL(resolvePath(absolute, entry));
    } else if (subpath === '.') {
      target = pathToFileURL(absolute);
    } else {
      throw new InputError(
        `--kit must name the package directory, not a file, to reach ${subpath}`
      );
    }
  }
  const kit = await import(target.href);
  if (typeof kit[expected] !== 'function') {
    throw new InputError(
      `${fileURLToPath(target)} does not export ${expected}; is it @kkdev92/vscode-ext-kit ${since} or later?`
    );
  }
  return kit;
}

// --- output ---------------------------------------------------------------

/** One line per problem, the way a compiler reports. */
function formatProblems(problems) {
  return problems
    .map((problem) => {
      const where = problem.moduleId === undefined ? '' : ` (module ${problem.moduleId})`;
      const what = problem.subject === undefined ? '' : ` ${problem.subject}`;
      return `  ${problem.code}${what}${where}\n      ${problem.message}`;
    })
    .join('\n');
}

// --- manifest -------------------------------------------------------------
/** One entry per disagreement, with the JSON to paste under it when there is some. */
function formatMismatches(mismatches) {
  return mismatches
    .map((mismatch) =>
      mismatch.paste === undefined
        ? `  - ${mismatch.summary}`
        : `  - ${mismatch.summary}\n${mismatch.paste.replace(/^/gm, '      ')}`
    )
    .join('\n');
}

/**
 * Adds what the manifest is missing and the source can supply. Commands and
 * settings carry everything mechanical — id, type, default, enum, scope — and
 * get placeholder titles and descriptions a person has to replace. An
 * activation event and a hidden command are complete as they are. Everything
 * else is a decision rather than a transcription and stays as it is: a view
 * needs a container, a drifted value has two candidates, and an entry only
 * the manifest has may be there on purpose.
 */
function applyMismatches(manifest, mismatches) {
  const applied = [];
  const remaining = [];
  manifest.contributes ??= {};
  const contributes = manifest.contributes;
  for (const mismatch of mismatches) {
    if (mismatch.direction !== 'missing-in-manifest' || mismatch.paste === undefined) {
      remaining.push(mismatch);
    } else if (mismatch.kind === 'command') {
      contributes.commands ??= [];
      contributes.commands.push(JSON.parse(mismatch.paste));
      applied.push(mismatch);
    } else if (mismatch.kind === 'setting' && !Array.isArray(contributes.configuration)) {
      contributes.configuration ??= {};
      contributes.configuration.properties ??= {};
      Object.assign(contributes.configuration.properties, JSON.parse(mismatch.paste));
      applied.push(mismatch);
    } else if (mismatch.kind === 'menu') {
      contributes.menus ??= {};
      contributes.menus.commandPalette ??= [];
      contributes.menus.commandPalette.push(JSON.parse(mismatch.paste));
      applied.push(mismatch);
    } else if (mismatch.kind === 'activation') {
      manifest.activationEvents ??= [];
      manifest.activationEvents.push(JSON.parse(mismatch.paste));
      applied.push(mismatch);
    } else {
      // A setting while `contributes.configuration` is a list of sections:
      // which section it belongs in is not something the declaration says.
      remaining.push(mismatch);
    }
  }
  return { applied, remaining };
}

async function runManifest(options, plan) {
  const format = formatOf(options, 'manifest', ['text', 'json']);
  const manifestPath = resolvePath(options.manifest ?? 'package.json');
  const { text, value: manifest } = readJson(
    manifestPath,
    "point --manifest at the extension's package.json"
  );
  // What the plan declares is read by the package rather than here, so this
  // and an extension's own `assertManifestMatches` test compare the same lists.
  const { declaredContributions, diffManifest } = await loadKit(
    options.kit,
    './testing',
    'declaredContributions',
    '7.5'
  );
  const declared = declaredContributions(plan);
  const mismatches = diffManifest(manifest, declared);
  const shown = relative(process.cwd(), manifestPath) || manifestPath;

  if (options.apply) {
    const { applied, remaining } = applyMismatches(manifest, mismatches);
    if (applied.length > 0) {
      writeFileSync(
        manifestPath,
        JSON.stringify(manifest, null, indentationOf(text)) + (text.endsWith('\n') ? '\n' : '')
      );
    }
    if (format === 'json') {
      process.stdout.write(`${JSON.stringify({ applied, remaining }, null, 2)}\n`);
    } else {
      process.stdout.write(
        [
          `applied ${applied.length} change(s) to ${shown}`,
          ...applied.map((mismatch) => `  + ${mismatch.kind} "${mismatch.id}"`),
          ...(remaining.length === 0
            ? []
            : [`${remaining.length} disagreement(s) need a person:`, formatMismatches(remaining)]),
        ].join('\n') + '\n'
      );
    }
    return remaining.length === 0 ? EXIT_OK : EXIT_REJECTED;
  }

  if (format === 'json') {
    process.stdout.write(`${JSON.stringify(mismatches, null, 2)}\n`);
  } else if (mismatches.length === 0) {
    // A section the extension only reads is not compared, so it is not counted.
    const settings = declared.settings
      .filter((group) => group.contributed !== false)
      .reduce((count, group) => count + Object.keys(group.values).length, 0);
    process.stdout.write(
      `manifest ok: ${declared.commands.length} command(s), ${settings} setting(s), ` +
        `${declared.views.length} view(s) agree\n`
    );
  } else {
    process.stdout.write(
      `${shown} disagrees with the plan in ${mismatches.length} place(s):\n${formatMismatches(mismatches)}\n`
    );
  }
  return mismatches.length === 0 ? EXIT_OK : EXIT_REJECTED;
}

// --- l10n -----------------------------------------------------------------
function runL10n(options) {
  const format = formatOf(options, 'l10n', ['text', 'json']);
  const { text, ...found } = checkTranslations({
    manifestPath: resolvePath(options.manifest ?? 'package.json'),
    folders: options.folders,
    calls: options.calls,
    write: options.write,
  });
  process.stdout.write(`${format === 'json' ? JSON.stringify(found, null, 2) : text}\n`);
  return found.problems.length === 0 ? EXIT_OK : EXIT_REJECTED;
}

// --- main -----------------------------------------------------------------
async function main(argv) {
  const options = parse(argv);
  if (options.help || options.command === undefined) {
    process.stdout.write(USAGE);
    return options.help ? EXIT_OK : EXIT_USAGE;
  }
  if (options.command === 'l10n') {
    return runL10n(options);
  }
  if (options.command !== 'plan' && options.command !== 'manifest') {
    throw new UsageError(
      `unknown command "${options.command}"; the commands are plan, manifest and l10n`
    );
  }
  if (options.entry === undefined) {
    throw new UsageError(`${options.command} needs an <entry> module`);
  }
  if (
    options.explain !== undefined &&
    (options.command !== 'plan' || options.check || options.format !== undefined)
  ) {
    throw new UsageError('Use --explain with plan and without --check or --format');
  }

  let plan;
  try {
    plan = await loadPlan(options.entry, options.exportName);
  } catch (error) {
    // Preflight rejects a plan by throwing while the entry module evaluates.
    // Recognised by name rather than by class: the error comes from whichever
    // copy of the package the entry imported, which need not be this one.
    if (
      error instanceof Error &&
      error.name === 'PreflightError' &&
      Array.isArray(error.problems)
    ) {
      process.stderr.write(
        `preflight rejected the plan with ${error.problems.length} problem(s):\n${formatProblems(error.problems)}\n`
      );
      return EXIT_REJECTED;
    }
    throw error;
  }

  if (options.command === 'manifest') {
    return runManifest(options, plan);
  }
  if (options.explain !== undefined) {
    process.stdout.write(explainCommand(plan, options.explain));
    return EXIT_OK;
  }

  const kit = await loadKit(options.kit, '.', 'describePlan', '4.1');
  const description = kit.describePlan(plan);

  const format = formatOf(options, 'plan', ['json', 'mermaid', 'dot']);
  if (options.check) {
    process.stdout.write(
      `plan ok: ${description.modules.length} module(s), ${description.services.length} service(s), ` +
        `${description.commands.length} command(s), ${description.hostedServices.length} hosted service(s)\n`
    );
    return EXIT_OK;
  }

  const output =
    format === 'json'
      ? `${JSON.stringify(description, null, 2)}\n`
      : renderPlanDiagram(plan, format);
  process.stdout.write(output);
  return EXIT_OK;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  if (error instanceof InputError) {
    // The usage is long, so what is wrong comes after it, where the eye is.
    const usage = error instanceof UsageError ? `${USAGE}\n` : '';
    process.stderr.write(`${usage}vscode-ext-kit: ${error.message}\n`);
    process.exitCode = EXIT_USAGE;
  } else {
    process.stderr.write(
      `vscode-ext-kit: could not ${process.argv[2] === 'l10n' ? 'compare the translations' : 'load the plan'}.\n${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`
    );
    process.exitCode = EXIT_USAGE;
  }
}
