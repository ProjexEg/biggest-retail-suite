import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The order lives in SQL, so the proof that it is the order we asked for is read out of the migration itself: the
// default branch of store_catalog_page ranks a model with a sellable size first, and the other branches are untouched.
const migration = readFileSync(new URL('../../../supabase/migrations/0308_the_shop_opens_with_what_it_can_sell.sql', import.meta.url), 'utf8');
const rollback = readFileSync(new URL('../../../supabase/rollbacks/0308_rollback.sql', import.meta.url), 'utf8');
const ordered = migration.slice(migration.indexOf('ordered as ('), migration.indexOf('page as ('));

test('the default order puts a sellable piece first', () => {
  assert.match(ordered, /when 'featured' then \(case when has_stock then 0 else 1 end\) end asc nulls last/);
  assert.ok(ordered.indexOf('has_stock') < ordered.indexOf('created_at desc'), 'availability is ranked before the newest-first order');
});

test('the orders a customer asks for are not reordered', () => {
  assert.match(ordered, /when 'price-low' then price_minor end asc nulls last/);
  assert.match(ordered, /when 'price-high' then price_minor end desc nulls last/);
  assert.match(ordered, /when 'name' then name end asc nulls last/);
  assert.equal((ordered.match(/has_stock/g) || []).length, 1, 'only the featured branch reads availability');
});

test('a model with no sellable size is still listed, just later', () => {
  assert.match(migration, /\(price_sellable is not null\) as has_stock/);
  assert.doesNotMatch(migration, /delete from|drop table/i);
});

test('the re-created function keeps its grants', () => {
  assert.match(migration, /revoke all on function public\.store_catalog_page\([^)]*\) from public;/);
  assert.match(migration, /grant execute on function public\.store_catalog_page\([^)]*\) to anon, authenticated, service_role;/);
});

test('the rollback restores the previous body', () => {
  assert.match(rollback, /create or replace function public\.store_catalog_page/);
  assert.doesNotMatch(rollback, /has_stock/);
});
