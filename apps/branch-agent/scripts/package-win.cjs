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
    await run(['exec', 'electron-builder', '--win', 'nsis']);
  } catch (error) {
    console.error('[branch-agent:package:win]', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}

void main();
