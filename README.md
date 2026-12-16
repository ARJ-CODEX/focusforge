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

## Features

- Pomodoro focus, short-break, and long-break phases with automatic transitions and a visible session-cycle indicator
- Persistent running and paused timer state across reloads, background tabs, and back/forward-cache restores
- Bounded catch-up after the page returns, without letting sound or notification failures block completion
- Confirmation before discarding a phase with progress or unsaved settings changes
- Task tracker with a pinned current task, delete/clear-completed undo, and full keyboard operation
- Local-calendar daily sessions, focus minutes, day streak, and a free 7-day focus history chart
- JSON export, validated import, and clear-all-data controls; a warning appears if browser storage is unavailable or full
- Dark and light themes; first visit follows the system preference, then the chosen theme is saved
- Optional completion chime, vibration, and service-worker notifications where the browser supports them
- Clear menu, Back, and Close navigation, including Escape and browser Back for overlays and dialogs
- Complete user guide inside the app and in [GUIDE.md](GUIDE.md)
- Branded PNG statistics share card
- Installable/offline-ready PWA shell (including the guide and all icon formats) after the first successful load over HTTPS or localhost
- Responsive, touch-friendly controls, strict Content Security Policy, and reduced-motion support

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

The dependency-free Node test suite covers timer catch-up, local dates, streaks, storage migration/sanitization, shortcut scoping, security regressions, PWA files, navigation, animation, and performance-sensitive rendering rules:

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
├── core.js                 # Pure timer/date/storage logic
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

FocusForge stores settings, tasks, statistics (including up to 366 days of daily history), theme, and timer state in browser `localStorage` on the user's device. It does not send that data to a server. Export a JSON backup from Settings before clearing site data; clearing site data or using Clear all data removes it.

## License and Branding

FocusForge is published under the **A.R.J Proprietary License**. All rights are reserved by A.R.J. Viewing or downloading the repository does not grant permission to use, copy, modify, redistribute, sell, or rebrand the software. See [LICENSE](LICENSE).

The application icon is transparent outside its brand frame, with glossy black only inside the frame.

**Topics:** `pomodoro`, `focus-timer`, `productivity`, `task-manager`, `offline`, `pwa`, `android`
