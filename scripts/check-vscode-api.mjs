// Reports whether the stable VS Code extension API has moved past this
// package's floor.
//
// The floor (`engines.vscode`) rises when this package starts using an API that
// older versions lack, so the question to ask when VS Code ships is whether the
// stable `vscode.d.ts` gained or changed a declaration at all. A new
// `@types/vscode` release does not answer it: those are often published with
// the declarations unchanged. This compares the declarations at the floor's
// release tag with those of the newest stable release (or of a version given on
// the command line), ignoring comments, and prints the Electron and Node each of
// the two runs extensions on.
//
// A release is read at its tag. Not every release has one, and the newest can
// be out before its tag is pushed, so a release without a tag is read at the
// commit the update service says it was built from.
//
//   npm run check:vscode-api                      floor vs the newest stable release
//   npm run check:vscode-api -- 1.141.0           floor vs a given release
//   npm run check:vscode-api -- 1.107.0 1.108.0   two given releases
//
// Exit codes: 0 when the declarations are unchanged, 1 when they differ (the
// difference is printed), 2 when something could not be fetched or parsed. The
// last is kept apart from 0 so that an outage never reads as "nothing changed".

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';

import ts from 'typescript';

const RAW = 'https://raw.githubusercontent.com/microsoft/vscode';
const UPDATE_SERVICE = 'https://update.code.visualstudio.com/api';
const STABLE_RELEASES = `${UPDATE_SERVICE}/releases/stable`;
const ELECTRON_RELEASES = 'https://artifacts.electronjs.org/headers/dist/index.json';
const DECLARATIONS = 'src/vscode-dts/vscode.d.ts';

function fail(message) {
  process.stderr.write(`check-vscode-api: ${message}\n`);
  process.exit(2);
}

/** The body of `url`, or `undefined` when `missing` is given and the server answers 404. */
async function fetchText(url, missing) {
  let response;
  try {
    response = await fetch(url);
  } catch (error) {
    fail(`${url}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (response.status === 404 && missing === 'or-undefined') return undefined;
  if (!response.ok) fail(`${url}: HTTP ${response.status}`);
  const text = await response.text();
  if (text.length === 0) fail(`${url}: empty response`);
  return text;
}

function parseJson(text, url) {
  try {
    return JSON.parse(text);
  } catch {
    fail(`${url}: not JSON`);
  }
}

/**
 * Where to read a release, and its declarations: the tag when there is one,
 * otherwise the commit the update service built the release from.
 */
async function releaseOf(version) {
  const tagged = await fetchText(`${RAW}/${version}/${DECLARATIONS}`, 'or-undefined');
  if (tagged !== undefined) return { version, ref: version, source: tagged };

  const url = `${UPDATE_SERVICE}/versions/${version}/win32-x64-archive/stable`;
  const build = await fetchText(url, 'or-undefined');
  if (build === undefined) fail(`${version} is neither a release tag nor a stable release`);
  const { version: commit, productVersion } = parseJson(build, url);
  if (productVersion !== version || !/^[0-9a-f]{40}$/.test(commit ?? '')) {
    fail(`${url}: no commit for ${version}`);
  }
  return {
    version,
    ref: commit,
    source: await fetchText(`${RAW}/${commit}/${DECLARATIONS}`),
    note: `${version} has no release tag; read at ${commit}, the commit it was built from.`,
  };
}

/** The declarations with every comment removed, printed the same way for both sides. */
function declarations(source, version) {
  const file = ts.createSourceFile(
    `vscode-${version}.d.ts`,
    source,
    ts.ScriptTarget.Latest,
    false,
    ts.ScriptKind.TS
  );
  const errors = file.parseDiagnostics ?? [];
  if (errors.length > 0) {
    fail(`vscode.d.ts at ${version} does not parse (${errors.length} errors)`);
  }
  return ts.createPrinter({ removeComments: true }).printFile(file);
}

/**
 * The runtime version the sources under `directory` are built against. Newer
 * releases declare it as `nativeBuild.target` in `package.json`, older ones as
 * `target` in an `.npmrc` beside it.
 */
async function buildTarget(ref, directory) {
  const manifestUrl = `${RAW}/${ref}/${directory}package.json`;
  const declared = parseJson(await fetchText(manifestUrl), manifestUrl).nativeBuild?.target;
  if (typeof declared === 'string') return declared;
  const npmrc = await fetchText(`${RAW}/${ref}/${directory}.npmrc`, 'or-undefined');
  return /^target="([^"]+)"/m.exec(npmrc ?? '')?.[1];
}

async function runtimeOf(release, electronReleases) {
  const electron = await buildTarget(release.ref, '');
  const remoteNode = await buildTarget(release.ref, 'remote/');
  if (electron === undefined || remoteNode === undefined) {
    fail(`no build target for Electron or the remote Node at ${release.version}`);
  }
  const node = electronReleases.find((entry) => entry.version === electron)?.node;
  return `Electron ${electron} (Node ${node ?? 'unknown'}), remote Node ${remoteNode}`;
}

const args = process.argv.slice(2);
if (args.length > 2) fail('usage: check-vscode-api.mjs [[floor] target]');
let floor = args.length === 2 ? args[0] : undefined;
if (floor === undefined) {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  floor = /(\d+\.\d+\.\d+)/.exec(manifest.engines?.vscode ?? '')?.[1];
  if (floor === undefined) fail('package.json has no engines.vscode version');
}

let target = args.at(-1);
if (target === undefined) {
  const releases = parseJson(await fetchText(STABLE_RELEASES), STABLE_RELEASES);
  if (!Array.isArray(releases) || typeof releases[0] !== 'string') {
    fail('the stable release list is empty');
  }
  target = releases[0];
}

const electronReleases = parseJson(await fetchText(ELECTRON_RELEASES), ELECTRON_RELEASES);
if (!Array.isArray(electronReleases) || electronReleases.length === 0) {
  fail('the Electron release list is empty');
}

const [floorRelease, targetRelease] = await Promise.all([floor, target].map(releaseOf));

for (const [label, release] of [
  ['floor', floorRelease],
  ['target', targetRelease],
]) {
  const runtime = await runtimeOf(release, electronReleases);
  process.stdout.write(`${label.padEnd(7)} ${release.version.padEnd(9)} ${runtime}\n`);
  if (release.note !== undefined) process.stdout.write(`${release.note}\n`);
}

if (floorRelease.source === targetRelease.source) {
  process.stdout.write('vscode.d.ts is byte-for-byte the same: the stable API has not moved.\n');
  process.exit(0);
}

const before = declarations(floorRelease.source, floor);
const after = declarations(targetRelease.source, target);
if (before === after) {
  process.stdout.write(
    'vscode.d.ts differs only in comments: no declaration was added, removed or changed.\n'
  );
  process.exit(0);
}

const scratch = mkdtempSync(join(tmpdir(), 'check-vscode-api-'));
try {
  writeFileSync(join(scratch, `${floor}.d.ts`), before);
  writeFileSync(join(scratch, `${target}.d.ts`), after);
  const diff = spawnSync(
    'git',
    ['diff', '--no-index', '--no-color', '-U1', `${floor}.d.ts`, `${target}.d.ts`],
    { cwd: scratch, encoding: 'utf8' }
  );
  process.stdout.write(`The stable API changed between ${floor} and ${target}:\n\n`);
  process.stdout.write(diff.stdout || '(git could not print the difference)\n');
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
process.exit(1);
