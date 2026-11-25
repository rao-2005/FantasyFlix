/**
 * Escape closes the topmost open layer, one layer per press.
 *
 * Every menu, picker and dialog registers itself here while it is open. They form a stack, so
 * a dropdown inside a modal closes first and a second Escape closes the modal itself, instead
 * of one keypress tearing down everything at once. A single window listener serves all of them.
 *
 * The player has its own Escape handling (it also has to stop the key reaching the fullscreen
 * and transport shortcuts), and runs in the capture phase, so it never reaches this listener.
 */
import { useEffect, useRef } from 'react';

interface Layer {
  id: number;
  close: () => void;
}

const stack: Layer[] = [];
let nextId = 1;
let listening = false;

function onKeyDown(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || e.defaultPrevented) return;
  const top = stack[stack.length - 1];
  if (!top) return;
  e.preventDefault();
  top.close();
}

function ensureListener(): void {
  if (listening || typeof window === 'undefined') return;
  window.addEventListener('keydown', onKeyDown);
  listening = true;
}

/**
 * @param open   whether the menu/dialog is currently showing
 * @param onClose called when Escape should close it
 */
export function useEscapeClose(open: boolean, onClose: () => void): void {
  // Always call the latest handler without re-registering (and so re-ordering) the layer.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    ensureListener();
    const layer: Layer = { id: nextId++, close: () => closeRef.current() };
    stack.push(layer);
    return () => {
      const i = stack.findIndex(l => l.id === layer.id);
      if (i >= 0) stack.splice(i, 1);
    };
  }, [open]);
}
