import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { transferActions, transferSide } from './transfer-actions';

// The live shape that made the console lie: a warehouse account whose profile still carries a branch. Its place is the
// warehouse (myLocationId), never the branch, so a transfer into that branch is not its to receive.
const warehouse = { companyWide: false, myLocationId: 'wh', me: 'stock-keeper' };
const branch = { companyWide: false, myLocationId: 'cairo', me: 'branch-user' };
const admin = { companyWide: true, myLocationId: null, me: 'admin' };

const outbound = { status: 'in_transit', from_location: 'wh', to_location: 'cairo', created_by: 'stock-keeper' };
const inbound = { status: 'in_transit', from_location: 'alex', to_location: 'wh', created_by: 'alex-user' };
const betweenBranches = { status: 'in_transit', from_location: 'alex', to_location: 'tanta', created_by: 'alex-user' };

test('the sender is not offered the receive it would refuse', () => {
  assert.equal(transferSide(warehouse, outbound).sender, true);
  assert.equal(transferSide(warehouse, outbound).receiver, false);
  assert.equal(transferActions(warehouse, outbound, true).receive, false);
});

test('the receiving branch is the one that inspects and receives', () => {
  assert.equal(transferActions(branch, outbound, true).receive, true);
  assert.equal(transferActions(branch, outbound, true).approve, false);
  assert.equal(transferActions(branch, outbound, true).dispatch, false);
});

test('a branch that sends to the warehouse cannot receive it back', () => {
  const sending = { status: 'in_transit', from_location: 'cairo', to_location: 'wh', created_by: 'branch-user' };
  assert.equal(transferActions(branch, sending, true).receive, false);
  assert.equal(transferActions(warehouse, sending, true).receive, true);
});

test('a branch-to-branch transfer belongs to those two branches and nobody else', () => {
  assert.deepEqual(transferActions(warehouse, betweenBranches, true), { approve: false, dispatch: false, receive: false, refuse: false, remove: false });
  assert.equal(transferActions({ companyWide: false, myLocationId: 'alex' }, betweenBranches, true).receive, false);
  assert.equal(transferActions({ companyWide: false, myLocationId: 'tanta' }, betweenBranches, true).receive, true);
});

test('approve and dispatch belong to the sending side only', () => {
  const draft = { status: 'draft', from_location: 'wh', to_location: 'cairo', created_by: 'stock-keeper' };
  assert.equal(transferActions(warehouse, draft, true).approve, true);
  assert.equal(transferActions(branch, draft, true).approve, false);
  const approved = { ...draft, status: 'approved' };
  assert.equal(transferActions(warehouse, approved, true).dispatch, true);
  assert.equal(transferActions(branch, approved, true).dispatch, false);
});

test('a draft is withdrawn by the side that wrote it, and the receiving side waits for the approval', () => {
  const draft = { status: 'draft', from_location: 'wh', to_location: 'cairo', created_by: 'stock-keeper' };
  assert.equal(transferActions(warehouse, draft, true).refuse, true);
  assert.equal(transferActions(branch, draft, true).refuse, false);
  assert.equal(transferActions(branch, { ...draft, status: 'approved' }, true).refuse, true);
  assert.equal(transferActions(branch, { ...draft, status: 'preparing' }, true).refuse, true);
  assert.equal(transferActions(admin, draft, true).refuse, true);
});

test('a draft is dropped by the side that wrote it, and by nobody outside the transfer', () => {
  const request = { status: 'draft', from_location: 'wh', to_location: 'cairo', created_by: 'branch-user' };
  assert.equal(transferActions(branch, request, true).remove, true);
  assert.equal(transferActions(warehouse, request, true).remove, true);
  assert.equal(transferActions(warehouse, betweenBranches, true).remove, false);
});

test('receiving needs something left on the note', () => {
  const done = { status: 'partially_received', from_location: 'wh', to_location: 'cairo' };
  assert.equal(transferActions(branch, done, true).receive, true);
  assert.equal(transferActions(branch, done, false).receive, false);
});

test('a company-wide account keeps both sides, as the database allows', () => {
  assert.equal(transferActions(admin, outbound, true).receive, true);
  assert.equal(transferActions(admin, { ...outbound, status: 'draft' }, true).approve, true);
  assert.equal(transferActions(admin, betweenBranches, true).receive, true);
});

test('an account with no place of its own is on no side of any transfer', () => {
  const placeless = { companyWide: false, myLocationId: null, me: 'nobody' };
  assert.deepEqual(transferActions(placeless, outbound, true), { approve: false, dispatch: false, receive: false, refuse: false, remove: false });
});

test('the online pool is confirmed by the side that filled it, and by nobody else', () => {
  const toOnline = { status: 'in_transit', from_location: 'wh', to_location: 'online' };
  assert.equal(transferActions(warehouse, toOnline, true).receive, false);
  assert.equal(transferActions({ ...warehouse, onlineLocationIds: ['online'] }, toOnline, true).receive, true);
  assert.equal(transferActions({ ...branch, onlineLocationIds: ['online'] }, { status: 'in_transit', from_location: 'cairo', to_location: 'online' }, true).receive, true);
  assert.equal(transferActions({ ...branch, onlineLocationIds: ['online'] }, { status: 'in_transit', from_location: 'alex', to_location: 'online' }, true).receive, false);
});