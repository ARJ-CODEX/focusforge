# Changelog

All notable changes to FocusForge are recorded here. Dates use the local project calendar.

## Unreleased — 2026-12-16

### Deep audit — 2026-12-16

#### Fixed

- Manifest and document head declared `icon.svg` as 192x192/512x512 PNG and as the Apple touch icon; they now declare the real `icon-192.png`, `icon-512.png`, maskable, Apple touch, SVG, and `favicon.ico` files exactly.
- Service-worker precache omitted `guide.js`, so the guide was only cached after a second load; the complete shell is precached, the cache version is bumped, runtime cache writes are guarded, and offline navigations return a real fallback response.
- `icon.svg` embedded a 75 KB raster image; it is now a 1.2 KB flat vector, and all PNG/ICO formats were regenerated from it (maskable artwork padded inside the safe zone, transparent outside the frame, no white).
- Long-break cadence used today's session total, so manual switches, skips, and midnight rollover could retrigger or skip a long break; a persisted cycle counter now drives cadence and resets after a long break.
- Catch-up after a very long auto-start absence could remain expired and spin at 00:00 while crediting sessions in chunks; it now truncates to a fresh paused focus phase.
- Hostile timer state could credit 90 minutes for a 1-minute session or set a deadline years ahead; credited minutes, per-mode duration, deadlines, and remaining time are clamped.
- A future last-focus day (clock/timezone change) erased the streak; it is now preserved.
- Corrupt legacy data was copied over and the only legacy copy deleted; corrupt values are preserved, raw legacy selected-task ids are converted, and invalid legacy themes are ignored.
- Task text kept control and bidirectional-override characters; they are stripped. Long task text was truncated with no way to read it; it now wraps.
- Closing Settings silently discarded unsaved changes, and switching/skipping/resetting silently discarded phase progress; both now ask for confirmation only when something would be lost.
- Invalid settings values were silently replaced with defaults; they are now reported and not saved.
- Storage quota/blocked failures were silent; a warning now appears. The guide showed raw Markdown from a fixed floating button that could obscure content; it is now a structured, focus-trapped dialog opened from the header, menu, footer, or `G` key.
- Notification icons used SVG (unsupported on several platforms) and `serviceWorker.ready` could hang forever after a failed registration; PNG icons and a bounded wait are used. Chime oscillators are disconnected on end, audio suspends on page hide, and the undo timer is cleaned up.
- Light-theme gold phase/streak text failed contrast; it uses a dark gold in the light theme. Switch labels are associated with their inputs.

#### Added

- Free 7-day focus history chart backed by bounded local history (366 days), plus session-cycle dots and a forge progress ring.
- Sound/vibration and notification toggles in Settings.
- JSON export, validated/sanitized import with replace confirmation, and clear-all-data with confirmation.
- Delete-task and clear-completed undo.
- Strict Content Security Policy; guide styling moved into `style.css`.
- `docs/RESEARCH.md` with authoritative standards, competitor review, and decisions; `GUIDE.md` and the in-app guide expanded and kept in sync.
- Deep-audit regression tests (53 tests total) covering hostile state, cycle/history, migration preservation, export/import, manifest/icon/service-worker completeness, CSP, and dialog/undo/storage-warning interactions.

### Fixed

- Session completion now records statistics and transitions to the next phase before attempting sound or notifications, so a throwing mobile `Notification` constructor cannot leave the timer stuck at `00:00`.
- Notifications prefer persistent service-worker notifications, with a guarded page-notification fallback.
- Running and paused timer state persists across reloads; expired phases catch up on boot and when the tab becomes visible again.
- Pausing recomputes remaining time from the deadline, so repeated pause/resume cannot grant extra time.
- Daily statistics and streaks use the user's local calendar day, and stale streaks expire.
- Settings, tasks, statistics, theme, and timer state are sanitized; storage reads/writes are guarded against malformed data, quota errors, and blocked storage.
- Changing settings mid-session no longer changes that session's progress denominator or credited focus minutes.
- Legacy storage keys migrate safely to FocusForge keys without overwriting newer data.
- Visible legacy branding, stale demo links, and inaccurate README claims were removed.

### Added

- Clear header menu with Timer, Tasks, Stats, Settings, Share, and Theme actions.
- Back and Close controls in the menu and settings dialog, plus Escape and browser Back handling for overlays.
- Keyboard-operable task selection/completion, visible delete actions, modal focus trap, initial focus, and focus return.
- Shortcut scoping that ignores modifiers, typing, interactive controls, overlays, and key repeats.
- PWA manifest, glossy SVG icon, offline service-worker shell, and notification-click focus handling.
- System-theme preference on first visit, with the user's later choice saved.
- Audio unlock during the Start user gesture.
- Dependency-free Node regression and DOM smoke tests.

### Changed

- FORGE identity is now glossy black dominant, with stronger shiny-gold framing/accents and vivid glossy red action states.
- Buttons, menus, panels, modal, lists, statistics, and view changes use smooth transform/opacity motion with `prefers-reduced-motion` support.
- Progress rendering is transform-based and text updates only when the displayed second changes.
- Touch targets are at least 44px for primary controls, and text inputs use 16px type to avoid mobile focus zoom.
- License is now the proprietary A.R.J License with all rights reserved.

### Tests

- `node --check core.js`
- `node --check app.js`
- `node --check sw.js`
- `node --test` — 53 tests, run three consecutive times with all passing.
- Local HTTP smoke check for the HTML, CSS, JavaScript, service worker, manifest, and icon.
- Icons are transparent outside the brand frame, with glossy black only inside the frame.
