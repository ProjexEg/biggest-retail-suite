'use client';
// A session that ends on its own used to leave the console on a bare sign-in card. The person came back to a login form
// with nothing said, and could not tell a session that timed out from a password they had typed wrong. The card now says
// which one it is - but only when there was a signed-in person in this tab a moment ago, never on a first visit, where a
// sign-in form is the normal thing to see and an "your session ended" line would be a lie.

export const SESSION_ENDED_NOTICE = 'انتهت جلسة الدخول. سجّل الدخول من جديد. أي تعديل اتحفظ قبل كده موجود، وأي تعديل كنت لسه بتكتبه مش هيرجع.';

/** True when a tab that had a signed-in person has just been told there is no session any more. */
export function sessionJustEnded(hadSession: boolean, nextSession: any): boolean {
  return !!hadSession && !nextSession?.user;
}
