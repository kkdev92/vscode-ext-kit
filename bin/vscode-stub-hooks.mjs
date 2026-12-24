// The module resolution hook for `import 'vscode'`, registered by the CLI before
// it loads an extension's entry module.
//
// Before Node 22.15 it runs on a thread of its own, so it can share nothing with
// the CLI except files; the stand-in it points at lives beside it. It does not see
// CommonJS `require('vscode')` there — what a bundled extension does — which the
// CLI handles by patching CommonJS resolution the same way.

const STUB = new URL('./vscode-stub.cjs', import.meta.url).href;

/**
 * @param {string} specifier
 * @param {object} context
 * @param {(specifier: string, context: object) => object | Promise<object>} nextResolve
 */
export function resolve(specifier, context, nextResolve) {
  if (specifier === 'vscode') {
    return { url: STUB, format: 'commonjs', shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
