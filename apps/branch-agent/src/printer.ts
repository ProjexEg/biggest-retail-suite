import fs from 'node:fs';
import net from 'node:net';

/** ESC/POS receipt printing for the branch agent: the job is built here and sent straight to the
 * printer over the LAN (raw socket, default 9100) or written to a file for testing. The receipt body
 * arrives already rasterised by the POS screen (576 dots for 80mm, 203dpi) because Arabic shaping and
 * RTL layout are only reliable as an image. */
export type PrinterConfig = { host: string; port: number; width: number; cut: boolean; drawer: boolean; file: string };
export type Bitmap = { width: number; height: number; data: string };

export function printerConfig(): PrinterConfig | null {
  const host = (process.env.BRANCH_PRINTER_HOST || '').trim();
  const file = (process.env.BRANCH_PRINTER_FILE || '').trim();
  if (!host && !file) return null;
  return {
    host: host || 'file',
    port: Number(process.env.BRANCH_PRINTER_PORT || 9100),
    width: Number(process.env.BRANCH_PRINTER_WIDTH || 576),
    cut: (process.env.BRANCH_PRINTER_CUT || '1') !== '0',
    drawer: process.env.BRANCH_PRINTER_DRAWER === '1',
    file,
  };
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
  if (!Number.isInteger(bitmap.width) || bitmap.width < 128 || bitmap.width > 832) throw new Error('BITMAP_WIDTH_INVALID');
  if (bitmap.width !== cfg.width) throw new Error('BITMAP_WIDTH_MISMATCH:' + cfg.width);
  if (!Number.isInteger(bitmap.height) || bitmap.height < 16 || bitmap.height > 4000) throw new Error('BITMAP_HEIGHT_INVALID');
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
  if (options.qr) parts.push(...qrCommands(options.qr));
  parts.push(Buffer.from([ESC, 0x64, 0x04]));
  if (cfg.cut) parts.push(Buffer.from([GS, 0x56, 0x42, 0x00]));
  if (cfg.drawer) parts.push(Buffer.from([ESC, 0x70, 0x00, 0x19, 0xfa]));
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

export function sendJob(bytes: Buffer, cfg: PrinterConfig): Promise<{ transport: string; bytes: number }> {
  if (cfg.file) {
    fs.writeFileSync(cfg.file, bytes);
    return Promise.resolve({ transport: 'file', bytes: bytes.length });
  }
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: cfg.host, port: cfg.port });
    const timer = setTimeout(() => { socket.destroy(); reject(new Error('PRINTER_TIMEOUT')); }, 6000);
    socket.on('connect', () => socket.write(bytes, () => socket.end()));
    socket.on('error', (error) => { clearTimeout(timer); reject(new Error('PRINTER_UNREACHABLE: ' + error.message)); });
    socket.on('close', () => { clearTimeout(timer); resolve({ transport: 'tcp ' + cfg.host + ':' + cfg.port, bytes: bytes.length }); });
  });
}
