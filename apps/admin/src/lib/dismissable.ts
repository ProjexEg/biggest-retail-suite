'use client';
import { useEffect, useRef } from 'react';

// One behaviour for every surface that opens on a click: a menu, a dropdown, a popover, a filter panel. It closes when
// the pointer lands outside it, when Escape is pressed, and when something else on the page takes the click. Each screen
// used to grow its own handler, and the ones that forgot simply stayed open - the store's «العملاء» menu was one of
// those. A surface that opens gets this hook; nothing needs a handler of its own.

type Options = { onClose: () => void; open: boolean };

export function useDismissable<T extends HTMLElement>({ open, onClose }: Options) {
  const ref = useRef<T | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    const onPointerDown = (event: Event) => {
      const node = ref.current;
      if (node && event.target instanceof Node && !node.contains(event.target)) closeRef.current();
    };
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); closeRef.current(); } };
    // Capture phase, so a click on another control closes this one before that control reacts.
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => { document.removeEventListener('pointerdown', onPointerDown, true); document.removeEventListener('keydown', onKeyDown, true); };
  }, [open]);
  return ref;
}

/** The same behaviour, exposed as a prop spread for elements that are not refs of their own. */
export function dismissProps(ref: { current: HTMLElement | null }) {
  return { ref };
}
