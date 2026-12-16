# FocusForge User Guide

FocusForge is a Pomodoro timer and task tracker by A.R.J.

## Start a focus session

Add a task, select it so it appears as the current task, review the timer settings, then press Start.

Use the Focus, Short Break, and Long Break tabs to choose a phase. Switching, skipping, or resetting a phase with progress asks for confirmation first, so a session is never discarded by one accidental tap.

The gold dots under the time show completed focus sessions in the current cycle. After the configured number of sessions, the next break is a long break.

## Timer behavior

Running and paused timer state persists across reloads. Remaining time is calculated from a saved deadline, so background tab throttling cannot stretch a phase.

If a phase expires while the app is closed, hidden, or restored from the back/forward cache, FocusForge catches up when it returns and credits each completed focus session once.

Pause recalculates remaining time from the deadline. Pausing after a phase has already expired completes that phase instead of leaving the timer at 00:00.

Changing durations in Settings does not change the length or credited minutes of a session already in progress; new durations apply to later phases.

After a very long absence with auto-start enabled, catch-up is bounded. FocusForge stops at a fresh paused focus session rather than crediting unbounded sessions.

## Tasks

Add tasks with the input and Add button. Select a task to pin it as the current task; select it again to unpin it.

Use the check button to complete or reopen a task, and the delete button to remove one. Deleting and clearing completed tasks can be undone for a few seconds.

The task list holds up to 500 tasks. Task text is stored and displayed as plain text, never as HTML.

## Statistics and streaks

Sessions today, focus minutes, and the day streak use your local calendar day, including daylight-saving changes.

The Last 7 days chart shows focus minutes per day from a local history kept for up to 366 days.

A streak continues when you complete a focus session on consecutive local days and resets after a missed day. Clock or timezone changes do not erase an earned streak.

## Settings

Focus minutes: 1 to 90. Short break: 1 to 30. Long break: 1 to 60. Long break every: 2 to 8 sessions. Invalid values are reported and are not saved.

Auto-start breaks and auto-start next focus control phase transitions. Completion sound and vibration and completion notifications can each be turned off.

Closing Settings with unsaved changes asks whether to discard them or keep editing.

## Sound and notifications

Sound unlocks during the Start tap or click, as browsers require a user gesture before audio can play.

Notification permission is requested only when you press Start and notifications are enabled. Completion is recorded before any sound or notification is attempted, so an alert failure cannot lose a session.

A web app cannot guarantee an alarm while the browser or device is fully closed. If a phase ends while FocusForge is away, it catches up and alerts on return where the platform allows.

## Navigation and keyboard

Use the menu for Timer, Tasks, Stats, Guide, Settings, Share stats, Export data, and Theme. Every dialog provides Back and Close controls, Escape closes it, and browser Back closes overlays.

Shortcuts: Space starts, pauses, or resumes; S skips; R resets; G opens this guide; Escape closes a menu or dialog. Shortcuts are ignored while typing, while a dialog is open, with modifier keys, or when focus is on a button or link.

## Your data: export, import, and clear

Settings, tasks, statistics, theme, and timer state are stored only in this browser on this device. FocusForge has no account and sends no data to a server.

Export in Settings or the menu downloads a JSON backup. Import validates and sanitizes a backup, then asks before replacing current data. Clear all data removes FocusForge data from this browser after confirmation.

If storage is blocked or full, FocusForge shows a warning. Export a backup, then free browser storage so changes can be saved again.

Data from the earlier FocusFlow storage keys is migrated once, without overwriting newer FocusForge data. Corrupt legacy values are left in place for manual recovery instead of being deleted.

## Install and offline use

Serve or open FocusForge over HTTPS (or localhost) and use the browser install or Add to Home Screen action where available.

After the first successful load, the app shell, guide, and icons are cached for offline use. Updates are picked up when the browser fetches the new shell.

## Troubleshooting

No sound: press Start again, check device volume and silent mode, and confirm completion sound is enabled in Settings.

No notification: confirm completion notifications are enabled and the browser or installed app has notification permission in system settings.

Timer looks wrong after travel: statistics use the local calendar; a running phase keeps its saved deadline and catches up on return.

Data missing after clearing browser data: import your most recent JSON backup from Settings.

## Privacy and license

FocusForge stores data locally, uses no tracking, ads, accounts, or runtime dependencies, and renders task text without HTML injection.

Proprietary A.R.J License. All rights reserved. See LICENSE in the repository.

A.R.J
