# Drawbridge

Drawbridge is an installable web app for meeting people at a conference at your own pace. It plans small meetups around how social you feel, and you find each other in the crowd by holding up drawings.

Live: https://ac-lucas.github.io/drawbridge/

## What it does

- **Find each other by drawing.** Every invite comes with a short prompt ("your shoes", "your go-to snack"). The person inviting draws it, and you draw it too when you say yes. When it's time to meet, you hold up their drawing and they hold up yours. If you'd rather not draw, the app picks a drawing for you and says so.
- **Energy for each day.** Pick Low battery, Up for it or Charged. The app fits lunch and short breaks between the sessions you've saved, and on Up for it or Charged days it may suggest a session outside your usual topics.
- **Invites.** Invite people you've met to lunch, a break, walking over to a session, or sitting together at one you've both saved. A yes puts it in their day with the place filled in. A no tells nobody.
- **Open to meet.** At a session or at lunch, hold up the drawing that belongs to it. Anyone else open to meeting someone there shows the same one.
- **Connecting.** Scan a QR code or type a six-digit code. Nothing is shared until both of you have added each other.
- **Recap.** A short look back at your sessions, people and breaks.

## Privacy and security

- No accounts and no login. Your profile, people, notes and schedule stay on your device (IndexedDB).
- No analytics, trackers or device location.
- Invites and replies go through a small relay (`relay/`, Cloudflare Workers) as end-to-end encrypted messages. The relay can't read them, and it deletes them once read or after 24 hours.
- Six-digit codes use a password-authenticated key exchange (CPace) so that a copy of what's stored on the relay can't be used to open requests. The relay is told the six digits to look a code up, so whoever runs it could still stand in the middle of a code request. QR codes and links don't have this limit. See `relay/README.md`.
- Every inbound payload is validated and size-limited, profile text is never inserted as HTML, and the content security policy is in `index.html`.

## Accessibility

Built to WCAG 2.2 AA: screen reader labels and announcements, full keyboard use, layouts that hold at 200% text, reduced motion, and color never as the only signal. You can connect without a camera (six-digit code) and use the app without drawing.

## Try it alone

The first time you open it, three made-up people are added (Mina Okafor, Tomás Reyes and Yuki Tanaka, marked "(demo)"), and Mina has already invited you to lunch. "Simulate an invite" on Today sends more. Their replies are simulated: two say yes after a few seconds, and Yuki never answers. You can remove all of them. The program shown is last year's, moved to start on the day you first open the app.

## Develop

```
npm install
npm run dev      # dev server
npm run test     # unit tests
npm run build    # typecheck and production build
npm run audit    # dependency audit (production)
```

For a local relay, run `node relay/src/dev-server.ts` and set `VITE_RELAY_URL=http://localhost:8787`.

Stack: Vite, TypeScript, Preact, vite-plugin-pwa, idb, qrcode, jsQR, fflate and @noble/curves. Tests use Vitest and fake-indexeddb.

## License

Apache License 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE). Copyright 2026 ac-lucas.

Session data comes from a public program feed under CC BY-NC-SA 4.0 and is credited in the app.
