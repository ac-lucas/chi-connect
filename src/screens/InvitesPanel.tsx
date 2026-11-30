import { useEffect, useState } from 'preact/hooks';
import type { Connection, Invite, ScheduleItem } from '../model/types';
import { clockTime, dayLabel, overlaps, startOfDay, timeRange, timeRangeSpoken } from '../program/program';
import { describeSpot } from '../schedule/spot';
import { acceptInvite, declineInvite, KIND_INFO, simulateIncoming } from '../schedule/invites';
import type { Transport } from '../relay/transport';
import type { PlannedBreak } from '../schedule/breaks';
import { announce } from '../ui/announce';
import { keepingFocus } from '../ui/focus';
import { DoodleGraphic, DoodlePad, promptText } from './DoodleCard';
import { decodeDoodle, doodleColor, generateDoodle, pickedName, rememberPrompt } from '../schedule/doodle';
import { getSetting, setSetting } from '../storage/db';

interface Props {
  invites: Invite[];
  connections: Connection[];
  items: ScheduleItem[];
  relay: Transport | null;
  /** Set during a Recharge block: new invites wait until it ends. */
  heldUntil: number | null;
  /** Where a simulated invite can go (the next suggested break today). */
  nextBreak: PlannedBreak | null;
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

/** Incoming invites with Yes and Not now. Answering no tells nobody. */
export function InvitesPanel({ invites, connections, items, relay, heldUntil, onAccepted, needsProfile, onYesNeedsProfile, resumeYes, onResumed }: Props) {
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

  if (heldUntil !== null && invites.length) {
    return (
      <p class="card hint" role="status">
        {invites.length === 1 ? 'Something is' : `${invites.length} things are`} waiting for you after {clock(heldUntil)}.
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
      onAccepted?.(i.start);
      announce(`Added to ${dayLabel(i.start, 'long')}: ${KIND_INFO[i.kind].label} with ${i.senderName}, ${timeRangeSpoken(i.start, i.end)}${i.place ? `, ${i.place}` : ''}.`);
    } catch {
      const msg = 'That didn’t go through. You might be offline. Try again in a moment.';
      setProblem(msg); // shown in a role=alert, which is read out: don't announce it twice
    } finally {
      setBusy(null);
    }
  }

  async function no(i: Invite) {
    await declineInvite(i);
    announce('Removed. Nobody is told.');
  }


  return (
    <section class="stack" aria-labelledby={invites.length > 0 ? 'invites-heading' : undefined} aria-label={invites.length > 0 ? undefined : 'Invites'}>
      {invites.length > 0 && <h3 id="invites-heading">Invites ({invites.length})</h3>}
      {invites.map((i) => {
        const clash = items.find((s) => s.type === 'session' && overlaps(s, i));
        const spot = describeSpot(i.meetingSpot);
        return (
          <article key={i.id} data-row class="card stack invite" aria-labelledby={`inv-${i.id}`}>
            <div>
              <h4 id={`inv-${i.id}`} class="invite-title">
                <span aria-hidden="true">{KIND_INFO[i.kind].glyph} </span>
                {KIND_INFO[i.kind].label} with {i.senderName}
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
            <div class="doodle-invite">
              <span class="doodle-swatch" style={{ background: doodleColor(i.id).bg, color: doodleColor(i.id).fg }}>
                <DoodleGraphic doodle={(i.doodle && decodeDoodle(i.doodle)) || generateDoodle(i.id)} size="4.5rem" label={`${i.senderName}’s drawing`} />
              </span>
              <p>
                {pickedName(decodeDoodle(i.doodle)) ? (
                  <>
                    The prompt is <strong>{promptText(i.prompt)}</strong>. {i.senderName} skipped drawing, so Drawbridge picked {pickedName(decodeDoodle(i.doodle))}.
                  </>
                ) : (
                  <>
                    {i.senderName} drew <strong>{promptText(i.prompt)}</strong>.
                  </>
                )}{' '}
                Say yes and draw yours: at the meetup you hold up theirs, they hold up yours.
              </p>
            </div>
            {clash && <p class="hint">Heads-up: overlaps {clash.title}.</p>}
            {drawingFor === i.id && <DoodlePad prompt={promptText(i.prompt)} onChange={setMyDoodle} />}
            <div class="actions">
              {drawingFor === i.id ? (
                <button type="button" id={`yes-${i.id}`} class="button" disabled={busy === i.id} aria-describedby={`inv-${i.id}`} onClick={() => void keepingFocus(() => yes(i))}>
                  {myDoodle ? 'Send my yes' : 'Skip drawing, say yes'}
                </button>
              ) : (
                <button
                  type="button"
                  class="button"
                  aria-describedby={`inv-${i.id}`}
                  onClick={() => {
                    if (needsProfile && onYesNeedsProfile) return onYesNeedsProfile(i.id);
                    startYes(i);
                  }}
                >
                  Yes
                </button>
              )}
              <button type="button" class="button secondary" aria-describedby={`inv-${i.id}`} onClick={() => void keepingFocus(() => no(i))}>
                Not now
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
  await simulateIncoming(from, {
    kind: isMeal ? 'meal' : 'break-together',
    start,
    end,
    place: isMeal ? 'Lunch hall' : 'Courtyard benches',
    spot: isMeal ? undefined : { side: 'left', byDoor: true },
  });
}

/** A small control so someone trying the app alone can receive an invite from a demo person. */
export function SimulateInvite({ connections, nextBreak }: { connections: Connection[]; nextBreak: PlannedBreak | null }) {
  const demo = connections.filter((c) => c.demo && c.state === 'connected');
  if (!demo.length) return null;
  async function simulate() {
    const from = demo[Math.floor(Math.random() * demo.length)]!;
    await simulateFrom(from, nextBreak);
    announce(`${from.profile.displayName} sent you an invite. It’s at the top of Today.`);
  }
  return (
    <div class="actions">
      <button type="button" class="button quiet" onClick={() => void simulate()}>
        Simulate an invite
      </button>
    </div>
  );
}
