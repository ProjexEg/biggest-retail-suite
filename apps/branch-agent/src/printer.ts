import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** ESC/POS receipt printing for the branch agent: the job is built here and sent straight to the
 * printer over the LAN (raw socket, default 9100) or written to a file for testing. The receipt body
 * arrives already rasterised by the POS screen (576 dots for 80mm, 203dpi) because Arabic shaping and
 * RTL layout are only reliable as an image. */
export type PrinterTransport = 'windows' | 'network' | 'file';
export type PrinterConfig = { transport: PrinterTransport; queue: string; host: string; port: number; width: number; cut: boolean; drawer: boolean; file: string; labelQueue: string };
export type Bitmap = { width: number; height: number; data: string };

function configPath(): string {
  const dir = process.env.BRANCH_DATA_DIR || path.join(process.cwd(), 'data');
  return path.join(dir, 'printer-config.json');
}

export function savedPrinterConfig(): Record<string, unknown> | null {
  try { return JSON.parse(fs.readFileSync(configPath(), 'utf8')) as Record<string, unknown>; } catch { return null; }
}

export function savePrinterConfig(input: { transport?: string; queue?: string; host?: string; port?: number; width?: number; cut?: boolean; drawer?: boolean }) {
  const transport = String(input.transport || '').toLowerCase();
  // 'file' is a transport the rest of this module understands (it writes the job to a file, which is how a shop with no
  // printer yet checks the paper, and how the settings screen proves a layout). Refusing it here meant the one screen
  // that saves a printer could never save that one.
  if (['windows', 'network', 'file'].indexOf(transport) === -1) throw new Error('PRINTER_TRANSPORT_INVALID');
  const queue = String(input.queue || '').trim().slice(0, 200);
  const host = String(input.host || '').trim().slice(0, 200);
  if (transport === 'windows' && !queue) throw new Error('PRINTER_QUEUE_REQUIRED');
  if (transport === 'network' && !host) throw new Error('PRINTER_HOST_REQUIRED');
  const width = Number(input.width || 576);
  if (width !== 384 && width !== 576) throw new Error('PRINTER_WIDTH_INVALID');
  const port = Number(input.port || 9100);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PRINTER_PORT_INVALID');
  // The label printer is a separate queue: labels go to a label printer, receipts to the till's printer, and saving
  // one of them must never wipe the other.
  const saved = (savedPrinterConfig() || {}) as Record<string, unknown>;
  const labelQueue = String(saved.labelQueue || '').slice(0, 200);
  const next = { transport, queue, host, port, width, cut: input.cut !== false, drawer: input.drawer === true, labelQueue };
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(next, null, 2));
  return next;
}

/** The printer labels are sent to, by its Windows queue name. Silent label printing refuses to guess. */
export function saveLabelPrinter(name: string) {
  const labelQueue = String(name || '').trim().slice(0, 200);
  const saved = (savedPrinterConfig() || {}) as Record<string, unknown>;
  const next = { ...saved, labelQueue };
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(next, null, 2));
  return { labelQueue };
}

export function printerConfig(): PrinterConfig | null {
  const saved = savedPrinterConfig();
  const pick = (key: string, envKey: string) => {
    const value = saved && saved[key] !== undefined && saved[key] !== '' ? saved[key] : process.env[envKey];
    return value === undefined || value === null ? '' : String(value);
  };
  const declared = pick('transport', 'BRANCH_PRINTER_TRANSPORT').trim().toLowerCase();
  const queue = pick('queue', 'BRANCH_PRINTER_QUEUE').trim();
  const host = pick('host', 'BRANCH_PRINTER_HOST').trim();
  const file = (process.env.BRANCH_PRINTER_FILE || '').trim();
  let transport: PrinterTransport | null = null;
  if (declared === 'windows' || declared === 'network' || declared === 'file') transport = declared;
  if (!transport) transport = queue ? 'windows' : host ? 'network' : file ? 'file' : null;
  if (!transport) return null;
  if (transport === 'windows' && !queue) return null;
  if (transport === 'network' && !host) return null;
  if (transport === 'file' && !file) return null;
  return {
    transport,
    queue,
    host,
    port: Number(pick('port', 'BRANCH_PRINTER_PORT') || 9100),
    width: Number(pick('width', 'BRANCH_PRINTER_WIDTH') || 576),
    cut: String(pick('cut', 'BRANCH_PRINTER_CUT') || '1') !== '0',
    drawer: String(pick('drawer', 'BRANCH_PRINTER_DRAWER') || '0') === '1',
    file,
    // The name typed in the settings window wins: it exists for PCs where the printer list cannot be read.
    labelQueue: String(process.env.BRANCH_LABEL_PRINTER || (saved && (saved as any).labelQueue) || '').trim(),
  };
}

/** Lists the printer queues this PC can see, so the cashier picks one instead of typing a name. */
export function listPrinterQueues(): Promise<{ supported: boolean; printers: Array<{ name: string; status: string; driver: string; port: string; shared: boolean }> }> {
  const script = 'Get-Printer | Select-Object Name,PrinterStatus,DriverName,PortName,Shared | ConvertTo-Json -Compress';
  return new Promise((resolve) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { windowsHide: true });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk) => { out += chunk.toString(); });
    child.stderr.on('data', (chunk) => { err += chunk.toString(); });
    child.on('error', () => resolve({ supported: false, printers: [] }));
    child.on('close', (code) => {
      if (code !== 0 || !out.trim()) return resolve({ supported: false, printers: [] });
      try {
        const parsed = JSON.parse(out);
        const rows = Array.isArray(parsed) ? parsed : [parsed];
        resolve({ supported: true, printers: rows.map((row: any) => ({ name: String(row.Name || ''), status: String(row.PrinterStatus || ''), driver: String(row.DriverName || ''), port: String(row.PortName || ''), shared: Boolean(row.Shared) })).filter((p) => p.name) });
      } catch { resolve({ supported: false, printers: [] }); }
    });
  });
}

const ESC = 0x1b, GS = 0x1d;

function qrCommands(text: string, moduleSize = 4): Buffer[] {
  const data = Buffer.from(text, 'utf8');
  const storeLen = data.length + 3;
  return [
    Buffer.from([GS, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00]),
    Buffer.from([GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, moduleSize]),
    Buffer.from([GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x31]),
    Buffer.from([GS, 0x28, 0x6b, storeLen & 0xff, (storeLen >> 8) & 0xff, 0x31, 0x50, 0x30, ...data]),
    Buffer.from([GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30]),
  ];
}

export function validateBitmap(bitmap: Bitmap, cfg: PrinterConfig): Buffer {
  if (!bitmap || typeof bitmap.data !== 'string') throw new Error('BITMAP_MISSING');
  if (!Number.isInteger(bitmap.width) || bitmap.width < 128 || bitmap.width > 832) throw new Error(`عرض صورة الطباعة غير صحيح (${bitmap.width}). المسموح من 128 إلى 832 بكسل.`);
  if (bitmap.width !== cfg.width) throw new Error(`عرض صورة الطباعة ${bitmap.width} بكسل والطابعة مضبوطة على ${cfg.width}. أعد بناء الإيصال بعرض الطابعة.`);
  if (!Number.isInteger(bitmap.height) || bitmap.height < 16 || bitmap.height > 4000) throw new Error(`ارتفاع صورة الطباعة غير صحيح (${bitmap.height}). المسموح من 16 إلى 4000 بكسل.`);
  const data = Buffer.from(bitmap.data, 'base64');
  if (data.length !== Math.ceil(bitmap.width / 8) * bitmap.height) throw new Error('BITMAP_SIZE_MISMATCH');
  return data;
}

export function buildReceiptJob(bitmap: Bitmap, cfg: PrinterConfig, options: { qr?: string } = {}): Buffer {
  const data = validateBitmap(bitmap, cfg);
  const bytesPerRow = Math.ceil(bitmap.width / 8);
  const parts: Buffer[] = [Buffer.from([ESC, 0x40])];
  parts.push(Buffer.from([GS, 0x76, 0x30, 0x00, bytesPerRow & 0xff, (bytesPerRow >> 8) & 0xff, bitmap.height & 0xff, (bitmap.height >> 8) & 0xff]));
  parts.push(data);
  if (options.qr) {
    // The roll image ends on its last dot line, so without a feed the QR printed touching the footer. One line of
    // paper between them, and the QR centred: it used to sit against the left edge of a centred receipt.
    parts.push(Buffer.from([ESC, 0x64, 0x01]));
    parts.push(Buffer.from([ESC, 0x61, 0x01]));
    parts.push(...qrCommands(options.qr));
    parts.push(Buffer.from([ESC, 0x61, 0x00]));
  }
  parts.push(Buffer.from([ESC, 0x64, 0x04]));
  if (cfg.cut) parts.push(Buffer.from([GS, 0x56, 0x42, 0x00]));
  return Buffer.concat(parts);
}

export function buildTestJob(cfg: PrinterConfig): Buffer {
  const parts: Buffer[] = [Buffer.from([ESC, 0x40])];
  parts.push(Buffer.from('BIGGEST - PRINTER TEST\n--------------------------------\n'));
  parts.push(Buffer.from([ESC, 0x61, 0x01]));
  parts.push(Buffer.from('0123456789 ABCDEFGHIJKLMNOP\n'));
  parts.push(Buffer.from([ESC, 0x61, 0x00]));
  parts.push(Buffer.from('width=' + cfg.width + ' cut=' + cfg.cut + '\n'));
  parts.push(...qrCommands('BIGGEST-PRINTER-TEST', 6));
  parts.push(Buffer.from([ESC, 0x64, 0x04]));
  if (cfg.cut) parts.push(Buffer.from([GS, 0x56, 0x42, 0x00]));
  return Buffer.concat(parts);
}

/** The printer's own status byte, or null when it does not answer. ESC/POS: DLE EOT 1, one byte back.
 *  Bit 3 = online, bit 5 = paper out, bit 6 = cover open (the two that stop paper), so those are what the
 *  cashier is told. A printer that says nothing is not called broken: it is called unconfirmed. */
function askStatus(socket: net.Socket): Promise<{ raw: number; paperOut: boolean; coverOpen: boolean; offline: boolean } | null> {
  return new Promise((resolve) => {
    let answered = false;
    const done = (value: any) => { if (answered) return; answered = true; socket.removeListener('data', onData); resolve(value); };
    const onData = (chunk: Buffer) => {
      const byte = chunk[0];
      // A byte arrived, so the printer is reachable: never call it offline on the strength of a status bit.
      // Paper out and the cover open are the two that stop paper, and those bits are the ones acted on.
      done({ raw: byte, paperOut: Boolean(byte & 0x20), coverOpen: Boolean(byte & 0x40), offline: false });
    };
    socket.once('data', onData);
    socket.write(Buffer.from([0x10, 0x04, 0x01]));
    setTimeout(() => done(null), 1200);
  });
}

export function sendJob(bytes: Buffer, cfg: PrinterConfig): Promise<{ transport: string; bytes: number; confirmed?: boolean; printerStatus?: number | null }> {
  if (cfg.transport === 'windows') return sendWindowsQueue(bytes, cfg);
  if (cfg.transport === 'file') {
    // The cashier reads the failure. A missing folder or a locked file is not a sentence to print in
    // English; the machine code stays beside the Arabic so the office can still see what happened.
    try {
      fs.writeFileSync(cfg.file, bytes);
    } catch (error) {
      const code = (error as any)?.code || 'PRINT_WRITE_FAILED';
      throw Object.assign(new Error(`تعذر الكتابة إلى ملف الطباعة (${code}). راجع إعداد الطابعة على الجهاز.`), { code });
    }
    return Promise.resolve({ transport: 'file', bytes: bytes.length });
  }
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: cfg.host, port: cfg.port });
    let flushed = false; let settled = false;
    const fail = (error: Error & { code?: string; detail?: string }) => { if (settled) return; settled = true; clearTimeout(timer); socket.destroy(); reject(error); };
    const timer = setTimeout(() => fail(Object.assign(new Error('الطابعة ما ردّتش في الوقت المحدد (PRINTER_TIMEOUT). اتأكد إنها شغالة ومتصلة بنفس الشبكة.'), { code: 'PRINTER_TIMEOUT' })), 6000);
    socket.on('connect', () => socket.write(bytes, (error) => {
      if (error) return fail(Object.assign(new Error('الطابعة قطعت الاستقبال قبل نهاية الإيصال (PRINTER_CUT_OFF). الإيصال لم يكتمل — أعد الطباعة.'), { code: 'PRINTER_CUT_OFF', detail: (error as any).message }));
      flushed = true;
      // The job is on the wire. Whether paper came out is a different question, and raw TCP cannot answer it:
      // so ask the printer itself. DLE EOT 1 is the ESC/POS status request every network thermal printer
      // understands; a printer that answers tells us paper-out or a jam, and one that stays silent is reported
      // as unconfirmed rather than as printed.
      askStatus(socket).then((status) => {
        socket.end();
        if (settled) return;
        settled = true; clearTimeout(timer);
        if (status && (status.paperOut || status.coverOpen || status.offline)) {
          const why = status.paperOut ? 'الورق خلص' : status.coverOpen ? 'غطاء الطابعة مفتوح' : 'الطابعة مش متصلة';
          return reject(Object.assign(new Error(`الطابعة رفضت الإيصال: ${why} (${status.raw}). صلّحها وأعد الطباعة.`), { code: 'PRINTER_NOT_READY', detail: status.raw }));
        }
        resolve({ transport: 'tcp ' + cfg.host + ':' + cfg.port, bytes: bytes.length, confirmed: Boolean(status), printerStatus: status ? status.raw : null });
      });
    }));
    socket.on('error', (error) => {
      // A printer that took part of the job and then vanished - the cable pulled, the printer switched off mid-receipt -
      // used to be reported as "unreachable, check the address and the network", which sends the cashier to the wrong
      // thing and hides that half a receipt may be in the printer. Bytes already written means the job was cut off.
      if (socket.bytesWritten > 0) {
        return fail(Object.assign(new Error('الطابعة قطعت الاستقبال قبل نهاية الإيصال (PRINTER_CUT_OFF). الإيصال لم يكتمل — أعد الطباعة.'), { code: 'PRINTER_CUT_OFF', detail: error.message }));
      }
      fail(Object.assign(new Error('تعذر الوصول للطابعة (PRINTER_UNREACHABLE). اتأكد من عنوانها ومن الشبكة.'), { code: 'PRINTER_UNREACHABLE', detail: error.message }));
    });
    socket.on('close', () => { if (!flushed) fail(Object.assign(new Error('الطابعة قطعت الاتصال قبل استلام الإيصال كله (PRINTER_CUT_OFF). الإيصال لم يكتمل — أعد الطباعة.'), { code: 'PRINTER_CUT_OFF' })); });
  });
}

/**
 * Where raw-print.ps1 actually is. In the installed copy it ships as an extra resource beside the executable
 * (resources/scripts/raw-print.ps1); a script inside app.asar cannot be run by powershell.exe at all, which is why it
 * is not simply part of `files`. In the tree it sits next to dist.
 */
function rawPrintScript(): string {
  const candidates = [
    process.env.BRANCH_RAW_PRINT_SCRIPT || '',
    path.join(path.dirname(process.execPath), 'resources', 'scripts', 'raw-print.ps1'),
    path.join((process as any).resourcesPath || '', 'scripts', 'raw-print.ps1'),
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../scripts/raw-print.ps1'),
  ].filter(Boolean);
  for (const candidate of candidates) { try { if (fs.existsSync(candidate)) return candidate; } catch { /* next */ } }
  return candidates[candidates.length - 1];
}

/** USB printers on a cashier PC are installed as Windows printer queues. The job is spooled in RAW
 * mode (datatype RAW) so the driver passes the ESC/POS bytes through untouched. */
function sendWindowsQueue(bytes: Buffer, cfg: PrinterConfig): Promise<{ transport: string; bytes: number }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'biggest-print-'));
  const jobPath = path.join(dir, 'receipt.bin');
  fs.writeFileSync(jobPath, bytes);
  const script = rawPrintScript();
  const cleanup = () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* temp dir only */ } };
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Queue', cfg.queue, '-Path', jobPath], { windowsHide: true });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', (error) => { cleanup(); reject(Object.assign(new Error('خدمة الطباعة على الجهاز مش شغالة (SPOOLER_UNAVAILABLE). شغّل خدمة الطابعات وجرب تاني.'), { code: 'SPOOLER_UNAVAILABLE', detail: error.message })); });
    child.on('close', (code) => {
      cleanup();
      if (code === 0) resolve({ transport: 'windows-queue ' + cfg.queue, bytes: bytes.length });
      // Paper out, a queue held offline, a driver refusal: the spooler's own words stay in the detail
      // the office reads; the counter gets a sentence it can act on.
      else reject(Object.assign(new Error('الطابعة رفضت الإيصال (SPOOLER_FAILED). راجع ورق الطابعة وحالتها على الجهاز.'), { code: 'SPOOLER_FAILED', detail: stderr.trim() || 'exit ' + code }));
    });
  });
}
