// A button that asks first, in place: the question and its two answers replace the button until one is picked.
// Focus goes to the confirm button when it appears, and back to the original button on "keep".
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { keepingFocus } from './focus';

export function ConfirmButton({
  label,
  ariaLabel,
  question,
  confirmLabel = label,
  keepLabel = 'Keep it',
  onConfirm,
  ask = true,
  card = false,
}: {
  label: string;
  /** A fuller name for the button, when `label` alone is ambiguous in a list. */
  ariaLabel?: string;
  question: ComponentChildren;
  confirmLabel?: string;
  keepLabel?: string;
  onConfirm: () => void | Promise<void>;
  /** False: no question, it just happens (for things that tell no one and can be undone). */
  ask?: boolean;
  /** Show the question as a card (a page's main action) rather than inline in a row. */
  card?: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const confirmBtn = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirming) confirmBtn.current?.focus();
  }, [confirming]);

  if (!confirming) {
    return (
      <button type="button" class="button danger-text" ref={trigger} aria-label={ariaLabel} onClick={() => (ask ? setConfirming(true) : void keepingFocus(onConfirm))}>
        {label}
      </button>
    );
  }
  const keep = () => {
    setConfirming(false);
    setTimeout(() => trigger.current?.focus(), 0);
  };
  const buttons = (
    <>
      <button type="button" class="button danger" ref={confirmBtn} onClick={() => void keepingFocus(onConfirm)}>
        {confirmLabel}
      </button>
      <button type="button" class={card ? 'button secondary' : 'button quiet'} onClick={keep}>
        {keepLabel}
      </button>
    </>
  );
  return card ? (
    <div class="card stack" role="group" aria-label={ariaLabel ?? label}>
      <p>{question}</p>
      <div class="actions">{buttons}</div>
    </div>
  ) : (
    <span role="group" aria-label={`${ariaLabel ?? label}?`} class="inline-confirm">
      <span>{question}</span> {buttons}
    </span>
  );
}
