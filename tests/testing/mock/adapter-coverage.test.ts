import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

import { createVSCodeMock } from '../../../src/testing/index.js';

/**
 * The mock, against what this package itself asks of VS Code.
 *
 * An extension that replaces `vscode` with the mock in its unit tests runs this
 * package on the mock as well. A member that an adapter reaches for and the mock
 * lacks then fails inside the package, in the test of somebody who never named
 * that member. So the adapters are read here, and each member they use has to be
 * there.
 *
 * The syntax tree is read rather than the text: a name in a comment or a string is
 * no use of it, and neither is a type, which is gone by the time the mock is asked.
 */
const ADAPTERS = 'src/vscode';

/** The members of `vscode` that an expression names, as `workspace.fs.readFile`. */
function membersUsed(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest);
  const used: string[] = [];

  const pathOf = (node: ts.Node): readonly string[] | undefined => {
    if (ts.isIdentifier(node)) {
      return node.text === 'vscode' ? [] : undefined;
    }
    if (!ts.isPropertyAccessExpression(node)) {
      return undefined;
    }
    const owner = pathOf(node.expression);
    return owner === undefined ? undefined : [...owner, node.name.text];
  };
  const visit = (node: ts.Node): void => {
    const path = pathOf(node);
    if (path !== undefined && path.length > 0) {
      used.push(path.join('.'));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return used;
}

/** Whether `owner` has every name along `path`, as far as there are values to look into. */
function has(owner: unknown, path: string): boolean {
  let value = owner;
  for (const name of path.split('.')) {
    if (value === undefined || value === null) {
      return true;
    }
    if (!(name in Object(value))) {
      return false;
    }
    value = (value as Readonly<Record<string, unknown>>)[name];
  }
  return true;
}

const used = [
  ...new Set(
    readdirSync(ADAPTERS, { recursive: true })
      .filter((file) => file.endsWith('.ts'))
      .flatMap((file) => membersUsed(join(ADAPTERS, file)))
  ),
].sort();

describe('the mock has what the adapters use', () => {
  it('finds the members, so that the comparison below compares something', () => {
    expect(used.length).toBeGreaterThan(50);
    expect(used).toEqual(
      expect.arrayContaining([
        'commands.registerCommand',
        'env.clipboard.readText',
        'window.createTreeView',
        'workspace.fs.readFile',
      ])
    );
    // A type is not a use: this one is only ever named in a signature.
    expect(used).not.toContain('CancellationToken');
  });

  it('lacks none of them', () => {
    const mock = createVSCodeMock(vi);

    expect(used.filter((path) => !has(mock, path))).toEqual([]);
  });

  it('notices one that is taken away', () => {
    const mock = createVSCodeMock(vi) as unknown as { window: Record<string, unknown> };
    delete mock.window['createTreeView'];

    expect(used.filter((path) => !has(mock, path))).toEqual(['window.createTreeView']);
  });
});
