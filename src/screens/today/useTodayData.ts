// Everything the Today screen shows from storage, kept current as it changes (see ui/useLive.ts).
import type { Connection, EnergySetting, Invite, ScheduleItem } from '../../model/types';
import type { EnergyDays } from '../../schedule/energy';
import { pendingIncoming } from '../../schedule/invites';
import { getSetting, listAllSchedule, listConnections, listInvites } from '../../storage/db';
import { useLive } from '../../ui/useLive';

export interface TodayData {
  items: ScheduleItem[];
  energy?: EnergySetting;
  energyDays?: EnergyDays;
  skipped: string[];
  invites: Invite[];
  /** Incoming invites waiting for an answer. */
  incoming: Invite[];
  connections: Connection[];
  /** Meetups whose "hold up their drawing" prompt was hidden. */
  hiddenPrompts: string[];
  /** Suggestions paused (no conversation starters either). */
  quiet: boolean;
}

const EMPTY: TodayData = { items: [], skipped: [], invites: [], incoming: [], connections: [], hiddenPrompts: [], quiet: false };

/**
 * `clockBucket` changes every few minutes so time-based tidying runs (unanswered invites go once their time
 * has come) even when nothing is written.
 */
export function useTodayData(clockBucket: number): TodayData {
  return (
    useLive(
      async () => {
        const incoming = await pendingIncoming(); // tidies invites first; it can delete some
        const [items, energy, energyDays, skipped, invites, connections, dismissed, quiet] = await Promise.all([
          listAllSchedule(),
          getSetting('energy'),
          getSetting('energyDays'),
          getSetting('skippedBreaks'),
          listInvites(),
          listConnections(),
          getSetting('dismissed'),
          getSetting('quietMode'),
        ]);
        return {
          items,
          energy,
          energyDays,
          skipped: skipped ?? [],
          invites,
          incoming,
          connections,
          hiddenPrompts: (dismissed ?? []).filter((k) => k.startsWith('shapeprompt:')),
          quiet: !!quiet,
        };
      },
      ['schedule', 'settings', 'invites', 'connections'],
      [clockBucket],
    ) ?? EMPTY
  );
}
