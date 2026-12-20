// Who may reach which door.
//
// The program has two audiences with different trust. The branch tills sit on the shop's own network and talk to
// /v1/lan/* from another machine, so the server has to listen on the network. The management screen and the
// machine-level admin routes belong to the person at this PC, and nobody else: they are reached through a
// browser on the same machine, never from the shop's network.
import type { NextFunction, Request, Response } from 'express';

/** True for the addresses a connection from this same machine arrives on, including IPv4-mapped IPv6. */
export function isLoopbackAddress(address: string | undefined | null): boolean {
  if (!address) return false;
  const value = address.startsWith('::ffff:') ? address.slice(7) : address;
  if (value === '::1') return true;
  return /^127\./.test(value);
}

/**
 * Refuses the paths in `paths` to anyone who is not on this machine.
 *
 * A request that carries no address at all is refused too: an unknown peer is not a local one, and the screen
 * behind these routes can read the backup key and write the server's settings.
 */
export function loopbackOnly(paths: string[]) {
  const prefixes = paths.map((path) => path.toLowerCase());
  return (req: Request, res: Response, next: NextFunction) => {
    const path = String(req.path || '').toLowerCase();
    const guarded = prefixes.some((prefix) => (prefix === '/' ? path === '/' : path === prefix || path.startsWith(`${prefix}/`)));
    if (!guarded) return next();
    if (isLoopbackAddress(req.socket?.remoteAddress)) return next();
    return res.status(403).json({ error: 'LOOPBACK_ONLY', message: 'هذه الشاشة متاحة من الجهاز نفسه فقط.' });
  };
}
