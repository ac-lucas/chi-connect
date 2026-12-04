// One row of the day plan with its actions. Changes are written to storage; the screen reloads by itself.
import { DemoText } from '../../ui/DemoText';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Connection, Invite, ScheduleItem } from '../../model/types';
import { clockTime as clock, dayKey, timeRangeSpoken } from '../../program/program';
import type { PlannedBreak } from '../../schedule/breaks';
import { cancelInvite, declineInvite, inviteTitle } from '../../schedule/invites';
import { alsoGoing, namesList } from '../../schedule/overlap';
import type { Transport } from '../../relay/transport';
import { deleteScheduleItem, dismiss, skipBreak } from '../../storage/db';
import { announce } from '../../ui/announce';
import { keepingFocus } from '../../ui/focus';
import { ConfirmButton } from '../../ui/ConfirmButton';
import { HoldUpThumbButton } from '../DoodleCard';
import { describeSpot } from '../../schedule/spot';
import { EditInvite } from './EditInvite';
import { isOnMeetup, meetupOf, PROTECT_LABELS, rowClass, rowEnd, rowGlyph, rowKey, rowKindLabel, rowStart, rowTitle, type InviteRow, type Row } from './rows';

interface Props {
  r: Row;
  now: number;
  connections: Connection[];
  nameOf: (id: string) => string;
  relay: Transport | null;
  onInviteFromSession: (s: ScheduleItem, preselect?: string[]) => void;
  onInviteFromBreak: (b: PlannedBreak) => void;
  /** Invite more people to the meetup merged into a session (your own), or start one (theirs). */
  onInviteMore: (session: ScheduleItem, invite: Invite) => void;
  onShowShape: (invite: Invite) => void;
  /** Hold up the open-to-meet drawing for a session or a lunch (`key` is what everyone there shares). */
  onOpenToMeet: (key: string, title: string) => void;
  /** Invite more people to a meetup you sent (a lunch, a break, sitting together). */
  onInviteMoreTo: (invite: Invite) => void;
  /** Only one row is open at a time (its Remove, Skip, Leave): the screen keeps which. */
  open: boolean;
  onToggle: () => void;
  /** Swiped open on a touch screen: 'left' shows the trash, 'right' shows invite. */
  swiped: 'left' | 'right' | null;
  onSwipe: (side: 'left' | 'right' | null) => void;
  /** Just added (an invite you sent): marked for a moment. */
  highlighted?: boolean;
  /** For protected time: a saved session it overlaps. */
  clashWith?: string;
  /** The card the one-time swipe tip points at: lit above the dimmed screen. */
  coached?: boolean;
  /** No "Sit together?" nudge: paused on the You tab, or hidden for this session. */
  noSitNudge?: boolean;
}

/** Offer Invite only while there's enough of it left to meet (an invite starts at least 2 minutes out). */
const MIN_INVITE_MS = 10 * 60_000;

async function removeItem(item: ScheduleItem) {
  await deleteScheduleItem(item.id);
  announce(`Removed ${item.title}.`);
}

async function skip(b: PlannedBreak) {
  await skipBreak(b.key);
  announce(b.kind === 'meal' ? 'Lunch suggestion skipped.' : 'Breather skipped.');
}

async function leaveOrCancel(r: InviteRow, relay: Transport | null) {
  const inv = r.invite;
  if (inv?.outgoing) {
    const { told, missed } = await cancelInvite(relay, inv);
    announce(
      missed === 0
        ? told === 1
          ? 'Called off. They’ve been told.'
          : 'Called off. Everyone invited has been told.'
        : `Called off. ${missed === 1 ? 'One person' : `${missed} people`} couldn’t be reached; it’s gone from your day anyway.`,
    );
  } else {
    // Leaving one you said yes to: it just leaves your day. Nothing is sent.
    await deleteScheduleItem(r.item.id);
    if (inv) await declineInvite(inv);
    announce('Removed from your day.');
  }
}

export function DayRow(props: Props) {
  const { r, now, connections, nameOf, relay, onInviteFromSession, onInviteFromBreak, onInviteMore, onShowShape, onOpenToMeet, onInviteMoreTo, highlighted, clashWith, open, onToggle, swiped, onSwipe, coached, noSitNudge } = props;
  const going = r.kind === 'session' ? alsoGoing(r.item.programSessionId, connections) : [];
  const past = rowEnd(r) <= now;
  const canInvite = rowEnd(r) > now + MIN_INVITE_MS;
  const m = meetupOf(r);
  const inv = m?.invite;
  const merged = r.kind === 'session' && !!m;
  const mine = !!inv?.outgoing && inv.status !== 'canceled';
  const actionsId = `actions-${rowKey(r)}`;
  const toggleFromRow = (e: MouseEvent) => {
    // A tap anywhere on the row opens it, except on its own buttons and links.
    if ((e.target as HTMLElement).closest('button, a, input, label')) return;
    if (swiped) return onSwipe(null);
    onToggle();
  };

  // Invite: a session or break turns into a meetup; a meetup you sent gets more people.
  const invite: (() => void) | null = !canInvite
    ? null
    : r.kind === 'session' && !merged
      ? () => onInviteFromSession(r.item)
      : r.kind === 'session' && merged && inv
        ? () => onInviteMore(r.item, inv)
        : r.kind === 'break'
          ? () => onInviteFromBreak(r.brk)
          : r.kind === 'invite' && mine && inv
            ? () => onInviteMoreTo(inv)
            : null;
  const inviteLabel = r.kind === 'break' && r.brk.kind === 'meal' ? 'Invite someone to lunch' : (merged || r.kind === 'invite') ? 'Invite more' : 'Invite';
  // Trash: what a swipe to the left does. Anything that tells other people (calling off) opens the row to confirm.
  const trash: { label: string; run: () => void; ask?: boolean } | null =
    r.kind === 'session' && !merged
      ? { label: 'Remove', run: () => void keepingFocus(() => removeItem(r.item)) }
      : r.kind === 'protected'
        ? { label: 'Remove', run: () => void keepingFocus(() => removeItem(r.item)) }
        : r.kind === 'break' && !past
          ? { label: 'Skip', run: () => void keepingFocus(() => skip(r.brk)) }
          : r.kind === 'invite' && m && !mine
            ? { label: 'Leave', ask: true, run: () => void keepingFocus(() => leaveOrCancel(m, relay)) }
            : merged && m
              ? { label: 'Remove', ask: true, run: () => void keepingFocus(async () => { await leaveOrCancel(m, relay); await removeItem(r.item); }) }
              : r.kind === 'invite' && mine && m
                ? { label: 'Call off', ask: true, run: () => void keepingFocus(() => leaveOrCancel(m, relay)) }
                : null;
  // A swipe action that tells other people asks once, in the panel itself: the first tap arms it.
  const [armed, setArmed] = useState(false);
  // Open to meet at a session, and at lunch (a planned lunch or a lunch meetup: more people are welcome either way).
  const meetKey =
    r.kind === 'session'
      ? (r.item.programSessionId ?? r.item.id)
      : r.kind === 'break' && r.brk.kind === 'meal'
        ? `lunch:${dayKey(r.brk.start)}`
        : r.kind === 'invite' && inv?.kind === 'meal'
          ? `lunch:${dayKey(inv.start)}`
          : null;
  const meetTitle = r.kind === 'session' ? r.item.title : 'lunch';

  // Swipe on touch screens: left for the trash, right for invite. Vertical scrolling is left alone.
  const touch = useRef<{ x: number; y: number; dx: number; horizontal: boolean | null } | null>(null);
  const [drag, setDrag] = useState(0);
  const onTouchStart = (e: TouchEvent) => {
    const t = e.touches[0];
    if (t) touch.current = { x: t.clientX, y: t.clientY, dx: 0, horizontal: null };
  };
  const onTouchMove = (e: TouchEvent) => {
    const s0 = touch.current;
    const t = e.touches[0];
    if (!s0 || !t) return;
    const dx = t.clientX - s0.x;
    const dy = t.clientY - s0.y;
    if (s0.horizontal === null && Math.hypot(dx, dy) > 10) s0.horizontal = Math.abs(dx) > Math.abs(dy);
    if (!s0.horizontal) return;
    const d = (dx < 0 && !trash) || (dx > 0 && !invite) ? 0 : Math.max(-120, Math.min(120, dx));
    s0.dx = d;
    setDrag(d);
  };
  const onTouchEnd = () => {
    const t = touch.current;
    if (t?.horizontal) onSwipe(t.dx < -60 ? 'left' : t.dx > 60 ? 'right' : null);
    touch.current = null;
    setDrag(0);
  };
  const shift = drag !== 0 ? drag : swiped === 'left' ? -112 : swiped === 'right' ? 112 : 0;
  useEffect(() => {
    if (swiped !== 'left') setArmed(false);
  }, [swiped]);

  const meetupMeta = m
      ? [
          merged && inv
            ? inv.outgoing
              ? inv.acceptedIds.length
                ? `Sitting with ${inv.acceptedIds.map(nameOf).join(', ')}`
                : 'Sitting together'
              : `Sitting with ${inv.senderName}`
            : m.item.place,
          // The spot in the room stays on the meetup once it's in the day (it goes when the meetup ends).
          inv?.meetingSpot && describeSpot(inv.meetingSpot) ? `Spot: ${describeSpot(inv.meetingSpot)}` : undefined,
          // Merged: only say who hasn't answered yet; the names already say who's coming.
          merged && inv?.outgoing && inv.acceptedIds.length === inv.recipientIds.length
            ? undefined
            : inv?.outgoing
            ? inv.acceptedIds.length === 0
              ? `Invited ${inv.recipientIds.length}, no answers yet`
              : `${inv.acceptedIds.length} of ${inv.recipientIds.length} said yes`
            : undefined,
        ]
          .filter(Boolean)
          .join(' · ')
      : '';
  return (
    <li class="tl-item">
      <div
      class={`day-row ${rowClass(r)}${merged ? ' is-social' : ''}${past ? ' is-past' : ''}${highlighted ? ' just-added' : ''}${open ? ' is-open' : ''}${drag ? ' dragging' : ''}${shift ? ' is-swiped' : ''}${coached ? ' coach-target' : ''}`}
      style={{ '--drag': `${shift}px` }}
      onClick={toggleFromRow}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onTouchCancel={onTouchEnd}
    >
      {/* Behind the row, uncovered by a swipe. Pointer-only extras: every action here is also a button in the row. */}
      {shift > 0 && invite && (
        <button type="button" class="swipe-action add" tabIndex={-1} aria-hidden="true" onClick={() => { onSwipe(null); invite(); }}>
          <span class="swipe-icon">+</span> Invite
        </button>
      )}
      {shift < 0 && trash && (
        <button
          type="button"
          class={`swipe-action danger${armed ? ' armed' : ''}`}
          tabIndex={-1}
          aria-hidden="true"
          onClick={() => {
            if (trash.ask && !armed) return setArmed(true);
            setArmed(false);
            onSwipe(null);
            trash.run();
          }}
        >
          {armed ? <span>Tap again to {trash.label.toLowerCase()}</span> : <><span class="swipe-icon">🗑</span> {trash.label}</>}
        </button>
      )}
      <div class="row-slide">
      <span class="day-glyph" aria-hidden="true">
        {rowGlyph(r)}
      </span>
      <div class="day-body">
        <p class="day-time">
          <span aria-hidden="true">{clock(rowStart(r))} – {clock(rowEnd(r))}</span>
          <span class="visually-hidden">{timeRangeSpoken(rowStart(r), rowEnd(r))}</span>
          {r.kind !== 'invite' && <span class="day-kind"> · {rowKindLabel(r)}</span>}
          {past && <span class="day-kind"> · Ended</span>}
          {highlighted && <span class="day-kind"> · {r.kind === 'session' ? 'Invite sent' : 'Just added'}</span>}
        </p>
        <p class="day-title">
          <button type="button" class="row-toggle" aria-expanded={open} aria-controls={actionsId} onClick={() => { onSwipe(null); onToggle(); }}>
            <span class="row-title-text">
              <DemoText text={r.kind === 'invite' && r.invite ? inviteTitle(r.invite, r.invite.acceptedIds.map(nameOf)) : rowTitle(r)} />
            </span>
            <span class="row-chevron" aria-hidden="true">
              {open ? '▴' : '▾'}
            </span>
          </button>
        </p>
        {r.kind === 'session' && r.item.place && <p class="muted">{r.item.place}</p>}
        {meetupMeta && (
          <p class={merged ? 'also-going' : 'muted'}>
            {merged && <span aria-hidden="true">◆ </span>}
            {meetupMeta}
          </p>
        )}
        {going.length > 0 && r.kind === 'session' && !merged && (
          <p class="also-going">
            <span aria-hidden="true">◆ </span>
            Also going: {namesList(going)}.{' '}
            {r.item.end > now + MIN_INVITE_MS && !noSitNudge && (
              <>
                <button type="button" class="button quiet inline" onClick={() => onInviteFromSession(r.item, going.map((g) => g.id))}>
                  Sit together?
                </button>{' '}
                <button
                  type="button"
                  class="button quiet inline"
                  aria-label={`Hide sit together for ${r.item.title}`}
                  onClick={() => void keepingFocus(async () => {
                    await dismiss(`sit:${r.item.programSessionId ?? r.item.id}`);
                    announce('Hidden. Invite on this card still works if you change your mind.');
                  })}
                >
                  <span aria-hidden="true">✕</span>
                </button>
              </>
            )}
          </p>
        )}
        {r.kind === 'protected' && <p class="hint">{PROTECT_LABELS[r.item.protectedKind as 'recharge' | 'off']?.line}</p>}
        {r.kind === 'protected' && clashWith && <p class="hint">Heads-up: this is during {clashWith}.</p>}
      </div>
      <div class="day-actions" id={actionsId}>
        {/* Always in sight while there's time: inviting someone and meeting someone new are the point. */}
        {invite && (
          <button
            type="button"
            class="button secondary"
            aria-label={`${inviteLabel} ${r.kind === 'break' ? (r.brk.kind === 'meal' ? `at ${clock(r.brk.start)}` : `to your breather at ${clock(r.brk.start)}`) : `to ${r.kind === 'invite' ? r.item.title : (r as { item: ScheduleItem }).item.title}`}`}
            onClick={invite}
          >
            {inviteLabel}
          </button>
        )}
        {meetKey && !past && (
          <button type="button" class="button secondary" aria-label={`Open to meet at ${meetTitle}`} onClick={() => onOpenToMeet(meetKey, meetTitle)}>
            Open to meet
          </button>
        )}
        {r.kind === 'session' && merged && m && <MergedActions session={r.item} meetup={m} relay={relay} onShowShape={onShowShape} open={open} />}
        {open && r.kind === 'session' && !merged && (
          <button type="button" class="button danger-text" aria-label={`Remove ${r.item.title}`} onClick={() => void keepingFocus(() => removeItem(r.item))}>
            Remove
          </button>
        )}
        {open && r.kind === 'protected' && (
          <button type="button" class="button danger-text" aria-label={`Remove ${r.item.title} at ${clock(r.item.start)}`} onClick={() => void keepingFocus(() => removeItem(r.item))}>
            Remove
          </button>
        )}
        {open && r.kind === 'break' && !past && (
          <button type="button" class="button quiet" aria-label={`Skip ${r.brk.kind === 'meal' ? 'lunch' : 'breather'} at ${clock(r.brk.start)}`} onClick={() => void keepingFocus(() => skip(r.brk))}>
            Skip
          </button>
        )}
        {r.kind === 'invite' && m && <MeetupActions r={m} relay={relay} onShowShape={onShowShape} open={open} />}
      </div>
      </div>
      </div>
    </li>
  );
}

/** The full-screen doodle card opens for a meetup you're in, and for one you sent before anyone says yes (it waits). */
const canHoldUp = (r: InviteRow) => isOnMeetup(r) || (!!r.invite?.outgoing && r.invite.status !== 'canceled');
const holdUpLabel = (inv: Invite) => (inv.outgoing && inv.acceptedIds.length === 0 ? 'Your drawing' : 'Hold up their drawing');

/** Hold up their drawing, and Leave (or Call off, which asks first: it tells everyone and can't be undone). */
function MeetupActions({ r, relay, onShowShape, open }: { r: InviteRow; relay: Transport | null; onShowShape: Props['onShowShape']; open: boolean }) {
  const outgoing = !!r.invite?.outgoing;
  return (
    <>
      {canHoldUp(r) && <HoldUpRowButton inv={r.invite!} title={r.item.title} onShowShape={onShowShape} />}
      {open && outgoing && r.invite && r.invite.status !== 'canceled' && <EditInvite inv={r.invite} title={r.item.title} relay={relay} />}
      {open && (
        <ConfirmButton
          label={outgoing ? 'Call off' : 'Leave'}
          ariaLabel={`${outgoing ? 'Call off' : 'Leave'} ${r.item.title}`}
          ask
          question={outgoing ? 'Call it off? Everyone invited is told.' : 'Leave this meetup? Nobody is told.'}
          onConfirm={() => leaveOrCancel(r, relay)}
        />
      )}
    </>
  );
}

/**
 * A session with sitting together merged in: one block, so one Remove. It takes the meetup with it (calling it off
 * tells the people you invited; leaving one you were invited to tells no one), after a check.
 */
function MergedActions({ session, meetup, relay, onShowShape, open }: { open: boolean; session: ScheduleItem; meetup: InviteRow; relay: Transport | null; onShowShape: Props['onShowShape'] }) {
  const inv = meetup.invite;
  return (
    <>
      {canHoldUp(meetup) && <HoldUpRowButton inv={inv!} title={session.title} onShowShape={onShowShape} />}
      {open && inv?.outgoing && inv.status !== 'canceled' && <EditInvite inv={inv} title={session.title} relay={relay} />}
      {open && (
        <ConfirmButton
          label="Remove"
          ariaLabel={`Remove ${session.title}`}
          question={`Remove this session? ${inv?.outgoing ? 'Sitting together is called off, and everyone you invited is told.' : 'You’ll leave sitting together too. Nobody is told.'}`}
          onConfirm={async () => {
            await leaveOrCancel(meetup, relay);
            await removeItem(session);
          }}
        />
      )}
    </>
  );
}

function HoldUpRowButton({ inv, title, onShowShape }: { inv: Invite; title: string; onShowShape: Props['onShowShape'] }) {
  return (
    <HoldUpThumbButton inv={inv} label={holdUpLabel(inv)} ariaLabel={`${holdUpLabel(inv)} for ${title}`} onClick={() => onShowShape(inv)} />
  );
}
