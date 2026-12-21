// May this account take this action?
//
// The branch program signs people in against the office, and the office's own permission matrix travels with the
// session. Until this module the program asked that matrix about exactly two things (ringing a sale, taking a return)
// and every other write route only checked that somebody was signed in - so an account the office gave no keys could
// open a drawer, receive stock, change a price, take a backup and post a transfer.
//
// Two answers are deliberately different:
//  - the matrix arrived and the key is not in it: refused, and the refusal names the key so the office can grant it;
//  - the matrix never arrived (signed in with no internet, or the read failed): the route decides. A till action keeps
//    working (`allow`) because a shop that cannot sell is worse than a key checked a minute later; an office action - a
//    price, a stock adjustment, a backup - is refused (`deny`) because nobody has said this person may do it.
//
// The distinction that matters most: an EMPTY matrix is a matrix that arrived. It used to be the same value as "we
// never found out", so an account holding no keys sold anyway.
export type PermPolicy = 'allow' | 'deny';

export function permVerdict(staff: { permissions?: string[] | null } | null | undefined, key: string, policy: PermPolicy): boolean {
  const held = staff?.permissions;
  if (!Array.isArray(held)) return policy === 'allow';
  return held.includes(key);
}
