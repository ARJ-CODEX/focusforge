# Lessons Learned — FocusForge

This note records audit findings, decisions, fixes, and reusable rules for future ARJO and FORGE applications. It is intentionally factual: proposals that were not approved are not presented as standards.

## Approved product rules applied

- Everything in the app and repository is English.
- The license is the proprietary A.R.J License, not MIT or a permissive brand license.
- FocusForge uses FORGE only; ARJO branding must not appear inside it.
- FORGE visual identity is glossy black dominant, shiny gold secondary, and vivid glossy red for action.
- Menus and Back/Close navigation must be clear.
- Graphics, animation, and performance are product requirements, not decoration added at the end.
- Every app should feel complete, comprehensive, smooth, and excellent—not like a rough prototype.

## Audit findings that mattered most

1. **Best-effort alerts were on the critical path.** The timer called sound/notification code before recording the session and changing phase. On mobile browsers where the page `Notification` constructor throws, completion could abort.
2. **A deadline-based display is not the same as reliable completion.** Remaining time was accurate while the page lived, but running state was not persisted and background completion was not caught up.
3. **UTC dates are wrong for daily user statistics.** “Today” and streaks must use the user's local calendar.
4. **Parsed JSON is not validated data.** Settings, tasks, statistics, and timer state all need shape, type, range, and duplicate checks before use.
5. **Storage can throw.** Quota, private browsing, blocked storage, and malformed JSON must never break boot or user actions.
6. **Settings are part of session integrity.** Changing focus minutes mid-session must not rewrite progress or credited minutes for the session already in progress.
7. **Keyboard support is more than shortcuts.** Tasks need real buttons, visible delete actions, focus indicators, modal focus containment, initial focus, Escape, and focus return.
8. **Global shortcuts need scoping.** Space must not hijack focused buttons; Ctrl/Cmd/Alt combinations and typing must remain untouched.
9. **README claims are product behavior.** Theme preference, offline support, demo links, share features, and license text must match the implementation exactly.
10. **Legacy names survive in invisible places.** Storage keys need a migration path; renaming visible branding without migrating data would lose user state.

## Decisions and fixes

- Extracted pure timer/date/storage logic into `core.js` so it can be tested heavily in Node without a browser or dependencies.
- Persisted timer mode, deadline, remaining milliseconds, session duration, and credited focus minutes.
- Added deterministic, bounded catch-up for expired phases. Auto-started phases chain from their scheduled end times; non-auto-start phases stop cleanly at the next full phase.
- Recorded statistics and transitioned phase before chime/notification attempts.
- Preferred `ServiceWorkerRegistration.showNotification()` for persistent mobile-compatible notifications, with guarded fallback.
- Added a PWA manifest, SVG icon, and service worker. Documents are network-first to avoid stale deploys; static shell assets use stale-while-revalidate.
- Added a real menu plus Back/Close controls, Escape handling, browser Back handling for overlays, and focus return.
- Made task check/select/delete real buttons with accessible names and pressed states.
- Increased primary touch targets to at least 44px and input text to 16px.
- Strengthened glossy black/gold/red identity while keeping animation transform/opacity-based and respecting `prefers-reduced-motion`.
- Rendered progress with `scaleX` and updated timer text only when the displayed second changes.

## Testing lessons

- Heavy tests should include pure-logic tests, hostile/malformed data, storage failures, migration, shortcut scoping, security regressions, static brand/license checks, PWA files, navigation, motion/performance rules, and a DOM smoke harness.
- A DOM smoke harness caught integration issues that syntax checks could not, including focus-return behavior.
- Repeating the suite several times helps expose timing-sensitive tests.
- A local HTTP smoke check should verify every shell asset returns successfully and with expected sizes/content.
- No browser automation was available in the audit environment, so real-device notification behavior, install prompts, and visual rendering still need manual verification on Android/iOS/desktop browsers.

## Reusable checklist for future ARJO/FORGE apps

- [ ] English only in UI, README, comments, commits, metadata, and license
- [ ] Proprietary A.R.J License; no permissive template text left behind
- [ ] Exactly one brand: ARJO or FORGE
- [ ] Correct glossy color ratio for the brand
- [ ] Clear menu, Back, Close, Escape, and browser Back behavior
- [ ] Complete polished states: hover, active, focus, disabled, loading, success, error, empty
- [ ] Smooth transform/opacity animation with reduced-motion support
- [ ] Local dates for user-facing daily data
- [ ] Sanitized storage/import data and guarded writes
- [ ] Critical state transitions complete before best-effort alerts or analytics
- [ ] Keyboard operation for every pointer action
- [ ] 44px primary touch targets and visible focus
- [ ] README claims verified against implementation
- [ ] Offline/PWA behavior tested, including stale-cache behavior
- [ ] Heavy automated tests plus manual device checks recorded before release
- Icons are transparent outside the brand frame, with glossy black only inside the frame.

## User guide and distinct experience

- Keep the complete guide both in GitHub (`GUIDE.md`) and inside the app.
- Give each app a distinct menu/animation character when needed so apps do not feel repetitive.
- Record approved rules and lessons learned, then reuse them in later apps.

## Deep audit additions — 2026-12-16

11. **Declared metadata must match real files.** A manifest that points PNG sizes at an SVG, and a precache list missing a loaded script, both pass casual inspection and fail only at install/offline time. Test declarations against the filesystem and file headers.
12. **An SVG wrapper around a raster is not a vector icon.** Check for embedded `data:image` payloads; regenerate every format from the flat vector master and verify launcher masks and small sizes.
13. **Cycle state is not a daily total.** Cadence counters need their own persisted field with explicit reset points; deriving them from today's totals breaks at midnight and after manual navigation.
14. **Bounded loops need a terminal state.** A catch-up bound that leaves the timer still expired creates a spin/credit loop; truncation must land in a defined paused state.
15. **Migration must never destroy the only copy.** Validate before copying, and preserve corrupt legacy values for recovery instead of deleting them.
16. **Silent failure is data loss.** Quota errors, invalid form values, unsaved settings, and destructive navigation all need visible feedback or confirmation — but only when something would actually be lost.
17. **Best-effort platform APIs need bounds.** `serviceWorker.ready` can hang forever; race it with a timeout. Disconnect audio nodes, suspend on page hide, and clear undo timers so nothing outlives its purpose.
18. **History must be designed, not accumulated.** Daily counters roll over into a bounded, sanitized history record; weekly views merge today from the authoritative counters.

## Re-check additions — 2026-12-16

19. **Attribution must be captured, not inferred at completion.** Crediting
    whichever task is selected when a phase ends mis-credits after selection
    changes, reloads, and catch-up. Capture the task id with the persisted
    timer at first Start; define carry rules for auto-started vs manually
    started phases explicitly.
20. **Async platform locks need a generation guard.** A wake-lock request
    that resolves after pause/hide would leak a zombie lock if stored
    unconditionally. Compare generations and release stale sentinels;
    treat system release as state clearing, not a re-request trigger.
21. **Best-effort APIs belong in pure controllers.** Putting the wake-lock
    lifecycle in `core.js` with injected navigator/document made races and
    fallbacks unit-testable in Node without a browser.

## Pro & Support additions — 2026-12-16

22. **A checksum is not a license.** Format/checksum validation catches typing
    errors only. Without a configured A.R.J verifier (signed keys or a trusted
    service), activation must stay honestly unavailable and stored local Pro
    claims must be downgraded to Free.
23. **Placeholders must not look payable.** Until A.R.J supplies a sponsor link,
    payment provider, or wallet address, support controls stay disabled and
    labelled "not configured yet", with an anti-scam warning. Never invent a
    wallet address or fake checkout.
24. **Do not lock yesterday's free features to sell Pro.** Keep current useful
    features in the free tier; feature-flag genuinely new planned extras off
    until they exist and can be verified.
25. **Never store the license key.** Persist only sanitized plan/status
    metadata, exclude entitlement state from backups, and provide a clear
    reset path.

## Animation and performance audit — 2026-12-16

26. **Interpolate progress from the deadline with rAF, not interval + CSS
    transition.** Updating a ring once per second with a 0.3 s transition
    stalls for 0.7 s of every second, and a transition restarted by a
    drifting interval adds lag and jitter. One rAF loop writing bar and ring
    together, gated by a sub-pixel progress threshold, is smooth for short
    phases and near-idle for long ones. Keep a slow interval only as the
    expiry detector for hidden-tab throttling.
27. **Reduced motion means no continuous loop, not just shorter CSS.**
    Gate the rAF loop and progress writes on the media query, listen for
    live changes, and step progress once per second. Verify in Chromium with
    reduced-motion emulation by counting style writes.
28. **Entrance animations must not replay on re-render.** Recreating list DOM
    restarts CSS animations on every row; mark only the newly added row and
    consume the mark after one render.
29. **Measure jank against a same-session idle baseline.** Shared-CPU
    headless environments drop frames even on `about:blank`; median frame
    time, write counts per delivered frame, and step size relative to frame
    gaps separate app jank from environment noise.

## MiniMax P0/P1 round — 2026-12-16

- **A transition bound is not a credit bound.** Capping catch-up at 1000 transitions still fabricated 267 sessions and a streak over three unattended days. Bound credited work by both count (one cycle) and wall-clock window (four hours past first expiry), and land in a paused terminal state.
- **Every tab is a writer.** Persisting on `pagehide`/`beforeunload` without checking freshness lets the oldest tab win. Stamp state with `updatedAt`/`ownerId`, guard hide/close writes, adopt via `storage` events, and suppress echo writes with a fingerprint.
- **Clock changes are data, not errors.** A future last-focus day must preserve the streak through recording, not just sanitization; a saved remaining time must cap a deadline after a backward jump.
- **Fallbacks must preserve evidence.** Silently replacing corrupt JSON destroys the only copy on the next write. Quarantine the raw value (first copy wins), warn by name, and start only that part fresh. Wrong-shape JSON is corrupt too.
- **Optional assets must not fail installation.** Split the precache into a required shell (`addAll`) and best-effort icons (`Promise.allSettled`).
- **Test large fonts for real.** Injecting `html{font-size}` is blocked by a strict CSP, so earlier large-font checks silently tested normal fonts. Bypass CSP in the test context (or set the browser default font size) and assert element bounding boxes, not just `scrollWidth` — `overflow-x: clip` hides the evidence.
- **Toasts must not expire unseen.** Pause undo timers while overlays cover them; layering alone (z-index) either overlaps the dialog or hides the toast.
- **Announce limits where the promise is made.** A blocked-notification warning that is immediately overwritten by the "started" announcement is not honesty; combine them.

## Supplementary multi-tab/storage/history round — 2026-12-16

- **A missing key is a write.** Re-reading storage with the in-memory value as fallback turns another tab's deletion into resurrection. Track the last known raw value per key, adopt removed keys as empty/default before every mutation, and never rewrite a key over a clear.
- **Undo must merge, not snapshot-restore,** or it clobbers work done in another tab after the delete/clear/skip.
- **Overlay history is a state machine.** `history.back()` plus `pushState` races: the async traversal eats the new entry and Back leaves the app. Use one overlay entry, `replaceState` for overlay-to-overlay transitions, and give confirmations ownership of it.
- **Honesty has a latch bug too.** A once-ever storage warning, a Settings dialog that closes on a failed save, and a quarantine claim that ignores quarantine failure all lie by omission. Re-arm warnings per episode and check every persistence result at the promise site.
- **Caches are origin-wide.** A service worker scoped to one path can still delete sibling apps' caches on activation; prefix-filter deletions and match only inside your own cache.
- **Measure touch targets settled,** not mid-entrance-animation; scale transforms briefly shrink 44 px targets in bounding boxes.

## Contributor credit policy

- Verified bug reporters may opt in to public credit by chosen display name and GitHub profile.
- Never publish contributor credit without both verification and explicit consent; anonymous and pseudonymous reporting must remain available.
- Keep private data, secrets, and sensitive security details out of public reports and contributor entries.
- Credit is recognition only and does not change A.R.J ownership, copyright, licensing, payment, or decision authority.

## Back law (2026-12-17)

- Root-exit prompt was missing: Android Back / desktop close exited silently. The shipped Android shell is the manual WebView shell in `native-build/build-android-shells.py`, not Capacitor, so Capacitor `backButton` listeners never fire in the APK; the shell now delegates Back to `window.__arjBack()` and the web layer asks Stay/Exit at root, with stronger wording for unsaved data or running operations. Desktop close asks through `window.__arjRequestExit()`.
- Lesson: verify which native shell actually ships before trusting framework back handlers; test root Back, dirty-form Back, and window close on a real device/desktop before release.

## Permanent-test audit 2026-12-17 (group A, Android early)

- Evidence grading is mandatory: mock/unit = E1, real Chromium/dex/APK
  tools = E2, packaged artifact = E3, real phone/hardware = E4. This audit
  reached E2 (real Chromium overflow/CSP/focus/Back checks, real
  aapt2/dexdump on the staged APK); real-phone install/launch/Back/icon
  framing is still E4-untested and must be stated upfront.
- Added `tests/permanent-tests.test.mjs` (10 tests): strict CSP with no
  `unsafe-inline`, no inline style attributes or injected `<style>`
  (dynamic widths via CSSOM only — the GameBoostForge 100%-bar trap),
  root Back Stay/Exit + Escape + single-dialog guard + focus restore,
  maskable icon opaque full-bleed verified from real PNG pixels,
  overflow guards, timer cleanup (no `unref`), service-worker precache
  completeness, corrupt-data/busy guards, hostile core inputs.
- Android shell: added adaptive-icon layers (foreground artwork fitted
  inside the 66/108 safe circle), round icons for every density, and
  `android:roundIcon`; removed the unused INTERNET permission (the app
  makes no network requests; external links open in the browser).
  Dex completeness re-verified: 7 classes including anonymous `$1`-`$4`
  and `ArjBridge` (the HabitForge crash lesson).
- Fixed: icons were palette PNGs; converted losslessly to RGB/RGBA so pixel-level opacity checks (and strict decoders) work. Maskable was already opaque. SW cache bumped.
