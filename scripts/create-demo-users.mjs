#!/usr/bin/env node
// الخطة (ب) لتسجيل الدخول: ينشئ حسابات الديمو عبر Supabase Admin API (الطريقة الرسمية) بدل الإدخال المباشر في auth.users.
// شغّله قبل supabase/seed/demo.sql:
//   $env:SUPABASE_URL="https://xxxx.supabase.co"; $env:SUPABASE_SERVICE_ROLE_KEY="sb_secret_..."; pnpm seed:demo:users
// المفتاح السري يُستخدم هنا في جهازك فقط؛ لا تضعه في أي ملف داخل المتصفح ولا ترفعه إلى Git.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const url = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const password = process.env.DEMO_PASSWORD || 'Demo#2026-biggest';
if (!url || !key) { console.error('✗ اضبط SUPABASE_URL و SUPABASE_SERVICE_ROLE_KEY (أو SUPABASE_SECRET_KEY) أولًا.'); process.exit(1); }

const sql = readFileSync(path.join(root, 'supabase/seed/demo.sql'), 'utf8');
const staff = [...sql.matchAll(/\((\d+), '(demo\.[^']+)', '([^']+)', '(\w+)'/g)].map((m) => ({ n: Number(m[1]), email: m[2], name: m[3] }));
if (!staff.length) { console.error('✗ لم أجد قائمة الموظفين داخل demo.sql. شغّل pnpm seed:demo:generate أولًا.'); process.exit(1); }

const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
let failed = 0;
for (const s of staff) {
  const id = `d1000000-0000-4000-8000-${String(s.n).padStart(12, '0')}`;
  const body = { id, email: s.email, password, email_confirm: true, user_metadata: { full_name: s.name } };
  let res = await fetch(`${url}/auth/v1/admin/users`, { method: 'POST', headers, body: JSON.stringify(body) });
  if (res.status === 422 || res.status === 409) {
    res = await fetch(`${url}/auth/v1/admin/users/${id}`, { method: 'PUT', headers, body: JSON.stringify({ password, email_confirm: true, user_metadata: { full_name: s.name } }) });
  }
  const text = await res.text();
  if (res.ok) console.log(`✓ ${s.email}`);
  else { failed++; console.error(`✗ ${s.email}  [${res.status}] ${text.slice(0, 200)}`); }
}
if (failed) { console.error(`\n${failed} حساب فشل. لو الخطأ 500: نفّذ supabase/seed/demo-auth-repair.sql أولًا (يصلح صفوف auth.users المكسورة) ثم أعد التشغيل.`); process.exit(1); }
console.log(`\n✓ ${staff.length} حسابًا جاهزًا. كلمة المرور: ${password}. الآن نفّذ supabase/seed/demo.sql في SQL Editor.`);
