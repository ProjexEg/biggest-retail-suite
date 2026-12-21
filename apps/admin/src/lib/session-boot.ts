/**
 * How long the console waits for the stored session before it draws.
 *
 * The first load used to sit on «جارٍ التحقق من الجلسة…» for the whole of a token refresh, and that refresh is a call to
 * Supabase that measured 12.9 seconds on a cold start: the page was ready and the person was looking at a spinner. The
 * session is not the screen, so the screen is not held behind it. The check gets three seconds to answer; if it has not
 * answered by then the console draws its shell and the check keeps running, and a late answer is still adopted.
 *
 * The two promises are both returned on purpose. `first` is what the screen waits on, `settled` is what the screen
 * listens to afterwards: a deadline that simply cancelled the work would leave a signed-in person on a sign-in card.
 */
export const SESSION_DEADLINE_MS = 3000;

export type SessionAnswer = { session: any | null; timedOut: boolean; error: unknown };

const answerOf = (result: any): SessionAnswer => {
  if (result?.error) return { session: null, timedOut: false, error: result.error };
  return { session: result?.data?.session ?? null, timedOut: false, error: null };
};

export function startSessionCheck(check: () => Promise<any>, deadlineMs = SESSION_DEADLINE_MS) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const settled: Promise<SessionAnswer> = Promise.resolve()
    .then(check)
    .then(answerOf)
    .catch((error) => ({ session: null, timedOut: false, error }));
  const deadline = new Promise<SessionAnswer>((resolve) => {
    timer = setTimeout(() => resolve({ session: null, timedOut: true, error: null }), deadlineMs);
  });
  const first = Promise.race([settled, deadline]).then((answer) => {
    if (timer) clearTimeout(timer);
    return answer;
  });
  return { first, settled };
}
