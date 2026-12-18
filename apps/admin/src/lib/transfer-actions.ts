// Who may act on a transfer.
//
// The console offered «فحص واستلام» to the account that had just sent the transfer: the buttons were decided from the
// account's branch (profile.branch_id), and a warehouse account that carries a branch - which it does in the live data -
// looked like the receiving branch. The database decides the side from the role instead (0213): a branch works at its
// branch's location, a stock keeper at the main warehouse, and a company-wide account (super admin, admin) has no single
// place and oversees both sides.
//
// The screen asks this module, so the buttons and the API agree, and a side that cannot act is never offered the action.

export type TransferRow = {
  status?: string | null;
  from_location?: string | null;
  to_location?: string | null;
  created_by?: string | null;
};

export type TransferCaller = {
  // Super admin and admin: no place of their own, both sides of every transfer.
  companyWide: boolean;
  // The place the account works at, from the same rule the database uses (my_stock_locations, 0213).
  myLocationId?: string | null;
  // The signed-in profile, so a draft can be dropped by the person who wrote it.
  me?: string | null;
  // The online-store locations. They are a pool, not a desk: the side that filled one confirms the handover there.
  onlineLocationIds?: string[];
};

export type TransferActions = { approve: boolean; dispatch: boolean; receive: boolean; refuse: boolean; remove: boolean };

const PENDING = ['draft', 'approved', 'preparing'];

export function transferSide(caller: TransferCaller, row: TransferRow) {
  const mine = caller.myLocationId ? String(caller.myLocationId) : null;
  const sender = Boolean(caller.companyWide) || Boolean(mine && row.from_location && String(row.from_location) === mine);
  const receiver = Boolean(caller.companyWide) || Boolean(mine && row.to_location && String(row.to_location) === mine);
  return { sender, receiver };
}

export function transferActions(caller: TransferCaller, row: TransferRow, openLines: boolean): TransferActions {
  const { sender, receiver } = transferSide(caller, row);
  const status = String(row.status || '');
  // The online store has no one at it to confirm a delivery, so the side that filled it does. Same rule as the database.
  const virtualReceipt = sender && Boolean(row.to_location) && (caller.onlineLocationIds || []).map(String).includes(String(row.to_location));
  return {
    approve: sender && status === 'draft',
    dispatch: sender && ['approved', 'preparing'].includes(status),
    receive: (receiver || virtualReceipt) && ['in_transit', 'partially_received'].includes(status) && openLines,
    // A draft is the sender's own work, so only the sender withdraws one; the receiving side declines from the moment
    // the transfer is approved, which is when the sender has committed to it (0214).
    refuse: (sender && PENDING.includes(status)) || (receiver && ['approved', 'preparing'].includes(status)),
    remove: status === 'draft' && (sender || Boolean(caller.me && row.created_by && row.created_by === caller.me)),
  };
}
