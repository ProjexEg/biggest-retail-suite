import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { PERMISSION_LABELS, groupedPermissions, permissionInfo, permissionLabel } from './permission-labels';

test('every supported permission gets an Arabic label and one-line meaning',()=>{
  const keys=Object.keys(PERMISSION_LABELS);
  assert.equal(groupedPermissions([...keys,keys[0]]).flatMap(g=>g.keys).length,keys.length);
  for(const key of keys){assert.match(permissionLabel(key),/\p{Script=Arabic}/u,key);assert.doesNotMatch(permissionInfo(key).meaning,/غير متاح/,key);}
  for (const key of ['customers.export','orders.verify_payment','record.delete','backup.restore','roles.manage']) assert.ok(permissionInfo(key).sensitive,key);
  assert.equal(permissionLabel('unknown.permission.code'),'صلاحية غير موثّقة');
});
