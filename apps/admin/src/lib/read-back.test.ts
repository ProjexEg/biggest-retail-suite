import test from 'node:test';
import assert from 'node:assert/strict';
import { readBack, MISSING_ROW, UNCONFIRMED } from './read-back';

/**
 * A fake PostgREST builder: `from(table).select(cols).eq(k,v)...maybeSingle()`.
 * Records the calls so a test can prove the match actually went into the query.
 */
function fakeDb(reply: { data: any; error: any }, seen?: { table?: string; columns?: string; eqs?: [string, any][] }) {
  return {
    from(table: string) {
      if (seen) seen.table = table;
      const builder: any = {
        select(columns: string) {
          if (seen) seen.columns = columns;
          return builder;
        },
        eq(column: string, value: any) {
          if (seen) seen.eqs = [...(seen.eqs || []), [column, value]];
          return builder;
        },
        maybeSingle() {
          return Promise.resolve(reply);
        },
      };
      return builder;
    },
  };
}

test('a row that is there comes back with no error', async () => {
  const seen: any = {};
  const out = await readBack(fakeDb({ data: { id: 'a', name: 'x' }, error: null }, seen), 'branches', { id: 'a' }, 'id,name');
  assert.deepEqual(out, { row: { id: 'a', name: 'x' }, error: null });
  assert.equal(seen.table, 'branches');
  assert.equal(seen.columns, 'id,name');
  assert.deepEqual(seen.eqs, [['id', 'a']]);
});

test('no row is a null row, not an error', async () => {
  const out = await readBack(fakeDb({ data: null, error: null }), 'branches', { id: 'gone' });
  assert.equal(out.row, null);
  assert.equal(out.error, null);
});

test('every match column goes into the query', async () => {
  const seen: any = {};
  await readBack(fakeDb({ data: { id: 'r' }, error: null }, seen), 'role_permission_sets', { role_id: 'r', permission: 'catalog.view' });
  assert.deepEqual(seen.eqs, [['role_id', 'r'], ['permission', 'catalog.view']]);
});

test('a failed read is an error the screen can report', async () => {
  const out = await readBack(fakeDb({ data: null, error: { message: 'permission denied' } }), 'branches', { id: 'a' });
  assert.equal(out.row, null);
  assert.equal(out.error, 'permission denied');
});

test('a thrown client is reported, never swallowed', async () => {
  const db = { from() { throw new Error('no connection'); } };
  const out = await readBack(db, 'branches', { id: 'a' });
  assert.equal(out.error, 'no connection');
});

test('the two messages say what happened, not what might have happened', () => {
  assert.match(MISSING_ROW, /مش موجود/);
  assert.match(UNCONFIRMED, /تعذر التأكد/);
});
