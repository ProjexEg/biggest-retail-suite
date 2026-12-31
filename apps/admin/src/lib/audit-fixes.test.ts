import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * Guards for the seven items of the 19 Dec account audit that were fixed on 21 Dec. Each one is a screen change that a
 * later edit could quietly undo, and none of them is visible from a unit of logic: the source has to keep saying it.
 */
const component = (path: string) => readFileSync(new URL(`../components/${path}`, import.meta.url), 'utf8');
const page = (path: string) => readFileSync(new URL(`../app/${path}`, import.meta.url), 'utf8');

test('the print log screen is gone from the console, with its table and its route', () => {
  const console_ = component('dashboard.tsx');
  assert.doesNotMatch(console_, /'prints'/);
  assert.doesNotMatch(console_, /سجل الطباعة/);
  const panels = component('server-panels.tsx');
  assert.doesNotMatch(panels, /PrintLogTable/);
});

test('the store screen edits the printed lines of a branch, never its name or whether it trades', () => {
  const storefront = component('storefront-settings-panel.tsx');
  // The patch this screen sends is the two lines the paper prints.
  assert.match(storefront, /const blankBranchEdit = \(branch: BranchRow\) => \(\{ address: branch\.address \|\| '', phone: branch\.phone \|\| '' \}\);/);
  // The branch edit rows carry the two printed lines and nothing else; a category still has a name of its own.
  assert.doesNotMatch(storefront, /\.\.\.\(current\[branch\.id\]\|\|\{\}\),name:/);
  assert.doesNotMatch(storefront, /\.\.\.\(current\[branch\.id\]\|\|\{\}\),active:/);
  // And the branches screen is where those two live.
  const panels = component('dashboard-panels.tsx');
  assert.match(panels, /onUpdateBranch\?: \(branch: any, patch: \{ name: string; active: boolean \}\) => Promise<void>/);
});

test('the warehouse does not read a customer phone number on the orders screen', () => {
  const orders = component('orders-panel.tsx');
  assert.match(orders, /rpc\('order_customer_phone'/);
  assert.match(orders, /wa\.url && seesCustomerPhone\(role\)/);
  assert.doesNotMatch(orders, /customers\(name,phone_normalized/);
  // The shipping sheet is the one place the number is still printed in full: that paper goes to the courier.
  const sheets = orders.split('order-print-sheet');
  assert.ok(sheets.length > 1, 'the shipping sheet still exists');
  assert.match(sheets[1], /fullPhone/);
});

test('the store screen asks the database once for what it may edit', () => {
  const storefront = component('storefront-settings-panel.tsx');
  assert.match(storefront, /rpc\('storefront_edit_map'/);
  // The per-group question stays only as the fallback for a console that reached production before the migration.
  assert.match(storefront, /else \{\s*const rpcResults = await Promise\.all/);
});

test('a customer row opens an edit, and the save reads the row back', () => {
  const panels = component('server-panels.tsx');
  assert.match(panels, /onRowClick=\{canManage \? \(row\) => openEdit\(row\) : undefined\}/);
  assert.match(panels, /readBack\(db, 'customers', \{ id: editing\.id \}/);
  assert.match(panels, /customerNotStored\(row, editForm\)/);
});

test('a permission request that ran out can be asked for again from the list', () => {
  const panels = component('dashboard-panels.tsx');
  assert.match(panels, /canRenewGrant\(row\.status\)/);
  assert.match(panels, /جدّد الطلب/);
  assert.match(panels, /rpc\('request_permission', \{ p_permission: row\.permission, p_scope: row\.scope, p_reason: renewReason\(row\.reason\) \}\)/);
});

test('a cash shift says which person it means, because it points at three of them', () => {
  // cash_shifts carries cashier_id, force_closed_by and reviewed_by, all onto profiles, so a bare `profiles(full_name)`
  // is ambiguous: PostgREST answers 300 with PGRST201 and the row never arrives. The console showed an empty shift
  // picker and a silent 300 in the network tab until the relation was named.
  for (const file of ['dashboard.tsx', 'server-panels.tsx']) {
    const src = component(file);
    for (const line of src.split('\n')) {
      if (!line.includes('cash_shifts')) continue;
      if (!line.includes('select')) continue;
      assert.ok(!/\bprofiles\(/.test(line), `${file} embeds profiles without naming the relation: ${line.trim()}`);
    }
  }
});

test('a closed shift says who closed it, not only who opened it', () => {
  // 0292 gives cash_shifts a closed_by and close_cash_shift records it, because a super admin, an admin or a branch role
  // can close someone else's drawer. The screen still showed the opener's name alone, so a drawer closed by the office
  // read as the cashier's own close.
  const panels = component('server-panels.tsx');
  assert.match(panels, /closed_by/);
  assert.match(panels, /closed_by_profile:profiles!cash_shifts_closed_by_fkey\(full_name\)/);
  assert.match(panels, /أقفلها: \{dash\(closerOf\(r\)\)\}/);
});

test('the console carries no dead overview prefetch', () => {
  // The overview panel loads admin_overview_stats itself and 'overview' is server-driven, so the job that read five
  // tables to fill a state nothing rendered was four requests per login for nothing.
  const console_ = component('dashboard.tsx');
  assert.doesNotMatch(console_, /setOverview/);
  assert.match(console_, /const serverDriven=\[[^\]]*'overview'/);
});

test('a sale dated days ahead answers in words the branch can act on', () => {
  // 0294 refuses the sale at the table with SALE_DATED_AHEAD; without this line the person sees the raw code.
  const errors = readFileSync(new URL('./errors.ts', import.meta.url), 'utf8');
  assert.match(errors, /SALE_DATED_AHEAD: '[^']*ساعة الجهاز/);
});

test('the intake screen writes a money figure the same way every other screen does', () => {
  // A local money() shadowed the module-level one and printed the number alone, up to three decimals, with no currency.
  const panels = component('server-panels.tsx');
  assert.doesNotMatch(panels, /fmt\(Number\(v\) \/ 100\)/);
});

test('the overview reserves the alerts row, so arriving numbers do not shove the cards down', () => {
  // Measured on 22 Dec: the alert buttons rendered only after the figures arrived, and every load pushed the stat
  // grid down by their height - 0.32 CLS on «نظرة عامة», nearly all of it that one jump. The slot has to exist in
  // the markup before the data does, and it has to stay one row: a wrap to a second row is the same jump again.
  const panel = component('overview-panel.tsx');
  const css = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8');
  assert.match(panel, /<div className="ov-alerts-slot">/);
  assert.ok(panel.indexOf('ov-alerts-slot') < panel.indexOf('stat-grid ov-grid'), 'the slot must sit above the cards');
  assert.match(css, /\.ov-alerts-slot\{[^}]*min-height:\d+px/);
  assert.match(css, /\.ov-alerts\{[^}]*flex-wrap:nowrap/);
});

test('the intake screen does not offer a create button that opens nothing', () => {
  // Measured on 22 Dec: «إجراء جديد» sat at the top of «الاستلام والتوريد» and did nothing when pressed - the panel
  // owns its four named actions (توريد من مورد، استلام بدون مورد، مرتجعات الموردين، الجرد) and never reads the
  // console's shared create flag. A dead control is worse than no control: it is the button a person presses first.
  const console_ = component('dashboard.tsx');
  // The button is hidden for a branch account outright (it opened create-branch and create-employee for a till),
  // so the guard reads the list and the role rule as they are written today.
  const list = console_.match(/\{\[([^\]]*)\]\.includes\(currentModule\)&&profile\.role!=='branch'/) || null;
  assert.ok(list, 'the shared create-button module list is gone; update this guard');
  assert.doesNotMatch(list![1], /'intake'/);
  assert.match(list![1], /'stock'/);
});
