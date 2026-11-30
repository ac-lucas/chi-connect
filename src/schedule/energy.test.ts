import { describe, expect, it } from 'vitest';
import { energyForDay, MAX_ENERGY_DAYS, withEnergy } from './energy';

const day = (d: number) => new Date(2027, 4, d).getTime();

describe('energy per day', () => {
  it('reads a day’s own pick, and only that day’s', () => {
    const days = withEnergy(undefined, day(11), 'charged');
    expect(energyForDay(days, undefined, day(11))).toEqual({ level: 'charged', set: true });
    expect(energyForDay(days, undefined, day(12))).toEqual({ level: 'up-for-it', set: false });
  });

  it('plans ahead: an easy last day and a big day two', () => {
    let days = withEnergy(undefined, day(14), 'steady');
    days = withEnergy(days, day(11), 'charged');
    expect(energyForDay(days, undefined, day(14)).level).toBe('steady');
    expect(energyForDay(days, undefined, day(11)).level).toBe('charged');
  });

  it('still reads the older single setting for its own day', () => {
    const legacy = { level: 'steady' as const, setAt: day(11) + 9 * 3_600_000 };
    expect(energyForDay(undefined, legacy, day(11))).toEqual({ level: 'steady', set: true });
    expect(energyForDay(undefined, legacy, day(12)).set).toBe(false);
    // A new pick for that day wins over the old one.
    expect(energyForDay(withEnergy(undefined, day(11), 'charged'), legacy, day(11)).level).toBe('charged');
  });

  it('ignores junk in storage', () => {
    expect(energyForDay({ '2027-05-11': 'turbo' as never }, undefined, day(11))).toEqual({ level: 'up-for-it', set: false });
  });

  it('keeps only the most recent days', () => {
    let days = {};
    for (let i = 1; i <= MAX_ENERGY_DAYS + 5; i++) days = withEnergy(days, new Date(2027, 0, i).getTime(), 'steady');
    const keys = Object.keys(days).sort();
    expect(keys).toHaveLength(MAX_ENERGY_DAYS);
    expect(keys[0]).toBe('2027-01-06');
  });
});
