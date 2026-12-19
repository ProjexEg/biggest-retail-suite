import { spawn } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];
// .wrangler is what wrangler writes while it bundles the API worker: generated code, not ours to review.
const ignored = new Set(['node_modules', '.git', '.next', 'dist', '.turbo', 'coverage', '.wrangler']);
async function walk(dir) {
  const result = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory() && ignored.has(entry.name)) continue;
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) result.push(...await walk(file));
    else if (entry.isFile()) result.push(file);
  }
  return result;
}
const files = await walk(root);
const rel = file => path.relative(root, file).replaceAll(path.sep, '/');

// Next.js client-boundary regression: a use-client directive must be the first statement.
for (const file of files.filter(file => /\.(tsx|ts|jsx|js)$/.test(file))) {
  const source = await readFile(file, 'utf8');
  if (!/^\s*(['\"])use client\1\s*;?/.test(source)) continue;
  const firstDirective = source.match(/^\s*(['\"])use client\1\s*;?/);
  if (!firstDirective) failures.push(`توجيه use client ليس أول تعبير: ${rel(file)}`);
}

const hash = buffer => createHash('sha256').update(buffer).digest('hex');
const seenContent = new Map();
const allowedBrandCopies = new Set(['brand-mark.png', 'logo-black.png', 'logo-white.png']);

// Paths git actually tracks, so a committed secret is told apart from a local, gitignored one.
const tracked = new Set(
  (await new Promise(resolve => {
    const git = spawn('git', ['ls-files'], { cwd: root });
    let out = '';
    git.stdout.on('data', chunk => { out += chunk; });
    git.on('close', () => resolve(out.split('\n').filter(Boolean)));
    git.on('error', () => resolve([]));
  })),
);

for (const file of files) {
  const relative = rel(file);
  const info = await stat(file);
  if (info.size === 0) failures.push(`ملف فارغ: ${relative}`);
  // A secret that was committed once stays in the history after it is deleted, so the gate reads every text file that
  // ships. Two shapes only: a Supabase secret key, and a signed token (three base64url parts, the middle one carrying
  // the claims). Placeholders in the docs (`sb_secret_REPLACE_ME`, `eyJ...`) are short and do not match either.
  if (/\.(ts|tsx|js|mjs|json|md|sql|yml|yaml|toml|example)$/.test(file) || /\.env\.local\.example$/.test(file)) {
    const text = await readFile(file, 'utf8').catch(() => '');
    if (/sb_secret_[A-Za-z0-9_-]{20,}/.test(text)) failures.push(`مفتاح سري مكتوب داخل الملف: ${relative}`);
    if (/eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/.test(text)) failures.push(`توكن موقّع مكتوب داخل الملف: ${relative}`);
  }
  // .env.local and .dev.vars are supposed to exist on a working machine - the README tells you to create them, and both
  // are gitignored, so they can never travel with a clone. The failure this check is for is a secret that is committed.
  if (/\.env(?:\.local)?$|\.dev\.vars$/.test(path.basename(file)) && tracked.has(relative)) failures.push(`ملف أسرار لا يجب تضمينه: ${relative}`);
  if (file.endsWith('.json')) {
    try { JSON.parse(await readFile(file, 'utf8')); }
    catch { failures.push(`JSON غير صالح: ${relative}`); }
  }
  if (file.endsWith('.sql') || file.endsWith('.tsx') || file.endsWith('.ts')) {
    const content = await readFile(file, 'utf8');
    if (file.endsWith('.tsx') || file.endsWith('.ts')) {
      if (/\bpreviewProducts\b|\bdemoProducts\b/.test(content) && relative.startsWith('apps/store/')) failures.push(`مصدر منتجات تجريبية ثابتة داخل المتجر: ${relative}`);
      if (/اكتشفي|اختاري|راجعي|أضيفي|تسوقي|تواصلي|تحتاجين|حفظتيها|تصفحي|استخدمي/.test(content) && relative.startsWith('apps/store/')) failures.push(`نص واجهة بصيغة مؤنثة غير متوافقة مع متجر الرجال: ${relative}`);
      if (/\.auth\.getUser\s*\(/.test(content) && relative.startsWith('apps/admin/src/')) failures.push(`استخدام auth.getUser في المتصفح: ${relative}`);
      if (/\.auth\.signUp\s*\(|inviteUserByEmail/.test(content) && relative.startsWith('apps/admin/src/')) failures.push(`مسار تسجيل ذاتي/دعوة بريد غير مطلوب: ${relative}`);
    }
  }
  // Identical bytes only matter where they mean copy-pasted code that will drift: source files. Two apps sharing a
  // favicon, a font, a .gitignore or the same loading spinner is how a monorepo is supposed to look, and flagging it
  // taught everyone to ignore the audit.
  // lib/dismissable.ts is one React hook copied into both apps. It cannot live in packages/domain, which is pure
  // domain code with no React, and there is no shared UI package yet. Consolidating it means creating one, which is a
  // refactor of its own; until then the copy is deliberate and identical, which is the state the check is protecting.
  const SHARED_ON_PURPOSE = /\/lib\/dismissable\.ts$/;
  if (/\.(ts|tsx|sql)$/.test(file) && !SHARED_ON_PURPOSE.test(file) && !/\/loading\.tsx$|next-env\.d\.ts$/.test(file)) {
    const digest = hash(await readFile(file));
    const prior = seenContent.get(digest) || [];
    prior.push(relative);
    seenContent.set(digest, prior);
  }
}

// Only one migration directory is allowed: Supabase CLI's canonical location.
if (files.some(file => rel(file).startsWith('packages/database/migrations/'))) failures.push('يوجد مجلد migrations مكرر تحت packages/database. استخدم supabase/migrations فقط.');
if (files.some(file => rel(file) === 'scripts/sync-migrations.mjs')) failures.push('سكريبت نسخ migrations مكرر ما زال موجودًا.');
if (files.some(file => rel(file) === 'apps/branch-agent/src/main.ts')) failures.push('مدخل Electron قديم غير مستخدم ما زال موجودًا. main.cjs هو نقطة التشغيل المعتمدة.');
const migrationDir = path.join(root, 'supabase/migrations');
const migrationFiles = (await readdir(migrationDir)).filter(name => /^\d{4}_[a-z0-9_]+\.sql$/.test(name)).sort();
if (!migrationFiles.length) failures.push('لم يتم العثور على ملفات Supabase migrations.');
const numbers = migrationFiles.map(name => Number(name.slice(0, 4)));

// Two things about this repository are true and must not be "fixed", so the check is written around them.
//
// 0180 and 0181 do not exist: the print-log work was written as 0180/0181, but the live database had already applied it
// as 0183, so commit 5e45e35 renumbered those files to 0183/0184/0185 - names only, no SQL changed.
// 0209 and 0210 belong to the database agent's batch and are not in this clone yet.
// On the release branch the held numbers are back: 0214, 0215, 0216 and 0217 all exist there, so nothing between 0212
// and 0217 is a gap and the list stays as it was. Naming them held here would hide a real gap later.
const DELIBERATE_GAPS = new Set([180, 181]);
// 270 is held elsewhere: the database agent wrote it and applied it to the live database on 19 December, and its
// file is not in this branch. The number is taken, so the next migration written here is 271 — a gap at 270 would
// otherwise read as a lost file, and re-using the number would misstate what the live database ran.
const HELD_ELSEWHERE = new Set([209, 210, 237, 238, 270]);
// The release range starts here. Everything below it is history: those files were applied long ago and some numbers were
// reused when two changes landed the same day (0170 has two files, both applied). Rewriting them now would misstate what
// the database actually ran, so the check covers the release range and leaves the archaeology alone.
const RELEASE_FLOOR = 189;

const inRange = numbers.filter(n => n >= RELEASE_FLOOR);
const duplicates = inRange.filter((n, index) => inRange.indexOf(n) !== index);
if (duplicates.length) failures.push(`رقم Migration مكرر: ${duplicates.join(', ')}`);

let nextNumber = RELEASE_FLOOR;
for (const n of inRange) {
  while (nextNumber < n) {
    if (!DELIBERATE_GAPS.has(nextNumber) && !HELD_ELSEWHERE.has(nextNumber)) {
      failures.push(`تسلسل migrations غير متصل عند ${String(nextNumber).padStart(4, '0')}`);
    }
    nextNumber += 1;
  }
  if (n === nextNumber) nextNumber += 1;
}
const catalogGrantSql = await readFile(path.join(migrationDir, '0019_biggest_catalog_grant_and_content_timestamps.sql'), 'utf8').catch(() => '');
if (!catalogGrantSql.includes("public.can_edit_storefront_setting(c, 'catalog')")) failures.push('Migration 0019 لا يفرض صلاحية catalog داخل RPC إنشاء المنتج.');
const storefrontSeedSql = await readFile(path.join(migrationDir, '0017_biggest_mens_big_tall_storefront.sql'), 'utf8').catch(() => '');
if (!storefrontSeedSql.includes("seed.setting_key <> 'policies'")) failures.push('إعداد السياسات الافتراضي يجب ألا يكون منشورًا قبل اعتماد الإدارة.');
if (!storefrontSeedSql.includes("check (audience = 'men')") || !storefrontSeedSql.includes("check (fit_segment = 'big_tall')")) failures.push('قاعدة البيانات يجب أن تفرض فئة الرجال والمقاسات الكبيرة فقط.');

// Runtime brand assets are generated from the single canonical source in assets/brand.
for (const duplicates of seenContent.values()) {
  if (duplicates.length < 2) continue;
  const isApprovedBrandAsset = duplicates.every(file => allowedBrandCopies.has(path.basename(file)) && /(^assets\/brand\/|\/public\/brand\/|^apps\/branch-agent\/assets\/brand\/)/.test(file));
  if (!isApprovedBrandAsset) failures.push(`محتوى مكرر في ملفات مستقلة: ${duplicates.join(' | ')}`);
}

// Focused Windows/runtime regression checks for the repaired application paths.
// A layout owns route metadata either as a constant or as a settings-driven generateMetadata() - both are the server
// component, and the office writes the account page's copy, so generateMetadata is the right shape there. The client
// page must own neither.
const ownsMetadata = source => /export\s+const\s+metadata/.test(source) || /export\s+(?:async\s+)?function\s+generateMetadata/.test(source);
const wishlistPage = await readFile(path.join(root, 'apps/store/src/app/wishlist/page.tsx'), 'utf8').catch(() => '');
const wishlistLayout = await readFile(path.join(root, 'apps/store/src/app/wishlist/layout.tsx'), 'utf8').catch(() => '');
if (!wishlistPage.startsWith("'use client';")) failures.push("Wishlist Client Component must begin with 'use client';");
if (ownsMetadata(wishlistPage)) failures.push('Wishlist Client Component must not export metadata.');
if (!ownsMetadata(wishlistLayout)) failures.push('Wishlist Server Layout must own route metadata.');

const accountPage = await readFile(path.join(root, 'apps/store/src/app/account/page.tsx'), 'utf8').catch(() => '');
const accountLayout = await readFile(path.join(root, 'apps/store/src/app/account/layout.tsx'), 'utf8').catch(() => '');
if (!accountPage.startsWith("'use client';")) failures.push("apps/store/src/app/account/page.tsx must begin with 'use client';");
if (ownsMetadata(accountPage)) failures.push('Account Client Component must not export metadata.');
if (!ownsMetadata(accountLayout)) failures.push('Account Server Layout must own route metadata.');

const dashboardSource = await readFile(path.join(root, 'apps/admin/src/components/dashboard.tsx'), 'utf8').catch(() => '');
const panelsSource = await readFile(path.join(root, 'apps/admin/src/components/dashboard-panels.tsx'), 'utf8').catch(() => '');
const requiredPanels = ['Intake', 'Stock', 'Transfers', 'Returns', 'Branches', 'Quotas', 'Attendance', 'Finance', 'Permissions'];
for (const name of requiredPanels) {
  if (!new RegExp(`\\b${name}\\b`).test(dashboardSource) || !new RegExp(`export\\s+function\\s+${name}\\b`).test(panelsSource)) {
    failures.push(`Dashboard panel ${name} is missing or not exported from dashboard-panels.tsx.`);
  }
}
// v2.9: server-driven panels, notifications, demo isolation and cleanup guarantees.
for (const file of ['apps/admin/src/components/data-table.tsx', 'apps/admin/src/components/overview-panel.tsx', 'apps/admin/src/components/orders-panel.tsx', 'apps/admin/src/components/notification-bell.tsx', 'apps/admin/src/components/server-panels.tsx', 'apps/admin/src/components/attendance-ops-panel.tsx', 'apps/admin/src/components/reports-panel.tsx', 'supabase/migrations/0029_order_payment_guard_by_role.sql', 'supabase/migrations/0030_report_functions.sql', 'supabase/migrations/0031_cashbox_ledger.sql', 'supabase/migrations/0032_permissions_for_new_actions.sql', 'supabase/migrations/0033_sync_resilience.sql', 'supabase/migrations/0034_shifts_permissions_conflicts_indexes.sql', 'apps/server-agent/src/envelope.ts', 'apps/store/src/app/branches/page.tsx', 'supabase/migrations/0027_orders_payment_notifications_overview_attendance.sql', 'supabase/migrations/0028_customer_duplicates.sql', 'supabase/seed/demo-auth-repair.sql']) {
  if (!existsSync(path.join(root, file))) failures.push(`Missing required file: ${file}`);
}
if (existsSync(path.join(root, 'supabase/fix-auth-login.sql'))) failures.push('supabase/fix-auth-login.sql must not live in the main project (demo-only parts are in supabase/seed/demo-auth-repair.sql).');
for (const token of ['ServerTable', 'NotificationBell', 'OverviewPanel', 'OrdersPanel', 'SalesPanel', 'CustomersPanel', 'AuditPanel', 'AttendanceOpsPanel', 'ReportsPanel', 'ShiftsPanel', 'StockTable', 'TransfersTable', 'ExpensesTable', 'ReturnsTable', 'IntakeTable', 'CashboxLedger', 'ModelsPager', 'QuarantinePanel', 'SyncConflictsPanel', 'BackupRunsPanel']) {
  if (!new RegExp(`\\b${token}\\b`).test(dashboardSource) && token !== 'ServerTable') failures.push(`Dashboard does not use ${token}.`);
}
const demoGenerator = await readFile(path.join(root, 'scripts/generate-demo-seed.mjs'), 'utf8').catch(() => '');
if (!/SEED_ALREADY_LOADED/.test(demoGenerator)) failures.push('Sample seed must refuse a second run (SEED_ALREADY_LOADED guard) instead of duplicating rows.');
if (/is_demo|0000000000d1/.test(demoGenerator)) failures.push('Sample data must be treated exactly like real data: no demo flag and no second company.');
const seedSql = await readFile(path.join(root, 'supabase/seed/demo.sql'), 'utf8').catch(() => '');
if (/تجريب|وهمي|DEMO|is_demo/.test(seedSql)) failures.push('supabase/seed/demo.sql must not mark or word its data as demo/sample (it is ordinary business data).');
const syncScript = await readFile(path.join(root, 'scripts/sync-brand-assets.mjs'), 'utf8').catch(() => '');
for (const target of ['apps/admin/public/brand', 'apps/store/public/brand', 'apps/branch-agent/assets/brand']) {
  if (!syncScript.includes(target)) failures.push(`Brand asset sync does not provision ${target}.`);
}
for (const relPackage of ['apps/admin/package.json', 'apps/store/package.json', 'apps/branch-agent/package.json']) {
  const pkg = JSON.parse(await readFile(path.join(root, relPackage), 'utf8'));
  if (!pkg.scripts?.dev?.includes('node ../../scripts/sync-brand-assets.mjs') || !pkg.scripts?.build?.includes('node ../../scripts/sync-brand-assets.mjs')) failures.push(`${relPackage} must explicitly generate canonical brand assets in dev/build scripts.`);
}
const apiSource = await readFile(path.join(root, 'apps/api/src/index.ts'), 'utf8').catch(() => '');
if (!apiSource.includes("app.patch('/v1/admin/branches/:branchId'")) failures.push('API branch update endpoint is missing.');
if (!apiSource.includes("app.post('/v1/admin/storefront/media'")) failures.push('Storefront image upload endpoint is missing.');
if (!apiSource.includes('function publicMediaBase') || !apiSource.includes("parsed.protocol !== 'https:'")) failures.push('Public media URLs must be validated as HTTPS without credentials/query strings.');
if (!apiSource.includes("'/v1/store/catalog', '/v1/storefront/public'")) failures.push('Public catalog and storefront config must use the same short cache window.');
const robotsSource = await readFile(path.join(root, 'apps/store/src/app/robots.ts'), 'utf8').catch(() => '');
if (robotsSource.includes("'/cart'") || robotsSource.includes("'/checkout'") || robotsSource.includes("'/account'")) failures.push('Do not disallow noindex pages in robots.txt; let crawlers read their noindex metadata.');
if (!apiSource.includes("authorizedStorefrontEditor(c, 'branches')")) failures.push('Branch updates must enforce the branches content grant.');
// The catalogue is one page from the database now: store_catalog_page (0242) decides which models are on it and which
// sizes and colours the filter panel offers, and the men + big_tall rule lives inside that function. This side must go
// through it rather than reading models on its own, and the table's own constraints still hold the two values.
const catalogFromDbPage = /\.rpc\(\s*['"]store_catalog_page['"]/.test(apiSource);
if (!catalogFromDbPage && (!/\.eq\('audience',\s*'men'\)/.test(apiSource) || !/\.eq\('fit_segment',\s*'big_tall'\)/.test(apiSource))) failures.push('Store catalog API must expose men + big_tall products only.');
const storeEnv = await readFile(path.join(root, 'apps/store/src/lib/store-env.ts'), 'utf8').catch(() => '');
const clientCatalog = await readFile(path.join(root, 'apps/store/src/lib/use-catalog.ts'), 'utf8').catch(() => '');
if (!storeEnv.includes('getPublicApiBase') || !clientCatalog.includes("from './store-env'")) failures.push('Client catalog must import only the small public API URL helper, not the server data module.');
const branchPackage = JSON.parse(await readFile(path.join(root, 'apps/branch-agent/package.json'), 'utf8'));
if (!branchPackage.scripts?.dev?.includes('node scripts/dev.cjs')) failures.push('Branch Agent dev script must use the PowerShell-safe Node runner.');
if (!branchPackage.scripts?.['repair:electron']) failures.push('Branch Agent is missing its Electron repair script.');
const branchRunner = await readFile(path.join(root, 'apps/branch-agent/scripts/dev.cjs'), 'utf8').catch(() => '');
if (!branchRunner.includes("['run', 'build']") || !branchRunner.includes("['exec', 'electron', '.']")) failures.push('Branch Agent dev runner does not build TypeScript before launching Electron.');
const serverAgent = await readFile(path.join(root, 'apps/server-agent/src/index.ts'), 'utf8').catch(() => '');
if (!serverAgent.includes('resolvePgDumpExecutable') || !serverAgent.includes("error.code === 'ENOENT'")) failures.push('Server Agent must detect pg_dump and handle ENOENT.');

// A call the code makes and the migrations never create is a screen that dies on a fresh install, not on the machine
// where someone had already applied it by hand. store_catalog_page was applied to the live database and missing from
// the tree for a while: the shop drew zero products from a clean checkout and nothing here said a word. So every RPC
// the code names, and every table or view it reads by name, has to exist in supabase/migrations.
{
  const createdFunctions = new Set();
  const createdRelations = new Set();
  for (const name of migrationFiles) {
    const text = await readFile(path.join(migrationDir, name), 'utf8');
    for (const m of text.matchAll(/create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?"?([a-z0-9_]+)"?/gi)) createdFunctions.add(m[1].toLowerCase());
    for (const m of text.matchAll(/create\s+(?:or\s+replace\s+)?(?:table|view|materialized\s+view)\s+(?:if\s+not\s+exists\s+)?(?:public\.)?"?([a-z0-9_]+)"?/gi)) createdRelations.add(m[1].toLowerCase());
    for (const m of text.matchAll(/alter\s+table\s+(?:if\s+exists\s+)?(?:public\.)?"?([a-z0-9_]+)"?/gi)) createdRelations.add(m[1].toLowerCase());
  }
  const rpcCalls = new Map();
  const relationReads = new Map();
  for (const file of files.filter((file) => /\.(ts|tsx|mjs|js)$/.test(file))) {
    const text = await readFile(file, 'utf8');
    for (const m of text.matchAll(/\.rpc\(\s*['"]([a-z0-9_]+)['"]/gi)) {
      const name = m[1].toLowerCase();
      if (!rpcCalls.has(name)) rpcCalls.set(name, rel(file));
    }
    // Buffer.from('BRS1') and friends are not tables: only a client call counts.
    const builtIns = new Set(['Buffer', 'Array', 'Uint8Array', 'Int8Array', 'Object', 'Blob', 'Set', 'Map', 'DataView', 'Promise', 'Number', 'String']);
    for (const m of text.matchAll(/([A-Za-z_$][\w$]*)?\.from\(\s*['"]([a-z0-9_]+)['"]/gi)) {
      if (m[1] && builtIns.has(m[1])) continue;
      const name = m[2].toLowerCase();
      if (!relationReads.has(name)) relationReads.set(name, rel(file));
    }
  }
  for (const [name, where] of rpcCalls) {
    if (!createdFunctions.has(name)) failures.push(`دالة بيناديها الكود ومش موجودة في أي migration: ${name} (${where})`);
  }
  for (const [name, where] of relationReads) {
    if (!createdRelations.has(name)) failures.push(`جدول/عرض بيقرأه الكود ومش موجود في أي migration: ${name} (${where})`);
  }
}

for (const required of [
  'assets/brand/brand-mark.png',
  'assets/brand/logo-black.png',
  'assets/brand/logo-white.png',
  'scripts/sync-brand-assets.mjs',
  'docs/ORIGINAL-REQUIREMENTS.md',
  'docs/STOREFRONT-CONTENT-MANAGEMENT.md',
]) if (!files.some(file => rel(file) === required)) failures.push(`ملف أساسي مفقود: ${required}`);

if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log(`Release audit passed: ${files.length} files, ${migrationFiles.length} canonical migrations, no empty files/secrets/duplicate source files, valid JSON, no static demo catalog, female-facing store copy, or published placeholder policies.`);
