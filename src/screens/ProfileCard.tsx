import type { SharedProfile } from '../model/types';
import { isCommunityTag } from '../model/tags';

/** Shows a profile as another person would see it. All text is rendered as text, never as HTML. */
/** `hideName`: the name is already the screen's title, so the card shows the rest without repeating it. */
/** `compact`: smaller topic tags, for previews (a full set of topics otherwise fills the screen). */
export function ProfileCard({ profile, headingLevel = 3, hideName = false, compact = false }: { profile: SharedProfile; headingLevel?: 2 | 3; hideName?: boolean; compact?: boolean }) {
  const H = headingLevel === 2 ? 'h2' : 'h3';
  const line = [profile.role, profile.company, profile.city].filter(Boolean).join(' · ');
  return (
    <div class={`card stack${compact ? ' compact' : ''}`}>
      {(!hideName || line) && (
        <div>
          {!hideName && (
            <H dir="auto" class="profile-name">
              {profile.displayName || 'Your name'}
            </H>
          )}
          {line && <p class="muted">{line}</p>}
        </div>
      )}
      {/* "You're here as" (Student, Here solo…) on its own line, apart from topics. */}
      {profile.tags && profile.tags.some(isCommunityTag) && (
        <p class="muted">Here as: {profile.tags.filter(isCommunityTag).map((t) => t.label).join(', ')}</p>
      )}
      {profile.tags && profile.tags.some((t) => !isCommunityTag(t)) && (
        <ul class="chips" aria-label="Topics">
          {profile.tags.filter((t) => !isCommunityTag(t)).map((t) => (
            <li key={t.key} class="chip static">
              {t.label}
            </li>
          ))}
        </ul>
      )}
      {profile.links && profile.links.length > 0 && (
        <ul aria-label="Links">
          {profile.links.map((href) => (
            <li key={href}>
              <a href={href} target="_blank" rel="noopener noreferrer">
                {href.replace(/^https:\/\//, '').replace(/\/$/, '')}
              <span class="visually-hidden"> (opens in a new tab)</span></a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
