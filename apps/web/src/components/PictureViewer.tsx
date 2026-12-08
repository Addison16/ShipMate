import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cx, focusRing } from "./ui.js";

export type ViewerPicture = { src: string; name: string };

/** How far (px) a downward swipe must travel before the picture closes. */
const SWIPE_CLOSE = 90;

/**
 * A picture shown full screen, inside the app. It replaces opening the raw file in a new tab:
 * an iPhone home-screen app has no back button, so that left people stuck on the picture.
 * Close with the ✕ button (kept clear of the notch), a tap on the dark area around the picture,
 * a swipe down, or Escape. With several pictures, swipe sideways or use the arrows.
 */
export function PictureViewer({
  pictures,
  start = 0,
  onClose,
}: {
  pictures: ViewerPicture[];
  start?: number;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(start);
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const from = useRef<{ x: number; y: number; id: number } | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const count = pictures.length;
  const pic = pictures[Math.min(index, count - 1)];

  const go = (step: number) => setIndex((i) => (i + step + count) % count);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    closeRef.current?.focus({ preventScroll: true });
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = overflow;
      before?.focus?.({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Tab") {
        // Keep focus on the viewer's own buttons while it is open.
        const buttons = Array.from(
          dialogRef.current?.querySelectorAll<HTMLElement>("button:not([tabindex='-1'])") ?? [],
        );
        if (!buttons.length) return;
        const at = buttons.indexOf(document.activeElement as HTMLElement);
        const next = e.shiftKey
          ? at <= 0
            ? buttons.length - 1
            : at - 1
          : at === -1 || at === buttons.length - 1
            ? 0
            : at + 1;
        e.preventDefault();
        buttons[next]?.focus();
      } else if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      } else if (count > 1 && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
        const step = e.key === "ArrowRight" ? 1 : -1;
        setIndex((i) => (i + step + count) % count);
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose, count]);

  if (!pic) return null;

  const onPointerDown = (e: React.PointerEvent) => {
    // One finger only, so pinch-to-zoom keeps working.
    if (from.current) {
      from.current = null;
      setDrag(null);
      return;
    }
    from.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const f = from.current;
    if (!f || f.id !== e.pointerId) return;
    setDrag({ x: e.clientX - f.x, y: e.clientY - f.y });
  };
  const onPointerEnd = (e: React.PointerEvent) => {
    const f = from.current;
    from.current = null;
    if (!f || f.id !== e.pointerId) return;
    const dx = e.clientX - f.x;
    const dy = e.clientY - f.y;
    setDrag(null);
    if (dy > SWIPE_CLOSE && dy > Math.abs(dx)) onClose();
    else if (count > 1 && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) go(dx < 0 ? 1 : -1);
  };

  const pullDown = drag && drag.y > 0 && drag.y > Math.abs(drag.x) ? drag.y : 0;
  const fade = Math.max(0.35, 1 - pullDown / 400);

  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={pic.name || "Picture"}
      className="fixed inset-0 z-[70] flex touch-pinch-zoom select-none items-center justify-center"
      style={{ backgroundColor: `rgb(2 6 23 / ${0.94 * fade})` }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={() => {
        from.current = null;
        setDrag(null);
      }}
    >
      {/* The dark area around the picture: a tap there closes. */}
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        onClick={onClose}
        className="absolute inset-0 cursor-default"
      />
      <img
        key={pic.src}
        src={pic.src}
        alt={pic.name}
        draggable={false}
        className={cx(
          "relative max-w-[calc(100vw-1.5rem)] rounded-lg object-contain shadow-2xl",
          !drag && "transition-transform duration-200",
        )}
        style={{
          maxHeight: "calc(100dvh - env(safe-area-inset-top, 0px) - var(--safe-bottom) - 8rem)",
          transform: pullDown
            ? `translateY(${pullDown}px) scale(${1 - pullDown / 1600})`
            : undefined,
        }}
      />

      <button
        ref={closeRef}
        type="button"
        onClick={onClose}
        aria-label="Close picture"
        className={cx(
          "absolute flex size-11 items-center justify-center rounded-full bg-white/15 text-white backdrop-blur hover:bg-white/25",
          focusRing,
        )}
        style={{
          top: "calc(env(safe-area-inset-top, 0px) + 0.75rem)",
          right: "calc(env(safe-area-inset-right, 0px) + 0.75rem)",
        }}
      >
        <svg
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>

      <div
        className="pointer-events-none absolute inset-x-0 flex items-center justify-center gap-3 px-4"
        style={{ bottom: "calc(var(--safe-bottom) + 1rem)" }}
      >
        {count > 1 && (
          <button
            type="button"
            onClick={() => go(-1)}
            aria-label="Previous picture"
            className={cx(
              "pointer-events-auto flex size-11 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25",
              focusRing,
            )}
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M15 5l-7 7 7 7" />
            </svg>
          </button>
        )}
        {count > 1 && (
          <span className="rounded-full bg-white/15 px-3 py-1.5 text-sm font-medium text-white">
            {index + 1} of {count}
          </span>
        )}
        {count > 1 && (
          <button
            type="button"
            onClick={() => go(1)}
            aria-label="Next picture"
            className={cx(
              "pointer-events-auto flex size-11 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25",
              focusRing,
            )}
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M9 5l7 7-7 7" />
            </svg>
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}
