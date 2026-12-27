/* Complete in-app user guide.
   Structured DOM with textContent only: guide text is never parsed as HTML,
   and styling lives in style.css so the Content Security Policy stays strict. */
(() => {
  "use strict";

  const SECTIONS = [
    ["Back button and exiting", ["Back inside the app returns to the previous screen or closes the open dialog immediately. If a form has unsaved changes, or an operation is running, Back first asks whether to discard or keep editing. On the main (root) screen, the Android Back button and closing the desktop window ask Stay or Exit before the app closes, with a clear warning when unsaved work or a running operation would be lost."]],
    ["Download", ["Current version: 1.0.5 (2026-12-27)", "Official downloads: GitHub Releases: https://github.com/ARJ-CODEX/focusforge/releases (tag v1.0.5)", "Version 1.0.5 is a native Android release. Download FocusForge-1.0.5-android.apk from the official GitHub Releases page above; it is signed with the A.R.J Android release key. The official release is the Android APK; the web demo is a preview of the same shell, not a separate Web/PWA release.", "Verify before installing", "Download only from the official GitHub Releases page above. Verify the SHA-256 checksum of every downloaded asset against SHA256SUMS published with this release before installing; checksum verification does not replace code signing. No Pro checkout is configured in this release and no payment is taken in the app. To support A.R.J voluntarily, use the coffee icon in the app or the official donate page: https://arj-donate.pages.dev. The free version is complete. See CHANGELOG.md for version history and update notes. Back up or export your data before updating when the app provides an export option."]],
    ["Start a focus session", [
      "Add a task, select it so it appears as the current task, review the timer settings, then press Start.",
      "Use the Focus, Short Break, and Long Break tabs to choose a phase. Switching, skipping, or resetting a phase with progress asks for confirmation first, so a session is never discarded by one accidental tap. Skipping also offers Undo for a few seconds, restoring the skipped phase with the time it had left.",
      "The gold dots under the time show completed focus sessions in the current cycle. After the configured number of sessions, the next break is a long break.",
    ]],
    ["Timer behavior", [
      "Running and paused timer state persists across reloads. Remaining time is calculated from a saved deadline, so background tab throttling cannot stretch a phase.",
      "If a phase expires while the app is closed, hidden, or restored from the back/forward cache, FocusForge catches up when it returns and credits each completed focus session once.",
      "Pause recalculates remaining time from the deadline. Pausing after a phase has already expired completes that phase instead of leaving the timer at 00:00.",
      "Changing durations in Settings does not change the length or credited minutes of a session already in progress; new durations apply to later phases.",
      "The progress ring and bar move smoothly while a phase runs. If your system requests reduced motion, FocusForge turns off continuous animation and updates progress once per second instead; menus and dialogs also appear without movement. Changing the system setting takes effect immediately, even mid-session.",
      "After a long absence with auto-start enabled, catch-up is bounded to at most one full cycle of sessions ending within four hours of the first expiry. Time beyond that was unattended, so FocusForge stops at a fresh paused focus session instead of crediting phantom sessions or building a streak from days nobody focused. Returning after three days therefore credits at most one cycle, never hundreds of sessions.",
    ]],
    ["Tasks", [
      "Add tasks with the input and Add button. Select a task to pin it as the current task; select it again to unpin it.",
      "Use the check button to complete or reopen a task, and the delete button to remove one. Deleting and clearing completed tasks can be undone for a few seconds. The undo message waits while the guide or a dialog is open, so it cannot expire unseen behind them.",
      "The task list holds up to 500 tasks. Task text is stored and displayed as plain text, never as HTML.",
      "Completed focus sessions are attributed to the task selected when the session started, even if you select another task, pause and resume, reload, or the session finishes while the app is away. Each task with credited time shows its total focus minutes and session count. An auto-started focus session keeps the previous task; a manually started session credits the task selected at that moment. Skipped, reset, or discarded phases credit nothing.",
    ]],
    ["Statistics and streaks", [
      "Sessions today, focus minutes, and the day streak use your local calendar day, including daylight-saving changes.",
      "The Last 7 days chart shows focus minutes per day from a local history kept for up to 366 days.",
      "The Long-term report shows 30, 90, or 365 days with best day, strongest weekday, best focus hour (recorded from this version onward), and CSV download. Focus profiles save named settings presets. The Daily goal ring tracks today against your goal. Ambient sound is generated on this device and works offline. Tasks can carry a tag/project and estimated sessions.",
      "A streak continues when you complete a focus session on consecutive local days and resets after a missed day. Clock or timezone changes do not erase an earned streak: if the clock moves backwards, sessions still count and the streak is preserved, and a running phase never gains time beyond the remaining time that was saved.",
    ]],
    ["Settings", [
      "Focus minutes: 1 to 90. Short break: 1 to 30. Long break: 1 to 60. Long break every: 2 to 8 sessions. Invalid values are reported and are not saved.",
      "Auto-start breaks and auto-start next focus control phase transitions. Completion sound and vibration and completion notifications can each be turned off.",
      "Keep screen awake while timer runs uses the Screen Wake Lock API where supported, so the display does not dim or lock mid-session. A status line appears only while the lock is actually held. The lock is released on pause, completion, page hide, and exit, and requested again when you return to a running timer. Unsupported browsers, low battery, or a refused request fall back to normal screen timeout and never block the timer.",
      "Closing Settings with unsaved changes asks whether to discard them or keep editing.",
    ]],
    ["Sound and notifications", [
      "Sound unlocks during the Start tap or click, as browsers require a user gesture before audio can play.",
      "Notification permission is requested only when you press Start and notifications are enabled. If notifications are unsupported or blocked, FocusForge says so when you start instead of pretending an alert will arrive. Completion is recorded before any sound or notification is attempted, so an alert failure cannot lose a session.",
      "A web app cannot guarantee an alarm while the browser or device is fully closed. If a phase ends while FocusForge is away, it catches up and alerts on return where the platform allows.",
    ]],
    ["Navigation and keyboard", [
      "Use the menu for Timer, Tasks, Stats, Guide, Settings, Stats card, Export data, Pro & Support, and Theme. Every dialog provides Back and Close controls, Escape closes it, and browser Back closes overlays.",
      "Shortcuts: Space starts, pauses, or resumes; S skips; R resets; G opens this guide; Escape closes a menu or dialog. Shortcuts are ignored while typing, while a dialog or this guide is open, with modifier keys, or when focus is on a button or link. Browser Back closes the topmost menu, guide, Settings, or confirmation instead of leaving the app.",
    ]],
    ["Your data: export, import, and clear", [
      "Settings, tasks, statistics, theme, timer state, and license check state are stored only in this browser on this device. A license key itself is never stored. FocusForge has no account and sends no data to a server.",
      "Export in Settings or the menu downloads a JSON backup, including per-task focus minutes and session counts. Import validates and sanitizes a backup, including older backups without per-task totals, then asks before replacing current data. Clear all data removes FocusForge data, including saved focus profiles (names and settings) and license check state, from this browser after confirmation; the confirmation lists the profile names being removed. Exported backups do not include license or entitlement state, and importing a backup does not change it.",
      "If storage is blocked or full, FocusForge warns on every failure episode and never claims an unsaved change was saved: Settings stays open, and task or import changes that only exist on screen are announced as unsaved. Export a backup, then free browser storage so changes can be saved again. If saved data is corrupt, in an unreadable shape, or contains individual invalid records, FocusForge isolates the bad part, preserves the original value as a backup copy in the browser, warns you which part could not be read, and starts only that part fresh; it never silently deletes the only copy. If storage is too full to preserve that backup copy, FocusForge says so and refuses to overwrite the original until storage is freed. Clear all data also removes those preserved copies, and if removal itself is blocked it says the data may reappear on reload instead of claiming success.",
      "Data from the earlier FocusFlow storage keys is migrated once, without overwriting newer FocusForge data. Corrupt legacy values are left in place for manual recovery instead of being deleted.",
    ]],
    ["Install and offline use", [
      "The official release is the Android APK. The web demo preview can be opened over HTTPS (or localhost) and added to the home screen where the browser offers it; it is a preview shell, not a separate release.",
      "After the first successful load, the app shell, guide, and icons are cached for offline use. A missing icon file cannot break installation or offline use; icons are cached best-effort while the app shell itself is required. The service worker only reads and deletes its own FocusForge caches, never another app's cache on the same origin. Updates are picked up when the browser fetches the new shell.",
    ]],
    ["Troubleshooting", [
      "No sound: press Start again, check device volume and silent mode, and confirm completion sound is enabled in Settings.",
      "Screen still dims: confirm Keep screen awake is enabled and the status line is shown while the timer runs. Some browsers and battery-saver modes refuse wake locks; the timer still runs and catches up normally.",
      "No notification: confirm completion notifications are enabled and the browser or installed app has notification permission in system settings.",
      "Timer looks wrong after travel: statistics use the local calendar; a running phase keeps its saved deadline and catches up on return. FocusForge can be open in more than one tab: tabs adopt each other's timer, task, settings, and statistics changes, including deletions, clear-completed, and clear-all, so cleared data is never resurrected by a stale tab; a session credited in one tab is not credited twice, settings saved in another tab are never silently overwritten, and closing an older tab never clears a timer started in another tab.",
      "Data missing after clearing browser data: import your most recent JSON backup from Settings.",
      "License key says format is valid but plan stays Free: that is expected in this build. Activation requires an A.R.J-configured verifier, which is not configured yet; no payment was taken and no Pro entitlement was granted.",
    ]],
    ["Pro and Support", [
      "FocusForge is free and genuinely useful as it is. The Pomodoro timer, tasks with per-task focus attribution, daily statistics, streaks, 7-day history, 30/90/365-day reports with CSV, saved profiles, ambient sound, daily goal, offline use, export/import, notifications, and screen wake lock are included free and are not locked behind Pro.",
      "Advanced focus reports (30/90/365 days with CSV export), saved focus profiles, extended long-term insights, a daily goal ring, on-device ambient sound, and task tags with estimate-vs-actual sessions are included free for everyone in this build. Nothing needs to be bought or unlocked.",
      "To support A.R.J voluntarily, tap the coffee icon in the menu or footer — it opens the official donate page (arj-donate.pages.dev). Pro checkout is not configured yet, so Pro cannot be bought and nothing is charged here. Do not send money or crypto to any other address or page claiming to represent FocusForge or A.R.J.",
      "License activation is not available in this build because A.R.J has not configured a license verifier yet. The license form checks only the key format and checksum (FF-PRO-XXXX-XXXX-XXXX-XXXX). A valid format alone does not grant Pro, charge you, or send the key anywhere, and the key itself is not stored. Only the resulting plan/status is kept on this device, and stored Pro claims are not trusted without verification. Use Clear license check state in Pro & Support, or Clear all data in Settings, to remove that state.",
    ]],
    ["Privacy and license", [
      "FocusForge stores data locally, uses no tracking, ads, accounts, or runtime dependencies, and renders task text without HTML injection. Saved focus profile names and their settings are stored only on this device, are included in exported backups, and are removed by Clear all data.",
      "Proprietary A.R.J License. All rights reserved. See LICENSE in the repository.",
      "A.R.J",
    ]],
    ["Bug reports and contributor credit", ["A person who submits a valid bug report that A.R.J verifies may opt in to public credit as a development contributor. With explicit consent, the chosen display name and GitHub profile may be listed in CONTRIBUTORS.md and linked from the README or guide.", "Credit is never added without both verification and consent. Reporters may remain anonymous or use a pseudonym. Do not include passwords, API keys, private files, personal data, or unredacted security details in a public report. Duplicate, spam, self-promotional, abusive, or unverifiable reports are not eligible for credit.", "Contributor credit is recognition only. It does not transfer ownership, copyright, licensing rights, payment rights, or project decision authority. A.R.J remains the owner of this app. A credited contributor may request correction or removal of their public credit. See CONTRIBUTING.md for the reporting and opt-in process."]]
  ];

  let backdrop = null;
  let lastFocus = null;
  let suppressPopState = false;

  function focusableIn(container) {
    return [...container.querySelectorAll('button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])')]
      .filter((el) => !el.hidden && el.offsetParent !== null);
  }
  function onKey(event) {
    if (!backdrop) return;
    if (event.key === "Escape") { event.preventDefault(); close(); return; }
    if (event.key === "Tab") {
      const focusable = focusableIn(backdrop);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!backdrop.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  }
  function onPopState() {
    if (suppressPopState) { suppressPopState = false; return; }
    if (backdrop) close({ fromPopState: true });
  }
  function close({ fromPopState = false } = {}) {
    if (!backdrop) return;
    backdrop.remove();
    backdrop = null;
    document.body.classList.remove("modal-open");
    document.removeEventListener("keydown", onKey);
    window.removeEventListener("popstate", onPopState);
    if (!fromPopState) {
      try {
        if (window.history.state && window.history.state.focusforgeOverlay === "guide") {
          suppressPopState = true;
          window.history.back();
        }
      } catch { suppressPopState = false; }
    }
    if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
    lastFocus = null;
    window.dispatchEvent(new window.CustomEvent("focusforge:guide-closed"));
  }
  function open() {
    if (backdrop) return;
    lastFocus = document.activeElement && document.activeElement.closest
      && document.activeElement.closest("#app-menu")
      ? document.getElementById("menu-btn") : document.activeElement;
    backdrop = document.createElement("div");
    backdrop.className = "arj-guide-backdrop";

    const panel = document.createElement("section");
    panel.className = "arj-guide-panel";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    panel.setAttribute("aria-label", "Complete user guide");

    const head = document.createElement("div");
    head.className = "arj-guide-head";
    const back = document.createElement("button");
    back.type = "button";
    back.textContent = "← Back";
    back.addEventListener("click", () => close());
    const title = document.createElement("h2");
    title.textContent = "Complete Guide";
    const closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.textContent = "Close ✕";
    closeButton.addEventListener("click", () => close());
    head.append(back, title, closeButton);

    const body = document.createElement("div");
    body.className = "arj-guide-body";
    const intro = document.createElement("p");
    intro.textContent = "FocusForge is a Pomodoro timer and task tracker.";
    body.appendChild(intro);
    for (const [heading, paragraphs] of SECTIONS) {
      const h = document.createElement("h3");
      h.textContent = heading;
      body.appendChild(h);
      for (const text of paragraphs) {
        const p = document.createElement("p");
        // Linkify bare https URLs with text nodes only (never HTML parsing).
        const parts = text.split(/(https:\/\/[^\s)]+)/g);
        for (const part of parts) {
          if (/^https:\/\//.test(part)) {
            const a = document.createElement("a");
            a.href = part; a.textContent = part;
            a.target = "_blank"; a.rel = "noopener noreferrer";
            p.appendChild(a);
          } else { const span = document.createElement("span"); span.textContent = part; p.appendChild(span); }
        }
        body.appendChild(p);
      }
    }

    panel.append(head, body);
    backdrop.appendChild(panel);
    backdrop.addEventListener("click", (event) => { if (event.target === backdrop) close(); });
    document.body.appendChild(backdrop);
    document.body.classList.add("modal-open");
    document.addEventListener("keydown", onKey);
    window.addEventListener("popstate", onPopState);
    try {
      const current = window.history.state && window.history.state.focusforgeOverlay;
      if (current && current !== "guide" && typeof window.history.replaceState === "function") {
        // Menu -> guide transition: replace the single overlay entry
        // instead of back()+push, which lost the entry and let browser
        // Back leave the app.
        window.history.replaceState({ focusforgeOverlay: "guide" }, "", window.location.href);
      } else if (current !== "guide") {
        window.history.pushState({ focusforgeOverlay: "guide" }, "", window.location.href);
      }
    } catch { /* History is progressive enhancement. */ }
    closeButton.focus();
  }

  window.addEventListener("focusforge:open-guide", open);
})();
