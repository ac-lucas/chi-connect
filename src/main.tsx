import { render } from 'preact';
import { App } from './App';
import { ErrorBoundary } from './ui/ErrorBoundary';
import './styles.css';

// Right after an update, a page still running the old version can ask for a file the new version renamed.
// Vite reports that as 'vite:preloadError'; reload once to pick up the new version. The flag stops a reload loop.
// Keyboard or pointer? After tapping Remove, focus moves to the next row's button (so keyboard and screen reader
// users keep their place), and some browsers then draw a focus ring on it. The ring is for keyboard use: hide it on
// buttons while the last input was a tap or click, and bring it back with the first key press.
document.addEventListener('pointerdown', () => (document.documentElement.dataset.input = 'pointer'), { capture: true, passive: true });
document.addEventListener('keydown', () => (document.documentElement.dataset.input = 'keyboard'), { capture: true });

// Large text (200% or more in the browser or phone settings): media queries in rem don't see it, so flag it here and
// let the stylesheet give the content more room (the tab bar scrolls with the page, rows go single-column).
const markLargeText = () => {
  const big = parseFloat(getComputedStyle(document.documentElement).fontSize) >= 24;
  document.documentElement.toggleAttribute('data-large-text', big);
};
markLargeText();
window.addEventListener('resize', markLargeText);

window.addEventListener('vite:preloadError', (event) => {
  let reloaded = false;
  try {
    reloaded = sessionStorage.getItem('reloaded-for-update') === '1';
    sessionStorage.setItem('reloaded-for-update', '1');
  } catch {
    // Storage blocked: reloading once is still the best move, but only if we can't tell.
  }
  if (!reloaded) {
    event.preventDefault();
    location.reload();
  }
});
window.addEventListener('load', () => {
  // Clear the flag once a page has loaded cleanly, so a later update can reload again.
  setTimeout(() => {
    try {
      sessionStorage.removeItem('reloaded-for-update');
    } catch {
      // ignore
    }
  }, 10_000);
});

// Never run inside another site's frame: a framing page could trick someone into tapping Yes or Approve. (A CSP
// set by a meta tag can't say frame-ancestors, and GitHub Pages can't send headers, so this is checked here.)
let framed = true;
try {
  framed = window.top !== window.self;
} catch {
  // A cross-origin parent can't even be compared: that's framed.
}
const root = document.getElementById('app')!;
if (framed) {
  const p = document.createElement('p');
  p.style.padding = '1.5rem';
  p.textContent = 'Drawbridge only works when opened directly, not inside another page.';
  root.replaceChildren(p);
} else render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
  document.getElementById('app')!,
);
