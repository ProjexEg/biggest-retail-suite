#!/usr/bin/env node
// Rebuilds the app's native modules against Electron's ABI.
//
// Why this exists: better-sqlite3 ships compiled for the Node ABI, but the till runs it inside Electron, whose ABI
// differs. Without this step the local service dies on require('better-sqlite3') and the program opens with no
// service behind it - the window paints and every screen is empty. Windows CI runs the same script before packaging.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'apps', 'branch-agent');
const pkg = JSON.parse(readFileSync(path.join(appDir, 'package.json'), 'utf8'));
const electronVersion = String(pkg.devDependencies?.electron || pkg.dependencies?.electron || '').replace(/^[^\d]*/, '');
if (!electronVersion) { console.error('electron version not found in apps/branch-agent/package.json'); process.exit(1); }

const require = createRequire(path.join(root, 'package.json'));
let rebuildModule;
try {
  rebuildModule = require('@electron/rebuild');
} catch {
  // pnpm keeps it in the store rather than the root; find the copy that electron-builder itself uses.
  const { execSync } = await import('node:child_process');
  const found = execSync("ls -d node_modules/.pnpm/@electron+rebuild@*/node_modules/@electron/rebuild", { cwd: root, encoding: 'utf8' }).trim().split('\n')[0];
  rebuildModule = await import(path.join(root, found, 'lib', 'main.js'));
}
const rebuild = rebuildModule.rebuild || rebuildModule.default?.rebuild;
if (typeof rebuild !== 'function') { console.error('@electron/rebuild not usable'); process.exit(1); }

console.log(`rebuilding native modules for electron ${electronVersion} (${process.arch})`);
await rebuild({ buildPath: appDir, electronVersion, arch: process.arch, onlyModules: ['better-sqlite3'], force: true });
console.log('native modules rebuilt for electron');
