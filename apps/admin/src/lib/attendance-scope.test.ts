import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { scopeAttendancePeople, scopedAttendanceFilters } from './attendance-scope';
const roster = [{ id:'a',branch_id:'cairo' },{ id:'b',branch_id:'cairo' },{ id:'c',branch_id:'alex' },{ id:'d',branch_id:null }];
const me = { id:'a', company_id:'company', branch_id:'cairo', role:'branch' };
test('branch attendance is limited to its branch; warehouse staff see their own attendance',()=>{
  assert.deepEqual(scopeAttendancePeople(roster,me).map(x=>x.id),['a','b']);
  assert.deepEqual(scopeAttendancePeople(roster,{...me,branch_id:null}),[]);
  assert.deepEqual(scopeAttendancePeople(roster,{...me,role:'stock_keeper'}).map(x=>x.id),['a']);
  assert.deepEqual(scopeAttendancePeople(roster,{...me,role:'admin'}),roster);
  assert.deepEqual(scopedAttendanceFilters(me),[['company_id','eq','company'],['branch_id','eq','cairo']]);
  assert.deepEqual(scopedAttendanceFilters({...me,role:'stock_keeper'}),[['company_id','eq','company'],['employee_id','eq','a']]);
});
