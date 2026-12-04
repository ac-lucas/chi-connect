// Meetup doodles (F27): draw to a prompt, hold up the other person's doodle, look for your own.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Connection, Invite } from '../model/types';
import {
  countPoints,
  doodleColor,
  doodleOr,
  doodlePath,
  DOODLE_LIMITS,
  drawingOf,
  encodeDoodle,
  isPromptKey,
  makeForMe,
  pickedName,
  PROMPTS,
  thin,
  type Doodle,
  type Point,
} from '../schedule/doodle';
import { HoldUpButton, HoldUpDialog } from './HoldUpDialog';
import { announce } from '../ui/announce';

const STROKE = 9;
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * A square viewBox around the drawing itself (plus a little room for the line), so it fills its card instead of
 * sitting in a corner of the 256-square canvas. Small drawings are scaled up only so far (a dot stays a dot).
 */
export function fitBox(d: Doodle): string {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const stroke of d) for (const [x, y] of stroke) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  if (!Number.isFinite(x0)) return '-12 -12 280 280';
  const size = Math.max(x1 - x0, y1 - y0, 96);
  const pad = Math.max(size * 0.08, STROKE);
  const side = size + pad * 2;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  return `${(cx - side / 2).toFixed(1)} ${(cy - side / 2).toFixed(1)} ${side.toFixed(1)} ${side.toFixed(1)}`;
}

export const promptText = (key: string | undefined) => (isPromptKey(key) ? PROMPTS[key] : 'anything at all');
/** The prompt's words, or nothing for an invite without one (so a label doesn't say "anything at all"). */
export const promptOf = (key: string | undefined) => (isPromptKey(key) ? PROMPTS[key] : undefined);

/** A still doodle. */
export function DoodleGraphic({ doodle, size, label }: { doodle: Doodle; size?: string; label?: string }) {
  return (
    <svg
      class="doodle-graphic"
      viewBox={fitBox(doodle)}
      style={size ? { width: size, height: size } : undefined}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : 'true'}
    >
      <path d={doodlePath(doodle)} fill="none" stroke="currentColor" stroke-width={STROKE} stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  );
}

/**
 * The drawing you hold up at the meetup: the sender's if you were invited, the first yes's if you sent it, your
 * own while nobody has said yes yet.
 */
export function heldDoodleOf(inv: Invite): Doodle {
  if (!inv.outgoing) return doodleOr(inv.doodle, inv.id);
  const first = inv.acceptedIds[0];
  return first ? doodleOr(inv.guestDoodles?.[first], `${inv.id}:${first}`) : myDoodleOf(inv);
}

/** "Hold up their drawing", with that drawing small inside the button, on its meetup color. */
export function HoldUpThumbButton({ inv, label, ariaLabel, big, onClick }: { inv: Invite; label: string; ariaLabel?: string; big?: boolean; onClick: () => void }) {
  const c = doodleColor(inv.id);
  return (
    <button type="button" class={`button holdup-btn${big ? ' big' : ''}`} data-shape-for={inv.id} aria-label={ariaLabel} onClick={onClick}>
      <span class="shape-thumb" style={{ background: c.bg, color: c.fg }} aria-hidden="true">
        <DoodleGraphic doodle={heldDoodleOf(inv)} size="1.75rem" />
      </span>
      <span>{label}</span>
    </button>
  );
}

/** The doodle you look for at the meetup: your own. */
export function myDoodleOf(inv: Invite): Doodle {
  return inv.outgoing ? doodleOr(inv.doodle, inv.id) : doodleOr(inv.myDoodle, `${inv.id}:me`);
}

/**
 * Drawing pad: finger, pen or mouse. People who can't or don't want to draw use "Make one for me" or skip (a
 * generated doodle is sent for them). Reports the encoded doodle, or null while it's empty.
 */
export function DoodlePad({ prompt, onChange }: { prompt: string; onChange: (encoded: string | null) => void }) {
  const [strokes, setStrokes] = useState<Point[][]>([]);
  const [live, setLive] = useState<Point[] | null>(null);
  const pad = useRef<SVGSVGElement>(null);
  const current = useRef<Point[] | null>(null);
  const full = countPoints(strokes) >= DOODLE_LIMITS.points || strokes.length >= DOODLE_LIMITS.strokes;

  const commit = (next: Point[][]) => {
    setStrokes(next);
    onChange(next.length ? encodeDoodle(next) : null);
  };
  // What was on the pad before "Make one for me": Undo brings it back instead of picking the made one apart.
  const beforePick = useRef<Point[][]>([]);

  const at = (e: PointerEvent): Point => {
    const r = pad.current!.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * 255;
    const y = ((e.clientY - r.top) / r.height) * 255;
    return [Math.max(0, Math.min(255, Math.round(x))), Math.max(0, Math.min(255, Math.round(y)))];
  };

  // A picked drawing is the whole answer: drawing over it would turn it into something nobody can recognize.
  const picked = useMemo(() => pickedName(strokes), [strokes]);
  const down = (e: PointerEvent) => {
    if (full || picked || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    pad.current?.setPointerCapture?.(e.pointerId);
    current.current = [at(e)];
    setLive(current.current);
  };
  const move = (e: PointerEvent) => {
    if (!current.current) return;
    const room = DOODLE_LIMITS.points - countPoints(strokes) - current.current.length;
    if (room <= 0 || current.current.length >= DOODLE_LIMITS.strokePoints) return;
    const p = at(e);
    const last = current.current[current.current.length - 1]!;
    if (Math.hypot(p[0] - last[0], p[1] - last[1]) < 2) return;
    current.current = [...current.current, p];
    setLive(current.current);
  };
  const up = () => {
    const s = current.current;
    current.current = null;
    setLive(null);
    if (!s) return;
    const kept = thin(s, 3).slice(0, DOODLE_LIMITS.strokePoints);
    const room = DOODLE_LIMITS.points - countPoints(strokes);
    if (kept.length && room > 0) commit([...strokes, kept.slice(0, room)]);
  };

  const shown = live ? [...strokes, live] : strokes;
  const empty = shown.length === 0;
  return (
    <div class="doodle-pad-wrap stack">
      <p class="doodle-prompt" id="doodle-prompt">
        Draw <strong>{prompt}</strong>. Rough is perfect.
      </p>
      <svg
        ref={pad}
        class="doodle-pad"
        viewBox="-12 -12 280 280"
        role="img"
        aria-label={
          empty
            ? 'Drawing space, empty. Draw with a finger, pen or mouse, or use Make one for me, below.'
            : picked
              ? `Picked for you: ${picked}`
              : `Your drawing, ${strokes.length} ${strokes.length === 1 ? 'line' : 'lines'}`
        }
        aria-describedby="doodle-prompt"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        {empty && (
          <text x="128" y="136" text-anchor="middle" class="doodle-pad-hint" aria-hidden="true">
            Draw here
          </text>
        )}
        <path d={doodlePath(shown)} fill="none" stroke="currentColor" stroke-width={STROKE} stroke-linecap="round" stroke-linejoin="round" />
      </svg>
      {full && <p class="hint">That’s as much as fits. Undo a line to keep going.</p>}
      {picked && (
        <p class="hint" role="status">
          Picked for you: {picked}. Clear it to draw your own.
        </p>
      )}
      {/* Undo and Clear appear with the first line; their space is kept, so nothing below jumps. */}
      <div class="actions pad-actions">
        <button
          type="button"
          class="button quiet"
          hidden={!strokes.length}
          onClick={() => {
            if (!picked) return commit(strokes.slice(0, -1));
            const back = beforePick.current;
            beforePick.current = [];
            commit(back);
            if (back.length) announce('Your drawing is back.');
          }}
        >
          Undo
        </button>
        <button type="button" class="button quiet" hidden={!strokes.length} onClick={() => ((beforePick.current = []), commit([]))}>
          Clear
        </button>
        <button
          type="button"
          class="button quiet"
          onClick={() => {
            if (!picked) beforePick.current = strokes;
            commit(makeForMe().map((s) => [...s]));
          }}
        >
          Make one for me
        </button>
      </div>
    </div>
  );
}

/** Pencil, drawn with its tip at (0, 0), pointing down-left like it's mid-stroke. */
function Pencil({ at, fg, bg }: { at: Point; fg: string; bg: string }) {
  return (
    <g transform={`translate(${at[0]} ${at[1]}) rotate(-40)`} aria-hidden="true">
      <path d="M0 0 L-7 -18 L7 -18 Z" fill={fg} />
      <rect x="-7" y="-78" width="14" height="60" rx="2" fill={bg} stroke={fg} stroke-width="4" />
      <rect x="-7" y="-92" width="14" height="14" rx="3" fill={fg} />
    </g>
  );
}

const DRAW_MS = { min: 1200, max: 2600, perUnit: 2.2 };
const HOLD_MS = 3000;
const ERASE_MS = 450;
const STILL_MS = 6000;

/**
 * Draws each doodle the way it was drawn, stroke by stroke, with a pencil; holds it; erases; moves to the next.
 * One doodle is drawn once and stays. With reduced motion there is no drawing or pencil: doodles swap in place.
 * Anything that moves by itself has Pause (WCAG 2.2.2), and Next for more than one. `label` is read out (it may
 * name the person); `shown`, if given, is what the room sees under it instead.
 */
export function DoodleReplay({ items, fg, bg }: { items: { doodle: Doodle; label: string }[]; fg: string; bg: string }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [tip, setTip] = useState<Point | null>(null);
  const [fade, setFade] = useState(false);
  const paths = useRef<(SVGPathElement | null)[]>([]);
  const still = useMemo(reducedMotion, []);
  const many = items.length > 1;
  const item = items[index % items.length]!;

  useEffect(() => {
    let raf = 0;
    const timers: number[] = [];
    const els = paths.current.slice(0, item.doodle.length).filter((p): p is SVGPathElement => !!p);
    const show = (all: boolean) => {
      for (const p of els) {
        p.style.strokeDasharray = '';
        p.style.strokeDashoffset = '';
        p.style.visibility = all ? 'visible' : 'hidden';
      }
    };
    const next = () => setIndex((i) => (i + 1) % items.length);
    setFade(false);
    const canMeasure = els.every((p) => typeof p.getTotalLength === 'function');
    if (still || paused || !canMeasure) {
      show(true);
      setTip(null);
      if (many && !paused) timers.push(window.setTimeout(next, STILL_MS));
      return () => timers.forEach(clearTimeout);
    }
    const lengths = els.map((p) => Math.max(0.01, p.getTotalLength()));
    const total = lengths.reduce((a, b) => a + b, 0);
    const duration = Math.max(DRAW_MS.min, Math.min(DRAW_MS.max, total * DRAW_MS.perUnit));
    els.forEach((p, i) => {
      p.style.visibility = 'visible';
      p.style.strokeDasharray = `${lengths[i]} ${lengths[i]}`;
      p.style.strokeDashoffset = `${lengths[i]}`;
    });
    const t0 = performance.now();
    const frame = (t: number) => {
      let drawn = Math.min(1, (t - t0) / duration) * total;
      let pt: Point | null = null;
      els.forEach((p, i) => {
        const len = lengths[i]!;
        const part = Math.max(0, Math.min(len, drawn));
        p.style.strokeDashoffset = `${len - part}`;
        if (part > 0 && part < len) {
          const q = p.getPointAtLength(part);
          pt = [q.x, q.y];
        }
        drawn -= len;
      });
      setTip(pt);
      if (t - t0 < duration) raf = requestAnimationFrame(frame);
      else {
        setTip(null);
        if (many) {
          timers.push(window.setTimeout(() => setFade(true), HOLD_MS));
          timers.push(window.setTimeout(next, HOLD_MS + ERASE_MS));
        }
      }
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      timers.forEach(clearTimeout);
    };
  }, [index, paused, items.length]);

  return (
    <div class="doodle-replay">
      <svg class={`doodle-graphic${fade ? ' erasing' : ''}`} viewBox={fitBox(item.doodle)} role="img" aria-label={item.label}>
        {item.doodle.map((s, i) => (
          <path
            key={`${index}-${i}`}
            ref={(el) => {
              paths.current[i] = el;
            }}
            d={doodlePath([s])}
            fill="none"
            stroke="currentColor"
            stroke-width={STROKE}
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        ))}
        {tip && <Pencil at={tip} fg={fg} bg={bg} />}
      </svg>
      {many && (
        <p class="doodle-count" aria-hidden="true">
          {(index % items.length) + 1} of {items.length}
        </p>
      )}
      {(many || !still) && (
        <div class="actions doodle-controls">
          {many && (
            <HoldUpButton fg={fg} onClick={() => setPaused((p) => !p)}>
              {paused ? 'Play' : 'Pause'}
            </HoldUpButton>
          )}
          {many && (
            <HoldUpButton fg={fg} onClick={() => setIndex((i) => (i + 1) % items.length)}>
              Next
            </HoldUpButton>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Full screen at a meetup. Guests hold up the sender's doodle; the sender holds up each guest's doodle in turn.
 * Everyone looks for their own. The drawing takes the screen; one line under it says whose it is and shows yours
 * small. "Show mine instead" swaps to your own (the others saw it on the invite).
 */
export function MeetupDoodleView({ invite, people, onClose }: { invite: Invite; people: Connection[]; onClose: () => void }) {
  const [mine, setMine] = useState(false);
  const c = doodleColor(invite.id);
  const own = myDoodleOf(invite);
  const nameOf = (id: string) => people.find((p) => p.id === id)?.profile.displayName ?? 'Someone';

  // The room can see this screen, so it never shows names: just the prompt. Screen readers still hear whose it is.
  const prompt = promptOf(invite.prompt);
  const shown = prompt ? `“${prompt}”` : 'Their drawing';
  // A picked drawing (they skipped drawing) says what it is, so it doesn't look like a wrong answer to the prompt.
  const item = (doodle: Doodle, name: string) => {
    const p = pickedName(doodle);
    return { doodle, label: p ? `${drawingOf(name, prompt)}: Drawbridge picked ${p}` : drawingOf(name, prompt) };
  };
  const theirs: { doodle: Doodle; label: string }[] = invite.outgoing
    ? invite.acceptedIds.map((id) => item(doodleOr(invite.guestDoodles?.[id], `${invite.id}:${id}`), nameOf(id)))
    : [item(doodleOr(invite.doodle, invite.id), invite.senderName)];
  // Sent, but nobody has said yes yet: show your own drawing (they saw it on the invite).
  const waiting = invite.outgoing && theirs.length === 0;
  const showMine = mine || waiting;
  const items = showMine ? [{ doodle: own, label: prompt ? `Your drawing for “${prompt}”` : 'Your drawing' }] : theirs;
  const title = shown;
  const titleSpoken = showMine ? items[0]!.label : theirs.length === 1 ? theirs[0]!.label : 'Their drawings';
  const holder = theirs.length > 1 ? 'They’re all' : 'They’re';
  const lead = showMine ? (
    waiting ? 'No yeses yet. They saw this on the invite.' : invite.outgoing ? 'They saw this on the invite.' : 'They got this with your yes.'
  ) : (
    <>
      {holder} holding up yours
      <DoodleGraphic doodle={own} size="2.25rem" />
    </>
  );
  // Whoever can see does the finding: the person holding this up never has to look for anything.
  const srHint = !invite.outgoing && !showMine ? `You don’t need to look: ${invite.senderName} will find you.` : 'You don’t need to look: they’ll find you.';

  return (
    <HoldUpDialog
      bg={c.bg}
      fg={c.fg}
      lead={lead}
      srHint={srHint}
      onClose={onClose}
      art={<div class="flip-in" key={showMine ? 'mine' : 'theirs'}><DoodleReplay items={items} fg={c.fg} bg={c.bg} /></div>}
      title={title}
      titleSpoken={titleSpoken}
      actions={
        !waiting && (
          <HoldUpButton fg={c.fg} onClick={() => setMine((m) => !m)}>
            {mine ? 'Show theirs' : 'Show mine instead'}
          </HoldUpButton>
        )
      }
    />
  );
}
