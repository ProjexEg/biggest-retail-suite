'use client';
// Every call the console makes to the worker goes through here.
//
// A 401 used to be the end of it: the screen stayed logged in, the edit was refused and dropped without a word, and the
// person found out only when the work turned out not to be saved. Now a 401 refreshes the session once and repeats the
// request; if the session is genuinely gone the console says so on screen and leaves what was typed where it is.

export const SESSION_EXPIRED_EVENT = 'admin:session-expired';

async function currentToken(db: any, refresh: boolean) {
  if (refresh) { try { await db.auth.refreshSession(); } catch { /* the retry below decides */ } }
  try {
    const { data } = await db.auth.getSession();
    return data?.session?.access_token || '';
  } catch { return ''; }
}

export async function workerFetch(db: any, url: string, init: RequestInit = {}) {
  const send = async (jwt: string) => {
    const headers = new Headers(init.headers);
    if (jwt) headers.set('Authorization', `Bearer ${jwt}`);
    return fetch(url, { ...init, headers });
  };
  let response = await send(await currentToken(db, false));
  if (response.status === 401) {
    response = await send(await currentToken(db, true));
    if (response.status === 401 && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
  }
  return response;
}
