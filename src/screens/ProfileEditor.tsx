import { useEffect, useRef, useState } from 'preact/hooks';
import { setLeaveGuard } from '../ui/leaveGuard';
import { CloseButton } from '../ui/CloseButton';
import { checkDraft, toSharedProfile, type DraftErrors, type DraftField, type ProfileDraft } from '../model/profile';
import { LIMITS } from '../model/text';
import type { ShareChoices } from '../model/types';
import { announce } from '../ui/announce';
import { useScreenHeading } from '../ui/useScreenHeading';
import { ProfileCard } from './ProfileCard';
import { TagPicker } from './TagPicker';

interface Props {
  initial: ProfileDraft;
  mode: 'create' | 'edit';
  onSave: (draft: ProfileDraft) => Promise<void>;
  onCancel?: () => void;
  /** Create only: why it's asking now ("To say yes, Mina needs to know who you are."). */
  reason?: string;
}

const SHARE_LABELS: Record<keyof ShareChoices, string> = {
  role: 'What you do',
  company: 'Company or organization',
  city: 'City',
  links: 'Links',
  tags: 'Topics and what you’re here as',
};

export function ProfileEditor({ initial, mode, onSave, onCancel, reason }: Props) {
  const [draft, setDraft] = useState<ProfileDraft>(initial);
  const [errors, setErrors] = useState<DraftErrors>({});
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const heading = useScreenHeading<HTMLHeadingElement>();

  const set = <K extends keyof ProfileDraft>(key: K, value: ProfileDraft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  // Back or Escape with unsaved changes asks first (the Close and Cancel buttons say "without saving" already).
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  useEffect(() => {
    setLeaveGuard(dirty && !saving ? () => window.confirm('Leave without saving your changes?') : null);
    return () => setLeaveGuard(null);
  }, [dirty, saving]);
  const errorProps = (field: DraftField) =>
    errors[field] ? { 'aria-invalid': true as const, 'aria-describedby': `${field}-error` } : {};
  const errorText = (field: DraftField) =>
    errors[field] ? (
      <p id={`${field}-error`} class="error">
        {errors[field]}
      </p>
    ) : null;

  async function submit(e: Event) {
    e.preventDefault();
    const { clean, errors: errs } = checkDraft(draft);
    setErrors(errs);
    const firstBad = Object.keys(errs)[0];
    if (firstBad) {
      announce('A couple of things need a look.');
      form.current?.querySelector<HTMLElement>(`#${firstBad}`)?.focus();
      return;
    }
    setSaving(true);
    setSaveFailed(false);
    try {
      await onSave(clean);
    } catch {
      setSaveFailed(true);
      announce('That didn’t save. Try again, or reload the page.');
    } finally {
      setSaving(false);
    }
  }

  const preview = toSharedProfile(checkDraft(draft).clean);

  return (
    <form ref={form} class="stack" onSubmit={submit} noValidate>
      {onCancel && <CloseButton onClick={onCancel} label="Close without saving" />}
      <div>
        <h2 ref={heading} tabIndex={-1}>
          {mode === 'create' ? 'Hi. Let’s set you up.' : 'Edit your profile'}
        </h2>
        {mode === 'create' && reason && <p class="lede">{reason}</p>}
        {mode === 'create' && <p class={reason ? undefined : 'lede'}>Only your name is required.</p>}
      </div>

      <div class="field">
        <label for="displayName">Your name</label>
        <input
          id="displayName"
          type="text"
          autocomplete="name"
          maxLength={LIMITS.displayName}
          value={draft.displayName}
          onInput={(e) => set('displayName', e.currentTarget.value)}
          required
          {...errorProps('displayName')}
        />
        {errorText('displayName')}
      </div>

      <div class="field">
        <label for="role">What you do (optional)</label>
        <span class="hint" id="role-hint">
          For example: PhD student, UX researcher, designer.
        </span>
        <input
          id="role"
          type="text"
          autocomplete="organization-title"
          maxLength={LIMITS.role}
          aria-describedby="role-hint"
          value={draft.role}
          onInput={(e) => set('role', e.currentTarget.value)}
        />
      </div>

      <div class="field">
        <label for="company">Company or organization (optional)</label>
        <span class="hint" id="company-hint">
          For example: a university, lab or studio.
        </span>
        <input
          id="company"
          type="text"
          autocomplete="organization"
          maxLength={LIMITS.company}
          aria-describedby="company-hint"
          value={draft.company}
          onInput={(e) => set('company', e.currentTarget.value)}
        />
      </div>

      <div class="field">
        <label for="city">City (optional)</label>
        <input
          id="city"
          type="text"
          autocomplete="address-level2"
          maxLength={LIMITS.city}
          value={draft.city}
          onInput={(e) => set('city', e.currentTarget.value)}
        />
      </div>

      <fieldset class="stack">
        <legend>Links (optional)</legend>
        <p class="hint">A website, portfolio or LinkedIn. Up to {LIMITS.links}.</p>
        {draft.links.map((link, i) => (
          <div class="field" key={i}>
            <label for={`link${i}`}>Link {i + 1}</label>
            <input
              id={`link${i}`}
              type="url"
              inputMode="url"
              autocomplete="url"
              maxLength={LIMITS.link}
              value={link}
              onInput={(e) => {
                const links = [...draft.links];
                links[i] = e.currentTarget.value;
                set('links', links);
              }}
              {...errorProps(`link${i}`)}
            />
            {errorText(`link${i}`)}
          </div>
        ))}
      </fieldset>

      <TagPicker value={draft.tags} onChange={(tags) => set('tags', tags)} />

      <fieldset>
        <legend>Shared when you connect</legend>
        <p class="hint">Your name is always shared. Choose the rest.</p>
        {(Object.keys(SHARE_LABELS) as (keyof ShareChoices)[]).map((key) => (
          <label class="check" key={key}>
            <input
              type="checkbox"
              checked={draft.share[key]}
              onChange={(e) => set('share', { ...draft.share, [key]: e.currentTarget.checked })}
            />
            {SHARE_LABELS[key]}
          </label>
        ))}
      </fieldset>

      <section aria-labelledby="preview-heading" class="stack">
        <h3 id="preview-heading">What people see when you connect</h3>
        <ProfileCard profile={preview} compact />
      </section>

      {saveFailed && (
        <div class="card stack" role="alert">
          <p class="error">That didn’t save.</p>
          <p>
            Try again. If it keeps happening, reload the page: this browser may be blocking storage (private browsing
            can do that).
          </p>
          <div class="actions">
            <button type="button" class="button secondary" onClick={() => location.reload()}>
              Reload
            </button>
          </div>
        </div>
      )}

      {/* Only the name is required, so Save stays in reach at the bottom of the screen instead of after every field. */}
      <div class="actions sticky-save">
        <button type="submit" class="button" disabled={saving}>
          {saving ? 'Saving…' : mode === 'create' ? 'Save and continue' : 'Save changes'}
        </button>
        {onCancel && (
          <button type="button" class="button secondary" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
