import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

import { createVSCodeMock } from '../src/testing/mock/vscode-mock.js';

/**
 * The groups the API reference opens with, checked against the lists they
 * stand for.
 *
 * TypeDoc files an export under the group its doc comment names with `@group`,
 * and under its kind when the comment names none. A framework service added
 * without the tag would be listed among the variables, and "Injection tokens"
 * would stop being the list of them without anything failing; a `define…`
 * function would do the same to "Declarations". So the tags are read off the
 * declarations the root barrel re-exports, and compared both ways with what
 * the package actually exports: every framework service is an injection token
 * and nothing else is, and the same for the declarations.
 */
vi.mock('vscode', () => createVSCodeMock(vi));

const kit = await import('../src/index.js');
const { FRAMEWORK_SERVICES } = await import('../src/foundation/application/plan.js');

const parse = (file: string): ts.SourceFile =>
  ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);

const NOT_FOUND = '(no declaration found)';

/** The statement that declares `name` in `file`, following re-exports. */
function declarationOf(file: string, name: string): ts.Node | undefined {
  const source = parse(file);
  for (const statement of source.statements) {
    if (
      (ts.isFunctionDeclaration(statement) ||
        ts.isClassDeclaration(statement) ||
        ts.isEnumDeclaration(statement)) &&
      statement.name?.text === name
    ) {
      // The first of a function's overloads carries its doc comment.
      return statement;
    }
    if (
      ts.isVariableStatement(statement) &&
      statement.declarationList.declarations.some(
        (declaration) => ts.isIdentifier(declaration.name) && declaration.name.text === name
      )
    ) {
      return statement;
    }
  }
  for (const [target, local] of reexports(file)) {
    if (local.exported === name) {
      return declarationOf(target, local.local);
    }
  }
  return undefined;
}

/** Each value a module re-exports by name: the file it comes from and its names there and here. */
function reexports(file: string): [string, { local: string; exported: string }][] {
  const found: [string, { local: string; exported: string }][] = [];
  for (const statement of parse(file).statements) {
    if (
      !ts.isExportDeclaration(statement) ||
      statement.isTypeOnly ||
      !statement.exportClause ||
      !ts.isNamedExports(statement.exportClause) ||
      !statement.moduleSpecifier ||
      !ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      continue;
    }
    const target = join(dirname(file), statement.moduleSpecifier.text.replace(/\.js$/, '.ts'));
    for (const element of statement.exportClause.elements) {
      if (!element.isTypeOnly) {
        const exported = element.name.text;
        found.push([target, { local: element.propertyName?.text ?? exported, exported }]);
      }
    }
  }
  return found;
}

/** The `@group` tags on the declaration behind each value a barrel exports. */
function groupsOf(barrel: string): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const [target, { local, exported }] of reexports(barrel)) {
    const declaration = declarationOf(target, local);
    groups.set(
      exported,
      declaration === undefined
        ? [NOT_FOUND]
        : ts
            .getJSDocTags(declaration)
            .filter((tag) => tag.tagName.text === 'group')
            .map((tag) => ts.getTextOfJSDocComment(tag.comment)?.trim() ?? '')
    );
  }
  return groups;
}

const root = groupsOf(join('src', 'index.ts'));

const filedUnder = (group: string): string[] =>
  [...root]
    .filter(([, tags]) => tags.includes(group))
    .map(([name]) => name)
    .sort();

describe('the groups the API reference opens with', () => {
  it('reads a declaration for every value the root exports', () => {
    // A value the walk missed would be absent from both sides of every
    // comparison below, and pass them.
    expect([...root.keys()].sort()).toEqual(Object.keys(kit).sort());
    expect(filedUnder(NOT_FOUND)).toEqual([]);
  });

  it('files every framework service under "Injection tokens", and nothing else', () => {
    const tokens = Object.entries(kit)
      .filter(([, value]) => (FRAMEWORK_SERVICES as readonly unknown[]).includes(value))
      .map(([name]) => name)
      .sort();

    expect(tokens).toHaveLength(FRAMEWORK_SERVICES.length);
    expect(filedUnder('Injection tokens')).toEqual(tokens);
  });

  it('files every define… function and serviceToken under "Declarations", and nothing else', () => {
    // `serviceToken` is how a module names a service of its own, which is what
    // the definitions do for settings, storage and the rest.
    const declarations = Object.entries(kit)
      .filter(
        ([name, value]) =>
          typeof value === 'function' && (/^define[A-Z]/.test(name) || name === 'serviceToken')
      )
      .map(([name]) => name)
      .sort();

    expect(declarations).toContain('defineExtension');
    expect(filedUnder('Declarations')).toEqual(declarations);
  });
});
