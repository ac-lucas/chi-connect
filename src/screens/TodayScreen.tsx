// Today (F10, F11, F22): energy, the day plan with suggested breaks, invites and suggestions.
// Data comes from storage through a live query, so every change (here, from a sync, or another tab) shows up
// without anyone calling refresh. The day's rows, actions and forms live in ./today/.
import { DemoText } from '../ui/DemoText';
import { Fragment } from 'preact';
import { DayPicker } from '../ui/DayPicker';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Invite, ScheduleItem } from '../model/types';
import { clockTime as clock, dayKey, dayLabel, nextDay, onDay, overlaps, programDays, startOfDay, timeRangeSpoken } from '../program/program';
import type { Program } from '../program/types';
import { busyFrom, planDay, type PlannedBreak } from '../schedule/breaks';
import { levelForDay } from '../schedule/energy';
import { holdsInvites, inviteTitle } from '../schedule/invites';
import type { Transport } from '../relay/transport';
import { dismiss, getSetting, putScheduleItem, setSetting } from '../storage/db';
import { announce } from '../ui/announce';
import { useClock } from '../ui/useClock';
import { useScreenHeading } from '../ui/useScreenHeading';
import type { InviteDraft } from './InviteScreen';
import { InvitesPanel, SimulateInvite, simulateFrom } from './InvitesPanel';
import { BridgeSilhouette } from '../ui/BridgeSilhouette';
import { OpenToMeetView } from './OpenToMeet';
import { HoldUpThumbButton, MeetupDoodleView } from './DoodleCard';
import { SuggestionsPanel } from './SuggestionsPanel';
import { DayRow } from './today/DayRow';
import { EnergyPicker } from './today/EnergyPicker';
import { HeadsUpCard } from './today/HeadsUpCard';
import { ProtectForm } from './today/ProtectForm';
import { rowEnd, rowStart, buildRows, isOnMeetup, meetupContext, meetupOf, PROTECT_LABELS, rowKey, type InviteRow } from './today/rows';
import { useTodayData } from './today/useTodayData';
import { SwipeHint } from './today/SwipeHint';

interface Props {
  name: string;
  program: Program;
  relay: Transport | null;
  /** My interest topics (keys), for wildcard suggestions. */
  myTopics: string[];
  /** Open the Open to meet drawing for the session on now or next (from People). */
  openToMeetNext?: boolean;
  onOpenToMeetShown?: () => void;
  onAddSessions: (day: number) => void;
  onInvite: (draft: InviteDraft) => void;
  /** The day to show (kept by the app across screens); null = today. */
  day: number | null;
  onDayChange: (day: number) => void;
  /** An invite just sent: point it out once. */
  highlight: string | null;
  onHighlightShown: () => void;
  onRecap: () => void;
  /** No profile yet (looking around first): answering an invite opens setup, then comes back to draw. */
  needsProfile?: boolean;
  onYesNeedsProfile?: (inviteId: string) => void;
  resumeYes?: string | null;
  onResumed?: () => void;
  /** Open the connect screen (after setup if needed): from the open-to-meet card, once you've found someone. */
  onConnect?: () => void;
}

/** Re-read storage this often even when nothing is written, so expired invites tidy away. */
const TIDY_EVERY_MS = 3 * 60_000;

export function TodayScreen({ openToMeetNext, onOpenToMeetShown, name, program, relay, myTopics, onAddSessions, onInvite, day: shownDay, onDayChange, highlight, onHighlightShown, onRecap, needsProfile, onYesNeedsProfile, resumeYes, onResumed, onConnect }: Props) {
  const heading = useScreenHeading<HTMLHeadingElement>();
  const now = useClock(30_000);
  const { items, energyDays, skipped, invites, incoming, connections, hiddenPrompts, hiddenSits, paused, loaded } = useTodayData(Math.floor(now / TIDY_EVERY_MS));

  const days = useMemo(() => programDays(program), [program]);
  const today = startOfDay(now);
  // Once everything planned for today is over, open on the next day instead of a column of "Ended".
  const todayItems = onDay(items, today).filter((i) => i.type !== 'catch-up');
  const todayOver = todayItems.some((i) => i.type === 'session') && todayItems.every((i) => i.end <= now);
  const dayAfter = days.find((d) => d > today);
  const fallbackDay = days.includes(today) ? (todayOver && dayAfter !== undefined ? dayAfter : today) : (days[0] ?? today);
  const day = shownDay !== null && days.includes(shownDay) ? shownDay : fallbackDay;
  const setDay = (d: number) => onDayChange(d);

  const [protecting, setProtecting] = useState(false);
  /** Opened from Take a break: it starts now, even during a session. */
  const [breakNow, setBreakNow] = useState(false);
  /** The + Add menu at the top: sessions, or protected time. */
  const [adding, setAdding] = useState(false);
  const addBtn = useRef<HTMLButtonElement>(null);
  const closeProtect = () => {
    setProtecting(false);
    setTimeout(() => addBtn.current?.focus(), 0); // back to the button that opened it
  };
  const [shapeFor, setShapeFor] = useState<string | null>(null);
  const [openFor, setOpenFor] = useState<{ key: string; title: string } | null>(null);
  /** One row open at a time, and one swiped open at a time. */
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [swipedRow, setSwipedRow] = useState<{ key: string; side: 'left' | 'right' } | null>(null);
  /** Read live, so a yes that arrives while it's up joins the drawings. */
  const shapeInvite = shapeFor ? invites.find((i) => i.id === shapeFor) : undefined;

  // Each day has its own energy, so a judge (or anyone) can plan an easy last day and a big day two.
  const { level: dayLevel, set: energySet } = levelForDay(energyDays, day, days);
  /** Not over yet: today, or a day ahead. Breaks, suggestions and simulated invites only make sense here. */
  const upcoming = nextDay(day) > now;
  const dayItems = useMemo(() => onDay(items, day), [items, day]);
  const plan = useMemo(() => {
    const mealInvites = new Set(invites.filter((i) => i.kind === 'meal').map((i) => i.id));
    return planDay(busyFrom(dayItems, mealInvites), day, dayLevel, undefined, new Set(skipped));
  }, [dayItems, day, dayLevel, skipped, invites]);
  const invitesById = useMemo(() => new Map(invites.map((i) => [i.id, i])), [invites]);
  const rows = useMemo(() => buildRows(dayItems, plan.breaks, invitesById), [dayItems, plan, invitesById]);
  const namesById = useMemo(() => new Map(connections.map((c) => [c.id, c.profile.displayName])), [connections]);
  const nameOf = (id: string) => namesById.get(id) ?? 'someone';

  // Invites wait during a Recharge block, and only then (shown as "waiting" to you alone).
  const holding = items.find((i) => holdsInvites(i, now));
  const nextBreak = upcoming ? (plan.breaks.find((b) => b.start > now) ?? null) : null;

  // From 10 minutes before a confirmed meetup until it ends: put "Hold up their drawing" front and center.
  const meetupNow =
    day === today
      ? rows
          .map(meetupOf)
          .find(
            (r): r is InviteRow =>
              !!r && isOnMeetup(r) && r.item.start - 10 * 60_000 <= now && r.item.end > now && !hiddenPrompts.includes(`shapeprompt:${r.invite!.id}`),
          )
      : undefined;

  // First run: a lunch invite from Mina is already waiting, so the drawings are three taps away for someone trying
  // the app alone. Once per phone; skipped if the demo people were removed.
  const welcomeFrom = connections.find((c) => c.demo && c.state === 'connected' && c.id === 'demo-mina') ?? connections.find((c) => c.demo && c.state === 'connected');
  // On the day the app opens on (tomorrow once today is over), so it lands on a real lunch, not a late-night break.
  const lunchLater = upcoming ? plan.breaks.find((b) => b.kind === 'meal' && b.start > now + 5 * 60_000) : undefined;
  useEffect(() => {
    if (!welcomeFrom || day !== fallbackDay) return;
    let gone = false;
    void (async () => {
      if (await getSetting('welcomeInviteSent')) return;
      await setSetting('welcomeInviteSent', true); // first, so a second render can't send two
      if (gone) return;
      await simulateFrom(welcomeFrom, lunchLater ?? nextBreak, lunchLater ? true : undefined);
    })().catch(() => {});
    return () => {
      gone = true;
    };
  }, [welcomeFrom?.id, day === fallbackDay]);

  function inviteFromBreak(b: PlannedBreak) {
    onInvite({ kinds: b.kind === 'meal' ? ['meal', 'break-together'] : ['break-together', 'meal'], start: b.start, end: b.end });
  }
  function inviteFromSession(s: ScheduleItem, preselect?: string[]) {
    onInvite({ kinds: ['sit-together', 'walk-over'], start: s.start, end: s.end, sessionId: s.programSessionId, sessionTitle: s.title, room: s.place, preselect });
  }
  // On a session with sitting together merged in: your own meetup gets more people (same invite, same doodles);
  // one you were invited to can't be changed by you, so that starts a new invite as usual.
  function inviteMore(s: ScheduleItem, inv: Invite) {
    if (!inv.outgoing) return inviteFromSession(s);
    onInvite({ kinds: ['sit-together'], start: inv.start, end: inv.end, sessionId: s.programSessionId, sessionTitle: s.title, room: s.place, addTo: inv.id, already: inv.recipientIds });
  }

  // Any meetup you sent can take more people: same invite, same drawings.
  function inviteMoreTo(inv: Invite) {
    onInvite({ kinds: [inv.kind], start: inv.start, end: inv.end, sessionId: inv.programSessionId, sessionTitle: inv.sessionTitle, addTo: inv.id, already: inv.recipientIds });
  }

  async function addProtected(kind: 'recharge' | 'off', from: number, minutes: number) {
    await putScheduleItem({
      id: `protect-${kind}-${from}`, // the same block twice (a double tap) overwrites instead of duplicating
      type: 'protected',
      protectedKind: kind,
      source: 'user',
      title: PROTECT_LABELS[kind].label,
      start: from,
      end: from + minutes * 60_000,
    });
    announce(`${PROTECT_LABELS[kind].label} protected, ${timeRangeSpoken(from, from + minutes * 60_000)}.`);
  }
  async function hideShapePrompt(inviteId: string) {
    await dismiss(`shapeprompt:${inviteId}`);
    announce('Hidden. The drawings are still on the meetup in your day.');
    // The card is gone: keep keyboard focus near, on that meetup's own button.
    setTimeout(() => document.querySelector<HTMLElement>(`[data-shape-for="${inviteId}"]`)?.focus(), 50);
  }

  const sessionsToday = dayItems.filter((i) => i.type === 'session').length;
  const lastDay = days.length > 0 && day === days[days.length - 1];

  // Just sent an invite: show its day, scroll to it and mark it for a moment.
  const highlightItem = highlight ? items.find((i) => i.type === 'invite' && i.inviteId === highlight) : undefined;
  useEffect(() => {
    if (!highlightItem) return;
    const d = startOfDay(highlightItem.start);
    if (d !== day) {
      setDay(d);
      return;
    }
    const t1 = setTimeout(() => document.querySelector('.day-row.just-added')?.scrollIntoView({ block: 'center' }), 50);
    const t2 = setTimeout(onHighlightShown, 4000);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [highlightItem?.id, day]);

  // F22: changing the day's energy says what it did to the day ("Two breathers added"), shown and read out once
  // the picks settle (arrowing through the choices saves each one; it shouldn't talk over every step).
  // Only breathers still to come: one that's already over getting longer isn't news.
  const breathersNow = plan.breaks.filter((b) => b.kind !== 'meal' && b.end > now).length;
  const lastPlan = useRef<{ day: number; level: string; breathers: number } | null>(null);
  const settled = useRef<{ day: number; breathers: number } | null>(null);
  const [changeNote, setChangeNote] = useState<string | null>(null);
  useEffect(() => {
    // Nothing to compare until the day has loaded (the empty placeholder has no breathers).
    if (!loaded) return void (lastPlan.current = null);
    const last = lastPlan.current;
    lastPlan.current = { day, level: dayLevel, breathers: breathersNow };
    if (!last || last.day !== day) {
      settled.current = { day, breathers: breathersNow };
      setChangeNote(null);
      return;
    }
    if (last.level === dayLevel) return;
    const from = settled.current?.day === day ? settled.current.breathers : last.breathers;
    const t = setTimeout(() => {
      settled.current = { day, breathers: breathersNow };
      const d = breathersNow - from;
      const words = ['No', 'One', 'Two', 'Three', 'Four', 'Five'];
      const count = (k: number) => `${k === 1 ? 'One breather' : `${words[k] ?? k} breathers`}`;
      setChangeNote(d > 0 ? `${count(d)} added.` : d < 0 ? `${count(-d)} fewer.` : breathersNow ? 'Same breathers, new lengths.' : null);
    }, 1200);
    return () => clearTimeout(t);
  }, [day, dayLevel, breathersNow, loaded]);

  // From People: hold up the Open to meet drawing for the session on now or next today (or lunch, if that's next).
  useEffect(() => {
    if (!openToMeetNext) return;
    onOpenToMeetShown?.();
    const next = rows.find((r) => (r.kind === 'session' || (r.kind === 'break' && r.brk.kind === 'meal')) && (r.kind === 'break' ? r.brk.end : r.item.end) > now);
    if (!next) return announce('Nothing left on today’s plan. Add a session to be open to meet there.');
    if (next.kind === 'session') setOpenFor({ key: next.item.programSessionId ?? next.item.id, title: next.item.title });
    else if (next.kind === 'break') setOpenFor({ key: `lunch:${dayKey(next.brk.start)}`, title: 'lunch' });
  }, [openToMeetNext]);

  // One-time tip about swiping cards, on touch screens only (swiping is touch-only), pointing at the first card
  // that's still to come.
  const coachKey = useMemo(() => {
    const r = rows.find((x) => x.kind === 'session' && x.item.end > now) ?? rows.find((x) => rowEnd(x) > now && x.kind !== 'protected');
    return r ? rowKey(r) : null;
  }, [rows, now]);
  const [coaching, setCoaching] = useState(false);
  useEffect(() => {
    if (!coachKey || coaching || typeof matchMedia !== 'function' || !matchMedia('(pointer: coarse)').matches) return;
    let gone = false;
    const t = setTimeout(() => {
      void getSetting('swipeHintSeen').then((seen) => {
        if (!seen && !gone && !document.querySelector('.findme')) setCoaching(true);
      });
    }, 800);
    return () => {
      gone = true;
      clearTimeout(t);
    };
  }, [coachKey]);
  const endCoaching = () => {
    setCoaching(false);
    void setSetting('swipeHintSeen', true).catch(() => {});
    // The tip scrolled down to its card; go back to the top of the day once it's closed.
    const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: still ? 'auto' : 'smooth' });
  };

  /** Where the now line goes: before the first row that hasn't started yet (today only; -1 elsewhere). */
  const nowAt = day === today ? (() => {
    const i = rows.findIndex((r) => rowStart(r) > now);
    return i === -1 ? rows.length : i;
  })() : -1;

  return (
    <section class="stack" aria-labelledby="today-heading">
      {/* Decor: a bridge across the top of the day. */}
      <BridgeSilhouette />
      <div>
        <h2 id="today-heading" ref={heading} tabIndex={-1}>
          {day === today ? 'Today' : dayLabel(day, 'long')}
        </h2>
        {/* The tab is "Today", but the page title says which day is showing. */}
        <DayTitle label={day === today ? null : dayLabel(day, 'long')} />
        <p class="muted">{day === today ? dayLabel(day, 'long') : 'Planning ahead'}</p>
      </div>
      {/* Opened on tomorrow because today is over: say so plainly, with a way back. */}
      {todayOver && day === dayAfter && days.includes(today) && (
        <p class="change-note day-moved">
          <span>Today’s plan is over, so here’s tomorrow.</span>{' '}
          <button type="button" class="button quiet inline" onClick={() => setDay(today)}>
            Back to today
          </button>
        </p>
      )}

      {days.length > 1 && <DayPicker days={days} day={day} onPick={setDay} />}

      {/* The day's energy and adding to it, always in the same row under the day picker. */}
      <div class="today-tools">
        {upcoming && <EnergyPicker key={day} day={day} isToday={day === today} level={dayLevel} set={energySet} name={name} now={now} />}
        <button
          type="button"
          class="button secondary add-btn"
          ref={addBtn}
          aria-label="Add to your day"
          aria-expanded={adding || protecting}
          aria-controls="add-menu"
          onClick={() => {
            if (protecting) return closeProtect();
            setAdding((a) => !a);
          }}
        >
          <span aria-hidden="true">+</span> Add
        </button>
        {/* Straight to protecting time, from now: for when you need a break more than a plan. */}
        {day === today && upcoming && !protecting && (
          <button
            type="button"
            class="button secondary"
            onClick={() => {
              setAdding(false);
              setBreakNow(true);
              setProtecting(true);
            }}
          >
            Take a break
          </button>
        )}
      </div>
      {adding && !protecting && (
        <div class="actions add-menu" id="add-menu" role="group" aria-label="Add to this day">
          <button type="button" class="button secondary" onClick={() => { setAdding(false); onAddSessions(day); }}>
            Sessions
          </button>
          <button type="button" class="button secondary" onClick={() => { setAdding(false); setBreakNow(false); setProtecting(true); }}>
            A break for yourself
          </button>
        </div>
      )}
      {protecting && (
        <div id="add-menu">
          <ProtectForm
            day={day}
            startNow={breakNow}
            sessions={dayItems.filter((i) => i.type === 'session' || i.type === 'invite')}
            onAdd={async (from, minutes) => {
              await addProtected('recharge', from, minutes);
              closeProtect();
            }}
            onCancel={closeProtect}
          />
        </div>
      )}

      {lastDay && (
        <div class="card stack export-reminder">
          <p>
            <strong>Last day.</strong> Export your people and follow-ups before you go: this device won’t keep them forever.
          </p>
          <div class="actions">
            <button type="button" class="button secondary" onClick={onRecap}>
              Your week and exports
            </button>
          </div>
        </div>
      )}
      {changeNote && (
        <p class="change-note" role="status">
          {changeNote}
        </p>
      )}

      {meetupNow?.invite && (
        <section class="card stack shape-now now-card" aria-labelledby="shape-now-heading">
          <h3 id="shape-now-heading">
            {meetupNow.item.start > now ? `Starting at ${clock(meetupNow.item.start)}` : 'On now'}: <DemoText text={inviteTitle(meetupNow.invite, meetupNow.invite.acceptedIds.map(nameOf))} />
          </h3>
          <p>{meetupContext(meetupNow.item, meetupNow.invite)}</p>
          <HoldUpThumbButton inv={meetupNow.invite} label="Hold up their drawing" big onClick={() => setShapeFor(meetupNow.invite!.id)} />
          <div class="actions">
            <button type="button" class="button quiet" onClick={() => void hideShapePrompt(meetupNow.invite!.id)}>
              Hide
            </button>
          </div>
        </section>
      )}

      <InvitesPanel
        key={`invites-${day}`}
        invites={day === today ? incoming : incoming.filter((i) => startOfDay(i.start) === day)}
        items={items}
        relay={relay}
        heldUntil={holding ? holding.end : null}
        paused={paused}
        onAccepted={(start) => setDay(startOfDay(start))}
        needsProfile={needsProfile}
        onYesNeedsProfile={onYesNeedsProfile}
        resumeYes={resumeYes}
        onResumed={onResumed}
      />

      <SuggestionsPanel
        ready={loaded}
        program={program}
        items={items}
        connections={connections}
        level={dayLevel}
        levelSet={energySet}
        breaks={plan.breaks}
        day={day}
        isToday={day === today}
        now={now}
        myTopics={myTopics}
        onInvite={onInvite}
      />

      {plan.headsUps.map((h, i) => (
        <HeadsUpCard key={i} h={h} onRecharge={(from, mins) => void addProtected('recharge', from, mins)} onEdit={() => onAddSessions(day)} />
      ))}

      <section aria-labelledby="rhythm-heading" class="stack">
        <h3 id="rhythm-heading" class="section-label">Your rhythm</h3>
        {loaded && sessionsToday === 0 && (
          <div class="card stack">
            <p class="lede">Wide open. Nice.</p>
            <p>Tap + Add for a few sessions, and your breathers and lunch fill in around them.</p>
          </div>
        )}
        {rows.length > 0 && (
          <ol class="day">
            {rows.map((r, i) => (
              <Fragment key={rowKey(r)}>
              {/* The now line: between the last row that has started and the next one, today only. */}
              {i === nowAt && <NowLine now={now} />}
              <DayRow
                key={rowKey(r)}
                r={r}
                now={now}
                connections={connections}
                nameOf={nameOf}
                relay={relay}
                onInviteFromSession={inviteFromSession}
                onInviteFromBreak={inviteFromBreak}
                onInviteMore={inviteMore}
                onShowShape={(inv) => setShapeFor(inv.id)}
                onOpenToMeet={(key, title) => setOpenFor({ key, title })}
                onInviteMoreTo={inviteMoreTo}
                open={openRow === rowKey(r)}
                onToggle={() => setOpenRow((k) => (k === rowKey(r) ? null : rowKey(r)))}
                swiped={swipedRow?.key === rowKey(r) ? swipedRow.side : null}
                onSwipe={(side) => setSwipedRow(side ? { key: rowKey(r), side } : null)}
                highlighted={!!highlight && meetupOf(r)?.invite?.id === highlight}
                coached={coaching && rowKey(r) === coachKey}
                noSitNudge={paused || (r.kind === 'session' && hiddenSits.includes(`sit:${r.item.programSessionId ?? r.item.id}`))}
                clashWith={
                  r.kind === 'protected' ? dayItems.find((i) => i.type === 'session' && overlaps(i, r.item))?.title : undefined
                }
              />
              </Fragment>
            ))}
            {nowAt === rows.length && <NowLine now={now} />}
          </ol>
        )}
      </section>

      {upcoming && <SimulateInvite key={`simulate-${day}`} connections={connections} nextBreak={nextBreak} heldUntil={holding ? holding.end : null} paused={paused} />}

      {openFor && (
        <OpenToMeetView
          sessionKey={openFor.key}
          title={openFor.title}
          onClose={() => setOpenFor(null)}
          onConnect={
            onConnect &&
            (() => {
              setOpenFor(null);
              onConnect();
            })
          }
        />
      )}

      {coaching && <SwipeHint onClose={endCoaching} />}

      {shapeFor && shapeInvite && <MeetupDoodleView invite={shapeInvite} people={connections} onClose={() => setShapeFor(null)} />}
    </section>
  );
}

/** A gold line across the day at the current time, with the time in words (so it isn't color alone). */
function NowLine({ now }: { now: number }) {
  return (
    <li class="now-line">
      <span class="now-time">Now · {clock(now)}</span>
    </li>
  );
}

/** Sets the browser tab title to the day being planned (e.g. "Saturday, December 5 · Drawbridge"), back to Today after. */
function DayTitle({ label }: { label: string | null }) {
  useEffect(() => {
    if (!label) return;
    const before = document.title;
    document.title = `${label} · Drawbridge`;
    return () => {
      document.title = before;
    };
  }, [label]);
  return null;
}
