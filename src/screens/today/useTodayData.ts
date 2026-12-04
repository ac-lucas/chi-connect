// Everything the Today screen shows from storage, kept current as it changes (see ui/useLive.ts).
import type { Connection, Invite, ScheduleItem } from '../../model/types';
import type { EnergyDays } from '../../schedule/energy';
import { pendingIncoming } from '../../schedule/invites';
import { getSetting, listAllSchedule, listConnections, listInvites } from '../../storage/db';
import { useLive } from '../../ui/useLive';

export interface TodayData {
  items: ScheduleItem[];
  energyDays?: EnergyDays;
  skipped: string[];
  invites: Invite[];
  /** Incoming invites waiting for an answer. */
  incoming: Invite[];
  connections: Connection[];
  /** Meetups whose "hold up their drawing" prompt was hidden. */
  hiddenPrompts: string[];
  /** Sessions whose "Sit together?" nudge was hidden (sit:<session id>). */
  hiddenSits: string[];
  /** Paused on the You tab: suggestions stop and invites wait. */
  paused: boolean;
  /** False until storage has been read once, so nothing is worked out from an empty placeholder. */
  loaded: boolean;
}

const EMPTY: TodayData = { items: [], skipped: [], invites: [], incoming: [], connections: [], hiddenPrompts: [], hiddenSits: [], paused: false, loaded: false };

/**
 * `clockBucket` changes every few minutes so time-based tidying runs (unanswered invites go once their time
 * has come) even when nothing is written.
 */
export function useTodayData(clockBucket: number): TodayData {
  return (
    useLive(
      async () => {
        const incoming = await pendingIncoming(); // tidies invites first; it can delete some
        const [items, energyDays, skipped, invites, connections, dismissed, paused] = await Promise.all([
          listAllSchedule(),
          getSetting('energyDays'),
          getSetting('skippedBreaks'),
          listInvites(),
          listConnections(),
          getSetting('dismissed'),
          getSetting('quietMode'),
        ]);
        return {
          items,
          energyDays,
          skipped: skipped ?? [],
          invites,
          incoming,
          connections,
          hiddenPrompts: (dismissed ?? []).filter((k) => k.startsWith('shapeprompt:')),
          hiddenSits: (dismissed ?? []).filter((k) => k.startsWith('sit:')),
          paused: !!paused,
          loaded: true,
        };
      },
      ['schedule', 'settings', 'invites', 'connections'],
      [clockBucket],
    ) ?? EMPTY
  );
}
