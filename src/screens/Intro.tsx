// First-run intro: a few slides on what Drawbridge is, then make a profile or look around first. Shown once, the
// first time someone opens the app without a profile; it can be opened again from the You tab. It's a page, not a
// dialog: Skip, Back and Next are ordinary buttons, the left and right arrow keys and a swipe also move between
// slides, and each new slide's heading gets focus so screen readers read it.
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { CARD_COLORS } from '../schedule/colors';
import { pickedDoodle } from '../schedule/doodle';
import { DoodleReplay } from './DoodleCard';

/**
 * Custom art for each slide, served from public/intro/ (for example 'intro/1.png'). Null shows the placeholder
 * drawing. The art is decorative (the words say everything), so it has empty alt text.
 */
const ART: (string | null)[] = [null, null, null, null];

/** A placeholder drawing on a card color that draws itself in with the pencil, like the hold-up card. */
const swatch = (i: number, key: string, shape: string, size = 'lg') => {
  const c = CARD_COLORS[i % CARD_COLORS.length]!;
  return (
    <span class={`intro-swatch ${size}`} style={{ background: c.bg, color: c.fg }} aria-hidden="true">
      <DoodleReplay items={[{ doodle: pickedDoodle(key, shape), label: '' }]} fg={c.fg} bg={c.bg} />
    </span>
  );
};

const SLIDES: { title: string; body: ComponentChildren; placeholder: ComponentChildren }[] = [
  {
    title: 'Drawbridge',
    body: 'Meeting people at a conference, minus the networking part.',
    placeholder: swatch(5, 'bridge', 'sun'),
  },
  {
    title: 'Find each other by drawing',
    body: 'Every invite comes with a prompt, like “your shoes.” You both draw it. At the meetup, hold up their drawing and look for yours.',
    placeholder: (
      <span class="intro-pair">
        {swatch(3, 'sandwich', 'heart', 'sm')}
        {swatch(6, 'pierogi', 'star', 'sm')}
      </span>
    ),
  },
  {
    title: 'Plans around your energy',
    body: 'Say how social you feel each day. Lunch and breathers fit between your sessions, and invites wait while you recharge.',
    placeholder: (
      <span class="intro-energy" aria-hidden="true">
        <span>☾</span>
        <span>◐</span>
        <span>☀</span>
      </span>
    ),
  },
  {
    title: 'Low pressure, on purpose',
    body: 'Saying no tells nobody. There are no accounts, and your stuff stays on your phone.',
    placeholder: swatch(1, 'pickle', 'smile'),
  },
];

export function Intro({ hasProfile, onMakeProfile, onExplore }: { hasProfile: boolean; onMakeProfile: () => void; onExplore: () => void }) {
  const [at, setAt] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  const last = at === SLIDES.length - 1;
  const go = (i: number) => {
    if (i < 0 || i >= SLIDES.length) return;
    moved.current = true;
    setAt(i);
  };
  useEffect(() => {
    if (moved.current) heading.current?.focus(); // not on first open: the page's own focus handling does that
  }, [at]);

  const touch = useRef<number | null>(null);
  const slide = SLIDES[at]!;
  const art = ART[at];

  return (
    <section
      class="intro stack"
      aria-labelledby="intro-heading"
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') go(at + 1);
        if (e.key === 'ArrowLeft') go(at - 1);
      }}
      onTouchStart={(e) => (touch.current = e.touches[0]?.clientX ?? null)}
      onTouchEnd={(e) => {
        const x = e.changedTouches[0]?.clientX;
        if (touch.current === null || x === undefined) return;
        const dx = x - touch.current;
        touch.current = null;
        if (Math.abs(dx) > 50) go(dx < 0 ? at + 1 : at - 1);
      }}
    >
      {/* Kept in place (just hidden) on the last slide, so the art doesn't jump up. */}
      <div class="intro-skip" style={last ? { visibility: 'hidden' } : undefined}>
        <button type="button" class="button quiet" onClick={onExplore} tabIndex={last ? -1 : undefined} aria-hidden={last ? 'true' : undefined}>
          Skip
        </button>
      </div>

      <div class="intro-art" key={at}>
        {art ? <img src={art} alt="" /> : slide.placeholder}
      </div>

      <div class="intro-words">
        <p class="intro-step">
          {at + 1} of {SLIDES.length}
        </p>
        <h2 id="intro-heading" ref={heading} tabIndex={-1}>
          {slide.title}
        </h2>
        <p class="intro-body">{slide.body}</p>
        {last && !hasProfile && <p class="hint">Three made-up people, marked “(demo),” are already here so you can try it on your own.</p>}
      </div>

      <div class="intro-dots" aria-hidden="true">
        {SLIDES.map((_, i) => (
          <span key={i} class={i === at ? 'on' : ''} />
        ))}
      </div>

      <div class="actions intro-actions">
        {last ? (
          hasProfile ? (
            <button type="button" class="button" onClick={onExplore}>
              Done
            </button>
          ) : (
            <>
              <button type="button" class="button" onClick={onMakeProfile}>
                Make my profile
              </button>
              <button type="button" class="button secondary" onClick={onExplore}>
                Look around first
              </button>
            </>
          )
        ) : (
          <button type="button" class="button" onClick={() => go(at + 1)}>
            Next
          </button>
        )}
        {at > 0 && (
          <button type="button" class="button quiet" onClick={() => go(at - 1)}>
            Back
          </button>
        )}
      </div>
    </section>
  );
}
