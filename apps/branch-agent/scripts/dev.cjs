const { spawn } = require('node:child_process');
const path = require('node:path');

const cwd = path.resolve(__dirname, '..');
const isWindows = process.platform === 'win32';
const shell = isWindows;
let activeChild = null;
let shuttingDown = false;

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env: process.env, stdio: 'inherit', shell, windowsHide: true });
    activeChild = child;
    child.once('error', reject);
    child.once('close', (code, signal) => {
      activeChild = null;
      if (shuttingDown) return resolve(1);
      if (code === 0) return resolve(0);
      reject(new Error(`${command} ${args.join(' ')} انتهى برمز ${code ?? signal ?? 'غير معروف'}.`));
    });
  });
}

async function main() {
  try {
    const buildCode = await run('pnpm', ['run', 'build']);
    if (buildCode !== 0) process.exitCode = buildCode;
    else await run('pnpm', ['exec', 'electron', '.']);
  } catch (error) {
    console.error('[branch-agent]', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    shuttingDown = true;
    if (activeChild && !activeChild.killed) activeChild.kill(signal);
  });
}

void main();
