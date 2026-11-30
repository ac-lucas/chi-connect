// The program's days as a row of two-line buttons: weekday over date ("TUE / 1"), the same on Today and Add
// sessions. Each button's name is the full date, and the chosen one is pressed (weight and fill, not color alone).
import { dayLabel, startOfDay } from '../program/program';

export function DayPicker({ days, day, onPick }: { days: number[]; day: number; onPick: (d: number) => void }) {
  const today = startOfDay(Date.now());
  return (
    <div class="day-picker" role="group" aria-label="Day">
      {days.map((d) => {
        const date = new Date(d);
        return (
          <button key={d} type="button" aria-pressed={d === day} aria-label={d === today ? `Today, ${dayLabel(d, 'long')}` : dayLabel(d, 'long')} onClick={() => onPick(d)}>
            <span class="dp-wd">{d === today ? 'Today' : date.toLocaleDateString(undefined, { weekday: 'short' })}</span>
            <span class="dp-num">{date.getDate()}</span>
          </button>
        );
      })}
    </div>
  );
}
