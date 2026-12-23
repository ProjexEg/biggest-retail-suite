import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * The database the server carries, as a Windows service of its own.
 *
 * PostgreSQL refuses to run under an administrative token, and the task that starts this program at boot runs as
 * SYSTEM. A separate service under NETWORK SERVICE is a standard account by construction: no local account to
 * create, no password to carry, no logon right to grant.
 *
 * This lives in the server, not in the program window, because the server is what a shop machine actually starts:
 * the boot task runs it with ELECTRON_RUN_AS_NODE and no Electron code ever executes there. Whoever starts the
 * server has to be able to bring its database up.
 */

const SERVICE_NAME = 'biggest-pg';
/** NETWORK SERVICE by SID: the name is localised, the SID is not. */
const NETWORK_SERVICE_SID = '*S-1-5-20';

export interface ServiceResult {
  ok: boolean;
  /** What to tell the person, in Arabic, when the database did not come up. */
  error?: string;
  /** What happened, for the log. */
  notes: string[];
}

function run(file: string, args: string[], timeout = 60_000) {
  return spawnSync(file, args, { encoding: 'utf8', windowsHide: true, timeout });
}

function sleep(ms: number) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* best effort */ }
}

/** absent, or the state Windows reports: RUNNING, STOPPED, START_PENDING, ... */
export function serviceState(name = SERVICE_NAME): string {
  const r = run('sc', ['query', name], 30_000);
  if (r.status !== 0) return 'absent';
  const m = /STATE\s*:\s*\d+\s+([A-Z_]+)/i.exec(String(r.stdout || ''));
  return m ? m[1].toUpperCase() : 'unknown';
}

/** The data folder belongs to the account the service runs as; the files initdb wrote belong to whoever ran it. */
function grantDataFolder(pgData: string, notes: string[]): void {
  const r = run('icacls', [pgData, '/grant', `${NETWORK_SERVICE_SID}:(OI)(CI)F`, '/T', '/C', '/Q'], 300_000);
  if (r.status !== 0) notes.push(`icacls on the data folder failed: ${(r.stderr || r.stdout || '').slice(0, 300)}`);
  else notes.push('the data folder is writable by the account the database service runs as');
}

function register(pgCtl: string, pgData: string, port: number, notes: string[]): boolean {
  const options = `-p ${port} -c listen_addresses=127.0.0.1`;
  const reg = run(pgCtl, ['register', '-N', SERVICE_NAME, '-D', pgData, '-S', 'auto',
    '-U', 'NT AUTHORITY\\NetworkService', '-o', options], 120_000);
  if (reg.status === 0) {
    notes.push(`registered the database service ${SERVICE_NAME} (runs as NETWORK SERVICE)`);
    return true;
  }
  // pg_ctl asks for a password in some builds even for a built-in account. The SCM entry it would have written is
  // one `sc create` away, and that one never asks: a built-in service account has no password to give.
  notes.push(`pg_ctl register did not take: ${(reg.stderr || reg.stdout || '').slice(0, 200)}; registering with sc`);
  const binPath = `"${pgCtl}" runservice -N "${SERVICE_NAME}" -D "${pgData}" -w -o "${options}"`;
  const created = run('sc', ['create', SERVICE_NAME, 'binPath=', binPath,
    'obj=', 'NT AUTHORITY\\NetworkService', 'start=', 'auto', 'DisplayName=', 'BIGGEST Local Database'], 60_000);
  if (created.status !== 0) {
    notes.push(`sc create failed: ${(created.stderr || created.stdout || '').slice(0, 300)}`);
    return false;
  }
  notes.push(`registered the database service ${SERVICE_NAME} with sc (runs as NETWORK SERVICE)`);
  return true;
}

/**
 * Makes sure the database service exists and answers, and says so in words when it does not.
 * A no-op on anything but Windows, and on a machine that has its own database configured.
 */
export function ensureDatabaseService(options: {
  binDir: string;
  pgData: string;
  port: number;
}): ServiceResult {
  const notes: string[] = [];
  if (process.platform !== 'win32') return { ok: true, notes };
  const { binDir, pgData, port } = options;
  const pgCtl = path.join(binDir, 'pg_ctl.exe');
  if (!fs.existsSync(pgCtl)) {
    notes.push(`the database programs are not in this build: ${pgCtl}`);
    return { ok: true, notes };
  }
  if (!fs.existsSync(path.join(pgData, 'PG_VERSION'))) {
    notes.push(`no database has been created yet at ${pgData}`);
    return { ok: false, error: 'قاعدة البيانات المحلية لسه ما اتعملتش على الجهاز ده.', notes };
  }
  try {
    grantDataFolder(pgData, notes);
    const before = serviceState();
    if (before === 'absent' && !register(pgCtl, pgData, port, notes)) {
      return { ok: false, error: 'خدمة قاعدة البيانات مش متسجلة على الجهاز ده. أعد تثبيت البرنامج.', notes };
    }
    if (before !== 'RUNNING') {
      const started = run('sc', ['start', SERVICE_NAME], 120_000);
      // 1056 is "an instance is already running", which is the state we wanted anyway.
      if (started.status !== 0 && !/1056/.test(String(started.stdout || '') + String(started.stderr || ''))) {
        notes.push(`starting the database service failed: ${(started.stderr || started.stdout || '').slice(0, 300)}`);
      }
    }
    // A service that is "running" is not a database that answers: ask the database, not the SCM.
    const isReady = path.join(binDir, 'pg_isready.exe');
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const ready = run(isReady, ['-h', '127.0.0.1', '-p', String(port), '-U', 'postgres'], 15_000);
      if (ready.status === 0) {
        notes.push(`database service ${SERVICE_NAME} answers on 127.0.0.1:${port}`);
        return { ok: true, notes };
      }
      sleep(1500);
    }
    return {
      ok: false,
      error: 'خدمة قاعدة البيانات متسجلة بس مش بتستجيب. شوف Services → biggest-pg.',
      notes,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    notes.push(`the database service step failed: ${message}`);
    return { ok: false, error: 'تعذر تشغيل خدمة قاعدة البيانات على الجهاز ده.', notes };
  }
}
