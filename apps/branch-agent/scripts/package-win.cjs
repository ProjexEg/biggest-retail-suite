const { spawn } = require('node:child_process');
const path = require('node:path');

const cwd = path.resolve(__dirname, '..');
const shell = process.platform === 'win32';

function run(args) {
  return new Promise((resolve, reject) => {
    const child = spawn('pnpm', args, { cwd, env: process.env, stdio: 'inherit', shell, windowsHide: true });
    child.once('error', reject);
    child.once('close', (code, signal) => code === 0 ? resolve() : reject(new Error(`pnpm ${args.join(' ')} انتهى برمز ${code ?? signal ?? 'غير معروف'}.`)));
  });
}

async function main() {
  try {
    await run(['run', 'build']);
    // The installer runs the local service under Electron's Node, whose ABI is not the build machine's.
    // Without this the installed till starts, the service dies on better-sqlite3, and no window opens.
    await run(['exec', 'node', '../../scripts/rebuild-native-for-electron.mjs']);
    await run(['exec', 'electron-builder', '--win', 'nsis', '--publish', 'never']);
  } catch (error) {
    console.error('[branch-agent:package:win]', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}

void main();
