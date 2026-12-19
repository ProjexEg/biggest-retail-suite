'use client';
import { SESSION_EXPIRED_EVENT } from './authed-fetch';

// Calls that go straight from the browser to Supabase - the RPCs and queries the console reads directly - are not covered
// by the worker's session handling: the worker can refresh and retry its own requests, but a direct PostgREST call that
// goes out with a token that turned over while the tab was idle comes back 401 and supabase-js does not retry it. The
// console logged exactly that on `caller_permissions`. This runs the call, refreshes once if the answer says the session
// was not accepted, and repeats it; if it is refused again the screen is told the session is gone.

const isAuthFailure = (error: any) => {
  if (!error) return false;
  const message = String(error.message || error.error_description || '').toLowerCase();
  const code = String(error.code || '');
  // The status is read as a status, not as a substring of the message: "quantity 401" or a note holding 401 used to
  // count as a refused session, refresh it, and then sign the person out of a perfectly valid one.
  return code === 'PGRST301' || Number(error.status) === 401 || message.includes('jwt') || message.includes('unauthorized')
    || message.includes('not authenticated') || message.includes('invalid claim') || message.includes('token is expired');
};

export async function withSessionRetry<T extends { data?: any; error?: any }>(db: any, run: () => Promise<T>): Promise<T> {
  let result = await run();
  if (!isAuthFailure((result as any).error)) return result;
  try { await db.auth.refreshSession(); } catch { /* the retry below decides */ }
  result = await run();
  if (isAuthFailure((result as any).error) && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
  return result;
}
