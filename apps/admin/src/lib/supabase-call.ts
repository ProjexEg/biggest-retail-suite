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
  return code === 'PGRST301' || message.includes('jwt') || message.includes('401') || message.includes('unauthorized') || message.includes('not authenticated');
};

export async function withSessionRetry<T extends { data?: any; error?: any }>(db: any, run: () => Promise<T>): Promise<T> {
  let result = await run();
  if (!isAuthFailure((result as any).error)) return result;
  try { await db.auth.refreshSession(); } catch { /* the retry below decides */ }
  result = await run();
  if (isAuthFailure((result as any).error) && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
  return result;
}
