import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * Guards for the console's write paths and its shared helpers. Each one is a fix that a later edit could quietly undo,
 * and none of them is visible from a unit of logic alone: the screen has to keep calling the database's own function
 * instead of writing the table, keep the fallback from calling itself, keep the export cell that preserves a code.
 * The files are read from disk, so a regression fails the suite rather than reaching a branch.
 */
const source = (path: string) => readFileSync(new URL(`../components/${path}`, import.meta.url), 'utf8');
const lib = (path: string) => readFileSync(new URL(`./${path}`, import.meta.url), 'utf8');

test('the account permission screen writes through the role functions, never the tables', () => {
  const file = source('dashboard-panels.tsx');
  assert.doesNotMatch(file, /from\('roles'\)\.insert/);
  assert.doesNotMatch(file, /from\('role_permission_sets'\)\.(insert|upsert)/);
  assert.doesNotMatch(file, /from\('profiles'\)\.update/);
  for (const fn of ['create_custom_role', 'set_custom_role_permissions', 'assign_custom_role']) assert.match(file, new RegExp(`rpc\\('${fn}'`));
});

test('no panel falls back to rendering itself', () => {
  assert.doesNotMatch(source('dashboard-panels.tsx'), /<Tbl \{\.\.\.props\} \/>/);
});

test('a created staff account is re-read without a column the table does not have, and the form keeps a real role', () => {
  const file = source('dashboard.tsx');
  assert.doesNotMatch(file, /from\('profiles'\)\.select\('id,full_name,email/);
  assert.doesNotMatch(file, /role:'cashier'/);
});

test('the branch day is closed by its own shift id', () => {
  assert.match(source('attendance-ops-panel.tsx'), /close_cash_shift', \{ p_shift: day\.id, p_actual_cash_minor/);
});

test('opening the branch day asks for the starting float instead of sending a zero', () => {
  // The opening float is added to the day's expected cash at close, so a zero here is not a neutral default: a branch
  // that starts with change and records 0 shows the whole float as a surplus when the day closes.
  const file = source('attendance-ops-panel.tsx');
  assert.doesNotMatch(file, /p_opening_cash_minor:\s*0\b/);
  assert.match(file, /النقدية الافتتاحية/);
  assert.match(file, /openDay\(Math\.round\(amount \* 100\)\)/);
});

test('closing the branch day asks for the counted cash instead of sending a zero', () => {
  // A zero here is not an empty field: close_cash_shift reads it as "the drawer holds nothing" and records the whole
  // day's cash as a shortfall. The count has to come from the person closing the day.
  const file = source('attendance-ops-panel.tsx');
  assert.doesNotMatch(file, /p_actual_cash_minor:\s*0\b/);
  assert.match(file, /<PromptModal[\s\S]{0,600}النقدية المعدودة/);
  assert.match(file, /closeDay\(Math\.round\(amount \* 100\)\)/);
});

test('the imported draft is finalized with the id the function actually returned', () => {
  // create_model_with_variants answers {modelId}; an older database answers the bare id. Reading only .modelId posted
  // undefined to finalize and deleted /models/undefined, leaving the draft in the catalogue.
  const file = source('product-import-panel.tsx');
  assert.match(file, /typeof created\.data === 'string' \? created\.data : \(created\.data\?\.modelId \?\? created\.data\?\.id \?\? null\)/);
  assert.match(file, /if \(!modelId\) throw new Error/);
});

test('the receipt design is read back before the screen says it saved', () => {
  // Every branch prints from this row. A save that landed with a different margin or a dropped footer must not be
  // announced as done.
  const file = source('receipt-design-panel.tsx');
  assert.match(file, /const \{ data: stored, error: readError \} = await db\.rpc\('receipt_design'\)/);
  assert.match(file, /if \(differs\.length\)/);
});

test('the variant search keeps its id list inside a query string the API accepts', () => {
  // The matching model ids are pasted into the variant query's URL; a thousand of them is a 37 KB URL that the API
  // refuses, and the refusal shows up as an empty search.
  const file = source('variant-picker.tsx');
  assert.match(file, /const MODEL_CAP = 200;/);
  assert.match(file, /\.limit\(MODEL_CAP\)/);
  assert.doesNotMatch(file, /\.or\(`name\.ilike\.%\$\{q\}%,code\.ilike\.%\$\{q\}%`\)\.limit\(1000\)/);
});

test('the roles screen confirms an assignment on the profile row too', () => {
  const file = source('custom-roles-panel.tsx');
  assert.match(file, /readBack\(db, 'profiles', \{ id: userId \}, 'id,custom_role_id'\)/);
});

test('a custom role assignment is confirmed on the profile row', () => {
  // assign_custom_role answering without an error is not the link: the profile has to carry the role before the
  // screen says it changed.
  const file = source('staff-accounts.tsx');
  assert.match(file, /readBack\(db, 'profiles', \{ id: selected\.id \}, 'id,custom_role_id'\)/);
  assert.match(file, /String\(linked\?\.custom_role_id \|\| ''\) !== String\(customRole \|\| ''\)/);
});

test('signing out drops the shared table cache', () => {
  // The table remembers answers for a few seconds, keyed by the query and not by the account. Signing out keeps the
  // page, so without this the next account in the same tab could be shown the previous account's rows.
  const file = source('dashboard.tsx');
  assert.match(file, /signOut\(\)\{await db\?\.auth\.signOut\(\);const store=\(globalThis as any\)\.__biggestQueryStore/);
  assert.match(file, /store\?\.recent\?\.clear\?\.\(\);store\?\.inFlight\?\.clear\?\.\(\)/);
});

test('a registered device is read back from the view the console may read', () => {
  // 0222 revoked select on sync_devices from authenticated and granted sync_devices_safe: a read-back on the table
  // failed every time, so a registration that worked was reported as unconfirmed.
  const file = source('governance-panels.tsx');
  assert.doesNotMatch(file, /readBack\(db, 'sync_devices',/);
  assert.match(file, /readBack\(db, 'sync_devices_safe', \{ id: f\.deviceId\.trim\(\) \}/);
});

test('the shift template form is offered only to the accounts the database accepts', () => {
  // save_shift_template requires super_admin or admin. A branch account whose grant opens this screen saw a form that
  // showed its own branch in a disabled picker and failed on save.
  const file = source('governance-panels.tsx');
  assert.match(file, /\{isAdmin && <div className="form-grid"/);
  assert.match(file, /\{!isAdmin && <p className="form-hint">إنشاء قوالب الورديات/);
});

test('the count row merges into the latest form after reading the balance', () => {
  // onHand is a round trip. Writing the form back from the snapshot taken before it erased anything typed in the
  // meantime, which is the same mistake the returns tab had and fixed with a ref.
  const file = source('server-panels.tsx');
  assert.doesNotMatch(file, /lines\[i\] = \{ \.\.\.l, variant: id, expected: await onHand/);
  assert.match(file, /setC\(\(cur\) => \(\{ \.\.\.cur, lines: cur\.lines\.map/);
});

test('a requested transfer is read back by the id the function returned', () => {
  // The request used to be confirmed by reading the newest transfer to the location, which an older row satisfies:
  // a write that never landed closed the dialog over a request the other branch would never see.
  const file = source('server-panels.tsx');
  assert.doesNotMatch(file, /readBack\(db, 'transfers', \{ to_location: toLocationId \}/);
  assert.match(file, /readBack\(db, 'transfers', \{ id: String\(created\) \}/);
});

test('the return document number is dropped once the return is written', () => {
  // runMutation closes the form without calling onClose, so the number kept for a retry survived into the next return
  // and the database refused it: returns has a unique (branch_id, document_no).
  const file = source('dashboard.tsx');
  assert.match(file, /returnDocNo\.current='';setReturnForm\(\{saleId:''/);
});

test('changing the expense branch drops a cashbox that belongs to the old one', () => {
  // The cashbox list is filtered by branch, but the chosen value stayed: pick Cairo + its drawer, switch to Tanta, and
  // the form still carried Cairo's cashbox. The database refuses the mismatch, so the person got a refusal for a
  // control they could not see. Changing the branch now clears the box.
  const file = source('dashboard-panels.tsx');
  assert.match(file, /onChange=\{\(branch\) => setForm\(\(current\) => \(\{ \.\.\.current, branch, cashbox: '' \}\)\)\}/);
});

test('both report exports go through the formula-safe cell', () => {
  for (const file of ['product-sales-panel.tsx', 'reports-panel.tsx']) {
    const text = source(file);
    assert.match(text, /import \{ csvCell \} from '@\/lib\/table-utils';/, file);
    assert.doesNotMatch(text, /const cell = \(/, file);
    assert.match(text, /map\(csvCell\)/, file);
  }
});

test('the Excel export keeps a numeric-looking code as text', () => {
  assert.match(source('data-table.tsx'), /exportCell\(c\.exportValue!\(row\)\)/);
});

test('the bell asks for checks only for the roles the function answers, and never prints a raw database message', () => {
  const file = source('notification-bell.tsx');
  // run_system_checks refuses every role but these four (0145). The bell used to name online_manager too, so every
  // online account paid a failed request and a red console line eight seconds into the session for a call nothing on
  // the page depends on. The list here has to be the function's list.
  assert.match(file, /const CHECK_ROLES = \['super_admin', 'admin', 'stock_keeper', 'branch'\];/);
  assert.doesNotMatch(file, /'online_manager'\]/);
  assert.doesNotMatch(file, /setError\(e\.message\)/);
});

test('there is one page window, and the page resets when the rows are replaced', () => {
  const file = source('table-pager.tsx');
  assert.match(file, /import \{ pageWindow \} from '@\/lib\/table-utils';/);
  assert.doesNotMatch(file, /function pageWindow/);
  assert.match(file, /\[signature, size\]/);
});

test('the sales list reads the cashier the receipt prints', () => {
  assert.match(source('server-panels.tsx'), /table="sales" select="[^"]*cashier_name/);
});

test('the invoice keeps the tax out of the discount', () => {
  assert.match(lib('invoice-document.ts'), /const net = Math\.max\(0, Number\(inv\.totalMinor \|\| 0\) - tax\)/);
});

test('the console prints the shop\'s own brand name, read from the storefront setting', () => {
  // A name typed once in the storefront settings has to reach the console too: the sidebar and the sign-in card used
  // to say BIGGEST because that word was in the code, so a shop that renamed itself kept a console wearing the old
  // name. The fallback stays for a database that refuses the read.
  const file = source('dashboard.tsx');
  assert.match(file, /from\('storefront_settings'\)\.select\('value'\)\.eq\('setting_key','brand'\)/);
  assert.match(file, /<b>\{brandName\}<\/b>/);
  assert.match(file, /const \[brandName,setBrandName\]=useState\('BIGGEST'\)/);
  assert.doesNotMatch(file, /admin-brand[^\n]*<b>BIGGEST<\/b>/);
});

test('the permission row draws no switch until a custom set exists', () => {
  // The cell used to print a disabled «فعّل» button for every permission: it looked like the way to grant one and
  // could never fire. The action that opens a custom set is above the table; until then the cell only says where the
  // value comes from.
  const file = source('dashboard-panels.tsx');
  assert.match(file, /\{customRole\s*\n\s*\? <button type="button" className="secondary-action" disabled=\{busy\}/);
  assert.doesNotMatch(file, /disabled=\{busy \|\| !customRole\}/);
});
