#!/usr/bin/env node
// Generates supabase/seed/demo.sql and the SVG product pictures under apps/store/public/demo-media/.
// Everything is ORIGINAL, synthetic data: invented product names, invented phone numbers, drawn placeholder pictures.
// SINGLE COMPANY: BIGGEST runs one company only. The sample data is loaded into that company exactly like real data
// (no flags, no special code paths, no demo banner). For a clean production start, simply do not run this file.
import { mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outSql = path.join(root, 'supabase/seed/demo.sql');
const mediaDir = path.join(root, 'apps/store/public/demo-media');
rmSync(mediaDir, { recursive: true, force: true });
mkdirSync(mediaDir, { recursive: true });
mkdirSync(path.dirname(outSql), { recursive: true });
// Storefront illustration per branch (referenced by the branch details in the storefront settings).
for (const [code, hue] of [['DCAI', 150], ['DALX', 190], ['DTNT', 230]]) {
  writeFileSync(path.join(mediaDir, `branch-${code.toLowerCase()}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720" role="img" aria-label="BIGGEST ${code}">
<rect width="1280" height="720" fill="#e9e5dc"/><rect y="520" width="1280" height="200" fill="#cfc9bb"/>
<rect x="190" y="150" width="900" height="400" fill="hsl(${hue},12%,22%)"/><rect x="190" y="150" width="900" height="90" fill="#111"/>
<text x="640" y="210" text-anchor="middle" font-family="Arial, sans-serif" font-size="46" letter-spacing="14" fill="#f4f1ea">BIGGEST</text>
<rect x="260" y="290" width="330" height="260" fill="#f4f1ea" opacity=".9"/><rect x="690" y="290" width="330" height="260" fill="#f4f1ea" opacity=".9"/>
<rect x="590" y="330" width="100" height="220" fill="#111"/>
<text x="640" y="610" text-anchor="middle" font-family="Arial, sans-serif" font-size="28" fill="#4b4a45">${code}</text></svg>`);
}


const C = '10000000-0000-4000-8000-000000000001'; // the one and only company (migration 0006)
// d3/1 (main warehouse) and d3/5 (online stock) reuse the locations created by migration 0006.
const SHARED = { 'd3:1': '30000000-0000-4000-8000-000000000001', 'd3:5': '30000000-0000-4000-8000-000000000003' };
const id = (prefix, n) => SHARED[`${prefix}:${n}`] || `${prefix}000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
const SA = id('d1', 1);

const colors = {
  'أسود': '#1d1d1f', 'كحلي': '#1d2b4f', 'رمادي': '#8a8d91', 'أبيض': '#f1efe9',
  'زيتي': '#4b5a3c', 'بيج': '#cdb99a', 'أزرق': '#3a6ea5', 'بورجندي': '#6b1f2a', 'جينز غامق': '#2b3b58', 'جينز فاتح': '#6f8db3',
};
const topSizes = ['3XL', '4XL', '5XL', '6XL', '7XL'];
const pantSizes = ['44', '46', '48', '50', '52', '54'];

const categories = [
  { n: 1, name: 'تيشيرتات', slug: 'tshirts', shape: 'tee', description: 'تيشيرتات قطن بقصّات واسعة مريحة للمقاسات الكبيرة.' },
  { n: 2, name: 'بولو', slug: 'polo', shape: 'polo', description: 'بولو أنيق للعمل والخروج بخامات تتحمل الاستخدام اليومي.' },
  { n: 3, name: 'قمصان', slug: 'shirts', shape: 'shirt', description: 'قمصان كلاسيك وكاجوال بتفصيل مريح عند الصدر والكتف.' },
  { n: 4, name: 'جينز', slug: 'jeans', shape: 'pants', description: 'جينز بخصر مرن وقصّة مريحة للمقاسات الكبيرة.' },
  { n: 5, name: 'بناطيل كلاسيك', slug: 'classic-pants', shape: 'pants', description: 'بناطيل قماش للمناسبات والعمل.' },
  { n: 6, name: 'جاكيتات', slug: 'jackets', shape: 'jacket', description: 'جاكيتات خفيفة وشتوية.' },
  { n: 7, name: 'بلوفر وهودي', slug: 'knitwear', shape: 'jacket', description: 'بلوفرات وهوديز للطقس البارد.' },
];

// [category, model number, name, slug, price EGP, compare-at EGP|null, colours, sizes, featured, new]
const models = [
  [1, 1, 'تيشيرت قطن بيما أساسي', 'pima-cotton-basic-tee', 420, null, ['أسود', 'أبيض', 'رمادي'], topSizes, true, false],
  [1, 2, 'تيشيرت أوفر سايز ثقيل', 'heavy-oversize-tee', 480, 560, ['أسود', 'بيج', 'زيتي'], topSizes, false, true],
  [1, 3, 'تيشيرت رقبة V', 'v-neck-tee', 390, null, ['كحلي', 'رمادي', 'أبيض'], topSizes, false, false],
  [1, 4, 'تيشيرت مخطط بحري', 'navy-stripe-tee', 450, null, ['كحلي', 'أبيض'], topSizes, false, true],
  [1, 5, 'تيشيرت رياضي سريع الجفاف', 'quick-dry-sport-tee', 520, 600, ['أسود', 'أزرق'], topSizes, false, false],
  [2, 6, 'بولو بيكيه كلاسيك', 'classic-pique-polo', 620, null, ['كحلي', 'أبيض', 'بورجندي'], topSizes, true, false],
  [2, 7, 'بولو ميزوري بأزرار', 'button-polo', 690, 790, ['أسود', 'زيتي'], topSizes, false, true],
  [2, 8, 'بولو شتوي بأكمام طويلة', 'long-sleeve-polo', 740, null, ['رمادي', 'كحلي'], topSizes, false, false],
  [2, 9, 'بولو مخطط عريض', 'wide-stripe-polo', 650, null, ['أزرق', 'أسود'], topSizes, false, false],
  [3, 10, 'قميص أكسفورد كاجوال', 'oxford-casual-shirt', 780, null, ['أبيض', 'أزرق', 'كحلي'], topSizes, true, false],
  [3, 11, 'قميص كلاسيك ساتان', 'classic-satin-shirt', 850, 950, ['أبيض', 'أسود'], topSizes, false, false],
  [3, 12, 'قميص كتان صيفي', 'summer-linen-shirt', 820, null, ['بيج', 'أبيض', 'زيتي'], topSizes, false, true],
  [3, 13, 'قميص كاروهات قطن', 'cotton-check-shirt', 760, null, ['بورجندي', 'كحلي'], topSizes, false, false],
  [3, 14, 'قميص جينز', 'denim-shirt', 880, null, ['جينز غامق', 'جينز فاتح'], topSizes, false, false],
  [4, 15, 'جينز ريلاكس خصر مرن', 'relaxed-stretch-jeans', 980, 1150, ['جينز غامق', 'أسود'], pantSizes, true, false],
  [4, 16, 'جينز مستقيم كلاسيك', 'straight-classic-jeans', 1050, null, ['جينز غامق', 'جينز فاتح'], pantSizes, false, false],
  [4, 17, 'جينز كارجو', 'cargo-jeans', 1120, null, ['أسود', 'زيتي'], pantSizes, false, true],
  [4, 18, 'جينز مريح للعمل', 'workwear-jeans', 940, null, ['جينز غامق', 'رمادي'], pantSizes, false, false],
  [4, 19, 'جينز شتوي مبطن', 'lined-winter-jeans', 1250, 1450, ['جينز غامق', 'أسود'], pantSizes, false, false],
  [5, 20, 'بنطلون قماش كلاسيك', 'classic-dress-trousers', 860, null, ['أسود', 'كحلي', 'رمادي'], pantSizes, true, false],
  [5, 21, 'بنطلون تشينو', 'chino-trousers', 820, null, ['بيج', 'زيتي', 'كحلي'], pantSizes, false, false],
  [5, 22, 'بنطلون سبورت جوجرز', 'sport-joggers', 640, 720, ['أسود', 'رمادي'], pantSizes, false, true],
  [6, 23, 'جاكيت خفيف بسوستة', 'light-zip-jacket', 1350, null, ['كحلي', 'أسود'], topSizes, false, false],
  [6, 24, 'جاكيت بومبر', 'bomber-jacket', 1550, 1750, ['زيتي', 'أسود'], topSizes, true, true],
  [6, 25, 'جاكيت جينز', 'denim-jacket', 1450, null, ['جينز غامق', 'جينز فاتح'], topSizes, false, false],
  [7, 26, 'بلوفر صوف ناعم', 'soft-wool-sweater', 980, null, ['رمادي', 'كحلي', 'بورجندي'], topSizes, false, false],
  [7, 27, 'هودي قطن ثقيل', 'heavy-cotton-hoodie', 890, 990, ['أسود', 'رمادي', 'زيتي'], topSizes, true, false],
  [7, 28, 'سويت شيرت رقبة دائرية', 'crew-sweatshirt', 760, null, ['كحلي', 'بيج'], topSizes, false, true],
];

// --- Pictures: original flat illustrations (a simple garment silhouette + the word BIGGEST). ---
function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const f = (v) => Math.max(0, Math.min(255, v + amt));
  return `#${[(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => f(v).toString(16).padStart(2, '0')).join('')}`;
}
const shapes = {
  tee: (c, d) => `<path d="M215 120 L150 150 L90 250 L150 285 L180 245 L180 600 L420 600 L420 245 L450 285 L510 250 L450 150 L385 120 Q300 175 215 120 Z" fill="${c}"/><path d="M215 120 Q300 175 385 120" fill="none" stroke="${d}" stroke-width="10"/>`,
  polo: (c, d) => `<path d="M215 120 L150 150 L90 250 L150 285 L180 245 L180 600 L420 600 L420 245 L450 285 L510 250 L450 150 L385 120 L330 150 L300 190 L270 150 Z" fill="${c}"/><path d="M270 150 L300 190 L330 150 L300 130 Z" fill="${d}"/><path d="M300 190 V300" stroke="${d}" stroke-width="8"/><circle cx="300" cy="225" r="6" fill="${d}"/><circle cx="300" cy="265" r="6" fill="${d}"/>`,
  shirt: (c, d) => `<path d="M215 110 L140 150 L70 400 L130 420 L180 280 L180 610 L420 610 L420 280 L470 420 L530 400 L460 150 L385 110 L330 150 L300 200 L270 150 Z" fill="${c}"/><path d="M270 150 L300 200 L330 150 L310 120 L290 120 Z" fill="${d}"/><path d="M300 200 V610" stroke="${d}" stroke-width="7"/>${[250, 320, 390, 460, 530].map((y) => `<circle cx="300" cy="${y}" r="6" fill="${d}"/>`).join('')}`,
  pants: (c, d) => `<path d="M190 100 H410 L440 620 H325 L300 290 L275 620 H160 Z" fill="${c}"/><path d="M190 100 H410 V140 H190 Z" fill="${d}"/><path d="M300 140 V290" stroke="${d}" stroke-width="6"/>`,
  jacket: (c, d) => `<path d="M215 110 L140 150 L85 480 L145 495 L180 300 L180 610 L420 610 L420 300 L455 495 L515 480 L460 150 L385 110 L330 140 L300 180 L270 140 Z" fill="${c}"/><path d="M300 180 V610" stroke="${d}" stroke-width="10"/><path d="M270 140 L300 180 L330 140 L310 115 L290 115 Z" fill="${d}"/>`,
};
function svg(shape, color, label) {
  const dark = shade(color, -38);
  const light = ['#f1efe9', '#cdb99a'].includes(color);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 720" role="img" aria-label="${label}"><rect width="600" height="720" fill="#ecebe7"/><ellipse cx="300" cy="650" rx="190" ry="18" fill="#00000014"/>${shapes[shape](color, light ? '#b9b2a2' : dark)}<text x="578" y="704" text-anchor="end" font-family="sans-serif" font-size="18" letter-spacing="3" fill="#00000055">BIGGEST</text></svg>\n`;
}
const catShape = Object.fromEntries(categories.map((c) => [c.n, c.shape]));
const imageRows = [];
for (const m of models) {
  m[6].forEach((colorName, i) => {
    const file = `m${String(m[1]).padStart(4, '0')}-${i + 1}.svg`;
    writeFileSync(path.join(mediaDir, file), svg(catShape[m[0]], colors[colorName], `${m[2]} - ${colorName}`));
    imageRows.push(`(${q(`/demo-media/${file}`)}, ${q(`${m[2]} - ${colorName}`)}, ${i}, ${m[1]})`);
  });
}

// --- SQL ---
const out = [];
const w = (s) => out.push(s);
w(`-- Sample data. Generated by scripts/generate-demo-seed.mjs - do not edit by hand.
-- Loads staff, products, stock, sales, orders and attendance into the BIGGEST company as ordinary business data.
-- Local/staging use:  psql "$DATABASE_URL" -f supabase/seed/demo.sql     (supabase db reset runs it automatically)
-- Sample logins use the shared password in README. A second run is refused so rows are never duplicated.
do $$ begin
  if exists (select 1 from auth.users where email = 'demo.super@biggest.test') then
    raise exception 'SEED_ALREADY_LOADED: the sample data was already loaded; recreate the database to load it again';
  end if;
end $$;
select setseed(0.4242);

insert into public.companies(id, name, currency) values (${q(C)}, 'BIGGEST', 'EGP') on conflict (id) do nothing;
insert into public.branches(id, company_id, code, name, active) values
  (${q(id('d2', 1))}, ${q(C)}, 'DCAI', 'فرع القاهرة', true),
  (${q(id('d2', 2))}, ${q(C)}, 'DALX', 'فرع الإسكندرية', true),
  (${q(id('d2', 3))}, ${q(C)}, 'DTNT', 'فرع طنطا', true) on conflict (id) do nothing;
-- 0006 bootstraps a branch called MAIN. There is no main branch in the model the shop runs on, so the sample data
-- closes it: nothing is sold through it and it stops appearing in pickers and in the branch report.
update public.branches set active = false where company_id = ${q(C)} and code = 'MAIN';
update public.locations set active = false where company_id = ${q(C)} and branch_id in (select id from public.branches where company_id = ${q(C)} and code = 'MAIN');
insert into public.locations(id, company_id, branch_id, name, kind, active) values
  (${q(id('d3', 1))}, ${q(C)}, null, 'المخزن الرئيسي', 'main_warehouse', true),
  (${q(id('d3', 2))}, ${q(C)}, ${q(id('d2', 1))}, 'مخزون فرع القاهرة', 'branch', true),
  (${q(id('d3', 3))}, ${q(C)}, ${q(id('d2', 2))}, 'مخزون فرع الإسكندرية', 'branch', true),
  (${q(id('d3', 4))}, ${q(C)}, ${q(id('d2', 3))}, 'مخزون فرع طنطا', 'branch', true),
  (${q(id('d3', 5))}, ${q(C)}, null, 'مخزون المتجر الإلكتروني', 'online', true) on conflict (id) do nothing;
insert into public.cashboxes(id, company_id, branch_id, name) values
  (${q(id('d4', 1))}, ${q(C)}, ${q(id('d2', 1))}, 'خزينة القاهرة'), (${q(id('d4', 2))}, ${q(C)}, ${q(id('d2', 2))}, 'خزينة الإسكندرية'), (${q(id('d4', 3))}, ${q(C)}, ${q(id('d2', 3))}, 'خزينة طنطا') on conflict (id) do nothing;
insert into public.inventory_policy(company_id, mode, included_locations, safety_stock, hide_unavailable, allow_preorder)
  values (${q(C)}, 4, array[${q(id('d3', 5))}]::uuid[], 1, true, false)
  on conflict (company_id) do update set mode = excluded.mode, included_locations = excluded.included_locations;
insert into public.code_templates(company_id, version, separator, parts, check_digit, active) values
  (${q(C)}, 1, '-', '[{"key":"model","label":"الموديل","kind":"numeric","length":4},{"key":"color","label":"اللون","kind":"numeric","length":2},{"key":"size","label":"المقاس","kind":"alphanumeric","length":3}]'::jsonb, false, true) on conflict (company_id, version) do nothing;
insert into public.attendance_point_rules(company_id, rule_key, color, points, version) values
  (${q(C)}, 'clock_in_on_time', 'green', 1, 1), (${q(C)}, 'clock_in_early', 'blue', 0, 1), (${q(C)}, 'clock_in_late', 'red', -2, 1),
  (${q(C)}, 'clock_out_on_time', 'green', 1, 1), (${q(C)}, 'clock_out_overtime', 'blue', 0, 1), (${q(C)}, 'clock_out_early', 'red', -2, 1),
  (${q(C)}, 'absence', 'red', -4, 1) on conflict (company_id, rule_key, version) do nothing;
select public.seed_company_governance(${q(C)});
select public.seed_company_storefront_governance(${q(C)});

-- Staff (demo password: see README). Auth rows are created the way GoTrue expects them.
create temp table demo_staff(n int, email text, name text, role public.app_role, branch uuid);
insert into demo_staff values
  (1, 'demo.super@biggest.test', 'مدير النظام', 'super_admin', null),
  (2, 'demo.admin@biggest.test', 'مدير عام', 'admin', null),
  (3, 'demo.accountant@biggest.test', 'محاسب', 'accountant', null),
  (4, 'demo.stock@biggest.test', 'أمين مخزن', 'stock_keeper', ${q(id('d2', 1))}),
  (5, 'demo.manager.cairo@biggest.test', 'موظف فرع القاهرة', 'branch', ${q(id('d2', 1))}),
  (6, 'demo.manager.alex@biggest.test', 'موظف فرع الإسكندرية', 'branch', ${q(id('d2', 2))}),
  (7, 'demo.manager.tanta@biggest.test', 'موظف فرع طنطا', 'branch', ${q(id('d2', 3))}),
  (8, 'demo.cashier.cairo1@biggest.test', 'كاشير القاهرة 1', 'cashier', ${q(id('d2', 1))}),
  (9, 'demo.cashier.cairo2@biggest.test', 'كاشير القاهرة 2', 'cashier', ${q(id('d2', 1))}),
  (10, 'demo.cashier.alex1@biggest.test', 'كاشير الإسكندرية 1', 'cashier', ${q(id('d2', 2))}),
  (11, 'demo.cashier.alex2@biggest.test', 'كاشير الإسكندرية 2', 'cashier', ${q(id('d2', 2))}),
  (12, 'demo.cashier.tanta1@biggest.test', 'كاشير طنطا 1', 'cashier', ${q(id('d2', 3))}),
  (13, 'demo.stock.alex@biggest.test', 'أمين مخزن الإسكندرية', 'stock_keeper', ${q(id('d2', 2))}),
  (14, 'demo.stock.tanta@biggest.test', 'أمين مخزن طنطا', 'stock_keeper', ${q(id('d2', 3))}),
  (15, 'demo.cashier.cairo3@biggest.test', 'كاشير القاهرة 3', 'cashier', ${q(id('d2', 1))}),
  (16, 'demo.cashier.alex3@biggest.test', 'كاشير الإسكندرية 3', 'cashier', ${q(id('d2', 2))}),
  (17, 'demo.cashier.tanta2@biggest.test', 'كاشير طنطا 2', 'cashier', ${q(id('d2', 3))}),
  (18, 'demo.accountant2@biggest.test', 'محاسب 2', 'accountant', null);
insert into auth.users(id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                       confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, phone_change, phone_change_token, reauthentication_token)
  select ('d1000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', email,
         crypt('Demo#2026-biggest', gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}'::jsonb, jsonb_build_object('full_name', name), now(), now(), '', '', '', '', '', '', '', ''
  from demo_staff
  on conflict (id) do update set
    encrypted_password = excluded.encrypted_password, email = excluded.email, aud = 'authenticated', role = 'authenticated',
    email_confirmed_at = coalesce(auth.users.email_confirmed_at, now()),
    raw_app_meta_data = excluded.raw_app_meta_data, raw_user_meta_data = excluded.raw_user_meta_data, updated_at = now(),
    confirmation_token = coalesce(auth.users.confirmation_token, ''), recovery_token = coalesce(auth.users.recovery_token, ''),
    email_change_token_new = coalesce(auth.users.email_change_token_new, ''), email_change = coalesce(auth.users.email_change, ''),
    email_change_token_current = coalesce(auth.users.email_change_token_current, ''), phone_change = coalesce(auth.users.phone_change, ''),
    phone_change_token = coalesce(auth.users.phone_change_token, ''), reauthentication_token = coalesce(auth.users.reauthentication_token, '');
insert into auth.identities(id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
  select gen_random_uuid(), ('d1000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
         jsonb_build_object('sub', ('d1000000-0000-4000-8000-' || lpad(n::text, 12, '0')), 'email', email, 'email_verified', true, 'phone_verified', false), 'email', ('d1000000-0000-4000-8000-' || lpad(n::text, 12, '0')), now(), now(), now()
  from demo_staff
  where not exists (select 1 from auth.identities i where i.user_id = ('d1000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid);
insert into public.profiles(id, company_id, branch_id, full_name, role, active)
  select ('d1000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, ${q(C)}, branch, name, role, true from demo_staff on conflict (id) do nothing;

-- From here on the RPCs run as the demo super admin, exactly like the real application would.
select set_config('request.jwt.claim.sub', ${q(SA)}, false), set_config('request.jwt.claims', '{"sub":"${SA}","role":"authenticated"}', false);

insert into public.categories(id, company_id, name, slug, active, description, storefront_visible, sort_order) values
${categories.map((c) => `  (${q(id('d5', c.n))}, ${q(C)}, ${q(c.name)}, ${q(c.slug)}, true, ${q(c.description)}, true, ${c.n})`).join(',\n')}
  on conflict (id) do nothing;
`);

for (const m of models) {
  const variants = [];
  for (const colorName of m[6]) for (const size of m[7]) variants.push({ size, colorName });
  w(`select public.create_model_with_variants(${q(`M-${String(m[1]).padStart(4, '0')}`)}, ${q(m[2])}, ${m[4] * 100}, ${q(`${m[2]} بخامة عالية الجودة ومقاسات كبيرة مصممة للراحة.`)}, ${q(id('d5', m[0]))}, ${q(JSON.stringify(variants))}::jsonb);`);
}
w(`
update public.models m set
  slug = d.slug, published = true, featured = d.featured, is_new_arrival = d.is_new, compare_at_minor = d.compare_at, cost_minor = round(m.base_price_minor * 0.55),
  seo_title = m.name || ' - مقاسات كبيرة رجالي', seo_description = left(m.name || ' من BIGGEST للمقاسات الكبيرة.', 155)
from (values
${models.map((m) => `  (${q(`M-${String(m[1]).padStart(4, '0')}`)}, ${q(m[3])}, ${m[8]}, ${m[9]}, ${m[5] ? m[5] * 100 : 'null::bigint'})`).join(',\n')}
) as d(code, slug, featured, is_new, compare_at)
where m.company_id = ${q(C)} and m.code = d.code;

insert into public.model_images(model_id, storage_key, alt, sort_order, origin)
  select m.id, i.key, i.alt, i.sort_order, 'upload'
  from (values
${imageRows.map((r) => `    ${r}`).join(',\n')}
  ) as i(key, alt, sort_order, model_no)
  join public.models m on m.company_id = ${q(C)} and m.code = 'M-' || lpad(i.model_no::text, 4, '0');

-- Opening stock enters at the warehouse, and only there: 0203 refuses an intake anywhere else, because a branch gets
-- stock by transfer and by nothing else.
do $$ declare loc record; n int := 0; begin
  for loc in select id from public.locations where company_id = ${q(C)} and kind = 'main_warehouse' order by id loop
    n := n + 1;
    perform public.post_stock_intake(loc.id, 'IN-' || n,
      (select jsonb_agg(jsonb_build_object('variantId', v.id, 'quantity', 40 + floor(random() * 40)::int))
         from public.variants v join public.models m on m.id = v.model_id where m.company_id = ${q(C)}),
      'رصيد افتتاحي');
  end loop;
end $$;

-- The branches and the online store are then stocked from the warehouse, the way the shop actually moves stock. A
-- variant is left out at some locations on purpose, so the storefront still has sold-out pieces to show.
do $$ declare home uuid; loc record; tid uuid; lines jsonb; n int := 0; begin
  select id into home from public.locations where company_id = ${q(C)} and kind = 'main_warehouse' order by id limit 1;
  for loc in select id, kind from public.locations where company_id = ${q(C)} and kind in ('branch','online') and active order by kind, id loop
    select jsonb_agg(jsonb_build_object('variantId', v.id, 'quantity', least(5 + floor(random() * 10)::int, bal.available_quantity)))
      into lines
      from public.variants v join public.models m on m.id = v.model_id
      join public.inventory_balances bal on bal.variant_id = v.id and bal.location_id = home
     where m.company_id = ${q(C)} and bal.available_quantity >= 6 and random() < 0.8;
    continue when lines is null;
    n := n + 1;
    tid := public.create_stock_transfer(home, loc.id, 'TR-BR-' || n, lines);
    perform public.approve_stock_transfer(tid);
    perform public.dispatch_stock_transfer(tid);
    perform public.receive_stock_transfer(tid, (select jsonb_agg(jsonb_build_object('variantId', variant_id, 'quantity', quantity_sent)) from public.transfer_lines where transfer_id = tid));
  end loop;
end $$;

-- A realistic transfer lifecycle: warehouse -> online store.
do $$ declare tid uuid; begin
  tid := public.create_stock_transfer(${q(id('d3', 1))}, ${q(id('d3', 5))}, 'TR-1',
    (select jsonb_agg(jsonb_build_object('variantId', x.id, 'quantity', 3)) from (select v.id from public.variants v join public.models m on m.id = v.model_id
      where m.company_id = ${q(C)} and m.featured
        and (select coalesce(sum(sm.quantity_delta), 0) from public.stock_movements sm where sm.variant_id = v.id and sm.location_id = ${q(id('d3', 1))}) >= 3
      order by v.sku limit 20) x));
  if tid is null then raise exception 'SEED: no stocked featured variants for the demo transfer'; end if;
  perform public.approve_stock_transfer(tid);
  perform public.dispatch_stock_transfer(tid);
  perform public.receive_stock_transfer(tid, (select jsonb_agg(jsonb_build_object('variantId', variant_id, 'quantity', quantity_sent)) from public.transfer_lines where transfer_id = tid));
end $$;

-- Customers
insert into public.customers(company_id, phone_normalized, name, phone_last4, address, governorate, source, marketing_consent)
  select ${q(C)}, '0100000' || lpad(g::text, 4, '0'), (array['محمد','أحمد','محمود','مصطفى','عمر','يوسف','كريم','حسن','إبراهيم','خالد'])[1 + g % 10] || ' ' ||
         (array['السيد','عبد الله','فتحي','النجار','الشريف','منصور'])[1 + g % 6] || '',
         lpad(g::text, 4, '0'), 'شارع ' || g || '، حي ' || (1 + g % 9), (array['القاهرة','الجيزة','الإسكندرية','الغربية','الدقهلية'])[1 + g % 5], 'demo', g % 3 = 0
  from generate_series(1, 150) g on conflict do nothing;

-- Sales over the last 30 days for every branch (stock is consumed so balances stay truthful).
do $$ declare b record; d int; k int; v record; inv int := 0; sid uuid; total bigint; cashier uuid; cust uuid; sale_time timestamptz; n_lines int; l int; picked jsonb; disc bigint;
begin
  for b in select br.id, br.code, loc.id as loc_id from public.branches br join public.locations loc on loc.branch_id = br.id and loc.kind = 'branch' where br.company_id = ${q(C)} and br.active loop
    for d in 0..59 loop
      for k in 1..(3 + floor(random() * 6))::int loop
        select id into cust from public.customers where company_id = ${q(C)} and random() < 0.4 order by random() limit 1;
        sale_time := (date_trunc('day', now() at time zone 'Africa/Cairo') - make_interval(days => d) + make_interval(hours => 11 + floor(random() * 10)::int, mins => floor(random() * 60)::int)) at time zone 'Africa/Cairo';
        continue when sale_time > now();
        n_lines := 1 + floor(random() * 3)::int; picked := '[]'::jsonb; total := 0;
        for l in 1..n_lines loop
          select bal.variant_id, m.base_price_minor as price into v from public.inventory_balances bal join public.variants vr on vr.id = bal.variant_id join public.models m on m.id = vr.model_id
            where bal.location_id = b.loc_id and bal.on_hand > 0 and not (picked @> jsonb_build_array(jsonb_build_object('v', bal.variant_id))) order by random() limit 1;
          exit when v.variant_id is null;
          picked := picked || jsonb_build_array(jsonb_build_object('v', v.variant_id, 'p', v.price));
          total := total + v.price;
          -- reserve the unit immediately so the next pick sees the reduced balance
          insert into public.stock_movements(company_id, location_id, variant_id, kind, quantity_delta, reference_type, device_id, created_at)
            values (${q(C)}, b.loc_id, v.variant_id, 'sale', -1, 'sale', 'POS-' || b.code, sale_time);
        end loop;
        continue when total = 0;
        disc := case when random() < 0.2 then (round(total * 0.1 / 100) * 100)::bigint else 0 end;
        inv := inv + 1; sid := gen_random_uuid();
        insert into public.sales(id, company_id, branch_id, device_id, invoice_no, customer_id, subtotal_minor, discount_minor, tax_minor, total_minor, paid_minor, status, occurred_at)
          values (sid, ${q(C)}, b.id, 'POS-' || b.code, 'INV-' || b.code || '-' || lpad(inv::text, 5, '0'), cust, total, disc, 0, total - disc, total - disc, 'posted', sale_time);
        insert into public.sale_lines(sale_id, variant_id, quantity, unit_price_minor)
          select sid, (x->>'v')::uuid, 1, (x->>'p')::bigint from jsonb_array_elements(picked) x;
        update public.stock_movements set reference_id = sid where reference_id is null and device_id = 'POS-' || b.code and created_at = sale_time and kind = 'sale';
        if random() < 0.15 and total - disc > 20000 then
          insert into public.sale_payments(sale_id, method, amount_minor, reference) values (sid, 'cash', (total - disc) / 2, 'CASH-' || lpad(inv::text, 8, '0')), (sid, 'card', (total - disc) - (total - disc) / 2, 'POS-' || lpad(inv::text, 8, '0'));
        elsif random() < 0.6 then
          insert into public.sale_payments(sale_id, method, amount_minor, reference) values (sid, 'cash', total - disc, 'CASH-' || lpad(inv::text, 8, '0'));
        else
          insert into public.sale_payments(sale_id, method, amount_minor, reference) values (sid, 'card', total - disc, 'POS-' || lpad(inv::text, 8, '0'));
        end if;
      end loop;
    end loop;
  end loop;
end $$;

-- Online store orders in several states.
do $$ declare i int; oid uuid; v uuid; ord_id uuid; st text[] := array['pending','confirmed','preparing','shipped','fulfilled','cancelled'];
begin
  for i in 1..12 loop
    select vr.id into v from public.variants vr join public.models m on m.id = vr.model_id join public.inventory_balances bal on bal.variant_id = vr.id and bal.location_id = ${q(id('d3', 5))}
      where m.company_id = ${q(C)} and bal.available_quantity > 2 order by random() limit 1;
    exit when v is null;
    select id into ord_id from public.create_store_order(${q(C)}, ${q(id('d3', 5))}, 'عميل ' || i, '01000010' || lpad(i::text, 3, '0'), 'شارع ' || i || '، حي ' || (1 + i % 9), 'القاهرة',
      jsonb_build_array(jsonb_build_object('variantId', v, 'quantity', 1)), 'demo-order-idempotency-' || lpad(i::text, 4, '0'), 'direct', null::text, null::jsonb);
    if i % 6 = 2 then perform public.transition_online_order(ord_id, 'confirmed');
    elsif i % 6 = 3 then perform public.transition_online_order(ord_id, 'confirmed'); perform public.transition_online_order(ord_id, 'preparing');
    elsif i % 6 = 4 then perform public.transition_online_order(ord_id, 'confirmed'); perform public.transition_online_order(ord_id, 'preparing'); perform public.transition_online_order(ord_id, 'shipped');
    elsif i % 6 = 5 then perform public.transition_online_order(ord_id, 'confirmed'); perform public.transition_online_order(ord_id, 'preparing'); perform public.transition_online_order(ord_id, 'shipped'); perform public.transition_online_order(ord_id, 'fulfilled');
    elsif i % 6 = 0 then perform public.transition_online_order(ord_id, 'cancelled');
    end if;
  end loop;
end $$;

-- Shifts, weekly schedules and 30 days of attendance (classification by the attendance trigger).
do $$ declare s_morning uuid; s_evening uuid; e record; d int; t_in time; t_out time; day_ts date; wd int; roll float; begin
  s_morning := public.save_shift_template(null, null, 'وردية صباحية', '10:00', '18:00', 10, 10, true);
  s_evening := public.save_shift_template(null, null, 'وردية مسائية', '14:00', '22:00', 10, 10, true);
  for e in select id, role, branch_id, (row_number() over (order by id))::int as rn from public.profiles where company_id = ${q(C)} and role in ('cashier','branch','stock_keeper') loop
    perform public.set_employee_schedule(e.id, (select jsonb_agg(jsonb_build_object('weekday', w, 'schedule_id', case when w = 5 then null else (case when e.rn % 2 = 0 then s_evening else s_morning end) end, 'off_day', w = 5)) from generate_series(0, 6) w));
  end loop;
  for e in select id, branch_id, (row_number() over (order by id))::int as rn from public.profiles where company_id = ${q(C)} and role in ('cashier','branch','stock_keeper') loop
    for d in 1..60 loop
      day_ts := ((now() at time zone 'Africa/Cairo')::date - d);
      wd := extract(dow from day_ts)::int;
      continue when wd = 5;
      roll := random();
      if roll < 0.05 then
        insert into public.attendance_absences(company_id, branch_id, employee_id, absence_date, kind, points, reason)
          values (${q(C)}, e.branch_id, e.id, day_ts, 'unexcused', -4, 'غياب بدون إذن') on conflict do nothing;
        continue;
      end if;
      t_in := (case when e.rn % 2 = 0 then time '14:00' else time '10:00' end) + make_interval(mins => (-10 + floor(random() * 30))::int);
      t_out := (case when e.rn % 2 = 0 then time '22:00' else time '18:00' end) + make_interval(mins => (-20 + floor(random() * 50))::int);
      insert into public.attendance_events(company_id, branch_id, employee_id, device_id, event_type, occurred_at, clock_source)
        values (${q(C)}, e.branch_id, e.id, 'POS', 'clock_in', (day_ts + t_in) at time zone 'Africa/Cairo', 'branch-pos'),
               (${q(C)}, e.branch_id, e.id, 'POS', 'clock_out', (day_ts + t_out) at time zone 'Africa/Cairo', 'branch-pos');
    end loop;
  end loop;
end $$;

-- Expenses and storefront content.
insert into public.expenses(company_id, branch_id, cashbox_id, category, amount_minor, description)
  select ${q(C)}, ${q(id('d2', 1))}, ${q(id('d4', 1))}, (array['إيجار','كهرباء','نظافة','شحن','إعلانات'])[1 + g % 5], (500 + g * 130) * 100, 'مصروف تشغيل رقم ' || g from generate_series(1, 10) g;

insert into public.storefront_settings(company_id, setting_key, value, published, version) values
 (${q(C)}, 'brand', '{"name":"BIGGEST","tagline":"ملابس رجالي بمقاسات كبيرة","description":"متجر متخصص في الملابس الرجالي للمقاسات الكبيرة.","country":"EG","currency":"EGP"}', true, 1),
 (${q(C)}, 'contact', '{"phone":"01000000001","whatsapp":"201000000001","email":"demo@biggest.test","facebookUrl":"https://www.facebook.com/","instagramUrl":"https://www.instagram.com/","tiktokUrl":"https://www.tiktok.com/"}', true, 1),
 (${q(C)}, 'homepage', '{"announcement":"شحن لكل المحافظات — الدفع عند الاستلام متاح","heroEyebrow":"مقاسات كبيرة فقط","heroTitle":"ملابس رجالي بمقاسات كبيرة","heroDescription":"من 3XL إلى 7XL وبناطيل من 44 إلى 54.","featuredTitle":"الأكثر طلبًا","newArrivalsTitle":"وصل حديثًا"}', true, 1),
 (${q(C)}, 'theme', '{"primary":"#111111","accent":"#b08d57","background":"#ffffff"}', true, 1),
 (${q(C)}, 'size_guide', '{"unit":"سم","note":"المقاسات تقريبية وقد تختلف 1-2 سم.","sizes":["3XL","4XL","5XL","6XL","7XL"],"rows":[{"المقاس":"3XL","الصدر":128,"الطول":78},{"المقاس":"4XL","الصدر":134,"الطول":80},{"المقاس":"5XL","الصدر":140,"الطول":82},{"المقاس":"6XL","الصدر":146,"الطول":84},{"المقاس":"7XL","الصدر":152,"الطول":86}]}', true, 1),
 (${q(C)}, 'branches', '{"showBranches":true,"intro":"زوروا أقرب فرع إليكم","items":[{"code":"DCAI","visible":true,"address":"12 شارع التحرير، وسط البلد، القاهرة","phone":"01000000002"},{"code":"DALX","visible":true,"address":"45 شارع سعد زغلول، محطة الرمل، الإسكندرية","phone":"01000000003"},{"code":"DTNT","visible":true,"address":"8 شارع البحر، وسط البلد، طنطا","phone":"01000000004"}]}', true, 1)
 on conflict (company_id, setting_key) do nothing;

`);
w(readFileSync(path.join(root, 'scripts/demo-complete.sql'), 'utf8'));
w(`
select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claims', '', false);
`);

// Every sellable size carries a price. The demo catalogue used to leave the first sizes of each colour unpriced, which
// made the store quote the model price and the cart charge something else. Same three rules as 0140, in the same order:
// the model's base price, else the model's cheapest priced size, else the average priced size of the same category.
out.push(`
update public.variants v set price_minor = m.base_price_minor from public.models m
 where m.id = v.model_id and v.active and v.price_minor is null and m.base_price_minor is not null and m.base_price_minor > 0;
update public.variants v set price_minor = s.cheapest
  from (select model_id, min(price_minor) cheapest from public.variants where active and price_minor is not null group by model_id) s
 where s.model_id = v.model_id and v.active and v.price_minor is null;
update public.variants v set price_minor = (select round(avg(v2.price_minor))::bigint
     from public.models m join public.variants v2 on v2.model_id = m.id
    where m.category_id = (select category_id from public.models where id = v.model_id) and v2.active and v2.price_minor is not null)
 where v.active and v.price_minor is null
   and exists (select 1 from public.models m2 join public.variants v3 on v3.model_id = m2.id
                where m2.category_id = (select category_id from public.models where id = v.model_id) and v3.active and v3.price_minor is not null);
update public.models m set base_price_minor = s.cheapest
  from (select model_id, min(price_minor) cheapest from public.variants where active and price_minor is not null group by model_id) s
 where s.model_id = m.id and m.base_price_minor < s.cheapest;
`);
writeFileSync(outSql, out.join('\n'));
console.log(`demo.sql: ${(out.join('\n').length / 1024).toFixed(0)} KB, ${imageRows.length} pictures`);
