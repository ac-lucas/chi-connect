import type { ComponentChildren } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';

/** A small outlined button in the card's colors (Show mine, Pause, Connect…). */
export function HoldUpButton({ fg, onClick, children }: { fg: string; onClick: () => void; children: ComponentChildren }) {
  return (
    <button type="button" class="findme-small" style={{ color: fg, borderColor: fg }} onClick={onClick}>
      {children}
    </button>
  );
}

/** The full-screen shell for anything you hold up to find someone: a drawing, its title and a short lead. */
export function HoldUpDialog({
  bg,
  fg,
  lead,
  srHint,
  title,
  titleSpoken,
  onClose,
  art,
  actions,
  children,
}: {
  bg: string;
  fg: string;
  /** Shown first, at the top, as big as the screen allows (the drawing). The words follow it. */
  art: ComponentChildren;
  /** The big words under the drawing; also the dialog's name. */
  title: ComponentChildren;
  /** What a screen reader says instead of `title`, when the two differ. */
  titleSpoken?: string;
  /** Small buttons shown in one row with Done. */
  actions?: ComponentChildren;
  lead: ComponentChildren;
  /** Read out to screen reader users only, after the lead (for example "You don't need to look: Mina will find you."). */
  srHint?: string;
  onClose: () => void;
  /** Anything shown under the title. */
  children?: ComponentChildren;
}) {
  const done = useRef<HTMLButtonElement>(null);
  const [opener] = useState(() => document.activeElement as HTMLElement | null);

  useEffect(() => {
    // A modal: the app behind it can't be reached while it's up. `inert` where supported, else hidden from
    // assistive technology (the Tab trap below keeps keyboard focus in either case).
    const app = document.getElementById('app');
    const canInert = !!app && typeof (app as { inert?: unknown }).inert === 'boolean';
    if (app) {
      if (canInert) app.inert = true;
      else app.setAttribute('aria-hidden', 'true');
    }
    done.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault(); // handled: the screen behind stays open
        onClose();
      }
      if (e.key === 'Tab') {
        // Keep focus inside the card: Tab and Shift+Tab go round its buttons.
        const box = done.current?.closest('.findme');
        const all = box ? Array.from(box.querySelectorAll<HTMLElement>('button:not([disabled])')) : [];
        if (!all.length) return;
        e.preventDefault();
        const at = all.indexOf(document.activeElement as HTMLElement);
        const next = e.shiftKey ? (at <= 0 ? all.length - 1 : at - 1) : at === -1 || at === all.length - 1 ? 0 : at + 1;
        all[next]!.focus();
      }
    };
    document.addEventListener('keydown', onKey);

    // Screen Wake Lock: support differs by browser (verify on devices). Released when the card closes, and
    // asked for again if the page comes back to the front while the card is still up.
    let lock: { release(): Promise<void> } | null = null;
    let open = true;
    const wake = async () => {
      try {
        const wl = (navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock;
        if (!wl || !open || document.visibilityState !== 'visible') return;
        const got = await wl.request('screen');
        if (!open) {
          void got.release().catch(() => {}); // the card closed while asking: let it go straight away
          return;
        }
        const previous = lock;
        lock = got;
        void previous?.release().catch(() => {}); // never hold two
      } catch {
        // Not allowed or not supported: the card still works, the screen may just dim.
      }
    };
    void wake();
    document.addEventListener('visibilitychange', wake);
    return () => {
      open = false;
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', wake);
      void lock?.release().catch(() => {});
      if (app) {
        if (canInert) app.inert = false;
        else app.removeAttribute('aria-hidden');
      }
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  // Rendered straight into <body>, outside #app, so making the app inert doesn't make the card inert too.
  return createPortal(
    <div class="findme art-first" role="dialog" aria-modal="true" aria-label={titleSpoken ?? (typeof title === 'string' ? title : undefined)} aria-labelledby={titleSpoken || typeof title === 'string' ? undefined : 'findme-word'} aria-describedby="findme-lead" style={{ background: bg, color: fg, '--findme-fg': fg }}>
      <button type="button" class="findme-close" aria-label="Close" style={{ color: fg, borderColor: fg }} onClick={onClose}>
        <span aria-hidden="true">✕</span>
      </button>
      {art}
      <h2 id="findme-word" class="findme-word doodle-title">
        {titleSpoken ? (
          <>
            <span aria-hidden="true">{title}</span>
            <span class="visually-hidden">{titleSpoken}</span>
          </>
        ) : (
          title
        )}
      </h2>
      {children}
      <p id="findme-lead" class="findme-lead">
        {lead}
        {/* Screen reader users often keep the display off (VoiceOver calls it Screen Curtain; other readers: verify).
            A card held up to be seen is no use then, so say so. */}
        <span class="visually-hidden">
          {srHint ? ` ${srHint}` : ''} If your screen is turned off, turn it on so others can see this.
        </span>
      </p>
      <div class="findme-actions">
        {actions}
        <button type="button" ref={done} class="findme-done" style={{ color: bg, background: fg }} onClick={onClose}>
          Done
        </button>
      </div>
      <p class="findme-brand" aria-hidden="true">Drawbridge</p>
    </div>,
    document.body,
  );
}
