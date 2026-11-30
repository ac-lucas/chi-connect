// One row of the day plan with its actions. Changes are written to storage; the screen reloads by itself.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Connection, Invite, ScheduleItem } from '../../model/types';
import { clockTime as clock, timeRange, timeRangeSpoken } from '../../program/program';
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
  /** Hold up this session's open-to-meet drawing. */
  onOpenToMeet: (session: ScheduleItem) => void;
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

export function DayRow({ r, now, connections, nameOf, relay, onInviteFromSession, onInviteFromBreak, onInviteMore, onShowShape, onOpenToMeet, highlighted, clashWith }: Props) {
  const going = r.kind === 'session' ? alsoGoing(r.item.programSessionId, connections) : [];
  const past = rowEnd(r) <= now;
  const canInvite = rowEnd(r) > now + MIN_INVITE_MS;
  const m = meetupOf(r);
  const inv = m?.invite;
  const merged = r.kind === 'session' && !!m;
  /** Row actions (Invite, Remove, Skip, Leave) stay out of sight until the row is tapped. Holding up the drawing doesn't. */
  const [open, setOpen] = useState(false);
  const actionsId = `actions-${rowKey(r)}`;
  const toggleFromRow = (e: MouseEvent) => {
    // A tap anywhere on the row opens it, except on its own buttons and links.
    if ((e.target as HTMLElement).closest('button, a, input, label')) return;
    setOpen((o) => !o);
  };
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
    <li class={`day-row ${rowClass(r)}${merged ? ' is-social' : ''}${past ? ' is-past' : ''}${highlighted ? ' just-added' : ''}${open ? ' is-open' : ''}`} onClick={toggleFromRow}>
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
          <button type="button" class="row-toggle" aria-expanded={open} aria-controls={actionsId} onClick={() => setOpen((o) => !o)}>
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
        {/* Meeting someone new: in sight on every session that hasn't ended. */}
        {r.kind === 'session' && !past && (
          <button type="button" class="button secondary" aria-label={`Open to meet at ${r.item.title}`} onClick={() => onOpenToMeet(r.item)}>
            Open to meet
          </button>
        )}
        {r.kind === 'session' && merged && m && (
          <MergedActions session={r.item} meetup={m} relay={relay} onShowShape={onShowShape} canInvite={canInvite} onInviteMore={onInviteMore} open={open} />
        )}
        {open && r.kind === 'session' && !merged && (
          <>
            {/* Stays in place once it's too late, just switched off, so the row doesn't change shape. */}
            <button
              type="button"
              class="button quiet"
              disabled={!canInvite}
              aria-label={canInvite ? `Invite someone to ${r.item.title}` : `Invite someone to ${r.item.title} (too late now)`}
              onClick={() => onInviteFromSession(r.item)}
            >
              Invite
            </button>
            <button type="button" class="button quiet" aria-label={`Remove ${r.item.title}`} onClick={() => void keepingFocus(() => removeItem(r.item))}>
              Remove
            </button>
          </>
        )}
        {open && r.kind === 'protected' && (
          <button type="button" class="button quiet" aria-label={`Remove ${r.item.title} at ${clock(r.item.start)}`} onClick={() => void keepingFocus(() => removeItem(r.item))}>
            Remove
          </button>
        )}
        {r.kind === 'break' && (
          <>
            {/* Always in sight while there's time: turning a break into a meetup is the point of the app. */}
            {canInvite && (
              <button
                type="button"
                class="button secondary"
                aria-label={`Invite someone to your ${r.brk.kind === 'meal' ? 'lunch' : 'breather'} at ${clock(r.brk.start)}`}
                onClick={() => onInviteFromBreak(r.brk)}
              >
                {r.brk.kind === 'meal' ? 'Invite someone to lunch' : 'Invite someone'}
              </button>
            )}
            {open && !past && (
              <button type="button" class="button quiet" aria-label={`Skip ${r.brk.kind === 'meal' ? 'lunch' : 'breather'} at ${clock(r.brk.start)}`} onClick={() => void keepingFocus(() => skip(r.brk))}>
                Skip
              </button>
            )}
          </>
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
  canInvite,
  onInviteMore,
  open,
}: {
  open: boolean;
  session: ScheduleItem;
  meetup: InviteRow;
  relay: Transport | null;
  onShowShape: Props['onShowShape'];
  canInvite: boolean;
  onInviteMore: Props['onInviteMore'];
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
      {open && (
        <button
          type="button"
          class="button quiet"
          disabled={!canInvite}
          aria-label={`Invite more people to ${session.title}${canInvite ? '' : ' (too late now)'}`}
          onClick={() => onInviteMore(session, inv!)}
        >
          Invite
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
