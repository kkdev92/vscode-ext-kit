import { vscodeExtKitVitestConfig } from '@kkdev92/vscode-ext-kit/testing/vitest-config';
import { defineConfig, mergeConfig } from 'vitest/config';

// `vscode` exists only inside VS Code. This gives a stand-in to whatever imports
// it, the kit included; without it a test stops at "Cannot find package 'vscode'".
export default mergeConfig(
  vscodeExtKitVitestConfig,
  defineConfig({ test: { include: ['tests/**/*.test.ts'] } })
);
