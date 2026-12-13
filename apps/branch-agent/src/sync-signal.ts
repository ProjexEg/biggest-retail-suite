// A one-line signal so a local write can wake the sync loop immediately.
// Without it the loop would have to poll often to feel responsive, which costs requests.
type Listener = () => void;
const listeners = new Set<Listener>();

export function onSyncSignal(listener: Listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function signalSync() {
  for (const listener of listeners) {
    try { listener(); } catch { /* a listener must never break a sale */ }
  }
}
