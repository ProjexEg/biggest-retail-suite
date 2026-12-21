/**
 * Who reads a customer's phone number on the orders screen.
 *
 * The warehouse ships parcels; it does not call customers. The orders drawer and the row's WhatsApp link showed the
 * full number to every role that could open the screen, which the account audit flagged for the stock keeper. The last
 * four digits are what a parcel needs to be matched to its order, and that is what the warehouse gets.
 *
 * The shipping sheet the warehouse prints is not masked: that paper goes to the courier, and a parcel without a phone
 * number on it is a parcel that comes back. The exception is written here rather than left to be rediscovered.
 */
const FULL_PHONE_ROLES = ['super_admin', 'admin', 'accountant', 'online_manager', 'branch', 'branch_manager', 'cashier'];

export function seesCustomerPhone(role: string | null | undefined): boolean {
  return FULL_PHONE_ROLES.includes(String(role || ''));
}

/** `•••• 1234`: the digits that identify the order without handing out the number. */
export function maskCustomerPhone(phone: unknown): string {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '—';
  return `•••• ${digits.slice(-4)}`;
}

export function customerPhoneFor(role: string | null | undefined, phone: unknown): string {
  const raw = String(phone || '').trim();
  if (!raw) return '—';
  return seesCustomerPhone(role) ? raw : maskCustomerPhone(raw);
}
