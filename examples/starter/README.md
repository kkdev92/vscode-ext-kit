# Starter

A small extension built with
[`@kkdev92/vscode-ext-kit`](https://github.com/kkdev92/vscode-ext-kit), to copy
and start from. It keeps a list of short notes in the Explorer: the button above
the list adds one, and the button on a row removes that one.

## Start

```bash
git clone --depth 1 https://github.com/kkdev92/vscode-ext-kit.git
cp -r vscode-ext-kit/examples/starter my-extension
cd my-extension
npm install
npm test
```

Then open the folder in VS Code and press F5. A second window opens with the
extension in it, and with a Notes section in the Explorer. After a change, press
the restart button of the debug toolbar: it checks the types, bundles, and
reloads that window.

## What is in it

| File                     | What it does                                                                    |
| ------------------------ | ------------------------------------------------------------------------------- |
| `src/extension.ts`       | what VS Code loads: the name of the extension, and its modules                  |
| `src/notes.ts`           | one module: what it stores, its setting, its view and its two commands          |
| `tests/notes.test.ts`    | runs the extension without VS Code, and answers what it asks                    |
| `tests/manifest.test.ts` | fails when `package.json` and `src` disagree on a command, a setting or a view  |
| `package.json`           | what VS Code reads before it runs anything: commands, menus, views and settings |
| `tsconfig.json`          | checks the types, and writes nothing                                            |
| `esbuild.mjs`            | puts the extension and the kit into `dist/extension.js`                         |
| `vitest.config.mts`      | gives the tests a stand-in for `vscode`                                         |
| `.vscode/`               | F5                                                                              |
| `.vscodeignore`          | names what goes into the `.vsix`                                                |

## Make it yours

1. In `package.json`, change `name`, `displayName`, `description` and
   `publisher`. Add a `repository`, and a `LICENSE` file beside it: packaging
   asks for both.
2. Write a module of your own next to `src/notes.ts`, and list it in
   `src/extension.ts`. Its ids start with the name of your extension, as
   `notes.add` does here.
3. Run `npm test`. For everything `package.json` does not have yet, the manifest
   test prints the JSON to paste.
4. Delete `src/notes.ts` and `tests/notes.test.ts` once you have no more use for
   them.

`npm run compile` and then `npx vscode-ext-kit plan dist/extension.js` lists
everything the extension registers. `npx @vscode/vsce package` makes the `.vsix`.

The [guide](https://github.com/kkdev92/vscode-ext-kit/blob/main/docs/guide.md)
takes the rest one topic at a time: services, background work, file watchers,
editor commands, webviews.
