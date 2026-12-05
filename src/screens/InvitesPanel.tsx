import { useEffect, useRef, useState } from 'preact/hooks';
import { DemoText } from '../ui/DemoText';
import type { Connection, Invite, ScheduleItem } from '../model/types';
import { clockTime, dayLabel, overlaps, startOfDay, timeRange, timeRangeSpoken } from '../program/program';
import { describeSpot } from '../schedule/spot';
import { acceptInvite, declineInvite, KIND_INFO, simulateIncoming } from '../schedule/invites';
import type { Transport } from '../relay/transport';
import type { PlannedBreak } from '../schedule/breaks';
import { announce } from '../ui/announce';
import { keepingFocus } from '../ui/focus';
import { DoodleGraphic, DoodlePad, promptOf, promptText } from './DoodleCard';
import { doodleColor, doodleOr, drawingOf, rememberPrompt } from '../schedule/doodle';
import { getSetting, setSetting } from '../storage/db';

interface Props {
  invites: Invite[];
  items: ScheduleItem[];
  relay: Transport | null;
  /** Set during a Recharge block: new invites wait until it ends. */
  heldUntil: number | null;
  /** Paused on the You tab: invites wait until it's turned off. */
  paused?: boolean;
  /** After a yes: show the day the meetup is on. */
  onAccepted?: (start: number) => void;
  /** No profile yet: saying yes opens setup first, then comes back here to draw (see `resumeYes`). */
  needsProfile?: boolean;
  onYesNeedsProfile?: (inviteId: string) => void;
  /** Back from setup: open the drawing for this invite. */
  resumeYes?: string | null;
  onResumed?: () => void;
}

const clock = clockTime;

/** Incoming invites with Yes and No thanks. Answering no tells nobody. */
export function InvitesPanel({ invites, items, relay, heldUntil, paused, onAccepted, needsProfile, onYesNeedsProfile, resumeYes, onResumed }: Props) {
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** Saying yes is two steps: draw yours (or skip), then send. */
  const [drawingFor, setDrawingFor] = useState<string | null>(null);
  function startYes(i: Invite) {
    setDrawingFor(i.id);
    setMyDoodle(null);
    announce(`Draw ${promptText(i.prompt)} above, or skip drawing.`);
  }
  useEffect(() => {
    const i = resumeYes ? invites.find((x) => x.id === resumeYes) : undefined;
    if (!i) return;
    startYes(i);
    onResumed?.();
    setTimeout(() => document.getElementById(`inv-${i.id}`)?.scrollIntoView({ block: 'center' }), 50);
  }, [resumeYes, invites.length]);
  const [myDoodle, setMyDoodle] = useState<string | null>(null);
  useEffect(() => {
    // The Yes button is swapped for the send button: keep focus there, not lost on the page.
    if (drawingFor) document.getElementById(`yes-${drawingFor}`)?.focus();
  }, [drawingFor]);

  if (paused && invites.length) {
    return (
      <p class="card hint" role="status">
        {invites.length === 1 ? 'An invite is' : `${invites.length} invites are`} waiting. Turn off Pause on the You tab to see{' '}
        {invites.length === 1 ? 'it' : 'them'}.
      </p>
    );
  }
  if (heldUntil !== null && invites.length) {
    // Only what's still on after the break counts as waiting; anything over by then is just said once, quietly.
    const waiting = invites.filter((i) => i.end > heldUntil).length;
    const missed = invites.length - waiting;
    return (
      <p class="card hint" role="status">
        {waiting > 0 && <>{waiting === 1 ? 'Something is' : `${waiting} things are`} waiting for you after {clock(heldUntil)}. </>}
        {missed > 0 && <>{missed === 1 ? 'One invite was' : `${missed} invites were`} during your break, so {missed === 1 ? 'it’s' : 'they’re'} already over by then.</>}
      </p>
    );
  }

  async function yes(i: Invite) {
    setBusy(i.id);
    setProblem(null);
    try {
      await acceptInvite(relay, i, myDoodle ?? undefined);
      // Remember the prompt they drew, so their own invites prefer others (this phone only; a failure here is harmless).
      void getSetting('usedPrompts')
        .then((u) => setSetting('usedPrompts', rememberPrompt(u ?? [], i.prompt)))
        .catch(() => {});
      setDrawingFor(null);
      setMyDoodle(null);
      // The yes moment: both drawings side by side and where to be, in place of the invite that just went.
      setJustYes({ id: i.id, theirs: i.doodle, mine: myDoodle, line: `You’re in. ${dayLabel(i.start, 'long') === dayLabel(Date.now(), 'long') ? '' : `${dayLabel(i.start, 'long')}, `}${clock(i.start)}${i.place ? `, ${i.place}` : ''}.` });
      if (typeof navigator.vibrate === 'function') navigator.vibrate(12); // a small tap where supported (verify per device)
      onAccepted?.(i.start);
      announce(`Added to ${dayLabel(i.start, 'long')}: ${KIND_INFO[i.kind].label} with ${i.senderName}, ${timeRangeSpoken(i.start, i.end)}${i.place ? `, ${i.place}` : ''}.`);
    } catch {
      const msg = 'That didn’t go through. You might be offline. Try again in a moment.';
      setProblem(msg); // shown in a role=alert, which is read out: don't announce it twice
    } finally {
      setBusy(null);
    }
  }

  const [justYes, setJustYes] = useState<{ id: string; theirs?: string; mine: string | null; line: string } | null>(null);
  const yesCard = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (justYes) yesCard.current?.focus();
  }, [justYes?.id]);
  // "You're in" goes once that meetup has left the day (left, called off, or over), after it first showed up there.
  const yesSeen = useRef(false);
  const yesInDay = !!justYes && items.some((i) => i.type === 'invite' && i.inviteId === justYes.id);
  useEffect(() => {
    if (!justYes) return void (yesSeen.current = false);
    if (yesInDay) yesSeen.current = true;
    else if (yesSeen.current) setJustYes(null);
  }, [justYes?.id, yesInDay]);

  async function no(i: Invite) {
    await declineInvite(i);
    announce('Removed. Nobody is told.');
  }


  return (
    <section class="stack" aria-labelledby={invites.length > 0 ? 'invites-heading' : undefined} aria-label={invites.length > 0 ? undefined : 'Invites'}>
      {justYes && (
        <div class="card yes-card" ref={yesCard} tabIndex={-1} role="status">
          <span class="yes-pair" aria-hidden="true">
            <span class="intro-swatch" style={{ background: doodleColor(justYes.id).bg, color: doodleColor(justYes.id).fg }}>
              <DoodleGraphic doodle={doodleOr(justYes.theirs, justYes.id)} size="4rem" />
            </span>
            {justYes.mine && (
              <span class="intro-swatch" style={{ background: doodleColor(justYes.id).bg, color: doodleColor(justYes.id).fg }}>
                <DoodleGraphic doodle={doodleOr(justYes.mine, `${justYes.id}:me`)} size="4rem" />
              </span>
            )}
          </span>
          <p class="yes-line">{justYes.line}</p>
          <button type="button" class="button quiet" onClick={() => setJustYes(null)}>
            Got it
          </button>
        </div>
      )}
      {invites.length > 0 && <h3 id="invites-heading" class="section-label">Invites ({invites.length})</h3>}
      {invites.map((i) => {
        // Anything already in the day at that time: a session, another meetup, or time you protected.
        const clash = items.find((s) => (s.type === 'session' || s.type === 'invite' || s.type === 'protected') && s.inviteId !== i.id && overlaps(s, i));
        const spot = describeSpot(i.meetingSpot);
        // Buttons start with their visible word, then say which invite, so a list of buttons tells them apart.
        const which = `${KIND_INFO[i.kind].label} with ${i.senderName}`;
        return (
          <article key={i.id} data-row class="card stack invite" aria-labelledby={`inv-${i.id}`}>
            <div>
              <h4 id={`inv-${i.id}`} class="invite-title">
                <span class="invite-glyph" aria-hidden="true" role="presentation">{KIND_INFO[i.kind].glyph} </span>
                {KIND_INFO[i.kind].label} with <DemoText text={i.senderName} />
              </h4>
              <p class="day-time">
                {/* Always say which day: an invite can be for a day other than the one you're looking at. */}
                {startOfDay(i.start) === startOfDay(Date.now()) ? 'Today' : dayLabel(i.start, 'long')},{' '}
                <span aria-hidden="true">{timeRange(i.start, i.end)}</span>
                <span class="visually-hidden">{timeRangeSpoken(i.start, i.end)}</span>
              </p>
            </div>
            <p>{KIND_INFO[i.kind].line({ sessionTitle: i.sessionTitle, place: i.place })}</p>
            {i.place && i.kind !== 'meal' && <p>Where: {i.place}</p>}
            {spot && <p>Spot: {spot}</p>}
            {i.note && <p class="invite-note">“{i.note}”</p>}
            {/* Their drawing, small: just a preview. It's held up later, so no words about it here. */}
            <div class="doodle-invite">
              <span class="doodle-swatch" style={{ background: doodleColor(i.id).bg, color: doodleColor(i.id).fg }}>
                <DoodleGraphic doodle={doodleOr(i.doodle, i.id)} size="4.5rem" label={drawingOf(i.senderName, promptOf(i.prompt))} />
              </span>
            </div>
            {clash && <p class="hint">Heads-up: overlaps {clash.type === 'protected' ? `your ${clash.title} time` : clash.title}.</p>}
            {drawingFor === i.id && <DoodlePad prompt={promptText(i.prompt)} onChange={setMyDoodle} />}
            <div class={`actions${drawingFor === i.id ? " stacked" : ""}`}>
              {drawingFor === i.id ? (
                <button type="button" id={`yes-${i.id}`} class="button" disabled={busy === i.id} aria-describedby={`inv-${i.id}`} onClick={() => void keepingFocus(() => yes(i))}>
                  {myDoodle ? 'Send my yes' : 'Skip drawing, say yes'}
                </button>
              ) : (
                <button
                  type="button"
                  class="button"
                  aria-label={`Yes, ${which}`}
                  onClick={() => {
                    if (needsProfile && onYesNeedsProfile) return onYesNeedsProfile(i.id);
                    startYes(i);
                  }}
                >
                  Yes
                </button>
              )}
              <button type="button" class="button secondary" aria-label={`No thanks, ${which}`} onClick={() => void keepingFocus(() => no(i))}>
                No thanks
              </button>
            </div>
          </article>
        );
      })}
      {problem && (
        <p class="error" role="alert">
          {problem}
        </p>
      )}
    </section>
  );
}

/** An invite from a demo person into the next suggested break (or half an hour from now), with a generated drawing. */
export async function simulateFrom(from: Connection, nextBreak: PlannedBreak | null, meal?: boolean) {
  const start = nextBreak ? nextBreak.start : Math.ceil((Date.now() + 30 * 60_000) / (15 * 60_000)) * 15 * 60_000;
  const end = nextBreak ? nextBreak.end : start + 30 * 60_000;
  const isMeal = meal ?? nextBreak?.kind === 'meal';
  return simulateIncoming(from, {
    kind: isMeal ? 'meal' : 'break-together',
    start,
    end,
    place: isMeal ? 'Lunch hall' : 'Courtyard benches',
    spot: isMeal ? undefined : { side: 'left', byDoor: true },
  });
}

/** A small control so someone trying the app alone can receive an invite from a demo person. */
export function SimulateInvite({ connections, nextBreak, heldUntil, paused }: { connections: Connection[]; nextBreak: PlannedBreak | null; heldUntil?: number | null; paused?: boolean }) {
  const demo = connections.filter((c) => c.demo && c.state === 'connected');
  if (!demo.length) return null;
  const [sent, setSent] = useState<string | null>(null);
  async function simulate() {
    const from = demo[Math.floor(Math.random() * demo.length)]!;
    const inv = await simulateFrom(from, nextBreak);
    // During a Recharge or while paused, invites wait quietly, so this doesn't say who it's from either.
    if (paused) return setSent('An invite came in. It’ll wait until you turn Pause off.');
    if (heldUntil) return setSent(`An invite came in. It’ll wait until after ${clockTime(heldUntil)}.`);
    const when = startOfDay(inv.start) === startOfDay(Date.now()) ? 'today' : dayLabel(inv.start, 'long');
    setSent(`${from.profile.displayName} sent you an invite for ${when}. It’s in Invites, near the top.`);
    // Take them to it: the new card is near the top, usually off screen from down here.
    setTimeout(() => {
      const card = document.getElementById(`inv-${inv.id}`);
      if (!card) return;
      card.setAttribute('tabindex', '-1');
      card.scrollIntoView({ block: 'center' });
      card.focus({ preventScroll: true });
    }, 150);
  }
  return (
    <div class="stack">
      <div class="actions">
        <button type="button" class="button quiet" onClick={() => void simulate()}>
          Simulate an invite
        </button>
      </div>
      {/* Read out, and shown for anyone who scrolls back down. */}
      {sent && (
        <p class="hint" role="status">
          {sent}
        </p>
      )}
    </div>
  );
}
