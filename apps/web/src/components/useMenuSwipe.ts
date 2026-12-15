import { useEffect, useRef } from "react";

function ownsGesture(target: EventTarget | null) {
  if (
    !(target instanceof Element) ||
    target.closest(
      "input, textarea, select, [contenteditable], [role=slider], [data-server-approval], canvas, video, iframe, pre",
    )
  )
    return true;
  if (document.getSelection()?.type === "Range") return true;
  for (let el: Element | null = target; el && el !== document.body; el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth && /auto|scroll/.test(getComputedStyle(el).overflowX))
      return true;
  }
  return false;
}

/** Only claim a deliberate horizontal gesture. Never turn off browser history gestures globally. */
export function useMenuSwipe(open: boolean, setOpen: (open: boolean) => void, enabled: boolean) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (open) node.showModal();
    else node.close();
    const desktop = window.matchMedia("(min-width: 48rem)");
    const resize = () => {
      if (desktop.matches) setOpen(false);
    };
    desktop.addEventListener("change", resize);
    return () => desktop.removeEventListener("change", resize);
  }, [open, setOpen]);

  useEffect(() => {
    if (!enabled) return;
    const desktop = window.matchMedia("(min-width: 48rem)");
    let start: Touch | undefined;
    let moving = false;
    function cancel() {
      start = undefined;
      moving = false;
    }
    function begin(e: TouchEvent) {
      cancel();
      const touch = e.touches[0];
      if (
        desktop.matches ||
        e.defaultPrevented ||
        e.touches.length !== 1 ||
        (!open && touch.clientX > 48)
      )
        return;
      if (
        !open &&
        document.querySelector(
          'dialog[open],[role="dialog"],[role="alertdialog"],[aria-modal="true"],[data-side-panel]',
        )
      )
        return;
      if (!ownsGesture(e.target)) start = touch;
    }
    const distance = (end: Touch) => (start ? (end.clientX - start.clientX) * (open ? -1 : 1) : 0);
    function move(e: TouchEvent) {
      if (!start) return;
      const touch = e.touches[0];
      if (
        e.touches.length !== 1 ||
        touch.identifier !== start.identifier ||
        !e.cancelable ||
        e.defaultPrevented
      )
        return cancel();
      const dx = distance(touch);
      const dy = Math.abs(touch.clientY - start.clientY);
      if (!moving && Math.max(Math.abs(dx), dy) < 9) return;
      if (dx < dy * 1.6 || dx <= 0) return cancel();
      moving = true;
      e.preventDefault();
    }
    function end(e: TouchEvent) {
      const touch = e.changedTouches[0];
      if (
        start &&
        moving &&
        !desktop.matches &&
        touch.identifier === start.identifier &&
        distance(touch) >= Math.max(54, 1.6 * Math.abs(touch.clientY - start.clientY))
      ) {
        if (e.cancelable) e.preventDefault();
        setOpen(!open);
      }
      cancel();
    }
    document.addEventListener("touchstart", begin, { passive: true });
    document.addEventListener("touchmove", move, { passive: false });
    document.addEventListener("touchend", end, { passive: false });
    document.addEventListener("touchcancel", cancel);
    return () => {
      document.removeEventListener("touchstart", begin);
      document.removeEventListener("touchmove", move);
      document.removeEventListener("touchend", end);
      document.removeEventListener("touchcancel", cancel);
    };
  }, [enabled, open, setOpen]);
  return dialog;
}
