// Where a sync call goes, for each of the two servers this program talks to.
//
// The cloud serves the sync contract under /v1 (/v1/sync/pull); the LAN server mounts the same contract under
// /v1/lan (/v1/lan/sync/pull). The pull used to be built as `${base}/sync/pull`, which is neither: against the
// cloud it asked for a path that does not exist and got 404 NOT_FOUND, so a till that installed correctly never
// heard another change from the office - not a new setting, not a new product, nothing. The push and the bootstrap
// carried their prefix, so only the pull was silently dead, and the till's own screen showed it as "never received".
export type SyncTargetName = 'cloud' | 'lan' | 'auto';

export function syncPathFor(base: string, target: SyncTargetName, suffix: string): string {
  return target === 'lan' ? `${base}/v1/lan${suffix}` : `${base}/v1${suffix}`;
}

/** Where the push goes. Same rule as the pull: the cloud under /v1, the shop server under /v1/lan. */
export function pushPathFor(base: string, target: SyncTargetName): string {
  return syncPathFor(base, target, '/sync/push');
}
