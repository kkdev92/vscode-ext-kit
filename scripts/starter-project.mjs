/**
 * Runs `examples/starter` the way somebody who copied it would.
 *
 * The starter is documentation that is meant to be copied whole. What has to be
 * true of it is therefore not that each file reads well but that the copy works:
 * its types, its tests and its bundle, from its own `package.json`, against the
 * package as it is packed.
 *
 * Its tools come from this repository's own install, linked under the names the
 * starter declares. Nothing is fetched, so another project's release cannot fail
 * this check, and a tool the starter uses without declaring it is missing here
 * just as it would be after an `npm install`.
 */
import { cpSync, mkdirSync, readFileSync, symlinkSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

/** What a checkout may hold beside the files that git tracks. */
const NOT_COPIED = new Set(['node_modules', 'dist']);

const readManifest = (directory) =>
  JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));

const packageDirectory = (parent, name) => join(parent, 'node_modules', ...name.split('/'));

/**
 * Copies the starter to `to`, gives it the packed package, and runs its scripts.
 *
 * @param options.root - This repository
 * @param options.installed - The packed package, as npm installed it
 * @param options.to - Where the copy goes
 * @param options.run - Runs a command in a directory, and throws when it fails
 * @param options.note - Records one check
 */
export function checkStarter({ root, installed, to, run, note }) {
  cpSync(join(root, 'examples', 'starter'), to, {
    recursive: true,
    filter: (source) => !NOT_COPIED.has(basename(source)),
  });
  const starter = readManifest(to);
  const kit = readManifest(installed);
  const { devDependencies: ours } = readManifest(root);

  // The starter may use whatever this version has, so it asks for this one: an
  // older range would be met by a package that lacks it. A patch adds nothing.
  const expected = { [kit.name]: `^${kit.version.split('.').slice(0, 2).join('.')}.0`, ...ours };

  /** The commands the declared packages bring, and the file behind each. */
  const commands = new Map();
  for (const [name, range] of Object.entries(starter.devDependencies)) {
    // The types of Node are an exception: the starter has those of the Node that
    // runs an extension, and this repository those of the newer one it is built
    // with, which accept all that the older ones do.
    if (name !== '@types/node') {
      const asked = `the starter asks for ${name} ${range}`;
      note(
        range === expected[name],
        range === expected[name] ? asked : `${asked}, and should ask for ${expected[name]}`
      );
    }

    const link = packageDirectory(to, name);
    mkdirSync(dirname(link), { recursive: true });
    if (name === kit.name) {
      cpSync(installed, link, { recursive: true });
    } else {
      symlinkSync(packageDirectory(root, name), link, 'junction');
    }
    for (const [command, file] of Object.entries(readManifest(link).bin ?? {})) {
      commands.set(command, join(link, file));
    }
  }

  /** Runs a script of the starter, with the tools it declares and no others. */
  const runScript = (name) => {
    for (const step of starter.scripts[name].split(' && ')) {
      const [tool, ...args] = step.split(' ');
      if (tool === 'npm') {
        runScript(args[1]);
      } else if (tool === 'node') {
        run(process.execPath, args, to);
      } else if (commands.has(tool)) {
        run(process.execPath, [commands.get(tool), ...args], to);
      } else {
        throw new Error(`nothing the starter declares brings the command "${tool}"`);
      }
    }
  };

  const check = (message, action) => {
    try {
      action();
    } catch (error) {
      const printed = `${error.stdout ?? ''}${error.stderr ?? ''}`.trim();
      note(false, `${message}:\n${printed || error.message}`);
      return false;
    }
    note(true, message);
    return true;
  };
  check("the starter's tests pass", () => runScript('test'));
  if (check('the starter typechecks and bundles', () => runScript('vscode:prepublish'))) {
    // The bundle is what VS Code loads, so it is read here too, outside the tests.
    check("the starter's bundle loads, and agrees with its package.json", () =>
      run(process.execPath, [commands.get('vscode-ext-kit'), 'manifest', 'dist/extension.js'], to)
    );
  }
}
