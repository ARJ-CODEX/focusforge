# Changelog

All notable changes to FocusForge are recorded here. Dates use the local project calendar.

## Unreleased — 2026-12-16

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
- `node --test` — 31 tests, run three consecutive times with all passing.
- Local HTTP smoke check for the HTML, CSS, JavaScript, service worker, manifest, and icon.
- Icons are transparent outside the brand frame, with glossy black only inside the frame.
