// One row of the day plan with its actions. Changes are written to storage; the screen reloads by itself.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Connection, Invite, ScheduleItem } from '../../model/types';
import { clockTime as clock, dayKey, timeRange, timeRangeSpoken } from '../../program/program';
import type { PlannedBreak } from '../../schedule/breaks';
import { cancelInvite, declineInvite, inviteTitle } from '../../schedule/invites';
import { alsoGoing, namesList } from '../../schedule/overlap';
import type { Transport } from '../../relay/transport';
import { deleteScheduleItem, skipBreak } from '../../storage/db';
import { announce } from '../../ui/announce';
import { keepingFocus } from '../../ui/focus';
import { DoodleBadge, myDoodleOf } from '../DoodleCard';
import { isOnMeetup, meetupContext, meetupOf, PROTECT_LABELS, rowClass, rowEnd, rowGlyph, rowKey, rowKindLabel, rowStart, rowTitle, type InviteRow, type Row } from './rows';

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
  onShowShape: (invite: Invite, context: string) => void;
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
  const { r, now, connections, nameOf, relay, onInviteFromSession, onInviteFromBreak, onInviteMore, onShowShape, onOpenToMeet, onInviteMoreTo, highlighted, clashWith, open, onToggle, swiped, onSwipe } = props;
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
  const trash: { label: string; run: () => void } | null =
    r.kind === 'session' && !merged
      ? { label: 'Remove', run: () => void keepingFocus(() => removeItem(r.item)) }
      : r.kind === 'protected'
        ? { label: 'Remove', run: () => void keepingFocus(() => removeItem(r.item)) }
        : r.kind === 'break' && !past
          ? { label: 'Skip', run: () => void keepingFocus(() => skip(r.brk)) }
          : r.kind === 'invite' && m && !mine
            ? { label: 'Leave', run: () => void keepingFocus(() => leaveOrCancel(m, relay)) }
            : merged || (r.kind === 'invite' && mine)
              ? { label: merged ? 'Remove' : 'Call off', run: () => (open ? undefined : onToggle()) }
              : null;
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
    const d = (dx < 0 && !trash) || (dx > 0 && !invite) ? 0 : Math.max(-110, Math.min(110, dx));
    s0.dx = d;
    setDrag(d);
  };
  const onTouchEnd = () => {
    const t = touch.current;
    if (t?.horizontal) onSwipe(t.dx < -60 ? 'left' : t.dx > 60 ? 'right' : null);
    touch.current = null;
    setDrag(0);
  };
  const shift = drag !== 0 ? drag : swiped === 'left' ? -96 : swiped === 'right' ? 96 : 0;

  const meetupMeta = m
      ? [
          merged && inv
            ? inv.outgoing
              ? inv.acceptedIds.length
                ? `Sitting with ${inv.acceptedIds.map(nameOf).join(', ')}`
                : 'Sitting together'
              : `Sitting with ${inv.senderName}`
            : m.item.place,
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
    <li
      class={`day-row ${rowClass(r)}${merged ? ' is-social' : ''}${past ? ' is-past' : ''}${highlighted ? ' just-added' : ''}${open ? ' is-open' : ''}${drag ? ' dragging' : ''}`}
      style={{ '--drag': `${shift}px` }}
      onClick={toggleFromRow}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onTouchCancel={onTouchEnd}
    >
      {/* Revealed by a swipe. Pointer-only extras: every action here is also a button in the row. */}
      {swiped === 'right' && invite && (
        <button type="button" class="swipe-action add" tabIndex={-1} aria-hidden="true" onClick={() => { onSwipe(null); invite(); }}>
          <span class="swipe-icon">+</span> Invite
        </button>
      )}
      {swiped === 'left' && trash && (
        <button type="button" class="swipe-action danger" tabIndex={-1} aria-hidden="true" onClick={() => { onSwipe(null); trash.run(); }}>
          <span class="swipe-icon">🗑</span> {trash.label}
        </button>
      )}
      <span class="day-glyph" aria-hidden="true">
        {rowGlyph(r)}
      </span>
      <div class="day-body">
        <p class="day-time">
          <span aria-hidden="true">{timeRange(rowStart(r), rowEnd(r))}</span>
          <span class="visually-hidden">{timeRangeSpoken(rowStart(r), rowEnd(r))}</span>
          {r.kind !== 'invite' && <span class="day-kind"> · {rowKindLabel(r)}</span>}
          {past && <span class="day-kind"> · Ended</span>}
          {highlighted && <span class="day-kind"> · Just added</span>}
        </p>
        <p class="day-title">
          <button type="button" class="row-toggle" aria-expanded={open} aria-controls={actionsId} onClick={() => { onSwipe(null); onToggle(); }}>
            {r.kind === 'invite' && r.invite ? inviteTitle(r.invite, r.invite.acceptedIds.map(nameOf)) : rowTitle(r)}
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
        {m && isOnMeetup(m) && (
          <p class="shape-line">
            <DoodleBadge inviteId={inv!.id} doodle={myDoodleOf(inv!)} text="Look for your drawing" />
          </p>
        )}
        {going.length > 0 && r.kind === 'session' && !merged && (
          <p class="also-going">
            <span aria-hidden="true">◆ </span>
            Also going: {namesList(going)}.{' '}
            {r.item.end > now + MIN_INVITE_MS && (
              <button type="button" class="button quiet inline" onClick={() => onInviteFromSession(r.item, going.map((g) => g.id))}>
                Sit together?
              </button>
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
            aria-label={`${inviteLabel} ${r.kind === 'break' ? `to your ${r.brk.kind === 'meal' ? 'lunch' : 'breather'} at ${clock(r.brk.start)}` : `to ${r.kind === 'invite' ? r.item.title : (r as { item: ScheduleItem }).item.title}`}`}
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
          <button type="button" class="button quiet" aria-label={`Remove ${r.item.title}`} onClick={() => void keepingFocus(() => removeItem(r.item))}>
            Remove
          </button>
        )}
        {open && r.kind === 'protected' && (
          <button type="button" class="button quiet" aria-label={`Remove ${r.item.title} at ${clock(r.item.start)}`} onClick={() => void keepingFocus(() => removeItem(r.item))}>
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
    </li>
  );
}

/** The full-screen doodle card opens for a meetup you're in, and for one you sent before anyone says yes (it waits). */
const canHoldUp = (r: InviteRow) => isOnMeetup(r) || (!!r.invite?.outgoing && r.invite.status !== 'canceled');
const holdUpLabel = (inv: Invite) => (inv.outgoing && inv.acceptedIds.length === 0 ? 'Your doodle' : 'Hold up their drawing');

/** Hold up their drawing, and Leave (or Call off, which asks first: it tells everyone and can't be undone). */
function MeetupActions({ r, relay, onShowShape, open }: { r: InviteRow; relay: Transport | null; onShowShape: Props['onShowShape']; open: boolean }) {
  const [confirming, setConfirming] = useState(false);
  const confirmBtn = useRef<HTMLButtonElement>(null);
  const callOffBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirming) confirmBtn.current?.focus();
  }, [confirming]);
  const outgoing = !!r.invite?.outgoing;
  return (
    <>
      {canHoldUp(r) && (
        <button
          type="button"
          class="button quiet"
          data-shape-for={r.invite!.id}
          aria-label={`${holdUpLabel(r.invite!)} for ${r.item.title}`}
          onClick={() => onShowShape(r.invite!, meetupContext(r.item, r.invite!))}
        >
          {holdUpLabel(r.invite!)}
        </button>
      )}
      {!open ? null : outgoing && confirming ? (
        <span role="group" aria-label={`Call off ${r.item.title}?`} class="inline-confirm">
          <span>Call it off? Everyone invited is told.</span>{' '}
          <button type="button" class="button danger" ref={confirmBtn} onClick={() => void keepingFocus(() => leaveOrCancel(r, relay))}>
            Call off
          </button>
          <button
            type="button"
            class="button quiet"
            onClick={() => {
              setConfirming(false);
              setTimeout(() => callOffBtn.current?.focus(), 0);
            }}
          >
            Keep it
          </button>
        </span>
      ) : (
        <button
          type="button"
          class="button quiet"
          ref={callOffBtn}
          aria-label={`${outgoing ? 'Call off' : 'Leave'} ${r.item.title}`}
          onClick={() => (outgoing ? setConfirming(true) : void keepingFocus(() => leaveOrCancel(r, relay)))}
        >
          {outgoing ? 'Call off' : 'Leave'}
        </button>
      )}
    </>
  );
}

/**
 * A session with sitting together merged in: one block, so one Remove. It takes the meetup with it (calling it off
 * tells the people you invited; leaving one you were invited to tells no one), after a check.
 */
function MergedActions({
  session,
  meetup,
  relay,
  onShowShape,
  open,
}: {
  open: boolean;
  session: ScheduleItem;
  meetup: InviteRow;
  relay: Transport | null;
  onShowShape: Props['onShowShape'];
}) {
  const [confirming, setConfirming] = useState(false);
  const confirmBtn = useRef<HTMLButtonElement>(null);
  const removeBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirming) confirmBtn.current?.focus();
  }, [confirming]);
  const inv = meetup.invite;
  const outgoing = !!inv?.outgoing;
  return (
    <>
      {canHoldUp(meetup) && (
        <button
          type="button"
          class="button quiet"
          data-shape-for={inv!.id}
          aria-label={`${holdUpLabel(inv!)} for ${session.title}`}
          onClick={() => onShowShape(inv!, meetupContext(meetup.item, inv!))}
        >
          {holdUpLabel(inv!)}
        </button>
      )}
      {!open ? null : confirming ? (
        <span role="group" aria-label={`Remove ${session.title}?`} class="inline-confirm">
          <span>
            Remove this session? {outgoing ? 'Sitting together is called off, and everyone you invited is told.' : 'You’ll leave sitting together too. Nobody is told.'}
          </span>{' '}
          <button
            type="button"
            class="button danger"
            ref={confirmBtn}
            onClick={() =>
              void keepingFocus(async () => {
                await leaveOrCancel(meetup, relay);
                await removeItem(session);
              })
            }
          >
            Remove
          </button>
          <button
            type="button"
            class="button quiet"
            onClick={() => {
              setConfirming(false);
              setTimeout(() => removeBtn.current?.focus(), 0);
            }}
          >
            Keep it
          </button>
        </span>
      ) : (
        <button type="button" class="button quiet" ref={removeBtn} aria-label={`Remove ${session.title}`} onClick={() => setConfirming(true)}>
          Remove
        </button>
      )}
    </>
  );
}
