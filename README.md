# ⚡ FocusForge

![App icon](icon.svg)


<p align="center">
  <img src="icon.svg" width="112" alt="FocusForge glossy black, gold, and red icon" />
</p>

<p align="center">
  <img src="https://img.shields.io/badge/license-A.R.J%20Proprietary-red.svg" alt="License: A.R.J Proprietary" />
  <img src="https://img.shields.io/badge/dependencies-0-gold.svg" alt="Zero dependencies" />
  <img src="https://img.shields.io/badge/PWA-offline%20ready-black.svg" alt="Offline-ready PWA" />
</p>

**FocusForge** is a polished Pomodoro timer and task tracker in the FORGE visual identity: glossy black first, shiny gold second, and vivid glossy red for action. It has no accounts, tracking, ads, or runtime dependencies. Timer, task, theme, and statistics data stay on the device.

**Live demo:** [arj-codex.github.io/focusforge](https://arj-codex.github.io/focusforge)

[Repository](https://github.com/ARJ-CODEX/focusforge)

<!-- download-status:start -->
## Download

**Current version:** 1.0.5 (2026-12-27)

**Official downloads:** [GitHub Releases](https://github.com/ARJ-CODEX/focusforge/releases) (tag `v1.0.5`)

Version 1.0.5 is a native Android release. Download `FocusForge-1.0.5-android.apk` from the official GitHub Releases page above; it is signed with the A.R.J Android release key. The official release is the Android APK; the web demo is a preview of the same shell, not a separate Web/PWA release.

### Verify before installing

- Download only from the official GitHub Releases page above.
- Verify the SHA-256 checksum of every downloaded asset against `SHA256SUMS` published with this release before installing or running it; checksum verification does not replace code signing.
- No Pro checkout is configured in this release and no payment is taken in the app. To support A.R.J voluntarily, use the coffee icon in the app or the official donate page: https://arj-donate.pages.dev. The free version is complete.
- See [CHANGELOG.md](CHANGELOG.md) for version history and update notes. Back up or export your data before updating when the app provides an export option.
<!-- download-status:end -->

## Back button and exiting

Back inside FocusForge works immediately: it closes the open panel, sheet, or view and returns to the previous screen. In the Android/desktop shell, Back on the main (root) screen does not exit silently; it asks **Stay** or **Exit** first. In a plain browser tab, root Back follows normal browser history. If unsaved changes or a running operation would be lost, the prompt says so clearly, and unsaved edits ask **Discard** or **Keep editing** instead of being lost silently.

## Features

- Pomodoro focus, short-break, and long-break phases with automatic transitions and a visible session-cycle indicator
- Persistent running and paused timer state across reloads, background tabs, and back/forward-cache restores
- Bounded catch-up after the page returns (at most one cycle of sessions within four hours of the first expiry, so a three-day absence cannot fabricate hundreds of sessions or a streak), without letting sound or notification failures block completion
- Multi-tab safe: tabs adopt each other's timer/task/settings/statistics changes, including deletions, clear-completed, and clear-all (a removed key is adopted as empty, never resurrected from a stale tab); actions aimed at stale state re-adopt first, expiry credited in one tab is not credited twice, and closing an older tab never clears a timer started in another tab
- Confirmation before discarding a phase with progress or unsaved settings changes, plus Undo after skipping a phase
- Task tracker with a pinned current task, delete/clear-completed undo, full keyboard operation, and per-task focus minutes/session attribution captured at session start (preserved through pause, reload, and catch-up)
- Optional Screen Wake Lock while a phase runs, with visible held status, release on pause/hide/exit, re-acquire on return, and silent fallback where unsupported
- Local-calendar daily sessions, focus minutes, day streak, and a free 7-day focus history chart
- Long-term reports for 30/90/365 days with best day, strongest weekday, best focus hour (recorded from this version onward), and CSV export — included free, computed on-device
- Saved focus profiles (up to 12 named duration/break/cycle/goal/alert presets), daily focus goal with progress ring and summary, and task tags/projects with filter, rename, delete, and estimate-vs-actual sessions
- Ambient sound generated on the device (rain, deep noise, soft noise) with volume control; no downloads or account, works offline
- JSON export, validated import, and clear-all-data controls; warnings appear on every storage failure episode if browser storage is unavailable or full (Settings stays open instead of claiming an unsaved save), and corrupt saved data or individual invalid records are preserved as a backup copy with a warning instead of being silently dropped; if storage is too full to preserve the original, FocusForge says so and refuses to overwrite it
- Dark and light themes; first visit follows the system preference, then the chosen theme is saved
- Optional completion chime, vibration, and service-worker notifications where the browser supports them, with honest in-app limits: blocked notifications or un-unlockable sound are stated at Start, and no web app can ring an alarm while the browser or device is fully closed
- Clear menu, Back, and Close navigation, including Escape and browser Back for overlays and dialogs
- Complete user guide inside the app and in [GUIDE.md](GUIDE.md)
- Clear Pro & Support section: current and advanced features stay free, and voluntary support goes through the coffee icon / official donate page (arj-donate.pages.dev)
- Branded PNG statistics share card
- Installable/offline-ready PWA shell (including the guide and all icon formats) after the first successful load over HTTPS or localhost; a missing icon file cannot break installation or offline use, and the service worker only ever reads or deletes its own `focusforge-*` caches, never another app's on the same origin
- Responsive, touch-friendly controls with no horizontal overflow at 320/360 px even at 150–200% font size, strict Content Security Policy, and reduced-motion support

## Pro & Support

FocusForge is free and genuinely useful as it is: the timer, tasks, statistics, 7-day history, 30/90/365-day reports with CSV, saved profiles, ambient sound, daily goal, offline use, export/import, notifications, and screen wake lock are included free and are not locked behind Pro.

Advanced focus reports, saved focus profiles, and extended long-term insights are **included free** for everyone in this build, together with a daily goal ring, on-device ambient sound, and task tags with estimate-vs-actual sessions.

To support A.R.J voluntarily, use the coffee icon in the app or the official donate page (https://arj-donate.pages.dev). Pro checkout is **not configured yet**, so Pro cannot be bought and nothing is charged in the app. Do not send money or crypto to any other address or page claiming to represent FocusForge or A.R.J.

License activation is also **not available yet**, because A.R.J has not configured a license verifier. The in-app license form validates only key format/checksum (`FF-PRO-XXXX-XXXX-XXXX-XXXX`) and clearly keeps the plan on Free; a valid format alone grants nothing, charges nothing, sends the key nowhere, and the key itself is not stored. Entitlement/feature-flag architecture is in `core.js` (`FEATURE_FLAGS`, `SUPPORT_CONFIG`, `sanitizeEntitlementState`, `attemptLicenseActivation`) so a real A.R.J payment provider and signed-key verifier can be configured later without locking today's free features.

## Getting Started

No build step or dependency installation is required. Serve the folder over HTTP so the service worker can register:

```bash
git clone https://github.com/ARJ-CODEX/focusforge.git
cd focusforge
python3 -m http.server 8000
```

Then open `http://localhost:8000`. Opening `index.html` directly still runs the timer, but browsers do not provide service-worker offline support or persistent notifications for `file://` pages.

## Keyboard Shortcuts

Shortcuts are ignored while typing, while a menu/dialog is open, with modifier keys, or when focus is on an interactive control.

| Key | Action |
| --- | --- |
| `Space` | Start, pause, or resume |
| `S` | Skip to the next phase |
| `R` | Reset the current phase |
| `G` | Open the complete user guide |
| `Esc` | Close the menu, guide, or dialog |

## Tests

The dependency-free Node test suite covers timer catch-up, per-task attribution, wake-lock lifecycle/races/fallbacks, local dates, streaks, storage migration/sanitization, Pro entitlement/license-format validation and honest payment placeholders, shortcut scoping, security regressions, PWA files, navigation, animation, and performance-sensitive rendering rules:

```bash
node --check core.js
node --check app.js
node --check guide.js
node --check sw.js
node --test
```

## Project Structure

```text
focusforge/
├── index.html              # Markup and navigation
├── style.css               # FORGE identity, motion, responsive layout
├── core.js                 # Pure timer/date/storage/entitlement logic
├── app.js                  # Browser UI and platform integration
├── guide.js                # Complete in-app user guide
├── GUIDE.md                # Complete user guide in the repository
├── sw.js                   # Offline shell and notification clicks
├── manifest.webmanifest    # PWA metadata
├── icon.svg                # Flat vector FORGE icon (PNG/ICO formats alongside)
├── tests/                  # Node regression tests
├── docs/RESEARCH.md        # Standards and competitor research, decisions
├── docs/LESSONS_LEARNED.md # Reusable audit and engineering lessons
├── CHANGELOG.md
├── LICENSE
└── README.md
```

## Privacy

FocusForge stores settings, tasks, statistics (including up to 366 days of daily history), theme, timer state, and license check state (plan/status only, never a license key) in browser `localStorage` on the user's device. Exported backups do not include license or entitlement state. It does not send that data to a server. Export a JSON backup from Settings before clearing site data; clearing site data or using Clear all data removes it.

## Bug reports and contributor credit

A person who submits a valid bug report that A.R.J verifies may opt in to public credit as a development contributor. With explicit consent, the contributor's chosen display name and GitHub profile may be listed in `CONTRIBUTORS.md` and linked from the README or guide.

Credit is never added without both verification and consent. Reporters may remain anonymous or use a pseudonym. Do not include passwords, API keys, private files, personal data, or unredacted security details in a public report. Duplicate, spam, self-promotional, abusive, or unverifiable reports are not eligible for credit.

Contributor credit is recognition only. It does not transfer ownership, copyright, licensing rights, payment rights, or project decision authority. A.R.J remains the owner of this app. A credited contributor may request correction or removal of their public credit. See `CONTRIBUTING.md` for the reporting and opt-in process.

## License and Branding

FocusForge is published under the **A.R.J Proprietary License**. All rights are reserved by A.R.J. Viewing or downloading the repository does not grant permission to use, copy, modify, redistribute, sell, or rebrand the software. See [LICENSE](LICENSE).

The application icon is transparent outside its brand frame, with glossy black only inside the frame.

**Topics:** `pomodoro`, `focus-timer`, `productivity`, `task-manager`, `offline`, `pwa`, `android`
