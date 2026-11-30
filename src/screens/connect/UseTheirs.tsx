import { lazy, Suspense } from 'preact/compat';
import { useRef, useState } from 'preact/hooks';
import { decodeCode, DecodeError, type ConnectPayload } from '../../connect/payload';
import { redeemSixDigitCode, sendCodeRequest } from '../../relay/protocol';
import { getHome, getIntros, putConnection } from '../../storage/db';
import { toSharedProfile } from '../../model/profile';
import type { Profile } from '../../model/types';
import { RelayError, relayProblemText, type Transport } from '../../relay/transport';
import { announce } from '../../ui/announce';

// The camera scanner (and jsQR) loads only when someone chooses to scan.
const QrScanner = lazy(() => import('../../connect/QrScanner').then((m) => ({ default: m.QrScanner })));

const SCAN_PROBLEMS: Record<string, string> = {
  expired: 'That code has expired. Ask them for a new one.',
  'newer-version': 'Their app is a newer version. Reload this page and try again.',
  'older-version': 'Their app needs an update. Ask them to reload Drawbridge and try again.',
  'face-to-face': 'That’s an older kind of code. Ask them to open Connect.',
  own: 'That’s your own code. Scan theirs instead.',
};

/** Your own code (or one pointing at your own mailbox): never send a request to yourself. */
async function isOwn(p: { nonce: string; mailboxId?: string }): Promise<boolean> {
  const mine = await getIntros();
  return mine.some((i) => i.nonce === p.nonce || (!!p.mailboxId && i.mailboxId === p.mailboxId));
}

interface Props {
  relay: Transport;
  profile: Profile;
  /** A scanned QR code: show who it is first. */
  onFound: (theirs: ConnectPayload) => void;
  /** A six-digit code: the request goes straight away (their card comes with their yes). */
  onSent: (connectionId: string) => void;
}

/** The "Use theirs" half of Connect: scan their QR code, type their six-digit code, or paste their link. */
export function UseTheirs({ relay, profile, onFound, onSent }: Props) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanProblem, setScanProblem] = useState<string | null>(null);
  const lastBad = useRef<string | null>(null);
  const digits = value.replace(/\D/g, '').slice(0, 6);

  async function submit(e: Event) {
    e.preventDefault();
    // A pasted link (someone sent theirs in a message) works like a scanned QR code.
    if (/[#/]/.test(value) && value.trim().length > 20) {
      setProblem(null);
      const bad = await readCode(value.trim());
      if (bad) setProblem(bad); // role=alert: read once
      return;
    }
    if (digits.length !== 6) {
      setProblem('Codes have six digits.');
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      const slot = await redeemSixDigitCode(relay, digits);
      if (slot && (await isOwn(slot))) {
        setProblem('That’s your own code. Ask them for theirs.');
        return;
      }
      if (slot) {
        const c = await sendCodeRequest(relay, await getHome(), slot, toSharedProfile(profile));
        await putConnection(c);
        announce('Request sent. Their card shows up when they say yes.');
        onSent(c.id);
        return;
      }
      const msg = 'That code didn’t work. Codes work once, for 2 minutes. Ask them for a new one.';
      setProblem(msg); // shown in a role=alert, which is read out: don't announce it twice
    } catch (err) {
      const msg =
        err instanceof RelayError && err.problem === 'slow-down' ? 'Too many tries. Wait a few minutes, then try again.' : relayProblemText(err);
      setProblem(msg); // shown in a role=alert, which is read out: don't announce it twice
    } finally {
      setBusy(false);
    }
  }

  /** Read a scanned or pasted code. Null if it worked (and moved on), else what to say about it. */
  async function readCode(text: string): Promise<string | null> {
    try {
      const p = await decodeCode(text);
      if (p.mode === 'f') throw new Error('face-to-face');
      if (await isOwn(p)) throw new Error('own');
      onFound(p);
      return null;
    } catch (e) {
      const key = e instanceof DecodeError ? e.problem : (e as Error).message;
      return SCAN_PROBLEMS[key] ?? 'That isn’t a Drawbridge code. Ask them to open Connect.';
    }
  }

  async function scanned(text: string): Promise<boolean> {
    if (text === lastBad.current) return false; // same bad code still in view: stay quiet
    const bad = await readCode(text);
    if (bad) {
      lastBad.current = text;
      setScanProblem(bad); // role=alert: read once
    }
    return !bad;
  }

  return (
    <form class="stack" onSubmit={submit} noValidate aria-label="Use their code">
      <p>Ask them to open Connect. Then scan their QR code, or type the six digits they read out.</p>
      <section class="stack" aria-label="Scan their code">
        {scanning ? (
          <>
            <Suspense fallback={<p class="muted">Starting the camera…</p>}>
              <QrScanner onResult={scanned} />
            </Suspense>
            {scanProblem && (
              <p class="error" role="alert">
                {scanProblem}
              </p>
            )}
            <div class="actions">
              <button type="button" class="button secondary" onClick={() => setScanning(false)}>
                Stop scanning
              </button>
            </div>
          </>
        ) : (
          <div class="actions">
            <button type="button" class="button" onClick={() => setScanning(true)}>
              Scan their QR code
            </button>
          </div>
        )}
      </section>
      <div class="field">
        <label for="six">Or type their six-digit code (or paste their link)</label>
        <input
          id="six"
          class="six-input"
          type="text"
          inputMode="numeric"
          autocomplete="one-time-code"
          pattern="[0-9]*"
          maxLength={2000}
          value={value}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? 'six-error' : undefined}
          onInput={(e) => setValue(e.currentTarget.value)}
        />
        {problem && (
          <p id="six-error" class="error" role="alert">
            {problem}
          </p>
        )}
      </div>
      <div class="actions">
        <button type="submit" class="button secondary" disabled={busy}>
          {busy ? 'Sending…' : 'Send a request'}
        </button>
      </div>
    </form>
  );
}
