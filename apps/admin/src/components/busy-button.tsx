'use client';
import type {ButtonHTMLAttributes, ReactNode} from 'react';

/**
 * A save button that says it is working. One rule in one place: while the request is in flight the button is dead, its
 * label changes, and it announces itself to a screen reader. On a slow connection an unchanged button reads as a hang,
 * and a shop that thinks it is hanging presses again or walks away from a sale that is already being written.
 */
export function BusyButton({busy, busyLabel = 'جارٍ التنفيذ…', children, disabled, ...rest}: ButtonHTMLAttributes<HTMLButtonElement> & {busy?: boolean; busyLabel?: string; children: ReactNode}) {
  return <button {...rest} disabled={Boolean(busy) || Boolean(disabled)} aria-busy={busy ? 'true' : undefined}>{busy ? busyLabel : children}</button>;
}
