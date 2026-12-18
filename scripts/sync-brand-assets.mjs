import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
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
// The branch program prints its documents from a temporary folder, so a logo that is only a file path beside the app
// would come out blank on paper. One embedded copy, generated from the same logo the storefront shows.
const logo = await readFile(path.join(source, 'logo-black.png'));
await writeFile(
  path.join(root, 'apps', 'branch-agent', 'ui', 'brand-logo.js'),
  '// The shop\'s one logo, embedded so a printed document carries it even when the paper is written to a temporary\n'
  + '// folder with no assets beside it. Generated from assets/brand/logo-black.png by scripts/sync-brand-assets.mjs;\n'
  + '// edit that file, not this one.\n'
  + `window.BRAND_LOGO = 'data:image/png;base64,${logo.toString('base64')}';\n`,
  'utf8',
);
console.log(`تم تجهيز ${files.length} ملف/ملفات هوية من المصدر المركزي assets/brand.`);
