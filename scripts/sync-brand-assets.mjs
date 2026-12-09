import { copyFile, mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'assets', 'brand');
const targets = [
  'apps/admin/public/brand',
  'apps/store/public/brand',
  'apps/branch-agent/assets/brand',
].map(relative => path.join(root, relative));
const files = (await readdir(source)).filter(name => /\.(png|webp|jpe?g|svg)$/i.test(name));
if (!files.length) throw new Error('لا توجد أصول هوية داخل assets/brand.');
for (const target of targets) {
  await mkdir(target, { recursive: true });
  for (const file of files) await copyFile(path.join(source, file), path.join(target, file));
}
console.log(`تم تجهيز ${files.length} ملف/ملفات هوية من المصدر المركزي assets/brand.`);
