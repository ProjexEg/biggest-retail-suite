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
  const storefront = page('storefront/page.tsx');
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
  assert.match(orders, /customerPhoneFor\(role, customer\?\.phone_normalized\)/);
  assert.match(orders, /wa\.url && seesCustomerPhone\(role\)/);
  assert.match(orders, /const w = seesCustomerPhone\(role\) \? orderWhatsApp\(r\)/);
  // The shipping sheet is the one place the number is still printed in full: that paper goes to the courier.
  const sheets = orders.split('order-print-sheet');
  assert.ok(sheets.length > 1, 'the shipping sheet still exists');
  assert.match(sheets[1], /customer\?\.phone_normalized/);
});

test('the store screen asks the database once for what it may edit', () => {
  const storefront = page('storefront/page.tsx');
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
