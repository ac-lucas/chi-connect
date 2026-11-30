import { useEffect, useRef, useState } from 'preact/hooks';

/**
 * The ✕ at the top of a screen opened from the tabs, so leaving never means scrolling to the bottom.
 * Phone and browser Back do the same (see App). It sits in a slim bar of its own that sticks to the top while a
 * long screen scrolls, so it never covers a heading; the bar gets an edge only once something scrolls under it.
 */
export function CloseButton({ onClick, label = 'Close' }: { onClick: () => void; label?: string }) {
  const sentinel = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setScrolled(!e!.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <>
      <div ref={sentinel} class="topbar-sentinel" aria-hidden="true" />
      <div class={`topbar${scrolled ? ' scrolled' : ''}`}>
        <button type="button" class="close-x" aria-label={label} onClick={onClick}>
          <span aria-hidden="true">✕</span>
        </button>
      </div>
    </>
  );
}
