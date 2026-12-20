// A small, dependency-free .xlsx writer.
//
// The CSV export carries a BOM so Arabic opens correctly, but a Windows Excel configured with the semicolon list
// separator still shows a comma file in one column. This writes a real workbook instead: typed cells, a frozen
// header row, right-to-left sheet direction and column widths measured from the content, so the operator gets a
// file that opens correctly whatever their regional settings are.
export type Cell = string | number | Date | null | undefined;

/**
 * The value of one exported cell. Numbers stay numbers and dates stay dates, but a code that merely looks numeric stays
 * text: "0012" is a SKU, not twelve, and a sixteen-digit value would lose its tail to a float on the way into Excel.
 */
export function exportCell(value: unknown): Cell {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
  const text = String(value);
  const bare = text.replace(/,/g, '').trim();
  if (/^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(bare)) return Number(bare);
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) { const d = new Date(text); if (!Number.isNaN(d.getTime())) return d; }
  return text;
}

const enc = new TextEncoder();
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c] as string));

/** Column letters for a zero-based index: 0 -> A, 26 -> AA. */
function col(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) { const r = (n - 1) % 26; out = String.fromCharCode(65 + r) + out; n = Math.floor((n - 1) / 26); }
  return out;
}

/** Excel serial date: days since 1899-12-30, which is how a date cell is stored. */
export function serialDate(d: Date): number {
  // The parts are read in UTC: reading them locally and rebuilding them as UTC moved every exported date by the
  // browser's offset, so a Cairo user's 18th arrived in Excel as the 17th.
  const utc = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds());
  return (utc - Date.UTC(1899, 11, 30)) / 86_400_000;
}

const looksDate = (v: unknown): v is Date => v instanceof Date && !Number.isNaN(v.getTime());

function cellXml(ref: string, value: Cell, styleForHeader = false): string {
  if (styleForHeader) return `<c r="${ref}" s="1" t="inlineStr"><is><t xml:space="preserve">${esc(String(value ?? ''))}</t></is></c>`;
  if (value === null || value === undefined || value === '') return `<c r="${ref}"/>`;
  if (typeof value === 'number' && Number.isFinite(value)) return `<c r="${ref}"><v>${value}</v></c>`;
  if (looksDate(value)) return `<c r="${ref}" s="2"><v>${serialDate(value).toFixed(6)}</v></c>`;
  const text = String(value);
  // A leading = + - @ would be run as a formula by the reader; the apostrophe keeps it text without changing the value shown.
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(safe)}</t></is></c>`;
}

/** Width in Excel units, from the widest line, capped so a long note cannot make a column unusable. */
function widthFor(header: string, values: Cell[]): number {
  let longest = String(header).length;
  for (const value of values) {
    for (const line of String(value ?? '').split('\n')) longest = Math.max(longest, line.length);
  }
  return Math.min(60, Math.max(10, longest + 2));
}

/** Excel's own rules for a sheet name: no : \ / ? * [ ], no leading or trailing apostrophe, 31 characters at most. */
function sheetNameFor(raw: string): string {
  const cleaned = String(raw ?? '')
    .replace(/[:\\/?*\[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^'+|'+$/g, '')
    .trim();
  const cut = cleaned.slice(0, 31).replace(/^'+|'+$/g, '').trim();
  return cut || 'Sheet1';
}

export function buildXlsx(headers: string[], rows: Cell[][], sheetName = 'Sheet1'): Blob {
  const sheetRows = [
    `<row r="1">${headers.map((h, i) => cellXml(`${col(i)}1`, h, true)).join('')}</row>`,
    ...rows.map((row, r) => `<row r="${r + 2}">${row.map((v, i) => cellXml(`${col(i)}${r + 2}`, v)).join('')}</row>`),
  ].join('');

  const cols = headers.map((h, i) => `<col min="${i + 1}" max="${i + 1}" width="${widthFor(h, rows.map((r) => r[i]))}" customWidth="1"/>`).join('');

  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView rightToLeft="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols}</cols><sheetData>${sheetRows}</sheetData></worksheet>`;

  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEFEFEF"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${esc(sheetNameFor(sheetName))}" sheetId="1" r:id="rId1"/></sheets></workbook>`;

  const files: Record<string, string> = {
    '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    '_rels/.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': workbook,
    'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    'xl/worksheets/sheet1.xml': sheet,
    'xl/styles.xml': styles,
  };

  const bytes = zip(files);
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

// --- ZIP container, stored (no compression): a workbook of this size is dominated by its XML anyway. ---
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zip(files: Record<string, string>): Uint8Array {
  const entries = Object.entries(files).map(([name, content]) => ({ name: enc.encode(name), data: enc.encode(content) }));
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const crc = crc32(entry.data);
    const local = new Uint8Array(30 + entry.name.length);
    const dv = new DataView(local.buffer);
    dv.setUint32(0, 0x04034b50, true); dv.setUint16(4, 20, true); dv.setUint16(6, 0, true); dv.setUint16(8, 0, true);
    dv.setUint16(10, 0, true); dv.setUint16(12, 0, true); dv.setUint32(14, crc, true);
    dv.setUint32(18, entry.data.length, true); dv.setUint32(22, entry.data.length, true);
    dv.setUint16(26, entry.name.length, true); dv.setUint16(28, 0, true);
    local.set(entry.name, 30);
    chunks.push(local, entry.data);

    const cd = new Uint8Array(46 + entry.name.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0, true);
    cv.setUint16(10, 0, true); cv.setUint16(12, 0, true); cv.setUint16(14, 0, true); cv.setUint32(16, crc, true);
    cv.setUint32(20, entry.data.length, true); cv.setUint32(24, entry.data.length, true);
    cv.setUint16(28, entry.name.length, true); cv.setUint16(30, 0, true); cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true); cv.setUint16(36, 0, true); cv.setUint32(38, 0, true); cv.setUint32(42, offset, true);
    cd.set(entry.name, 46);
    central.push(cd);
    offset += local.length + entry.data.length;
  }
  const centralSize = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, entries.length, true); ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true); ev.setUint32(16, offset, true);
  const all = [...chunks, ...central, end];
  const total = all.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of all) { out.set(part, at); at += part.length; }
  return out;
}
