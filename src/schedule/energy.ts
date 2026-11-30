// Today's energy (F22). One tap, changeable any time. No level is the "good" one.
import type { EnergyLevel, EnergySetting } from '../model/types';
import { dayKey } from '../program/program';

export const DEFAULT_ENERGY: EnergyLevel = 'up-for-it';

export interface EnergyInfo {
  level: EnergyLevel;
  label: string;
  glyph: string;
  line: string;
  /** Default breather length, minutes. */
  breather: number;
  /** Sessions in a row before suggesting a recharge. */
  stretch: number;
  /** Recharge length to suggest, minutes. */
  recharge: number;
}

export const ENERGY: Record<EnergyLevel, EnergyInfo> = {
  steady: {
    level: 'steady',
    label: 'Steady',
    glyph: '☾',
    line: 'Sessions first, easy pace, longer breathers.',
    breather: 30,
    stretch: 2,
    recharge: 30,
  },
  'up-for-it': {
    level: 'up-for-it',
    label: 'Up for it',
    glyph: '◐',
    line: 'A good mix of sessions, people and breathers.',
    breather: 20,
    stretch: 3,
    recharge: 20,
  },
  charged: {
    level: 'charged',
    label: 'Charged',
    glyph: '☀',
    line: 'Feeling good. More suggestions, quick breathers, room for a detour.',
    breather: 15,
    stretch: 4,
    recharge: 15,
  },
};

export const ENERGY_ORDER: EnergyLevel[] = ['steady', 'up-for-it', 'charged'];

/** Today's level: what was set today, or the default. Yesterday's choice doesn't carry over. */
export function energyToday(setting: EnergySetting | undefined, now = Date.now()): { level: EnergyLevel; setToday: boolean } {
  if (setting && dayKey(setting.setAt) === dayKey(now)) return { level: setting.level, setToday: true };
  return { level: DEFAULT_ENERGY, setToday: false };
}

/** Levels picked per day, by day key. Any day can be planned ahead ("easy on the last day"). */
export type EnergyDays = Record<string, EnergyLevel>;
/** Keep this many days; the oldest go first. A conference week needs a handful. */
export const MAX_ENERGY_DAYS = 30;

const isLevel = (v: unknown): v is EnergyLevel => typeof v === 'string' && (ENERGY_ORDER as string[]).includes(v);

/**
 * A day's level: what was picked for that day, else (for today only) the older single "today" setting, else the
 * default. `set` says whether someone chose it, so the picker knows to ask.
 */
export function energyForDay(
  days: EnergyDays | undefined,
  legacy: EnergySetting | undefined,
  day: number,
  fallback: EnergyLevel = DEFAULT_ENERGY,
): { level: EnergyLevel; set: boolean } {
  const picked = days?.[dayKey(day)];
  if (isLevel(picked)) return { level: picked, set: true };
  if (legacy && dayKey(legacy.setAt) === dayKey(day) && isLevel(legacy.level)) return { level: legacy.level, set: true };
  return { level: fallback, set: false };
}

/**
 * Before anyone picks, each day of the program starts on a different level, so trying the app shows all three:
 * day one Up for it, day two Steady (longer breathers, fewer suggestions), day three Charged (shorter breathers,
 * more suggestions, room for a wildcard session), then round again.
 */
const DAY_PATTERN: EnergyLevel[] = ['up-for-it', 'steady', 'charged'];
export const startingEnergy = (dayIndex: number): EnergyLevel => DAY_PATTERN[((dayIndex % 3) + 3) % 3]!;

/** The map with `day` set to `level`, trimmed to the most recent MAX_ENERGY_DAYS days. */
export function withEnergy(days: EnergyDays | undefined, day: number, level: EnergyLevel): EnergyDays {
  const next: EnergyDays = { ...(days ?? {}), [dayKey(day)]: level };
  const keys = Object.keys(next).sort(); // YYYY-MM-DD sorts by date
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_ENERGY_DAYS))) delete next[k];
  return next;
}
