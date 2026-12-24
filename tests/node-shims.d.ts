/**
 * The sliver of Node's API the test suite reaches for.
 *
 * `tsconfig.build.json` sets `types: ["vscode"]` deliberately — the framework
 * runs in the web extension host too, so nothing in `src/` may reach for Node,
 * and leaving `@types/node` out of the global scope is what enforces that. A few
 * tests legitimately need it: the import-graph test reads the source tree to
 * check layering. Declaring exactly what they use keeps the guard intact instead
 * of relaxing `types` for everything.
 *
 * Add a declaration only when a test starts using that exact Node member. Do
 * not mirror all of `@types/node`: an accidentally imported Node API in
 * production should continue to fail type-checking for the web extension host.
 */

declare module 'node:fs' {
  export interface Dirent {
    readonly name: string;
    isDirectory(): boolean;
    isFile(): boolean;
  }
  export function readdirSync(path: string, options: { withFileTypes: true }): Dirent[];
  export function readdirSync(path: string, options: { recursive: true }): string[];
  export function readFileSync(path: string, encoding: 'utf8'): string;
  export function existsSync(path: string): boolean;
  export function writeFileSync(path: string, data: string, encoding: 'utf8'): void;
  export function mkdirSync(path: string, options: { recursive: true }): void;
  export function mkdtempSync(prefix: string): string;
  export function rmSync(path: string, options: { recursive: boolean; force: boolean }): void;
}

declare module 'node:os' {
  export function tmpdir(): string;
}

declare module 'node:path' {
  export function join(...segments: string[]): string;
  export function resolve(...segments: string[]): string;
  export function dirname(path: string): string;
  export function relative(from: string, to: string): string;
  export const posix: { normalize(path: string): string; join(...segments: string[]): string };
}

declare module 'node:url' {
  export function pathToFileURL(path: string): { readonly href: string };
}

declare module 'node:child_process' {
  /** Runs and returns everything, for a test that reads what a run that succeeds writes to stderr. */
  export function spawnSync(
    file: string,
    args: readonly string[],
    options: { encoding: 'utf8'; stdio: readonly ['ignore', 'pipe', 'pipe'] }
  ): { readonly status: number | null; readonly stdout: string; readonly stderr: string };
  /**
   * The call the process-level tests make: run, capture, and throw on a
   * non-zero exit. `cwd` and `env` are for a child that runs in a temporary
   * repository with an environment the test has scrubbed.
   */
  export function execFileSync(
    file: string,
    args: readonly string[],
    options: {
      encoding: 'utf8';
      stdio: readonly ['ignore', 'pipe', 'pipe'];
      cwd?: string;
      env?: Readonly<Record<string, string>>;
    }
  ): string;
}
