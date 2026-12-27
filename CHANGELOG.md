# Changelog

Official downloads: https://github.com/ARJ-CODEX/focusforge/releases

## [1.0.5] - 2026-12-27

- Pre-release review patches: ambient sound can no longer start after being stopped or superseded while audio was resuming, and Clear all data plus the Privacy guide now explicitly name saved focus profiles (the confirmation lists the profile names being removed).
- Review fixes: older backups without profiles now keep current focus profiles (disclosed before import), ambient sound reports Playing only when audio is actually running (muted state disclosed, rain modulation fully stopped), best focus hour is computed from dated data inside the selected report range, and task tags can be filtered, renamed, and deleted.
- Advanced features included free for everyone: 30/90/365-day focus reports with best day/weekday/hour patterns and CSV export, saved focus profiles, on-device ambient sound (rain/deep/soft noise with volume), daily focus goal with progress ring and summary, and task tags/projects with estimate-vs-actual sessions. All data stays on the device and works offline. Service worker cache updated.

## [1.0.4] - 2026-12-27

- Removed the standalone author-credit text from the interface; the © A.R.J line under the A.R.J link icons remains. Service worker cache updated.

## [1.0.3] - 2026-12-26

- Added the A.R.J link icons (GitHub, A.R.J apps home, and coffee donate) in the menu/sidebar and fixed bottom footer where the layout allows, with the official donate page for voluntary support.

## [1.0.2] - 2026-12-19

- Idempotent session credit, clock-jump, import validation, quarantine rotation, focus/modal/scroll, service-worker shell completeness, exit handling, and documentation alignment fixes from supplementary review.

## [1.0.1] - 2026-12-17

- Back law: Back on the main screen and closing the desktop window now ask Stay or Exit first, with a clear warning when unsaved work or a running operation would be lost. Internal Back stays immediate unless a form has unsaved changes.

## [1.0.0] - 2026-12-16


- Added a prominent Download section near the top of the README and guide with version 1.0.0, honest platform availability, official GitHub Releases link, install steps, checksum guidance, signing status, and changelog link.

- Added an opt-in contributor-credit policy for verified bug reporters, with consent, privacy, and anti-spam safeguards.


All notable changes to FocusForge are recorded here. Dates use the local project calendar.

### Additional changes in 1.0.0


### Supplementary multi-tab/storage/history verification — 2026-12-16

#### Fixed
- **Clear-all and deletions resurrected across tabs (verified in Chromium).** The `storage`-event handler re-read missing keys with the stale in-memory value as fallback, so a tab that missed clear-all kept showing deleted tasks and rewrote them on its next add; clear-all also immediately rewrote a fresh timer key over the clear. Tabs now track the last known raw value per key and adopt external writes — including removed keys as empty/default — before every mutation; undo merges into the current list instead of restoring a snapshot, expiry credited in one tab is not credited twice, and a settings form opened before another tab saved is refreshed instead of overwriting.
- **Browser Back left the app (verified).** Menu-to-Settings/Guide transitions did `history.back()` plus a push, whose async traversal lost the new entry, and standalone confirmations had no entry at all. Overlay transitions now replace the single overlay entry, confirmations own it (Back cancels and restores any underlying overlay), and shortcuts no longer fire behind the guide.
- **Storage-full honesty (verified).** The storage warning latched off after first dismissal, Settings closed claiming "saved" when nothing was written, and corrupt-data warnings claimed a preserved backup even when quarantine itself failed. Warnings now re-arm per failure episode, Settings stays open unsaved, task/import unsaved state is announced, blocked `localStorage` access cannot kill boot, invalid individual records are isolated and preserved, and an unpreservable corrupt original is never overwritten.
- **Service worker deleted other apps' caches (verified).** Activation deleted every cache on the origin; it now deletes and reads only `focusforge-*` caches and only caches known shell files. Missing binary icons remain best-effort. Cache is `focusforge-v8`.
- **Touch targets and live clock jumps.** Brand and footer source links now meet 44 px; a backward clock jump while a phase runs shifts the deadline so the phase gains no time.

#### Tests
- New `tests/multitab-storage-history.test.mjs` (94 tests total) plus Chromium verification of cross-tab clear/delete/settings/timer adoption, overlay Back sequences, guide shortcut scoping, legacy migration, corrupt-record isolation, blocked storage, desktop/mobile/320 px at 100/150/200% fonts, and offline reload with missing icons.

### MiniMax P0/P1 verification and fixes — 2026-12-16

#### Fixed
- **Phantom sessions after a long absence (verified: 267 transitions and a fabricated streak after three days with both auto-starts on).** Catch-up is now bounded to at most one full cycle of transitions (two per session in the cycle, at most 16) and only phases ending within four hours of the first expiry; beyond that it truncates to a fresh paused focus phase. Three days away now credits at most four focus sessions and no streak.
- **Closing an older tab cleared another tab's timer.** Persisted timer state carries `updatedAt`/`ownerId`; hide/close persistence is guarded so a stale tab adopts newer state instead of overwriting it, tabs adopt each other's timer/task/settings/stats/theme changes via `storage` events, and echo writes are suppressed by a fingerprint guard.
- **Backward clock wiped the streak.** Recording a session while the last-focus day is in the future now counts the session but preserves the earned streak and last-focus day; the future day's counters are adopted again when the clock returns. A running phase's deadline is also capped by its saved remaining time, so moving the clock back cannot grant extra session time.
- **Corrupt data fell back silently and could be overwritten.** Unreadable JSON and wrong-shape values for settings, tasks, statistics, timer, selected task, entitlement, and theme are preserved under `<key>.corrupt-backup` (first copy wins), named in a visible warning, and only that part starts fresh. Clear all data removes the preserved copies.
- **Service worker install was all-or-nothing.** The required shell still fails install if it cannot be cached (the previous worker keeps serving), but icons are cached best-effort with `Promise.allSettled`, so one missing icon cannot break installation or offline use. Cache lookups ignore query strings. Cache bumped to `focusforge-v7`.
- **Overflow at 320/360 px with large fonts.** Verified with real 150%/200% root fonts: the per-task focus badge (`white-space: nowrap`) overflowed, mode tabs broke words mid-syllable, and several grids could force horizontal overflow. Badges wrap, mode tabs wrap to full-width rows via a rem flex basis, grids use `minmax(0, 1fr)`, the time display clamps to viewport width, and the undo toast wraps inside the viewport.
- **Undo toast expired unseen behind the guide/dialogs.** The undo timer now pauses while the guide, Settings, or a confirm dialog is open and resumes afterwards; the toast stays below the guide layer instead of overlapping it.
- **Skip had no undo.** Skipping now offers Undo restoring the skipped phase with its remaining time at the skip moment, plus cycle/statistics.
- **Progress ring/bar paint and battery.** Render writes are throttled to at most ~20 per second with a 0.0005 progress threshold (a 25-minute phase writes the ring only a few times per second), and the infinite bolt pulse animation was removed so no animation keeps the compositor awake while a phase runs.
- **Notification/sound limits were implied, not stated.** Settings now carries an alert-limits note, and if notifications are blocked/unsupported or sound cannot be unlocked, Start announces that plainly once instead of pretending an alert will arrive.

#### Tests
- New `tests/minimax-regressions.test.mjs` covering the three-day phantom bound, backward-clock streak/deadline, corrupt-data quarantine, multi-tab guard wiring, skip undo, toast pause, service-worker tolerance, ring throttling, overflow guards, and honest alert limits (85 tests total).
- Chromium heavy verification: desktop/mobile/360/320 px at 100/150/200% fonts (home, menu, Settings, guide overflow + screenshots), skip undo, toast/guide pause, stale-tab close, storage-event adoption, corrupt-data warning/quarantine, three-day expired timer, backward clock via page clock, offline reload with missing icons, denied-notification honesty, reduced motion, and ring write rate.


### Animation and performance audit — 2026-12-16

#### Fixed
- The progress ring updated only once per second and then transitioned for 0.3 s, so it visibly stalled for most of every second; the progress bar was driven by a 250 ms interval whose CSS transition restarted with interval drift. Both are now interpolated together by a `requestAnimationFrame` loop from the saved deadline, writing to the DOM only when the displayed second changes or progress moves by at least 0.0001 (sub-pixel on both), so long phases do not repaint at 60 fps. The 250 ms interval remains only as the expiry detector.
- With `prefers-reduced-motion`, there is no render loop at all: progress steps once per second, the bolt pulse and entrance animations are off, and scrolling is instant. Changing the system setting mid-session starts or stops the loop immediately.
- The render loop is cancelled on pause, mode change, page hide, and pagehide, and restarted on visibility return and pageshow, so no orphaned frames outlive the visible running timer. A synchronous `requestAnimationFrame` polyfill without a timestamp renders one frame instead of recursing.
- `will-change: transform` was held permanently by the progress bar; it is now held only while the timer runs. Pause/reset/mode changes ease progress to its final value once instead of snapping or double-smoothing.
- Every task-list re-render replayed the entrance animation for every row; only the newly added or restored row animates in now.
- Removed the dead paint-heavy card box-shadow pulse, card `backdrop-filter` blur (kept on the modal overlay), `transition: all`, a non-interpolating body background transition, and a never-running week-bar transition. Hover lifts no longer stick after a tap on touch devices.
- Service-worker cache bumped to `focusforge-v6`.

#### Tests
- New animation/performance regression tests (rAF interpolation, write gating, loop lifecycle, reduced motion, paint-heavy/replaying animation bans, transform/opacity-only keyframes).
- Chromium verification (desktop, mobile, reduced motion) repeated three times: 28/28 checks each run, median and p95 frame time 16.7 ms at a 1-minute phase, maximum ring step about 0.11 px, no long tasks, no console errors.

### Pro & Support follow-up — 2026-12-16

#### Added
- Clear English Pro & Support section (main page, menu, and footer) stating that the timer, tasks, statistics, 7-day history, offline use, export/import, notifications, and wake lock remain free, while planned Pro extras (advanced reports, saved focus profiles, extended insights) are not available yet and are feature-flagged off.
- Entitlement/feature-flag architecture in `core.js` (`FEATURE_FLAGS`, `SUPPORT_CONFIG`, `sanitizeEntitlementState`, `hasFeature`, `attemptLicenseActivation`). Stored Pro claims are downgraded to Free unless a future A.R.J license verifier has verified them.
- License-key check UI with format/checksum validation and clear status states. Activation is honestly unavailable in this build because no A.R.J verifier is configured; a valid format grants nothing, charges nothing, sends the key nowhere, and the key itself is never stored (only plan/status metadata, removable via Clear license check state or Clear all data; backups exclude entitlement state).
- Sponsor and crypto placeholders only: disabled buttons, no sponsor link, checkout, payment provider, or wallet address published, plus an anti-scam warning not to send crypto to unauthorised addresses.
- README and complete guide (repository and in-app) coverage for Pro, Support, license limits, data handling, and troubleshooting. Service-worker cache bumped to `focusforge-v5`.

#### Tests
- New Pro/Support regression tests for placeholder-only config, free vs planned-Pro feature flags, hostile stored entitlements, license normalization/checksum/activation states, UI reachability/disabled placeholders, and absence of wallet/checkout destinations.

### Re-check: per-task attribution and Wake Lock — 2026-12-16

#### Added
- Per-task focus time attribution: the selected task is captured when a focus phase first starts and persisted with the timer, so completion credits that task's focus minutes and session count through pause/resume, selection changes, reload, and bounded catch-up. Attribution carries through breaks into auto-started focus phases; manually started focus phases capture the task selected at Start. Skipped/reset/discarded phases credit nothing. Task rows and the current-task line show credited totals.
- Screen Wake Lock ("Keep screen awake while timer runs", on by default): requested only while a phase runs and the page is visible, with a status line shown only while held. Released on pause/completion/hide/pagehide, re-requested on visibility return, and a request resolving after stop is released immediately so no zombie lock leaks. Unsupported/insecure/low-battery/refused requests fall back silently.
- Export format version 2 includes per-task totals; version 1 backups still import with zeroed totals. Service-worker cache bumped to `focusforge-v4`.
- First-run clarity: the empty task state now says Start works without a task, a one-line hint explains tapping a task vs its done box, and cycle dots carry a tooltip. Name audit: only A.R.J is credited anywhere; the GitHub profile (github.com/ARJ-CODEX) and repository URL are linked from the README, guide, and app footer.

#### Tests
- New attribution/wake-lock regression tests (sanitization, bounded crediting, catch-up carry rules, export/import compatibility, wake-lock acquire/system-release/reacquire/late-resolve race/fallbacks, app wiring).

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
