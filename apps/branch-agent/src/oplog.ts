// What the shop finds in the morning if the till dies at 3am.
//
// Every money action writes a line when it starts and a line when it ends, and the line is flushed to
// disk before the action runs. A file that stops in the middle of a sale is a file that names the sale:
// the invoice, the amount, the person, the minute. A session marker says whether the last run shut
// down cleanly, so the next start can tell the cashier what happened instead of pretending nothing did.
import fs from 'node:fs';
import path from 'node:path';

const root = process.env.BRANCH_DATA_DIR || path.join(process.env.ProgramData || './data', 'RetailSuite', 'Branch');
export const logPath = path.join(root, 'branch.log');
const sessionPath = path.join(root, 'session.json');

export type OpEntry = { ts: string; pid: number; op: string; id?: string | null; phase: 'start' | 'end' | 'fail' | 'boot' | 'shutdown'; detail?: unknown };

function write(entry: Omit<OpEntry, 'ts' | 'pid'>) {
  const line = JSON.stringify({ ts: new Date().toISOString(), pid: process.pid, ...entry }) + '\n';
  try {
    const fd = fs.openSync(logPath, 'a');
    try { fs.writeSync(fd, line); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  } catch { /* a full disk must never stop a sale */ }
}

function writeSession(value: { pid: number; startedAt: string; op: string | null; id: string | null; at: string } | null) {
  try {
    if (value === null) fs.rmSync(sessionPath, { force: true });
    else fs.writeFileSync(sessionPath, JSON.stringify(value));
  } catch { /* same */ }
}

/** Records the action before it runs, so a crash leaves the action's name on disk, not after it. */
export function begin(op: string, id: string | null, detail?: unknown) {
  write({ op, id, phase: 'start', detail });
  writeSession({ pid: process.pid, startedAt: startedAt(), op, id, at: new Date().toISOString() });
}
export function end(op: string, id: string | null, detail?: unknown) {
  write({ op, id, phase: 'end', detail });
  writeSession({ pid: process.pid, startedAt: startedAt(), op: null, id: null, at: new Date().toISOString() });
}
export function fail(op: string, id: string | null, detail?: unknown) {
  write({ op, id, phase: 'fail', detail });
  writeSession({ pid: process.pid, startedAt: startedAt(), op: null, id: null, at: new Date().toISOString() });
}
export function note(op: string, detail?: unknown) { write({ op, phase: 'end', detail }); }

let started: string | null = null;
function startedAt() { return (started ||= new Date().toISOString()); }

/** Called once at boot: says whether the previous run ended without a clean shutdown, and where. */
export function openSession(): { unclean: boolean; previous: { pid: number; op: string | null; id: string | null; at: string } | null } {
  started = new Date().toISOString();
  let previous: any = null;
  try { if (fs.existsSync(sessionPath)) previous = JSON.parse(fs.readFileSync(sessionPath, 'utf8')); } catch { previous = null; }
  // A marker left by this very pid is not a crash: it is a restart inside the same process (tests).
  const unclean = Boolean(previous && previous.pid !== process.pid);
  write({ op: 'boot', phase: 'boot', detail: { unclean, previous: previous || null } });
  writeSession({ pid: process.pid, startedAt: started, op: null, id: null, at: started });
  return { unclean, previous };
}

export function closeSession() {
  write({ op: 'shutdown', phase: 'shutdown' });
  writeSession(null);
}

/** The last few lines, for the recovery note the cashier sees. */
export function tailLines(count = 5): OpEntry[] {
  try {
    const text = fs.readFileSync(logPath, 'utf8').trim().split('\n').slice(-count);
    return text.map((line) => { try { return JSON.parse(line) as OpEntry; } catch { return null; } }).filter(Boolean) as OpEntry[];
  } catch { return []; }
}
