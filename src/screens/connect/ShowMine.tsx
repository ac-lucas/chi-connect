import { useEffect, useState } from 'preact/hooks';
import { fitLink } from '../../connect/payload';
import { QrCode } from '../../connect/QrCode';
import { toSharedProfile } from '../../model/profile';
import type { Intro, Profile } from '../../model/types';
import { createSixDigitCode, hasKeys, INTRO_KEEP_MS, INTRO_TTL_MS, introPayload, newIntro } from '../../relay/protocol';
import { RelayError, type Transport } from '../../relay/transport';
import { canStoreCryptoKeys, getHome, getIntros, saveIntros } from '../../storage/db';
import { splitAddress } from '../../relay/address';
import { announce } from '../../ui/announce';

const REUSE_IF_MORE_THAN_MS = 2 * 60 * 60 * 1000;

/** Reuse a recent one-way code if it has a good while left; otherwise make a new one. */
async function currentIntro(relay: Transport, now = Date.now()): Promise<Intro> {
  // Intros from before codes carried keys can't open requests any more, so they are dropped here.
  const kept = (await getIntros()).filter((i) => hasKeys(i) && i.expiresAt + INTRO_KEEP_MS > now);
  let intro = kept.find((i) => i.expiresAt - now > REUSE_IF_MORE_THAN_MS);
  if (!intro) {
    const home = await getHome();
    intro = await newIntro(home, now, { exportable: !(await canStoreCryptoKeys()) });
    kept.push(intro);
  }
  // Saved before its mailbox is registered, so a sync starting now already counts it as in use.
  await saveIntros(kept.slice(-10));
  // Register its mailbox now, so requests can arrive. Fine if offline: the next sync does it.
  if (intro.expiresAt > now + INTRO_TTL_MS - 60_000) relay.register(await getHome(), [splitAddress(intro.mailboxId).box]).catch(() => {});
  return intro;
}

/** Keep a code's CPace share on its intro, so a request sent with that code can be opened when it arrives. */
async function keepCodeShare(nonce: string, share: NonNullable<Intro['codeShares']>[number]) {
  const all = await getIntros();
  await saveIntros(all.map((i) => (i.nonce === nonce ? { ...i, codeShares: [...(i.codeShares ?? []), share].slice(-5) } : i)));
}

interface Props {
  profile: Profile;
  relay: Transport;
}

/** The "Show mine" half of Connect: your QR code and six-digit code, for someone to send you a request. */
export function ShowMine({ profile, relay }: Props) {
  const [link, setLink] = useState<string | null>(null);
  const [leftOut, setLeftOut] = useState<string[]>([]);
  const [expiresAt, setExpiresAt] = useState(0);
  const [six, setSix] = useState<{ code: string; expiresAt: number } | null>(null);
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [makeFailed, setMakeFailed] = useState(false);
  const [intro, setIntro] = useState<Intro | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const intro = await currentIntro(relay);
        const fitted = await fitLink(introPayload(toSharedProfile(profile), intro), location.href);
        if (!live) return;
        setLink(fitted.link);
        setIntro(intro);
        setLeftOut(fitted.leftOut);
        setExpiresAt(intro.expiresAt);
      } catch {
        // Say so rather than "Making your code…" forever.
        if (live) setMakeFailed(true);
      }
    })();
    return () => {
      live = false;
    };
  }, [profile, relay]);

  useEffect(() => {
    if (!six) return;
    // Ticks only while the code is live: once it has run out there's nothing left to count down.
    const t = setInterval(() => {
      const at = Date.now();
      setNow(at);
      if (at >= six.expiresAt) clearInterval(t);
    }, 1000);
    return () => clearInterval(t);
  }, [six]);

  const sixLeft = six ? Math.max(0, Math.ceil((six.expiresAt - now) / 1000)) : 0;
  useEffect(() => {
    if (six && sixLeft === 0) announce('Your six-digit code has expired. Get a new one if you need it.');
  }, [six, sixLeft === 0]);
  // One warning before it runs out (the limit is a security limit: a short-lived code is hard to guess).
  useEffect(() => {
    if (six && sixLeft === 20) announce('20 seconds left on your code. “New code” makes another.');
  }, [six, sixLeft === 20]);
  const mins = Math.floor(sixLeft / 60);
  const secs = sixLeft % 60;
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  /** "1 minute 45 seconds", "2 minutes", "30 seconds": read out instead of "1:45". */
  const leftSpoken = [mins ? plural(mins, 'minute') : '', secs || !mins ? plural(secs, 'second') : ''].filter(Boolean).join(' ');

  async function getSix(speak = true) {
    if (!link || !intro) return;
    setBusy(true);
    setProblem(null);
    try {
      const made = await createSixDigitCode(relay, intro);
      await keepCodeShare(intro.nonce, made.share);
      setSix(made);
      setNow(Date.now());
      if (speak) announce(`Your code is ${made.code.split('').join(' ')}. It works once, for 2 minutes.`);
    } catch (e) {
      const msg =
        e instanceof RelayError && e.problem === 'offline'
          ? 'You seem to be offline. The QR code still works.'
          : e instanceof RelayError && e.problem === 'slow-down'
            ? 'That’s a lot of codes. Wait a few minutes and try again.'
            : 'Couldn’t make a code just now. The QR code still works.';
      setProblem(msg); // shown in a role=alert, which is read out: don't announce it twice
    } finally {
      setBusy(false);
    }
  }

  async function shareLink() {
    if (!link) return;
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Connect with me on Drawbridge', url: link });
        return;
      } catch (e) {
        if ((e as DOMException)?.name === 'AbortError') return; // they closed the share sheet
        // Sharing refused or broken here: fall through to copying.
      }
    }
    try {
      await navigator.clipboard.writeText(link);
      announce('Link copied.');
    } catch {
      announce('Couldn’t copy here. Select the link below and copy it.');
    }
  }

  const until = expiresAt ? new Date(expiresAt).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : '';
  const pretty = six ? `${six.code.slice(0, 3)} ${six.code.slice(3)}` : '';

  // The six-digit code appears as soon as the link is ready: no extra tap. "New code" makes another once it expires.
  useEffect(() => {
    if (link && !six && !problem) void getSix(false);
  }, [link]);

  return (
    <div class="stack">
      <p>They scan this or type your code to send you a request. You decide whether to say yes.</p>

      <section class="card stack" aria-labelledby="six-heading">
        <h3 id="six-heading">Your six-digit code</h3>
        {six && sixLeft > 0 ? (
          <>
            <p class="six-code">
              <span aria-hidden="true">{pretty}</span>
              {/* Digit by digit, so it's read as six numbers, not "one hundred twenty-three thousand…". */}
              <span class="visually-hidden">Your code: {six.code.split('').join(' ')}</span>
            </p>
            <p class="hint">
              They type it under “Use theirs”. The code works once, for{' '}
              <span aria-hidden="true">
                {mins}:{String(secs).padStart(2, '0')} more
              </span>
              <span class="visually-hidden">{leftSpoken} more</span>.
            </p>
          </>
        ) : six ? (
          <p>That code has expired.</p>
        ) : !problem ? (
          <p class="muted">Getting your code…</p>
        ) : null}
        {problem && (
          <p class="error" role="alert">
            {problem}
          </p>
        )}
        {(six ? sixLeft === 0 : !!problem) && (
          <div class="actions">
            <button type="button" class="button secondary" onClick={() => void getSix()} disabled={busy || !link}>
              {busy ? 'Getting a code…' : 'New code'}
            </button>
          </div>
        )}
      </section>

      {link ? (
        <div class="stack">
          <div class="qr-wrap">
            <QrCode text={link} label={`Your QR code. It works until ${until}.`} />
          </div>
          {until && <p class="hint">The QR code lasts longer than the six-digit code: until {until}.</p>}
          {leftOut.length > 0 && <p class="hint">Left out to keep the code easy to scan: {leftOut.join(', ')}.</p>}
          <div class="actions">
            <button type="button" class="button secondary" onClick={shareLink}>
              {'share' in navigator ? 'Share link' : 'Copy link'}
            </button>
          </div>
          <details>
            <summary>Show the link</summary>
            <div class="stack details-body">
              <label class="label" for="share-link">
                Your link
              </label>
              <input id="share-link" type="text" readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
            </div>
          </details>
        </div>
      ) : makeFailed ? (
        <p class="error" role="alert">
          Couldn’t make your code on this device. Reload Drawbridge and try again.
        </p>
      ) : (
        <p class="muted">Making your QR code…</p>
      )}
    </div>
  );
}
