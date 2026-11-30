// A day's energy (F22): a one-line summary with Change, or the three choices. Any day can be set ahead
// ("easy on the last day"); today asks first thing, other days show the default until someone picks.
// Arrow keys move through radios and select as they go (WCAG 3.2.2): each pick is saved but the choices stay open;
// Done closes them. The screen reader reads each option as it's reached, so picks aren't announced.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { EnergyLevel } from '../../model/types';
import { dayLabel } from '../../program/program';
import { ENERGY, ENERGY_ORDER, withEnergy } from '../../schedule/energy';
import { getSetting, setSetting } from '../../storage/db';
import { announce } from '../../ui/announce';

function greeting(hour: number): string {
  if (hour < 5) return 'Still up';
  if (hour < 12) return 'Morning';
  if (hour < 17) return 'Afternoon';
  return 'Evening';
}

interface Props {
  /** Local midnight of the day shown. */
  day: number;
  isToday: boolean;
  level: EnergyLevel;
  /** Whether someone picked this day's level (else it's the default). */
  set: boolean;
  name: string;
  now: number;
}

export function EnergyPicker({ day, isToday, level, set, name, now }: Props) {
  const [changing, setChanging] = useState(false);
  const changeBtn = useRef<HTMLButtonElement>(null);
  const group = useRef<HTMLFieldSetElement>(null);
  /** The one-line descriptions show until the first Done; after that a word and an icon are enough. */
  const [explained, setExplained] = useState(true);
  useEffect(() => {
    void getSetting('energyExplained').then((e) => setExplained(!!e));
  }, []);

  const whose = isToday ? 'Today’s energy' : `Energy for ${dayLabel(day, 'long')}`;

  async function save(l: EnergyLevel) {
    await setSetting('energyDays', withEnergy(await getSetting('energyDays'), day, l));
  }
  async function choose(l: EnergyLevel) {
    setChanging(true);
    await save(l);
  }
  async function done() {
    // Nothing saved yet: Done confirms what's selected (the default), no need to pick twice.
    if (!set) await save(level);
    if (!explained) void setSetting('energyExplained', true);
    setChanging(false);
    setTimeout(() => changeBtn.current?.focus(), 0); // keep focus where the choices were
    announce(`${whose}: ${ENERGY[level].label}. ${isToday ? 'Your day’s been updated.' : 'That day’s been updated.'}`);
  }
  function open() {
    setChanging(true);
    setTimeout(() => group.current?.querySelector<HTMLInputElement>('input:checked')?.focus(), 0);
  }

  // Today asks until it's set; other days stay folded so planning ahead is one tap away, not in the way.
  if (!changing && (set || !isToday)) {
    return (
      <div class="energy-summary">
        <p>
          <span aria-hidden="true">{ENERGY[level].glyph} </span>
          {whose}: <strong>{ENERGY[level].label}</strong>
          {!set && <span class="muted"> (not picked yet)</span>}
        </p>
        <button type="button" class="button quiet" ref={changeBtn} aria-label={`${set ? 'Change' : 'Pick'} ${isToday ? 'today’s energy' : `energy for ${dayLabel(day, 'long')}`}`} onClick={open}>
          {set ? 'Change' : 'Pick'}
        </button>
      </div>
    );
  }
  return (
    <fieldset class="energy" ref={group}>
      <legend>
        {set ? whose : isToday ? `${greeting(new Date(now).getHours())}${name ? `, ${name}` : ''}. How’s your energy?` : `How do you want ${dayLabel(day, 'long')} to go?`}
      </legend>
      <div class="energy-options">
        {ENERGY_ORDER.map((l) => (
          <label key={l} class={`energy-option${l === level ? ' chosen' : ''}`}>
            <input type="radio" name="energy" value={l} checked={l === level} onChange={() => void choose(l)} />
            <span class="energy-glyph" aria-hidden="true">
              {ENERGY[l].glyph}
            </span>
            <span class="energy-label">{ENERGY[l].label}</span>
            {!explained && <span class="energy-line">{ENERGY[l].line}</span>}
          </label>
        ))}
      </div>
      <div class="actions">
        <button type="button" class="button secondary" onClick={() => void done()}>
          Done
        </button>
      </div>
    </fieldset>
  );
}
