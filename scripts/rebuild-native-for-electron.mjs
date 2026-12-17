#!/usr/bin/env node
// Rebuilds the app's native modules against Electron's ABI.
//
// Why this exists: better-sqlite3 ships compiled for the Node ABI, but the till runs it inside Electron, whose ABI
// differs. Without this step the local service dies on require('better-sqlite3') and the program opens with no
// service behind it - the window paints and every screen is empty. Windows CI runs the same script before packaging.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'apps', 'branch-agent');
const requireApp = createRequire(path.join(appDir, 'package.json'));
// Use the installed lockfile version, not the lower end of the version range in package.json.
const { version: electronVersion } = requireApp('electron/package.json');
if (!electronVersion) throw new Error('Installed Electron version not found');
// Resolve the same rebuild dependency as the packager, without assuming a shell or pnpm store layout.
const requireBuilder = createRequire(requireApp.resolve('electron-builder/package.json'));
const requireBuilderLib = createRequire(requireBuilder.resolve('app-builder-lib/package.json'));
const rebuildModule = await import(pathToFileURL(requireBuilderLib.resolve('@electron/rebuild')).href);
const rebuild = rebuildModule.rebuild || rebuildModule.default?.rebuild;
if (typeof rebuild !== 'function') { console.error('@electron/rebuild not usable'); process.exit(1); }

console.log(`rebuilding native modules for electron ${electronVersion} (${process.arch})`);
await rebuild({ buildPath: appDir, electronVersion, arch: process.arch, onlyModules: ['better-sqlite3'], force: true });
console.log('native modules rebuilt for electron');
