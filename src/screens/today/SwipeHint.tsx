// A one-time explainer for swiping day cards (touch screens only, where swiping exists). The card it's about stays
// lit and gently slides to show the idea; everything else dims. One tap anywhere, the ✕, or Escape closes it.
import { createPortal } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';

export function SwipeHint({ onClose }: { onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  const [top, setTop] = useState<number | null>(null);
  useEffect(() => {
    const row = document.querySelector<HTMLElement>('.day-row.coach-target');
    if (!row) return onClose();
    row.scrollIntoView({ block: 'center' });
    // Under the card if there's room on screen, else above it. In page coordinates, so it moves with the card.
    const place = () => {
      const r = row.getBoundingClientRect();
      const below = r.bottom + 12;
      setTop((below + 140 < innerHeight ? below : Math.max(12, r.top - 152)) + scrollY);
    };
    const t = setTimeout(place, 60); // after the scroll settles
    close.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(t);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  return createPortal(
    <>
      {/* Catches the one tap that closes it (on the card too: the card is lit, not live, while this is up). */}
      <div class="coach-catcher" aria-hidden="true" onClick={onClose} />
      <div class="coach-bubble" role="dialog" aria-labelledby="coach-title" style={{ top: top ?? -9999 }} onClick={onClose}>
        <button type="button" class="close-x coach-x" ref={close} aria-label="Close tip" onClick={onClose}>
          <span aria-hidden="true">✕</span>
        </button>
        <p id="coach-title" class="coach-title">Shortcut: swipe a card</p>
        <p>Right to invite, left to remove or skip. The buttons on each card do the same.</p>
      </div>
    </>,
    document.body,
  );
}
