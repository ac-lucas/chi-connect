import { useEffect, useMemo } from 'preact/hooks';
import { pickLine, talkOpeners } from '../data/icebreakers';
import { knownTagById } from '../model/tags';
import { randomId } from '../model/ids';
import type { Connection, EnergyLevel, ScheduleItem } from '../model/types';
import { atMinutes, dayKey, nextDay, onDay, sessionById, timeRange, timeRangeSpoken, clockTime } from '../program/program';
import type { Program } from '../program/types';
import { busyFrom, type Busy, type PlannedBreak } from '../schedule/breaks';
import { alsoGoing, namesList } from '../schedule/overlap';
import { findClashes, freeGaps, inSomething, pickWildcard, recentlyEnded, topicLine } from '../schedule/suggest';
import { deleteScheduleItem, dismiss, getSetting, putCatchUp, putScheduleItem, setSetting } from '../storage/db';
import { announce } from '../ui/announce';
import { keepingFocus } from '../ui/focus';
import { useLive } from '../ui/useLive';
import type { InviteDraft } from './InviteScreen';

interface Props {
  program: Program;
  items: ScheduleItem[];
  connections: Connection[];
  level: EnergyLevel;
  /** The day's planned lunch and breathers: lunch counts as busy when looking for a free stretch. */
  breaks: PlannedBreak[];
  /** Midnight of the day being shown. */
  day: number;
  isToday: boolean;
  /** The time now, from the screen's clock (the panel has no timer of its own). */
  now: number;
  myTopics: string[];
  onInvite: (d: InviteDraft) => void;
}

const NUDGE_CAP: Record<EnergyLevel, number> = { steady: 2, 'up-for-it': 3, charged: 5 };
const MIN = 60_000;
const clock = clockTime;

/**
 * Suggestions for the day: a clash to settle (F23), talk about the talk (F24) or a nudge with an icebreaker (F16, F17),
 * and a wildcard session (F15) when energy is Charged or Up for it. Quiet mode, snooze and the daily cap (F18) apply to everything
 * except clashes, which are about your own plan. Nothing shows during a session or protected time.
 */
export function SuggestionsPanel({ program, items, connections, level, breaks, day, isToday, now, myTopics, onInvite }: Props) {
  const settings = useLive(
    async () => ({ dismissed: (await getSetting('dismissed')) ?? [], quiet: !!(await getSetting('quietMode')), snoozeUntil: (await getSetting('snoozeUntil')) ?? 0 }),
    ['settings'],
  );
  const { dismissed, quiet, snoozeUntil } = settings ?? { dismissed: [] as string[], quiet: false, snoozeUntil: 0 };

  const saved = items.filter((i) => i.type === 'session');
  const daySaved = onDay(saved, day);
  const quietNow = quiet || snoozeUntil > now || (isToday && inSomething(items, now));
  const seenToday = dismissed.filter((k) => k.startsWith(`seen:${dayKey(now)}:`)).length;

  async function hide(key: string, message?: string) {
    await dismiss(key);
    if (message) announce(message);
  }

  // F23: a clash between two saved sessions. Keep one; the other goes to Catch up later with its papers.
  const clash = findClashes(daySaved).find(([a, b]) => !dismissed.includes(`clash:${a.id}:${b.id}`));
  async function keep(keepIt: ScheduleItem, other: ScheduleItem) {
    const s = sessionById(program, other.programSessionId);
    await putCatchUp({ programSessionId: other.programSessionId ?? other.id, title: other.title, start: other.start, papers: s?.papers, reason: 'clash', addedAt: Date.now() });
    await deleteScheduleItem(other.id);
    announce(`Kept ${keepIt.title}. ${other.title} is in Catch up later${s?.papers?.length ? ', with its papers' : ''}.`);
  }

  // F24 / F16: a session just ended.
  const ended = isToday ? recentlyEnded(saved, now) : null;
  const endedSession = ended && sessionById(program, ended.programSessionId);
  const going = ended ? alsoGoing(ended.programSessionId, connections) : [];
  const topic = endedSession?.topics[0] ? (knownTagById(endedSession.topics[0])?.label ?? null) : null;
  const talkKey = ended ? `talk:${ended.id}` : '';
  const nudgeKey = ended ? `nudge:${ended.id}` : '';
  const seenKey = ended ? `seen:${dayKey(now)}:${ended.id}` : '';
  // Under the daily cap, or this one already counted (it was shown): counting it must not hide it again.
  const underCap = seenToday < NUDGE_CAP[level] || (!!seenKey && dismissed.includes(seenKey));
  const showTalk = !!ended && going.length > 0 && !dismissed.includes(talkKey) && !quietNow && underCap;
  const showNudge = !!ended && going.length === 0 && !dismissed.includes(nudgeKey) && !quietNow && underCap;
  useEffect(() => {
    if ((showTalk || showNudge) && seenKey && !dismissed.includes(seenKey)) void dismiss(seenKey); // counts towards the daily cap
  }, [showTalk, showNudge, seenKey]);

  // F15: wildcard, today or a day ahead. Charged: up to two a day, in any free half hour. Up for it: one now and
  // then, only in a free hour or more. Steady: none. "Not today" hides them for that day.
  const wildKey = `wildcard:${dayKey(day)}`;
  const wildTaken = daySaved.filter((s) => s.fromWildcard).length;
  const wildCap = level === 'charged' ? 2 : level === 'up-for-it' ? 1 : 0;
  const wildMinGap = level === 'charged' ? 30 : 60;
  // The pick scans the whole program, so it's worked out again only when its inputs change (not on every clock tick
  // or row tap): `now` counts by the minute, and topics by their text (the list is rebuilt on every render upstream).
  const minute = Math.floor(now / MIN);
  const topicsKey = myTopics.join('\n');
  const wildOn = nextDay(day) > now && wildTaken < wildCap && !quietNow && !dismissed.includes(wildKey);
  const { wildcard, lastEnd } = useMemo(() => {
    if (!wildOn) return { wildcard: null, lastEnd: 0 };
    // Snooze and "not during a session" apply here too (NUD-2), not just quiet mode.
    const busy: Busy[] = busyFrom(onDay(items, day), new Set());
    for (const b of breaks) if (b.kind === 'meal') busy.push({ id: b.key, start: b.start, end: b.end, kind: 'meetup' });
    const from = Math.max(minute * MIN, atMinutes(day, 8 * 60));
    const end = Math.max(atMinutes(day, 18 * 60), ...busy.map((b) => b.end));
    const gaps = freeGaps([...busy, { id: 'end', start: end, end: end + MIN, kind: 'session' }], from, wildMinGap);
    return { wildcard: pickWildcard(program, gaps, myTopics, new Set(saved.map((x) => x.programSessionId ?? ''))), lastEnd: end };
  }, [wildOn, program, items, breaks, day, minute, topicsKey, wildMinGap]);
  const wildGoing = wildcard ? alsoGoing(wildcard.session.id, connections) : [];

  async function addWildcard() {
    if (!wildcard) return;
    const s = wildcard.session;
    await putScheduleItem({ id: randomId(), type: 'session', source: 'user', programSessionId: s.id, title: s.title, place: s.room, start: s.start, end: s.end, fromWildcard: true });
    announce(`Added ${s.title}. Enjoy the detour.`);
  }

  async function snooze() {
    await setSetting('snoozeUntil', Date.now() + 60 * MIN);
    announce('Snoozed for an hour.');
  }

  const controls = (key: string) => (
    <div class="actions">
      <button type="button" class="button quiet" onClick={() => void keepingFocus(() => hide(key, 'Got it.'))}>
        Not now
      </button>
      <button type="button" class="button quiet" onClick={() => void snooze()}>
        Snooze 1 hour
      </button>
    </div>
  );

  if (!clash && !showTalk && !showNudge && !wildcard) return null;

  return (
    <section class="stack" aria-label="Suggestions">
      {clash && (
        <div data-row class="card stack heads-up">
          <p>
            <strong>Two at once.</strong> Keep one, and the other moves to your Catch Up Later list on the You tab
            {sessionById(program, clash[1].programSessionId)?.papers?.length ? ', with its papers to read after' : ''}.
          </p>
          {/* Full titles, each with its own Keep button: titles are long, so they never go inside a button. */}
          <ul class="clash-options">
            {([0, 1] as const).map((i) => (
              <li key={clash[i].id}>
                <span class="clash-title">{clash[i].title}</span>
                <button
                  type="button"
                  class="button secondary"
                  aria-label={`Keep ${clash[i].title}`}
                  onClick={() => void keepingFocus(() => keep(clash[i], clash[1 - i]!))}
                >
                  Keep this one
                </button>
              </li>
            ))}
          </ul>
          <div class="actions">
            <button type="button" class="button quiet" onClick={() => void hide(`clash:${clash[0].id}:${clash[1].id}`, 'Keeping both.')}>
              Keep both
            </button>
          </div>
        </div>
      )}

      {showTalk && ended && (
        <div data-row class="card stack suggestion">
          <p>
            <strong>{ended.title}</strong> just ended. You and {namesList(going)} were both there. Ten minutes to compare notes?
          </p>
          <ul class="openers" aria-label="Things to ask">
            {talkOpeners(ended.title, topic).map((o) => (
              <li key={o}>{o}</li>
            ))}
          </ul>
          <div class="actions">
            <button
              type="button"
              class="button"
              onClick={() => {
                const start = Math.ceil((Date.now() + 5 * MIN) / (5 * MIN)) * 5 * MIN;
                onInvite({ kinds: ['catch-up'], start, end: start + 10 * MIN, sessionId: ended.programSessionId, sessionTitle: ended.title, room: ended.place, preselect: going.map((g) => g.id) });
              }}
            >
              Invite {going.length === 1 ? going[0]!.profile.displayName : 'them'}
            </button>
          </div>
          {controls(talkKey)}
        </div>
      )}

      {showNudge && ended && (
        <div data-row class="card stack suggestion">
          <p>
            <strong>{ended.title}</strong> just ended.
            {endedSession && topicLine(program, endedSession) ? ` ${topicLine(program, endedSession)}` : ''}
          </p>
          <p>
            If you get chatting on the way out: <em>{pickLine('after-talk', ended.id)}</em>
          </p>
          {controls(nudgeKey)}
        </div>
      )}

      {wildcard && (
        <div data-row class="card stack suggestion wildcard">
          <p>
            <strong>Wildcard.</strong> You’re {level === 'charged' ? 'Charged' : 'up for it'} and free{' '}
            {wildcard.gap.start <= now + MIN ? 'now' : `from ${clock(wildcard.gap.start)}`}
            {wildcard.gap.end < lastEnd ? ` until ${clock(wildcard.gap.end)}` : ' for the rest of the day'}.{' '}
            {wildcard.near ? (
              <>
                <strong>{wildcard.session.title}</strong> is next door to your interest in {wildcard.near}.
              </>
            ) : (
              <>
                Here’s something a bit different: <strong>{wildcard.session.title}</strong>.
              </>
            )}{' '}
            Fancy a detour?
          </p>
          <p class="muted">
            <span aria-hidden="true">{timeRange(wildcard.session.start, wildcard.session.end)}</span>
            <span class="visually-hidden">{timeRangeSpoken(wildcard.session.start, wildcard.session.end)}</span>
            {wildcard.session.room && ` · ${wildcard.session.room}`}
          </p>
          {wildGoing.length > 0 && <p class="also-going">{namesList(wildGoing)} {wildGoing.length === 1 ? 'is' : 'are'} going.</p>}
          <div class="actions">
            <button type="button" class="button" onClick={() => void addWildcard()}>
              Add it
            </button>
            <button
              type="button"
              class="button secondary"
              onClick={() =>
                onInvite({
                  kinds: ['sit-together', 'walk-over'],
                  start: wildcard!.session.start,
                  end: wildcard!.session.end,
                  sessionId: wildcard!.session.id,
                  sessionTitle: wildcard!.session.title,
                  room: wildcard!.session.room,
                  preselect: wildGoing.map((g) => g.id),
                })
              }
            >
              Invite someone along
            </button>
            <button type="button" class="button quiet" onClick={() => void keepingFocus(() => hide(wildKey, 'No wildcard today.'))}>
              Not today
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
