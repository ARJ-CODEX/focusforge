# FocusForge Research and Decisions

Research date: 2026-12-16. Sources were checked before the changes in this
audit. Product decisions below follow the approved A.R.J rules: English only,
FORGE only, proprietary A.R.J License, glossy black dominant with shiny gold
secondary and vivid glossy red for action.

## Authoritative standards

- Web app manifest and maskable icons (web.dev): Chromium installability needs
  a name, start URL, display mode, and 192x192 plus 512x512 icons; maskable
  artwork must stay inside the central safe zone (a circle with radius 40% of
  the icon width), and maskable icons should be at least 512x512.
  Sources: https://web.dev/articles/add-manifest ,
  https://web.dev/articles/maskable-icon ,
  https://web.dev/learn/pwa/web-app-manifest
  Decision: declare the real PNG files with exact `src`, `sizes`, and `type`
  in the manifest and document head; keep a separate maskable 512 icon with
  padded artwork; verify framing under circle, squircle, and rounded-square
  masks at small sizes.
- Service worker caching (MDN): precache the app shell during `install`,
  version caches by name, and delete superseded caches on `activate`; cached
  items do not expire by themselves.
  Sources: https://developer.mozilla.org/en-US/docs/Web/API/Cache ,
  https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Caching
  Decision: precache every shell file the page loads (including `guide.js`
  and all icon formats), bump the cache version when the shell changes, use
  network-first navigations with a cached-shell offline fallback, and guard
  runtime cache writes so a failed `put` cannot break a fetch.
- Notifications and audio (MDN / WHATWG Notifications): request notification
  permission only from a user gesture; the page `Notification` constructor
  throws on many mobile browsers, so persistent notifications should use
  `ServiceWorkerRegistration.showNotification()`; an `AudioContext` created
  or resumed outside a gesture starts suspended under autoplay policy.
  Decision: request permission only on Start and only when notifications are
  enabled in Settings; prefer the service-worker notification path with a
  bounded wait and a guarded fallback; unlock audio during the Start gesture;
  complete statistics and phase transitions before any best-effort alert.
- Accessibility (WCAG 2.2): text contrast at least 4.5:1 (3:1 for large
  text), visible focus, focus not obscured by author content, and pointer
  targets at least 24x24 CSS pixels (FocusForge keeps 44px primary targets).
  Decision: fix low-contrast gold text in the light theme, remove the fixed
  floating guide button that could obscure focused content, trap focus in
  every dialog, and keep Escape, Back, and Close behavior consistent.

## Competitor feature review

Current Pomodoro competitors commonly offer: customizable focus/break lengths,
task lists linked to sessions, detailed daily/weekly statistics and streaks,
sound and vibration alerts, themes, and offline use. Several reserve history,
reports, or customization for paid tiers.

Decisions for FocusForge, within a local-first web app with no account and no
server:

- Keep core timer, tasks, statistics, and customization free and complete.
- Add a free 7-day focus history view backed by a bounded local history
  record, plus a visible session-cycle indicator.
- Add user controls for completion sound and notifications.
- Add JSON export, validated import, and clear-all-data controls so users can
  back up or remove their local data; imported data is sanitized exactly like
  stored data and never rendered as HTML.
- Add delete-task undo and clear-completed, which are standard task-list
  safeguards against accidental data loss.
- Do not add accounts, cloud sync, app blocking, or social features: a static
  local-first PWA cannot provide them honestly, and the guide states the
  background-notification limits of the web platform instead of implying
  native-alarm guarantees.

## Timer integrity decisions

- Remaining time always derives from a persisted deadline, never from
  counting interval ticks, so background throttling cannot stretch a phase.
- Expired phases catch up deterministically on boot, visibility return, and
  back/forward-cache restore. Catch-up is bounded; if an auto-start chain is
  still expired after the bound, the timer stops at a fresh paused focus
  phase instead of crediting unbounded sessions or spinning forever.
- The long-break cycle counts completed focus sessions in the current cycle,
  not today's total, so manual mode switches, skips, settings changes, and
  midnight rollover cannot retrigger or skip a long break incorrectly.
- Daily statistics and streaks use the local calendar. A future
  last-focus day (clock or timezone change) must not erase an earned streak.
- Hostile or corrupted stored values are clamped: credited minutes cannot
  exceed the captured session length, deadlines cannot sit years in the
  future, and task text is stripped of control and bidirectional-override
  characters before display.

## Re-check additions — 2026-12-16

- Screen Wake Lock API (MDN; Chrome for Developers, "Stay awake with the
  Screen Wake Lock API"): `navigator.wakeLock.request("screen")` resolves to
  a `WakeLockSentinel`; the browser releases it automatically when the page
  hides, and requests can reject (invisible document, power saving, low
  battery, permissions policy). A released sentinel cannot be reused, so
  re-acquire on `visibilitychange` return and release manually when done.
  Sources: https://developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API ,
  https://developer.chrome.com/docs/capabilities/web-apis/wake-lock
  Decision: a pure, Node-testable controller in `core.js` owns the sentinel,
  a generation counter releases late-resolving requests after stop (no
  zombie lock), system releases clear state without a re-request loop, and
  every failure is a silent fallback. Default on, user-toggleable, status
  shown only while actually held.
- Per-task attribution decision: competitors link sessions to tasks, but the
  crediting rule must be explicit. FocusForge captures the selected task at
  first Start of a focus phase and persists it with the timer deadline, so
  reload/catch-up credit the same task statistics credit. Auto-started focus
  phases inherit through the break; manually started phases capture the
  selection at Start. Totals are clamped like all stored data and travel in
  export version 2; version 1 imports remain valid.

## MiniMax P0/P1 additions — 2026-12-16

- Service worker install (MDN, "Using Service Workers" / Cache `addAll`):
  `cache.addAll` rejects if any single request fails, failing the whole
  install. Decision: required shell via `addAll`, optional icons via
  `Promise.allSettled` on individual `cache.add` calls.
  Source: https://developer.mozilla.org/en-US/docs/Web/API/Cache/addAll
- Cross-tab state (MDN, `storage` event): the event fires in other tabs of
  the same origin, never the writer. Decision: adopt newer timer state by
  `updatedAt`/`ownerId`, guard hide/close writes against stale copies, and
  suppress echo writes with a content fingerprint.
  Source: https://developer.mozilla.org/en-US/docs/Web/API/Window/storage_event
- Notifications (MDN, Notifications API): persistent notifications require
  a service worker registration and granted permission; a web app cannot
  schedule an alarm that fires while the browser is fully closed.
  Decision: state the limit in Settings and at Start when permission is
  denied/unsupported, instead of implying guaranteed alerts.
  Source: https://developer.mozilla.org/en-US/docs/Web/API/Notifications_API
- Catch-up crediting decision: unattended auto-start chaining is bounded
  to one cycle within four hours of first expiry. Competitors that chain
  indefinitely fabricate sessions/streaks; FocusForge credits only the
  plausible attended window and pauses.
